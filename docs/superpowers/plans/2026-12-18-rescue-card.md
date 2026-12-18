# Session Rescue 会话内交互卡片 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在当前会话输入框上方增加一个常驻的“会话急救”卡片，点击后调用现有 `/rescue` 完成诊断，并在容量类故障下展示修复预览和备份信息，用户确认一次后执行修复。

**Architecture:** 卡片注册在 `conversation.input.dock`，只负责展示状态和编排调用；所有诊断、预检、备份和压缩仍由宿主现有 `/rescue` 命令完成。客户端通过 `ctx.remote.commands.execute(sessionId, line, [])` 调用，卡片按 `sessionId` 用 key 隔离状态。

**Tech Stack:** DSH 0.3.0-rc.2 原生 Client ModuleLoader、React（由 `require('react')` 提供）、Node 24 `node:test`、现有 `/rescue` 宿主命令。

**Spec:** `../../2026-12-18-rescue-card-design.md`

## Global Constraints

- 目标环境固定为 Windows 桌面 DSH 0.3.0-rc.2；不修改宿主安装包。
- 不新增 npm 运行时依赖，不引入构建步骤，不改 `lib/index.js` 的修复逻辑。
- 卡片位置为 `conversation.input.dock`，注册 id 为 `session-rescue`。
- 宿主调用必须使用 `sessionId` 和 `ctx.remote.commands.execute(sessionId, line, [])`，不新增 Remote 服务或 HTTP 接口。
- 不自动诊断、不自动确认、不自动重试；修复参数中的两个窗口必须由用户填写。
- 不使用定时器或全局监听，不向 `document.body` 追加内容。
- 本目录未初始化 Git，不执行 `git commit`。
- 测试命令均在 `DSH Session Rescue/` 下执行；宿主集成测试需要将 `DSH_RUNTIME` 指向目标 DSH 运行时目录。

## Review Focus

1. 会话切换时仍有诊断或修复请求在飞行中：旧会话结果不能出现在新会话卡片里；用 `key: sessionId` 强制组件重挂载并在测试中核对。
2. 远端调用失败、`ok: false`、缺少 `value.result` 或抛异常：卡片显示固定错误文本，不白屏、不把内部异常直接展示给用户。
3. 预检成功但文本没有确认码，或确认阶段宿主拒绝：不能出现可用的确认按钮，旧确认码必须清空，且不能自动重试。
4. 窗口、保留轮数为空、为零、负数或非整数，或摘要路由不符合 `provider/model`：生成预览按钮保持禁用，点击也不能调用宿主。
5. 诊断结果不是容量类故障（鉴权、限流、超时、原因未确定）：仍展示诊断文本，但不出现修复参数和修复入口。

---

### Task 1: 卡片骨架与诊断流程

**Files:**
- Modify: `lib/client.js`
- Modify: `test/client.test.js`

**Interfaces:**
- Consumes: `ctx.slots.inject(name, fn)`、`ctx.slots.register(target, component)`、`ctx.remote.commands.execute(sessionId, line, attachments)`。
- Produces:
  - `DockCard({ sessionId, run })`，`run(sessionId, line)` 返回宿主原始远端结果 `{ ok, value, error }`。
  - `DockCardEntry({ sessionId })`，返回 `h(DockCard, { key: sessionId, sessionId, run })`。
  - Client `apply(ctx)` 在 `conversation.input.dock` 注册 `{ name, id: 'session-rescue', order: 30 }`。
  - `test/client.test.js` 中的测试辅助：`loadClient(execute)` 返回 `{ registrations, mountDock }`，`mountDock(sessionId)` 返回卡片实例与查找按钮/文本的辅助函数。

- [ ] **Step 1: 替换测试夹具并添加诊断测试**

把 `test/client.test.js` 改为收集全部注册项，并用最小 React 替身驱动 `useState` 重渲染；保留现有 `commandview` 纯文本断言，新增以下测试：

