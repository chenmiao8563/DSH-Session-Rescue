# DSH Session Rescue

Windows 桌面版 DeepSeek Harness 0.3.0-rc.2 的会话急救插件，版本 0.1.0-preview.1。用 `/rescue` 在原会话中诊断长上下文故障。确认后，插件将早期历史分批交给指定模型生成摘要，使用宿主手动压缩事务提交一个检查点。原会话 ID 不变。

**预览版请先在隔离副本试用。** 默认只诊断。开启写入前请完整备份个人数据，确认使用本地独占实例，没有远程访问或共享会话。自动备份只覆盖单个兼容会话文件，不包含工作区文件、外部工具状态、密钥配置或独立附件。摘要有损，真实模型的事实保留能力需要自行验收。

## 安装与诊断

1. 在本目录执行 `npm pack` 生成 `chenmiao8563-dsh-session-rescue-<版本>.tgz`（或使用发布附件）。在 DSH 插件管理器中使用该本地 npm 包的绝对路径安装，也可以在目标桌面 profile 对应的 DSH CLI 使用 `dsh plugin add <本地tgz绝对路径>`。插件本身没有第三方运行时依赖。宿主包管理器若需重建已有依赖，仍可能需要离线缓存。
2. 完全退出并重启 DSH，在普通主会话输入 `/rescue`。若未识别命令，先核对当前 profile 和插件状态，避免把参数当普通问题发送。
3. 查看当前模型、默认摘要路由推断、可见消息数、宿主 token 估值、工具占用和近期错误。网关限流、权限、请求体过大和超时需分别排查。诊断不调用模型。宿主会记录斜杠命令及结果，诊断不会替换对话内容。

## 启用原地恢复

以下示例用于有 `start-dsh.cmd` 的便携版。从 DSH 根目录打开 PowerShell，确认 DSH 已完全退出，再在当前终端临时启用。普通安装版可在同一终端用桌面程序路径替换启动命令。

~~~powershell
$env:DSH_RESCUE_LOCAL = '1'
.\start-dsh.cmd
~~~

仅在个人本地环境启用。启用面向整个宿主进程，命令本身不能识别所有远程操作者。已知 LiveShare 服务处于挂载状态时禁止执行。用完后完全退出，关闭此终端并正常启动即可返回只读模式。

### 预检和确认

在故障会话使用命令卡片生成预检命令，或直接输入以下格式。窗口单位为 token，使用管理员确认的总窗口，包含输出。不要填写 URL、密钥或请求正文。

~~~text
/rescue plan 对话总窗口 摘要总窗口 供应商ID/模型ID 保留轮数
/rescue plan 262144 262144 example/model-v1 1
~~~

第二行仅为格式示例。把 example/model-v1 换成宿主已经配置、已获准处理这段历史的路由。对话模型是当前所选模型。插件按手工输入和宿主元数据的较小窗口计算预算，固定单段最多输出 4096 token，最多串行 16 次。预检会查询宿主模型元数据。它不自动试探真实容量，也不修正全局配置。

- 逐项查看会话 ID、处理范围、目标路由、最大调用次数和保留估值。早期可见历史中的工具文本也会发给该路由。系统头不交给摘要模型，历史按文本资料处理，跳过 reasoning 内容，不提供工具执行能力。
- 插件在预检命令落盘后自动备份。输入 `/rescue confirm <面板给出的16位确认码>` 时复核备份、模型和事件版本。确认限时 10 分钟，预检后不要插入其他消息或命令。失败后重新诊断，禁止反复使用旧码。
- `/rescue cancel` 请求取消当前任务。已经写入的事件不会撤销。取消指令能否即时送达取决于宿主调度。宿主会为失败尝试保留开始和结束记录。
- 当只保留一个较新的完整对话时，输入最后一个参数 1。预览版按用户角色消息划分组，包含部分宿主注入的用户角色消息。宿主保留末条消息节点，其余保留区的纯文本以带角色的原文引用放入检查点。原始事件仍在日志中，但引用没有独立消息角色。需保留完整结构时请勿确认。
- 超大单轮、不完整工具配对、复杂保留区、图片、附件、子会话、已分叉会话、未知窗口或不兼容存储会被拒绝。多次摘要合并用量后提交，不把合并结果标作一次原生流。具体账单以实际网关为准。
- 急救成功后尽快把 DSH 模型配置改为实际窗口。先查看压缩卡片并确认是否需要离线还原，再发新消息。续问应复核目标、最近决定及禁止事项。

