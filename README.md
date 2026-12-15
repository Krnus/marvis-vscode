---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: d22b4afc3da98387834fe63986158a76_577346e1f88911f181d1525400cd780f
    ReservedCode1: Y3qJx6imi5sTVhN7mdBAS2opy+YvTdG2bL6MYO8QmW6hF0WfYBjZQ+Fal37xJqeMgGRjkiGhlhSb3e3xBQV4zRPx8TnRDScEfO/R14PmB5K7JMxu8Xb/h54pC2q0tK9HpnBGxxtArKoTpdhkwy6oCe5ZKesrdlo30xZPGnZCWUT6+BKCBOfdX1XzmrA=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: d22b4afc3da98387834fe63986158a76_577346e1f88911f181d1525400cd780f
    ReservedCode2: Y3qJx6imi5sTVhN7mdBAS2opy+YvTdG2bL6MYO8QmW6hF0WfYBjZQ+Fal37xJqeMgGRjkiGhlhSb3e3xBQV4zRPx8TnRDScEfO/R14PmB5K7JMxu8Xb/h54pC2q0tK9HpnBGxxtArKoTpdhkwy6oCe5ZKesrdlo30xZPGnZCWUT6+BKCBOfdX1XzmrA=
---

# Marvis for VS Code

把 VS Code 接入 Marvis 的本地扩展。插件在编辑器进程内启动一个 **MCP（Model Context Protocol）服务**，只监听 `127.0.0.1`，用 Bearer 令牌鉴权；Marvis 侧以 `streamable_http` 方式接入后，就能读取你的编辑器状态、搜索与读写工作区文件、获取诊断、触发白名单命令。

> 说明：Marvis 官方目前没有 VS Code 插件（Microsoft Marketplace / Open VSX 均无对应条目），本扩展为自建桥接方案，不依赖 Marvis 内部未公开接口。

## 功能

| 能力 | 说明 |
| --- | --- |
| 服务自动启动 | VS Code 启动后自动开启 MCP 服务（可关闭） |
| 状态栏指示 | 右下角显示 `Marvis :39100`，点击查看状态与快捷操作 |
| 一键复制接入配置 | 生成 Marvis 侧 MCP 配置 JSON，直接粘贴即可 |
| 令牌管理 | 随机 48 位令牌存于 VS Code SecretStorage，可随时重置 |
| 复制选区上下文 | 把当前文件/选区（含路径与行号）发到剪贴板 |

## MCP 工具（9 个）

| 工具 | 用途 | 风险 |
| --- | --- | --- |
| `vscode_get_editor_state` | 工作区、活动文件、光标、选区、可见编辑器、诊断计数 | 只读 |
| `vscode_read_file` | 读取工作区文本文件（可指定行范围） | 只读 |
| `vscode_search_files` | 按 glob 搜索文件名 | 只读 |
| `vscode_search_text` | 按内容搜索工作区代码 | 只读 |
| `vscode_get_diagnostics` | 读取错误/警告列表 | 只读 |
| `vscode_open_file` | 打开文件并定位行列 | 低 |
| `vscode_write_file` | 写入文件，覆盖需显式 `overwrite=true` | 中 |
| `vscode_replace_selection` | 替换选区 / 光标处插入 | 中 |
| `vscode_run_command` | 执行白名单内的 VS Code 命令 | 中 |

## 安全边界

- 服务只绑定 `127.0.0.1`，所有请求必须携带 `Authorization: Bearer <token>`，令牌随机生成并存入 VS Code SecretStorage，不落明文配置。
- 文件操作限定在当前工作区内，拒绝 `../` 逃逸、绝对路径越界，并屏蔽 `.git`、`.ssh`、`.gnupg`、`node_modules`、`.aws`、`.kube` 目录及 `.env`、`id_rsa` 等敏感文件。
- `vscode_write_file` 覆盖已有文件必须显式传入 `overwrite=true`，避免误覆盖。
- `vscode_run_command` 仅允许设置项 `marvisVscode.allowedCommands` 中的命令。
- 设置项 `marvisVscode.allowWrite=false` 可一键切换为只读模式。

## 安装

### 方式一：安装已打包的 vsix

```powershell
code --install-extension marvis-vscode-0.1.0.vsix --force
```

### 方式二：本地开发调试

```powershell
cd marvis-vscode
npm install
npm run build
code --extensionDevelopmentPath="%CD%"
```

## 接入 Marvis

1. 安装后打开 VS Code，右下角出现 `Marvis :39100` 表示服务已启动（若未启动，执行命令面板 `Marvis: 启动 MCP 服务`）。
2. 命令面板执行 **`Marvis: 复制接入配置`**，剪贴板会得到：

```json
{
  "mcpServers": {
    "vscode": {
      "type": "streamable_http",
      "url": "http://127.0.0.1:39100/mcp",
      "headers": {
        "Authorization": "Bearer <你的令牌>"
      }
    }
  }
}
```

3. 把该片段粘贴到 Marvis 的 MCP 配置中并保存，服务名建议保留 `vscode`。
4. 回到 Marvis 验证：工具数应为 9，状态 `authenticated`。

## 配置项

| 设置 | 默认 | 说明 |
| --- | --- | --- |
| `marvisVscode.autoStart` | `true` | 启动时自动开启 MCP 服务 |
| `marvisVscode.port` | `39100` | 监听端口（仅本机回环） |
| `marvisVscode.allowWrite` | `true` | 是否允许写入/修改工作区文件 |
| `marvisVscode.allowedCommands` | 7 条 | 可执行命令白名单 |

修改端口或权限后会提示重启服务。

## 命令

| 命令 | 说明 |
| --- | --- |
| `Marvis: 启动 MCP 服务` | 启动本地服务 |
| `Marvis: 停止 MCP 服务` | 停止本地服务 |
| `Marvis: 重启 MCP 服务` | 重启（改配置后使用） |
| `Marvis: 复制接入配置` | 复制 Marvis 侧配置 JSON |
| `Marvis: 复制当前选区上下文` | 复制文件/选区内容 |
| `Marvis: 重新生成访问令牌` | 重置令牌（需重新配置 Marvis） |
| `Marvis: 查看服务状态` | 弹窗查看状态与快捷操作 |

## 故障排查

- **端口被占用**：修改 `marvisVscode.port` 后重启服务。
- **Marvis 侧提示 401**：令牌已重置或过期，重新执行「复制接入配置」并更新 Marvis 配置。
- **工具列表为空**：确认 URL 为 `http://127.0.0.1:<端口>/mcp`，且类型为 `streamable_http`。
- **写入被拒绝**：检查 `marvisVscode.allowWrite` 与目标路径是否位于工作区内。

## 许可

MIT
*（内容由AI生成，仅供参考）*