- `registers rescue commandview and the session dock card`
  - 断言 `conversation.chat.commandview` / `rescue` 仍存在。
  - 断言 `conversation.input.dock` / `id === 'session-rescue'` 存在。
  - 断言初始渲染不调用 `execute`，并显示 `会话急救`、`诊断`。
- `diagnoses the current session and exposes repair only for capacity failures`
  - 诊断文本以 `最近故障  上下文超限` 为结果时，点击“诊断”后断言调用为 `['s1', '/rescue', []]`，展示诊断文本，出现“生成修复预览”按钮，摘要路由输入框预填 `mock/small`，保留轮数为 `1`，两个窗口为空。
  - 同一测试再用 `最近故障  鉴权或权限` 的结果断言没有“生成修复预览”。
- `shows a fixed error when the command transport fails`
  - `execute` 返回 `{ ok: false, error: { code: 'x', message: 'internal detail' } }` 时，断言显示固定错误文案，不包含 `internal detail`，且不自动再次调用。

测试替身中最少需要：

```js
function loadClient(execute) {
  const registrations = new Map()
  let mod
  const react = {
    createElement: (tag, props, ...children) => ({ tag, props: props ?? {}, children }),
    useState: init => {
      // 每个实例维护 hooks 数组；setter 更新对应槽后重新调用组件
      // active 实例在调用组件前设置，结束后恢复
    },
  }
  const window = { __ModuleLoader__: { load(entry) { mod = entry.factory(() => react) } } }
  runInNewContext(readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8'), { window })
  mod.apply({
    slots: {
      inject: (key, cb) => cb(),
      register: (target, component) => registrations.set(target.name + (target.key ?? target.id ?? ''), { target, component }),
    },
    remote: { commands: { execute } },
  })
  return { registrations }
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/client.test.js`
Expected: FAIL，提示找不到 `conversation.input.dock` 注册项或卡片组件。

- [ ] **Step 3: 实现卡片组件、诊断调用与插槽注册**

在 `lib/client.js` 内：

- 保留现有 `Card` 指令卡片组件和 `conversation.chat.commandview` 注册。
- 增加仅用于解析和展示的辅助函数：
  - `diagnosisOf(text)`：用 `/^最近故障\s+(.+)$/m` 读取分类；容量类只认 `上下文超限`、`切换模型时压缩失败`；用 `/默认摘要推断\s+([\w.-]+\/[\w./:-]+)/` 读取可确认的默认摘要路由；返回 `{ capacity, route }`。
  - `paramsValid(values)`：四项依次校验正整数、正整数、`^[\w.-]+\/[\w./:-]+$`、正整数。
  - `previewOf(text)`：返回 `/\/rescue confirm ([a-f0-9]{16})/` 匹配到的确认码，否则空字符串。
  - `normalizeResult(raw)`：把远端结果归一化为 `{ kind: 'success' | 'error', text }`；`raw.ok !== true` 或异常时返回固定错误文案 `调用宿主失败，请稍后重试`，`raw.ok === true` 但没有 `raw.value.result` 时返回 `宿主未返回有效结果`。
- 新组件 `DockCard({ sessionId, run })` 使用单个 `useState` 保存：

```js
{
  open: false,
  phase: 'idle', // idle | diagnosing | diagnosis | planning | preview | running | done | failed
  text: '',
  canRepair: false,
  params: ['', '', '', '1'],
  code: '',
  note: '',
  cancelBusy: false,
}
```

