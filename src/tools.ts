import * as vscode from 'vscode';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WorkspaceGuard } from './workspaceGuard.js';

export interface ToolRuntimeOptions {
  allowWrite: boolean;
  allowedCommands: string[];
}

function text(value: string) {
  return { content: [{ type: 'text' as const, text: value }] };
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text' as const, text: `ERROR: ${message}` }], isError: true };
}

export function registerMarvisTools(server: McpServer, options: ToolRuntimeOptions): void {
  server.registerTool(
    'vscode_get_editor_state',
    {
      title: '获取 VS Code 编辑器状态',
      description: '返回当前工作区、活动文件、光标位置、选区内容、已打开的编辑器列表以及最近一次的问题数量。',
      inputSchema: {
        includeSelectionText: z.boolean().optional().describe('是否返回选区原文，默认 true'),
      },
    },
    async ({ includeSelectionText }) => {
      try {
        const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
        const editors = vscode.window.visibleTextEditors.map((e) => ({
          file: WorkspaceGuard.relative(e.document.uri),
          language: e.document.languageId,
          dirty: e.document.isDirty,
        }));
        const active = vscode.window.activeTextEditor;
        const lines: string[] = [];
        lines.push(`工作区: ${folders.length ? folders.join(', ') : '(未打开)'}`);
        lines.push(`可见编辑器: ${editors.length}`);
        for (const e of editors) {
          lines.push(`  - ${e.file} [${e.language}]${e.dirty ? ' (未保存)' : ''}`);
        }
        if (active) {
          const doc = active.document;
          const sel = active.selection;
          lines.push(`活动文件: ${WorkspaceGuard.relative(doc.uri)} (${doc.languageId})`);
          lines.push(`光标: L${sel.active.line + 1}:C${sel.active.character + 1}`);
          if (!sel.isEmpty) {
            lines.push(`选区: L${sel.start.line + 1} - L${sel.end.line + 1}，共 ${doc.getText(sel).length} 字符`);
            if (includeSelectionText !== false) {
              lines.push('选区内容:');
              lines.push('```');
              lines.push(doc.getText(sel));
              lines.push('```');
            }
          } else {
            lines.push('选区: 空（仅光标）');
          }
        } else {
          lines.push('活动文件: (无)');
        }
        const diagCount = vscode.languages.getDiagnostics().reduce((sum, [, d]) => sum + d.length, 0);
        lines.push(`诊断总数: ${diagCount}`);
        return text(lines.join('\n'));
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_read_file',
    {
      title: '读取工作区文件',
      description: '读取当前工作区内的文本文件内容，可指定起止行（1 基）。路径必须位于工作区内。',
      inputSchema: {
        path: z.string().describe('相对工作区根目录的路径，或工作区内的绝对路径'),
        startLine: z.number().int().min(1).optional().describe('起始行，1 基'),
        endLine: z.number().int().min(1).optional().describe('结束行，1 基，含该行'),
      },
    },
    async ({ path: filePath, startLine, endLine }) => {
      try {
        const uri = WorkspaceGuard.resolveInside(filePath);
        const bytes = await vscode.workspace.fs.readFile(uri);
        const content = Buffer.from(bytes).toString('utf8');
        const allLines = content.split(/\r?\n/);
        const from = (startLine ?? 1) - 1;
        const to = Math.min(endLine ?? allLines.length, allLines.length);
        const slice = allLines.slice(from, to);
        const numbered = slice.map((line, idx) => `${from + idx + 1}| ${line}`).join('\n');
        return text(`文件: ${WorkspaceGuard.relative(uri)}（共 ${allLines.length} 行，返回 ${slice.length} 行）\n${numbered}`);
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_write_file',
    {
      title: '写入工作区文件',
      description: '在工作区内创建或覆盖文本文件。覆盖已有文件必须显式传入 overwrite=true。',
      inputSchema: {
        path: z.string().describe('相对工作区根目录的路径'),
        content: z.string().describe('要写入的完整文件内容'),
        overwrite: z.boolean().optional().describe('允许覆盖已存在文件，默认 false'),
      },
    },
    async ({ path: filePath, content, overwrite }) => {
      try {
        if (!options.allowWrite) {
          throw new Error('插件配置已关闭写入能力（marvisVscode.allowWrite=false）。');
        }
        const uri = WorkspaceGuard.resolveInside(filePath);
        let exists = true;
        try {
          await vscode.workspace.fs.stat(uri);
        } catch {
          exists = false;
        }
        if (exists && overwrite !== true) {
          throw new Error('目标文件已存在，如需覆盖请显式传入 overwrite=true。');
        }
        await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
        return text(`${exists ? '已覆盖' : '已创建'}: ${WorkspaceGuard.relative(uri)}（${content.length} 字符）`);
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_replace_selection',
    {
      title: '替换当前选区',
      description: '用给定文本替换活动编辑器中的当前选区；没有选区时在光标处插入。',
      inputSchema: {
        text: z.string().describe('替换后的新文本'),
      },
    },
    async ({ text: newText }) => {
      try {
        if (!options.allowWrite) {
          throw new Error('插件配置已关闭写入能力（marvisVscode.allowWrite=false）。');
        }
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          throw new Error('没有活动的文本编辑器。');
        }
        const edit = new vscode.WorkspaceEdit();
        edit.replace(editor.document.uri, editor.selection, newText);
        const ok = await vscode.workspace.applyEdit(edit);
        if (!ok) {
          throw new Error('编辑器拒绝了本次修改。');
        }
        return text(`已修改 ${WorkspaceGuard.relative(editor.document.uri)}`);
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_open_file',
    {
      title: '打开文件',
      description: '在工作区内打开文件，可定位到指定行列（1 基）。',
      inputSchema: {
        path: z.string().describe('相对工作区根目录的路径'),
        line: z.number().int().min(1).optional().describe('行号，1 基'),
        column: z.number().int().min(1).optional().describe('列号，1 基'),
      },
    },
    async ({ path: filePath, line, column }) => {
      try {
        const uri = WorkspaceGuard.resolveInside(filePath);
        const position = new vscode.Position((line ?? 1) - 1, (column ?? 1) - 1);
        await vscode.window.showTextDocument(uri, {
          preview: false,
          selection: new vscode.Range(position, position),
        });
        return text(`已打开 ${WorkspaceGuard.relative(uri)}，定位 L${line ?? 1}:C${column ?? 1}`);
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_search_files',
    {
      title: '按文件名搜索工作区',
      description: '按 glob 模式搜索工作区内的文件路径。',
      inputSchema: {
        glob: z.string().describe('glob 模式，例如 **/*.ts'),
        maxResults: z.number().int().min(1).max(500).optional().describe('最大返回条数，默认 80'),
      },
    },
    async ({ glob, maxResults }) => {
      try {
        WorkspaceGuard.requireWorkspace();
        const limit = maxResults ?? 80;
        const files = await vscode.workspace.findFiles(glob, '**/node_modules/**', limit);
        if (files.length === 0) {
          return text('未匹配到文件。');
        }
        return text(files.map((f) => WorkspaceGuard.relative(f)).join('\n'));
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_search_text',
    {
      title: '按内容搜索工作区',
      description: '在工作区文本中搜索关键字，返回命中位置。',
      inputSchema: {
        query: z.string().describe('搜索关键字（纯文本）'),
        include: z.string().optional().describe('限定文件 glob，例如 **/*.ts'),
        maxResults: z.number().int().min(1).max(200).optional().describe('最大命中文件数，默认 30'),
      },
    },
    async ({ query, include, maxResults }) => {
      try {
        WorkspaceGuard.requireWorkspace();
        const limit = maxResults ?? 30;
        const files = await vscode.workspace.findFiles(
          include ?? '**/*',
          '{**/node_modules/**,**/.git/**,**/dist/**,**/out/**,**/*.min.js}',
          3000,
        );
        const results: string[] = [];
        const needle = query.toLowerCase();
        for (const file of files) {
          if (results.length >= limit) {
            break;
          }
          let stat: vscode.FileStat;
          try {
            stat = await vscode.workspace.fs.stat(file);
          } catch {
            continue;
          }
          if (stat.size > 1024 * 1024) {
            continue;
          }
          let content: string;
          try {
            content = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('utf8');
          } catch {
            continue;
          }
          if (content.includes('\u0000')) {
            continue; // 跳过二进制文件
          }
          const matchedLines: string[] = [];
          const lines = content.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(needle)) {
              matchedLines.push(`${i + 1}: ${lines[i].trim().slice(0, 160)}`);
              if (matchedLines.length >= 5) break;
            }
          }
          if (matchedLines.length > 0) {
            results.push(`${WorkspaceGuard.relative(file)}\n${matchedLines.map((l) => `  ${l}`).join('\n')}`);
          }
        }
        if (results.length === 0) {
          return text('未找到匹配内容。');
        }
        return text(`共命中 ${results.length} 个文件（上限 ${limit}）：\n${results.join('\n')}`);
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_get_diagnostics',
    {
      title: '获取诊断信息',
      description: '获取工作区内的错误与警告列表，可按文件路径过滤。',
      inputSchema: {
        path: z.string().optional().describe('相对路径，留空表示全部'),
        severity: z.enum(['error', 'warning', 'all']).optional().describe('过滤级别，默认 all'),
        maxResults: z.number().int().min(1).max(200).optional().describe('最大条数，默认 50'),
      },
    },
    async ({ path: filePath, severity, maxResults }) => {
      try {
        const all = vscode.languages.getDiagnostics();
        const wantSeverity = severity ?? 'all';
        const lines: string[] = [];
        for (const [uri, diagnostics] of all) {
          const rel = WorkspaceGuard.relative(uri);
          if (filePath && !rel.startsWith(filePath.replace(/\\/g, '/').replace(/^\.\//, ''))) {
            continue;
          }
          for (const d of diagnostics) {
            const isError = d.severity === vscode.DiagnosticSeverity.Error;
            const isWarning = d.severity === vscode.DiagnosticSeverity.Warning;
            if (wantSeverity === 'error' && !isError) continue;
            if (wantSeverity === 'warning' && !isWarning) continue;
            if (!isError && !isWarning) continue;
            lines.push(
              `${rel}:${d.range.start.line + 1}:${d.range.start.character + 1} [${isError ? '错误' : '警告'}] ${d.message}`,
            );
            if (lines.length >= (maxResults ?? 50)) break;
          }
          if (lines.length >= (maxResults ?? 50)) break;
        }
        return text(lines.length ? lines.join('\n') : '没有匹配的诊断信息。');
      } catch (e) {
        return failure(e);
      }
    },
  );

  server.registerTool(
    'vscode_run_command',
    {
      title: '执行 VS Code 命令',
      description: '执行 VS Code 内置或扩展命令，仅允许白名单中的命令。',
      inputSchema: {
        command: z.string().describe('命令 ID，例如 workbench.action.files.save'),
      },
    },
    async ({ command }) => {
      try {
        if (!options.allowedCommands.includes(command)) {
          throw new Error(`命令不在白名单中：${command}。可在设置 marvisVscode.allowedCommands 中追加。`);
        }
        await vscode.commands.executeCommand(command);
        return text(`已执行命令: ${command}`);
      } catch (e) {
        return failure(e);
      }
    },
  );
}
