# @author 智能平台部/陈淼
# @date 2026/12/18 09:59
#requires -Version 7.3
# 仅离线还原本地 Windows 的单个 v4 日志。完整重放备份字节，不改写任何事件。
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{16}$')][string]$Code,
    [Parameter(Mandatory)][string]$SessionsRoot,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_-]+$')][string]$ConfirmId
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw '仅支持 Windows' }

# 检查包括上级目录在内的重解析点，避免锁路径与宿主使用的真实路径不同。
function Assert-LocalArtifact([string]$Path) {
    if ($Path -notmatch '^[a-zA-Z]:\\' -or $Path.Substring(2).Contains(':')) { throw '仅允许本地文件' }
    $item = Get-Item -LiteralPath $Path -Force
    while ($item) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '拒绝链接目录或文件' }
        $item = if ($item -is [IO.DirectoryInfo]) { $item.Parent } else { $item.Directory }
    }
}
$folder = Join-Path $env:USERPROFILE "AppData\Local\DSH-Session-Rescue\$Code"
$before = Join-Path $folder 'before.bin'
$manifest = Join-Path $folder 'manifest.json'
$seal = Join-Path $folder 'after.sha256'
foreach ($artifact in @($before,$manifest,$seal)) { Assert-LocalArtifact $artifact }
$meta = Get-Content -LiteralPath $manifest -Raw -Encoding utf8 | ConvertFrom-Json
$path = [IO.Path]::GetFullPath($meta.path)
$root = (Get-Item -LiteralPath $SessionsRoot).FullName
$dir = [IO.Path]::GetDirectoryName($path)
if ($meta.version -ne 4 -or $meta.id -cne $ConfirmId -or
    [IO.Path]::GetFileName($dir) -cne $ConfirmId -or
    [IO.Path]::GetFileName($root) -ne 'sessions' -or
    [IO.Directory]::GetParent($dir).Parent.FullName -ne $root -or
    [IO.Path]::GetFileName($path) -notmatch '^session\.v4\.jsonl(\.zstd)?$') { throw '会话 ID、版本或路径不匹配' }
Assert-LocalArtifact $path

# 与 DSH 0.3.0-rc.2 的 acquireLockHandleWin32 共用内核信号量。
$key = [Text.Encoding]::UTF8.GetBytes((Join-Path $dir 'session.lock').ToLowerInvariant())
$hex = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($key)).ToLowerInvariant()
$gate = [Threading.Semaphore]::new(1,1,"Local\dsh-session-lock-$hex")
$held = $false
try {
    $held = $gate.WaitOne(0)
    if (!$held) { throw 'SESSION_BUSY 请完全退出 DSH' }
    $logs = @(Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -match '^session\.v(\d+)\.jsonl(\.zstd)?$' -and [int]$Matches[1] -ge 4 })
    if ($logs.Count -ne 1) { throw '会话存在其他版本，请勿覆盖' }
    $expected = [IO.File]::ReadAllText($seal)
    if ((Get-FileHash -LiteralPath $path).Hash -ne $expected) { throw 'SESSION_CHANGED 已有新事件，禁止覆盖' }
    if ((Get-FileHash -LiteralPath $before).Hash -ne $meta.hash) { throw '备份损坏' }

    # 还原的内容必须是当前文件的完整旧前缀，防止拿另一个会话的快照替换。
    $old = [IO.File]::ReadAllBytes($before)
    $prefix = [byte[]]::new($old.Length)
    $stream = [IO.File]::OpenRead($path)
    try { $stream.ReadExactly($prefix,0,$prefix.Length) } finally { $stream.Dispose() }
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($prefix)) -ne $meta.hash) { throw '快照与当前历史不一致' }
    if ($PSCmdlet.ShouldProcess($ConfirmId,'恢复压缩前的完整会话')) {
        $temp = Join-Path $dir ([IO.Path]::GetRandomFileName())
        $out = [IO.File]::Open($temp,'CreateNew','Write','None')
        try { $out.Write($old,0,$old.Length); $out.Flush($true) } finally { $out.Dispose() }
        $previous = Join-Path $dir ("rescue-$Code.previous")
        if ([IO.File]::Exists($previous) -or (Get-FileHash -LiteralPath $path).Hash -ne $expected) { throw '目标已变化' }
        [IO.File]::Replace($temp,$path,$previous)
        if ((Get-FileHash -LiteralPath $path).Hash -ne $meta.hash) { throw '还原后校验失败，请保留副本' }
        Write-Output "RESTORED $ConfirmId"
    }
} finally {
    if ($held) { [void]$gate.Release() }
    $gate.Dispose()
}