- 初始仅渲染收起态标题、说明和“诊断”按钮。
- 点击“诊断”时设置 `open: true` 和 `diagnosing`，调用 `run(sessionId, '/rescue')`；成功时展示宿主原文，按 `diagnosisOf` 设置 `canRepair` 并用 `['','',route,'1']` 重置参数；失败时进入 `failed` 并展示归一化错误文本。
- 新增 `DockCardEntry({ sessionId })` 作为插槽组件，内部用 `h(DockCard, { key: sessionId, sessionId, run })`，其中 `run` 在 `apply` 中绑定为 `(sid, line) => ctx.remote.commands.execute(sid, line, [])`。
- 在 `apply` 中保留 `conversation.chat.commandview` 注册，并新增 `ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name: 'conversation.input.dock', id: 'session-rescue', order: 30 }, DockCardEntry))`。
- 组件样式复用现有 `box` / `line` / `control` 风格；错误状态文本用 `aria-live` 或可见元素展示；用户文本使用 React 文本节点，不使用 `dangerouslySetInnerHTML`。

- [ ] **Step 4: 运行客户端测试**

Run: `node --test test/client.test.js`
Expected: PASS。

- [ ] **Step 5: 运行完整测试**

Run: `DSH_RUNTIME="<DSH 运行时目录>" npm test`
Expected: 所有测试通过；没有因客户端改动导致宿主集成测试跳过或失败。

---

### Task 2: 修复参数、预览、确认与取消

**Files:**
- Modify: `lib/client.js`
- Modify: `test/client.test.js`

**Interfaces:**
- Consumes: Task 1 的 `DockCard`、`DockCardEntry`、`run(sessionId, line)`、`paramsValid`、`previewOf`、`normalizeResult`。
- Produces:
  - `params` 输入控件，标签依次为 `对话窗口`、`摘要窗口`、`供应商/摘要模型`、`保留轮数`。
  - 修复相关按钮：`生成修复预览`、`确认修复`、`取消`、`请求取消`、`重新诊断`。
  - 宿主命令格式：`/rescue plan <chat> <summary> <route> <keep>`、`/rescue confirm <code>`、`/rescue cancel`。

- [ ] **Step 1: 添加修复流程测试**

在 `test/client.test.js` 增加：

- `requires valid repair parameters before requesting a preview`
  - 容量诊断后“生成修复预览”按钮为禁用状态；执行 `onChange` 依次填入 `262144`、`32768`、`mock/small`、`1` 后按钮启用。
  - 将路由改为 `broken` 后按钮重新禁用；点击也不能追加调用。
  - 恢复合法值并点击后，断言最近一次调用为 `['s1', '/rescue plan 262144 32768 mock/small 1', []]`。
- `shows preview, backup information, and confirms only with a code`
  - 预检结果为成功且包含 `将备份到 ...` 和 `/rescue confirm <16位>` 时，卡片展示预览文本和“确认修复”。
  - 点击“确认修复”后断言调用 `/rescue confirm <code>`；成功结果显示确认文本且不再出现“确认修复”。
- `does not offer confirmation when preview has no code and clears code on failure`
  - 预检成功但文本不含确认码时，不显示可用的“确认修复”，并提示重新诊断。
  - 确认调用返回 `{ kind: 'error', text: '未确认成功...' }` 时，显示该文本，清除确认码，且不再显示“确认修复”；调用次数只增加一次。
- `cancels preview or running repair through the rescue command`
  - 预览态点击“取消”会调用 `['s1', '/rescue cancel', []]` 并清除预览确认码。
  - 确认请求尚未完成时显示“请求取消”按钮；点击它调用 `/rescue cancel`，确认请求最终完成后显示结果。
