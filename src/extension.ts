import * as vscode from 'vscode';
import { getOrCreateToken, readSettings, regenerateToken } from './config.js';
import { MarvisMcpServer } from './mcpServer.js';
import { WorkspaceGuard } from './workspaceGuard.js';

const VERSION = '0.1.0';

let mcpServer: MarvisMcpServer | undefined;
let statusBar: vscode.StatusBarItem | undefined;
let currentToken = '';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = 'marvisVscode.showStatus';
  context.subscriptions.push(statusBar);
  updateStatusBar();

  currentToken = await getOrCreateToken(context);

  context.subscriptions.push(
    vscode.commands.registerCommand('marvisVscode.startServer', () => startServer(context)),
    vscode.commands.registerCommand('marvisVscode.stopServer', () => stopServer()),
    vscode.commands.registerCommand('marvisVscode.restartServer', async () => {
      await stopServer();
      await startServer(context);
    }),
    vscode.commands.registerCommand('marvisVscode.copyMcpConfig', () => copyMcpConfig()),
    vscode.commands.registerCommand('marvisVscode.copySelection', () => copySelection()),
    vscode.commands.registerCommand('marvisVscode.regenerateToken', () => resetToken(context)),
    vscode.commands.registerCommand('marvisVscode.showStatus', () => showStatus()),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (
        event.affectsConfiguration('marvisVscode.port') ||
        event.affectsConfiguration('marvisVscode.allowWrite') ||
        event.affectsConfiguration('marvisVscode.allowedCommands')
      ) {
        if (mcpServer) {
          const choice = await vscode.window.showInformationMessage(
            'Marvis 配置已修改，是否重启 MCP 服务使其生效？',
            '重启',
            '稍后',
          );
          if (choice === '重启') {
            await stopServer();
            await startServer(context);
          }
        }
      }
    }),
  );

  context.subscriptions.push({ dispose: () => void stopServer() });

  if (readSettings().autoStart) {
    try {
      await startServer(context, true);
    } catch (err) {
      void vscode.window.showWarningMessage(
        `Marvis MCP 服务启动失败：${(err as Error).message}（可执行 “Marvis: 启动 MCP 服务” 重试）`,
      );
    }
  } else {
    updateStatusBar();
  }
}

export async function deactivate(): Promise<void> {
  await stopServer();
}

async function startServer(context: vscode.ExtensionContext, silent = false): Promise<void> {
  if (mcpServer) {
    if (!silent) {
      const s = mcpServer.status;
      void vscode.window.showInformationMessage(`Marvis MCP 服务已在运行：${s.url}`);
    }
    return;
  }
  const settings = readSettings();
  const server = new MarvisMcpServer({
    port: settings.port,
    token: currentToken,
    allowWrite: settings.allowWrite,
    allowedCommands: settings.allowedCommands,
    version: VERSION,
  });
  const status = await server.start();
  mcpServer = server;
  updateStatusBar();

  context.subscriptions.push({ dispose: () => void server.stop() });

  if (!silent) {
    const choice = await vscode.window.showInformationMessage(
      `Marvis MCP 服务已启动：${status.url}`,
      '复制接入配置',
    );
    if (choice === '复制接入配置') {
      await copyMcpConfig();
    }
  }
}

async function stopServer(): Promise<void> {
  const server = mcpServer;
  mcpServer = undefined;
  if (server) {
    await server.stop();
  }
  updateStatusBar();
}

function updateStatusBar(): void {
  if (!statusBar) {
    return;
  }
  const status = mcpServer?.status;
  if (status?.running) {
    statusBar.text = `$(radio-tower) Marvis :${status.port}`;
    statusBar.tooltip = `Marvis MCP 服务运行中\n${status.url}\n点击查看状态`;
    statusBar.backgroundColor = undefined;
  } else {
    statusBar.text = '$(debug-disconnect) Marvis 未运行';
    statusBar.tooltip = 'Marvis MCP 服务未启动，点击查看状态';
    statusBar.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  }
  statusBar.command = 'marvisVscode.showStatus';
  statusBar.show();
}

async function copyMcpConfig(): Promise<void> {
  const status = mcpServer?.status;
  if (!status?.running || !status.url) {
    void vscode.window.showWarningMessage('Marvis MCP 服务尚未启动，请先执行 “Marvis: 启动 MCP 服务”。');
    return;
  }
  const config = {
    mcpServers: {
      vscode: {
        type: 'streamable_http',
        url: status.url,
        headers: {
          Authorization: `Bearer ${currentToken}`,
        },
      },
    },
  };
  await vscode.env.clipboard.writeText(JSON.stringify(config, null, 2));
  void vscode.window.showInformationMessage('已将 Marvis 接入配置复制到剪贴板，粘贴到 Marvis 的 MCP 配置中即可。');
}

async function copySelection(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showWarningMessage('当前没有活动的编辑器。');
    return;
  }
  const rel = WorkspaceGuard.relative(editor.document.uri);
  const sel = editor.selection;
  const body = sel.isEmpty ? editor.document.getText() : editor.document.getText(sel);
  const range = sel.isEmpty
    ? '整个文件'
    : `L${sel.start.line + 1}:C${sel.start.character + 1} - L${sel.end.line + 1}:C${sel.end.character + 1}`;
  const payload = `文件: ${rel}\n范围: ${range}\n\n\`\`\`${editor.document.languageId}\n${body}\n\`\`\``;
  await vscode.env.clipboard.writeText(payload);
  void vscode.window.showInformationMessage('已复制当前上下文到剪贴板。');
}

async function resetToken(context: vscode.ExtensionContext): Promise<void> {
  const confirm = await vscode.window.showWarningMessage(
    '重新生成令牌后，已接入的 Marvis 侧配置将失效，需要用新令牌重新配置。是否继续？',
    { modal: true },
    '继续',
  );
  if (confirm !== '继续') {
    return;
  }
  currentToken = await regenerateToken(context);
  if (mcpServer) {
    await stopServer();
    await startServer(context, true);
    void vscode.window.showInformationMessage('令牌已更新，服务已重启。请重新复制接入配置到 Marvis。');
  } else {
    void vscode.window.showInformationMessage('令牌已更新。');
  }
}

async function showStatus(): Promise<void> {
  const status = mcpServer?.status;
  const settings = readSettings();
  const lines = [
    `状态: ${status?.running ? '运行中' : '未运行'}`,
    `地址: ${status?.url ?? `http://127.0.0.1:${settings.port}/mcp`}`,
    `写入权限: ${settings.allowWrite ? '允许' : '只读'}`,
    `命令白名单: ${settings.allowedCommands.length} 条`,
    `工作区: ${(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath).join(', ') || '(未打开)'}`,
  ];
  const actions = status?.running
    ? ['复制接入配置', '重启服务', '停止服务']
    : ['启动服务', '复制接入配置'];
  const choice = await vscode.window.showInformationMessage(lines.join('\n'), { modal: true }, ...actions);
  if (choice === '复制接入配置') {
    await copyMcpConfig();
  } else if (choice === '重启服务') {
    await vscode.commands.executeCommand('marvisVscode.restartServer');
  } else if (choice === '停止服务') {
    await vscode.commands.executeCommand('marvisVscode.stopServer');
  } else if (choice === '启动服务') {
    await vscode.commands.executeCommand('marvisVscode.startServer');
  }
}
