# DSH Session Rescue · 右侧会话面板与一键修复测试报告

2026-12-18 · Windows x64 · DSH 0.3.0-rc.2 · Node 24.18.0

对应设计：[2026-12-18-rescue-side-panel-design.md](./2026-12-18-rescue-side-panel-design.md)。

## 1. 结论

右侧会话面板卡片、聊天报告隐藏和一键自动修复均已实现并通过自动测试与隔离 DSH Web UI 端到端验证。聊天流不再显示 `Session Rescue` 诊断报告卡片，侧栏不再要求填写四项参数。

## 2. 验证结果

| 检查 | 结果 | 证据 |
|---|---|---|
| 静态与自动回归 | 通过 | `node --check lib/client.js`、`lib/index.js`、`lib/backup.js` 通过；`npm test` 18 项通过，0 失败，0 跳过 |
| 隔离 Web UI E2E | 通过 | 5/5 项检查通过 |
| 自动修复备份离线还原 | 通过 | 对 E2E 生成的 sealed 备份执行 `restore.ps1`，返回 `RESTORED` |
| 本地 desktop profile 更新 | 通过 | 插件管理器更新成功；`cordis_inspect` 显示 `conversation.session.panel.section` 含 `session-rescue`（order 20，active） |
| 真实桌面鼠标点击 | 未验证 | 当前执行环境输入注入受限；同一客户端与宿主构建由隔离 Web UI E2E 覆盖 |

## 3. 隔离 Web UI E2E 检查

环境：同版本解包运行时、独立 DSH_HOME/profile、520821 token 合成会话、`mock/test` 模型、Chrome headless + CDP。

- E2E-1：右侧会话面板出现 `session-rescue` 分区且可见。
- E2E-2：诊断只显示摘要和“立即修复”按钮；聊天流没有 `Session Rescue` 报告卡片；侧栏没有参数输入框。
- E2E-3：关闭并重新打开会话面板后，诊断状态和“立即修复”按钮仍保留。
- E2E-4：只读模式点击“立即修复”被宿主拒绝（写入未开启），不创建备份。
- E2E-5：开启本地写入后点击“立即修复”，一次操作完成自动预检、备份和压缩；显示提交结果与备份码，备份状态 `sealed`，1 个压缩检查点，末条消息保留；侧栏无横向溢出。

## 4. 实现要点

- 聊天流的 `conversation.chat.commandview` 对 `/rescue` 返回空渲染，不再显示旧的诊断/预检卡片。
- 侧栏命令使用 `/rescue ui ...` 命名空间；宿主自动修复动作 `auto` 从宿主解析的当前对话路由、默认摘要路由及模型窗口推导参数，并在同一命令内完成备份和压缩。
- 自动修复备份快照包含启动命令的 `command/run`，离线还原脚本验证通过；还原后的会话重新打开未单独验证。
- 状态仍按 `sessionId` 保存在插件内存中；面板关闭/重开后状态不丢。
- 本地 desktop profile 已更新；旧副本和旧 tgz 备份保存在本地测试目录。
