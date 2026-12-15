import * as vscode from 'vscode';

export const TOKEN_SECRET_KEY = 'marvisVscode.mcpToken';

export interface MarvisSettings {
  autoStart: boolean;
  port: number;
  allowWrite: boolean;
  allowedCommands: string[];
}

export function readSettings(): MarvisSettings {
  const cfg = vscode.workspace.getConfiguration('marvisVscode');
  return {
    autoStart: cfg.get<boolean>('autoStart', true),
    port: cfg.get<number>('port', 39100),
    allowWrite: cfg.get<boolean>('allowWrite', true),
    allowedCommands: cfg.get<string[]>('allowedCommands', []),
  };
}

export async function getOrCreateToken(context: vscode.ExtensionContext): Promise<string> {
  const existing = await context.secrets.get(TOKEN_SECRET_KEY);
  if (existing && existing.length >= 16) {
    return existing;
  }
  const token = generateToken();
  await context.secrets.store(TOKEN_SECRET_KEY, token);
  return token;
}

export async function regenerateToken(context: vscode.ExtensionContext): Promise<string> {
  const token = generateToken();
  await context.secrets.store(TOKEN_SECRET_KEY, token);
  return token;
}

function generateToken(): string {
  const bytes = new Uint8Array(24);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  // 优先使用 Node crypto 以获取高质量随机数
  try {
    const nodeCrypto = require('node:crypto') as typeof import('node:crypto');
    return nodeCrypto.randomBytes(24).toString('hex');
  } catch {
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
}