- `keys the dock card by session id so a switch drops old state`
  - 以 `sessionId: 'a'` 调用插槽组件，返回元素的 `key` 为 `'a'`；以 `'b'` 调用时 `key` 为 `'b'`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/client.test.js`
Expected: 新增修复相关用例失败，因为按钮和流程尚未实现。

- [ ] **Step 3: 实现参数区、预览、确认和取消**

在 `lib/client.js` 补充：

- 在 `diagnosis` 且 `canRepair` 时展示四个输入控件；输入值去掉首尾空白后更新 `params`；显示“生成修复预览”按钮，`disabled={!paramsValid(params) || phase === 'planning'}`。
- `preview()`：仅在 `paramsValid` 为真时执行；设置 `phase: 'planning'`，调用 `run(sessionId, '/rescue plan ' + params.join(' '))`；成功且有确认码时进入 `preview`，原文作为 `text`、确认码放入 `code`；成功但无确认码时进入 `failed`，text 为 `未取得确认码，请重新诊断`；失败时回到 `diagnosis`，在 `note` 展示宿主错误并保留参数。
- `confirm()`：仅在 `phase === 'preview'` 且 `code` 非空时执行；设置 `phase: 'running'`、`cancelBusy: false`，调用 `run(sessionId, '/rescue confirm ' + code)`；成功时进入 `done`，把结果文本放入 `text` 并清空 `code`；失败时进入 `failed`，展示宿主错误并清空 `code`，不重试。
- `cancelPreview()`：调用 `/rescue cancel`，无论结果都清空 `code`，回到 `diagnosis`，把取消请求文本放入 `note`。
- `requestCancel()`：仅在 `running` 时执行，置 `cancelBusy: true`，调用 `/rescue cancel`；返回后若仍为 `running` 则写 `note` 并恢复按钮可用；若已完成则只取消忙碌标记。
- `retryDiagnosis()`：进入 `diagnosing` 并重新执行诊断，沿用“生成参数”逻辑。
- 在 `preview` 显示宿主预览原文和提示“确认时将复核备份和会话版本；预检后不要插入其他消息。”；在 `running` 显示“修复中…”和“请求取消”；在 `done` / `failed` 显示结果文本，失败时显示“重新诊断”。
- `DockCardEntry` 必须继续返回带 `key: sessionId` 的 `DockCard` 元素。

- [ ] **Step 4: 运行客户端测试**

Run: `node --test test/client.test.js`
Expected: PASS。

- [ ] **Step 5: 运行完整测试**

Run: `DSH_RUNTIME="<DSH 运行时目录>" npm test`
Expected: 全部通过。

---

### Task 3: 注入声明、文档与最终验证

**Files:**
- Modify: `package.json`
- Modify: `README.md`
- Modify: `docs/verification.md`
- Modify: `lib/client.js`（仅补充客户端依赖声明，如实际加载需要）

**Interfaces:**
- Consumes: Task 1/2 的 `ctx.remote` 使用方式和全部测试。
- Produces: 可加载的客户端注入声明、README 使用说明、实际验证记录。

- [ ] **Step 1: 补齐客户端远端注入声明**

将 `lib/client.js` 插件对象的 `inject` 从 `['slots']` 调整为 `['slots', 'remote']`。若实际 DSH 客户端加载要求显式包顺序，在 `package.json` 的 `dsh.client.inject` 数组加入 `@deepseek-ai/dsh-api-remotes`；若宿主不需要则不加，并以加载结果为准。

- [ ] **Step 2: 更新使用文档**

在 `README.md` 的“安装与诊断”后补充“会话内卡片”小节，说明：

- 会话输入框上方出现“会话急救”卡片；点击“诊断”查看当前会话状态；
- 容量类故障下填写四项参数，生成修复预览，核对备份位置和确认码后点击“确认修复”；
- 只读模式、权限或会话条件不满足时由宿主拒绝并显示原因；
- 卡片操作仍会在聊天流追加指令记录；首版不显示分段进度条。

在 `docs/verification.md` 追加本次验证记录：实际运行的测试命令、通过数量、手工/桌面端验证结果与未验证边界。

- [ ] **Step 3: 运行最终测试与打包检查**

Run: `DSH_RUNTIME="<DSH 运行时目录>" npm test`
Expected: 所有测试通过，0 跳过（宿主依赖环境可用时）。

Run: `node --check lib/client.js`
Expected: 退出码 0。

- [ ] **Step 4: 检查文档与上下文**

Run: `python .context/context_tool.py check`（在工作区根目录）
Expected: `[ok] 上下文结构有效`。
