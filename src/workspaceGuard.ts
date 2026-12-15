import * as path from 'node:path';
import * as vscode from 'vscode';

const SENSITIVE_SEGMENTS = new Set([
  '.git',
  '.ssh',
  '.gnupg',
  'node_modules',
  '.aws',
  '.kube',
]);

const SENSITIVE_FILES = new Set([
  '.env',
  '.env.local',
  '.npmrc',
  '.pypirc',
  'id_rsa',
  'id_ed25519',
]);

export class WorkspaceGuard {
  static roots(): vscode.Uri[] {
    return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri);
  }

  static requireWorkspace(): vscode.Uri[] {
    const roots = WorkspaceGuard.roots();
    if (roots.length === 0) {
      throw new Error('当前 VS Code 窗口没有打开任何工作区文件夹，无法执行该操作。');
    }
    return roots;
  }

  static resolveInside(target: string): vscode.Uri {
    const roots = WorkspaceGuard.requireWorkspace();
    const normalized = target.replace(/\\/g, '/');
    if (normalized.includes('..')) {
      throw new Error('路径中不允许出现 .. 跳转。');
    }
    const base = roots[0];
    const absolute = path.isAbsolute(target)
      ? path.normalize(target)
      : path.normalize(path.join(base.fsPath, target));

    const inside = roots.some((root) => {
      const rootPath = path.normalize(root.fsPath);
      const relative = path.relative(rootPath, absolute);
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    });
    if (!inside) {
      throw new Error(`路径不在当前工作区内，已拒绝：${absolute}`);
    }

    const segments = absolute.split(/[\\/]/).map((s) => s.toLowerCase());
    for (const segment of segments) {
      if (SENSITIVE_SEGMENTS.has(segment)) {
        throw new Error(`路径包含受保护目录（${segment}），已拒绝访问。`);
      }
    }
    const fileName = path.basename(absolute).toLowerCase();
    if (SENSITIVE_FILES.has(fileName)) {
      throw new Error(`该文件被视为敏感配置文件（${fileName}），已拒绝访问。`);
    }

    return vscode.Uri.file(absolute);
  }

  static relative(uri: vscode.Uri): string {
    const roots = WorkspaceGuard.roots();
    for (const root of roots) {
      const rel = path.relative(root.fsPath, uri.fsPath);
      if (rel && !rel.startsWith('..')) {
        return rel.replace(/\\/g, '/');
      }
    }
    return uri.fsPath.replace(/\\/g, '/');
  }
}
