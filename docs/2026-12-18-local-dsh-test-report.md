# DSH Session Rescue · 本地 DSH 测试报告

2026-12-18 · Windows x64 · DSH 0.3.0-rc.2 · Node 24.18.0

> 本报告记录旧版输入框上方卡片的测试；后续已迁移到右侧会话面板并改为一键自动修复，见[侧栏卡片测试报告](./2026-12-18-rescue-side-panel-test-report.md)。

对应测试方案：[2026-12-18-local-dsh-test-plan.md](./2026-12-18-local-dsh-test-plan.md)。

## 1. 结论

自动回归、插件打包与本地 desktop profile 更新、客户端插槽加载、隔离 DSH Web UI 的完整卡片流程均通过。真实桌面界面的鼠标点击自动化受当前执行环境输入限制阻塞（`SetCursorPos` 失败），因此桌面端的实际点击流程未在本轮自动验证；同一客户端构建已在同版本 DSH 的隔离 Web 界面中通过端到端验证。

## 2. 环境与安装更新

- 本地桌面 profile：本机 DSH desktop profile
- 备份：本地测试目录中的已安装副本和旧 tgz 备份
- 在源码目录重新打包 `chenmiao8563-dsh-session-rescue-0.1.0-preview.1.tgz`（8 个文件，含新的 `lib/client.js`）。
- 直接覆盖 profile 文件因沙箱 ACL 限制被拒；通过插件管理器执行 `remove_bundle` → `install_bundle` 更新已安装副本，结果为 `application: applied`。
- 更新后 `cordis_inspect` 的 `conversation.input.dock` 占用项包含：
  - `id: session-rescue`，`order: 30`，`active: true`
  - 同时保留原有 `todo`、`goal`、`queue` 占用项
- 已安装的 `package.json` 更新为包含 `@deepseek-ai/dsh-api-remotes`、`@deepseek-ai/dsh-client-ui-conversation` 的客户端注入声明；`lib/client.js` 已包含 `conversation.input.dock` 与 `remote.commands`。

## 3. 结果汇总

| 用例 | 结果 | 证据 |
|---|---|---|
| T1 静态与自动回归 | 通过 | `node --check lib/client.js` 退出码 0；`npm test` 22 项通过，0 失败，0 跳过 |
| T2 打包与本地 profile 更新 | 通过 | tgz 重新生成，插件管理器安装更新成功；`plugin_manager` 与 `cordis_inspect` 确认插件 active、客户端插槽占用项存在 |
| T3 本地桌面界面冒烟 | 部分通过 / 阻塞 | 客户端插槽已确认在运行中的桌面页面激活；沙箱进程无法移动/注入桌面鼠标输入，未完成桌面截图点击验证 |
| T4 隔离 Web UI 容量流程 | 通过 | 9/9 项 E2E 检查通过，详见下表 |
| T4 会话隔离 | 通过 | 空白会话诊断不出现修复入口；切回容量会话后卡片重置，不串写状态 |

## 4. 隔离 Web UI E2E 结果

环境：临时 `DSH_HOME` 和 profile，同版本解包运行时，临时工作区，合成历史 520821 tokens，模拟模型 `mock/test`，Chrome headless + CDP。测试开始时未设置 `DSH_RESCUE_LOCAL`，在“只读拒绝”用例之后才在宿主进程内开启。

| 编号 | 检查 | 结果 |
|---|---|---|
| E2E-1 | 隔离 DSH Web UI 出现“会话急救”卡片 | 通过 |
| E2E-2 | 容量故障诊断显示上下文超限，窗口输入为空，未出现确认按钮 | 通过 |
| E2E-3 | 非法路由和窗口 0 使“生成修复预览”禁用，合法值恢复可用 | 通过 |
| E2E-4 | 只读模式生成预览被宿主拒绝，提示“写入未开启”，不创建备份目录 | 通过 |
| E2E-5 | 开启本地写入后预览显示备份路径和 16 位确认码，备份状态变为 `ready` | 通过 |
| E2E-6 | 点击“取消”清除确认状态并恢复生成预览入口 | 通过 |
| E2E-7 | 重新生成并点击“确认修复”：显示提交结果，摘要 3 次模拟调用，1 个 `compaction/summary`，备份状态 `sealed`，末条消息 `last` 保留 | 通过 |
| E2E-8 | 空白会话诊断显示“未发现可识别的失败记录”，不出现修复参数和修复按钮 | 通过 |
| E2E-9 | 切换会话后卡片状态重置，不把容量会话的状态带到其他会话 | 通过 |

关键截图和结构化结果保存在本地测试目录，不随源包发布。

## 5. 发现与边界

- 卡片操作仍会在聊天流留下 `/rescue` 指令卡片；页面同时显示旧指令卡片和新 dock 卡片，符合首版取舍。
- 合成会话必须写入合法的 `turn/start` → `turn/end` 序列；早期用孤立 `turn/end` 构造故障时，持久化解码拒绝该日志，导致备份校验失败，修正测试夹具后通过。这是测试夹具问题，不是插件缺陷。
- 只读模式拒绝后窗口参数保留，用户可以修改后重试。
- 未验证：真实桌面窗口中的鼠标点击、真实供应商网关/上下文超限、真实模型摘要语义、计费与行内环境。
- 本地 desktop profile 已使用新构建更新，运行中的客户端页面已确认 `session-rescue` 插槽占用项 active；桌面端没有进行手工鼠标点击。远端仓库本次未推送测试方案、测试报告及本地测试脚本。
