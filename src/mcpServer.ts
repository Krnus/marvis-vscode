import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { registerMarvisTools, type ToolRuntimeOptions } from './tools.js';

export interface MarvisMcpServerOptions extends ToolRuntimeOptions {
  port: number;
  token: string;
  version: string;
}

export interface ServerStatus {
  running: boolean;
  port?: number;
  url?: string;
}

const MAX_BODY_BYTES = 4 * 1024 * 1024;

export class MarvisMcpServer {
  private httpServer?: http.Server;
  private actualPort?: number;

  constructor(private readonly options: MarvisMcpServerOptions) {}

  get status(): ServerStatus {
    if (!this.httpServer || !this.actualPort) {
      return { running: false };
    }
    return {
      running: true,
      port: this.actualPort,
      url: `http://127.0.0.1:${this.actualPort}/mcp`,
    };
  }

  async start(): Promise<ServerStatus> {
    if (this.httpServer) {
      return this.status;
    }
    const server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
    server.on('clientError', (_err, socket) => {
      socket.destroy();
    });

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => reject(err);
      server.once('error', onError);
      server.listen(this.options.port, '127.0.0.1', () => {
        server.off('error', onError);
        resolve();
      });
    });

    this.httpServer = server;
    this.actualPort = (server.address() as AddressInfo).port;
    return this.status;
  }

  async stop(): Promise<void> {
    const server = this.httpServer;
    this.httpServer = undefined;
    this.actualPort = undefined;
    if (!server) {
      return;
    }
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, server: 'marvis-vscode', version: this.options.version }));
      return;
    }

    if (url.pathname !== '/mcp') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    if (!this.isAuthorized(req)) {
      res.writeHead(401, {
        'content-type': 'application/json',
        'www-authenticate': 'Bearer realm="marvis-vscode"',
      });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'application/json', allow: 'POST' });
      res.end(JSON.stringify({ error: 'method_not_allowed' }));
      return;
    }

    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_body', message: (err as Error).message }));
      return;
    }

    const mcpServer = new McpServer({
      name: 'marvis-vscode',
      version: this.options.version,
    });
    registerMarvisTools(mcpServer, {
      allowWrite: this.options.allowWrite,
      allowedCommands: this.options.allowedCommands,
    });

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'internal_error', message: (err as Error).message }));
      }
    }
  }

  private isAuthorized(req: http.IncomingMessage): boolean {
    const header = req.headers['authorization'];
    if (typeof header !== 'string') {
      return false;
    }
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (!match) {
      return false;
    }
    return safeEquals(match[1], this.options.token);
  }
}

function safeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error('请求体过大');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return undefined;
  }
  return JSON.parse(raw);
}
