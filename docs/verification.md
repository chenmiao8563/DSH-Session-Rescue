# 0.1.0-preview.1 验证记录

2026-12-18 · Windows · DSH 0.3.0-rc.2 · Node 24.18.0

## 已验证

- 设置 DSH_RUNTIME 后运行 `npm test`，10 项通过，0 项跳过。包含真实 DSH 命令注册、会话投影、压缩引擎、计量、Zstandard JSONL v4 写入、宿主只读解码、PowerShell 内核锁冲突、离线还原后字节比对和同 ID 重开。组件测试的模型和维护任务调度为模拟实现。
- 覆盖异常路径包括失配的消息边界、编码后超预算、摘要中断、取消、第二段失败、重复确认、清单篡改、快照损坏和计划后新增消息。前端测试用最小加载器验证卡片注册和纯文本渲染。
- 运行 `npm pack --ignore-scripts --pack-destination dist` 后在独立目录解包并核对 SHA-256，8 个文件与源文件一致。设置 DSH_RUNTIME、DSH_PRIMARY_RUNTIME、RESCUE_PACKAGE 后运行 `node test/desktop.mjs`，从解包内容装配 DSH 桌面 profile 和 standard 预设。
- 第一个进程建立 52 条合成消息，宿主估算 520617 token。两条路由均声明 262144。模拟模型接收三次请求，宿主记录一次摘要检查点。第二个进程加载同一会话 ID，验证末条消息，完成两轮模拟对话并按已完成轮次分叉。再注入模型故障，未生成新摘要，持久事件未包含测试错误原文。

## 适用范围

模拟模型只返回固定短文本，压缩后估算的 126 token 仅反映测试构造，不代表真实压缩率、记忆能力或问答质量。未实测目标网关、真实历史、Electron 交互、插件市场安装、无网络依赖解析、真实模型语义和账单对账、断电时的原子性或各种磁盘异常。尚未对自定义预设或其他宿主版本做兼容性保证。

## 与设计稿的差异

- 使用无需构建的 JavaScript ESM 与 DSH 指令卡片。预检由命令触发，宿主会追加命令审计记录。保留区按 user 角色分组，最后一条保持节点，其余受支持的文本原样引用。没有逐消息固定、工具结果自动裁剪及附件恢复。
- 单段和分段使用同一条手动事务路径，在请求局部适配宿主版本的摘要依赖，不更改默认后端。分段结果串联合并，超限则停止。最多 16 次串行请求，不自动递归或重试。
- 备份后出现新事件优先拒绝覆盖。未实现保全新对话后自动合并、SQLite 回滚、自动崩溃续跑、批量管理和可视化实时进度。可查看本地 state.json 和宿主压缩记录。
- 预览版未对外发布。没有将宿主二进制、真实会话、凭据或本地模型地址放入分发包。

## 2026-12-18 · 会话内交互卡片

- 在 `DSH Session Rescue` 目录执行 `node --check lib/client.js`，通过；`package.json` JSON 解析通过。
- 执行 `TEMP=<临时目录> TMP=<临时目录> DSH_RUNTIME=<DSH 运行时目录> npm test`：22 项通过，0 失败，0 跳过。本机默认用户 Temp 下 `mkdtemp` 返回 EPERM，改用工作区临时目录后宿主集成测试可运行。
- 客户端 13 项测试覆盖：指令卡片保留；`conversation.input.dock` 注册；声明 `slots`、`remote`、`remote.commands` 服务注入；诊断调用当前 `sessionId` 和 `/rescue`；仅容量类故障显示修复入口（覆盖鉴权、限流、超时、原因未确定）；远端失败/畸形结果固定错误文案；四项参数校验（含空值、0、负数、小数）；预览展示备份位置和确认码；预检失败保留参数并显示宿主错误；确认成功；无确认码拒绝确认；确认失败清空确认码；预览取消与执行中请求取消；会话切换按 `sessionId` 重挂载。
- 最终评审发现客户端缺少 `remote.commands` 嵌套服务注入，会在真实 Cordis 客户端拦截 `ctx.remote.commands.execute`；已补入 `inject` 并增加回归测试。
- 宿主测试覆盖原有备份、确认、压缩、重开和离线还原，未回退。
- 未验证：真实 DSH 桌面端加载新客户端、卡片视觉效果与点击交互、真实网关/模型行为。当前已安装的 desktop profile 副本未更新，未重新打包发布。

## 2026-12-18 · 右侧会话面板卡片

- 卡片从 `conversation.input.dock` 迁移到 `conversation.session.panel.section`（`id: session-rescue`，order 20，label 会话急救）；客户端指令卡默认折叠。状态改为插件内按 `sessionId` 保存，面板关闭/重开后保留待确认状态。
- `node --check lib/client.js` 通过；完整 `npm test` 25 项通过，0 失败，0 跳过。
- 隔离 DSH Web UI E2E 8/8 通过：侧栏分区可见、容量诊断、参数校验、只读拒绝、预览与备份、面板关闭/重开状态保留、取消、确认修复与 sealed 备份；额外检查侧栏内容无横向溢出。详见[侧栏卡片测试报告](./2026-12-18-rescue-side-panel-test-report.md)。
- 本地 desktop profile 已用新构建更新：插件管理器 remove/install 成功；`cordis_inspect` 确认 `conversation.session.panel.section` 出现 active 的 `session-rescue`（order 20），`conversation.input.dock` 不再包含它。
- 未验证：真实桌面窗口鼠标点击（执行环境无法注入桌面输入）；真实网关/模型语义与计费未测。远端仓库未推送本次改动。

## 2026-12-18 · 侧栏一键自动修复

- 聊天流不再渲染 `/rescue` 指令报告卡片；侧栏移除四项参数、预览和二次确认，改为容量故障时只显示“立即修复”按钮。
- 自动修复由宿主 `/rescue ui auto` 单命令完成：从宿主解析的当前/摘要路由与模型窗口推导参数，在命令内保存备份后原地压缩，命令完成后校验并封存备份。
- `node --check lib/client.js lib/index.js lib/backup.js` 通过；`npm test` 18 项通过，0 失败，0 跳过。
- 隔离 DSH Web UI E2E 5/5 通过：侧栏卡片可见、诊断后只有“立即修复”且聊天无报告卡/侧栏无输入框、面板关闭重开保留状态、只读拒绝且不建备份、一键修复完成并封存备份。
- 自动修复产生的 sealed 备份已用 `restore.ps1` 还原成功；还原后重新打开会话未单独验证。
- 本地 desktop profile 已更新到新构建并确认 `conversation.session.panel.section` 的 `session-rescue` active。真实桌面鼠标点击与真实网关仍未验证。