### 查看备份和离线还原

备份位于 `%USERPROFILE%\AppData\Local\DSH-Session-Rescue\<确认码>`，可能含全部敏感对话。不要放入仓库、同步盘、共享目录或反馈附件。任务结束后自行管理保留周期。每次重新预检都会生成独立备份。

在 PowerShell 7.3+ 中查看状态，勿在会话中发送查询指令。可使用便携包内的 `tools\pwsh\pwsh.exe`。

~~~powershell
$code = Read-Host '输入确认码'
$backup = Join-Path $env:USERPROFILE "AppData\Local\DSH-Session-Rescue\$code"
Get-Content -LiteralPath (Join-Path $backup 'state.json')
~~~

`ready` 表示备份已校验，`running` 表示执行中或中断待核对，`sealed` 表示已校验压缩后日志，`failed` 表示需人工检查。状态缺失或不确定时请保留目录，重开原会话核实检查点。进程中断不会自动重试。磁盘空间不足或宿主写入意外事件可能导致压缩已提交而无法封存。

**只在 sealed 且尚未产生其他事件时支持直接还原。** 完全退出 DSH，进入解压后的工具目录执行下列命令。请将目录改为实际的 sessions 绝对路径。使用 `-WhatIf` 可先检查。

~~~powershell
$id = Read-Host '完整原会话 ID'
$root = Read-Host '输入 DSH 的 data\home\sessions 绝对路径'
.\restore.ps1 -Code $code -SessionsRoot $root -ConfirmId $id -WhatIf
.\restore.ps1 -Code $code -SessionsRoot $root -ConfirmId $id
~~~

脚本使用 Windows 同名内核信号量，并校验路径、版本、文件前缀和压缩前后 SHA-256。操作成功后，同一目录的 `rescue-<确认码>.previous` 会保留压缩后文件。请保护该文件。已有新消息、试问、其他命令甚至重开事件时，脚本拒绝覆盖。此版没有自动合并新增对话的能力，不能绕过冲突检查。

### 分叉和卸载

输入 `/rescue fork` 查看近期已完成轮次。用 `/rescue fork 轮次编号` 预览，确认后输入 `/rescue branch 确认码`。分支为新 ID，截点之后的工作不继承。分叉不自动压缩。需要写入开关。

在同一 profile 的插件管理器停用或卸载插件，重启 DSH。卸载不撤销压缩，也不删除备份。

## 开发与验证

- Node.js 24、Windows、PowerShell 7.3+。使用 Node ESM 和 DSH 原生客户端加载器，无需编译。运行 `npm test`。未传 DSH_RUNTIME 时，依赖宿主的集成测试会跳过。
- 解包自己持有的 0.3.0-rc.2 桌面运行时并合并对应的 unpacked 原生模块。设置 DSH_RUNTIME 指向含 node_modules 的 dsh 目录，DSH_PRIMARY_RUNTIME 指向 runtime/primary-runtime。执行 `npm test` 和 `node test/desktop.mjs`。后者创建两个隔离进程，使用合成历史及本地模拟模型。测试目录位于系统临时目录。
- `npm pack` 输出本地插件。安装包只包含插件、补丁、还原脚本、清单和本文档。源码目录另含测试、docs/design.md 与 docs/verification.md。
- 兼容目标仅限 0.3.0-rc.2 及其 BasicCompactionEngine。实现依赖该版本内部方法和 JSONL v4 存储协议，升级需重新验证。未支持 SQLite、全自动恢复、逐条固定消息或图文材料还原。项目采用 Apache License 2.0，见仓库根目录 `LICENSE`。
