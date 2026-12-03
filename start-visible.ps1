param([switch]$RestartLevel, [switch]$DeepSeek, [string]$StrategyFrom, [switch]$Shop)

$ErrorActionPreference = 'Stop'

$node = (Get-Command node.exe -CommandType Application -TotalCount 1).Source
$logDirectory = Join-Path $PSScriptRoot 'logs\launcher'
[System.IO.Directory]::CreateDirectory($logDirectory) | Out-Null
$launchId = [Guid]::NewGuid().ToString('N')
$outputLog = Join-Path $logDirectory "$launchId.out.log"
$errorLog = Join-Path $logDirectory "$launchId.err.log"

# The launcher opens its own visible Chrome or Edge window.
$arguments = @()
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot '.env.local')) { $arguments += '--env-file=.env.local' }
$arguments += @('play.mjs', '--continue')
if ($RestartLevel) { $arguments += '--restart-level' }
if ($DeepSeek) { $arguments += '--deepseek' }
if ($Shop) { $arguments += '--shop' }
if ($StrategyFrom) {
    $sourcePath = (Resolve-Path -LiteralPath $StrategyFrom).ProviderPath
    $arguments += @('--strategy-from', ('"{0}"' -f $sourcePath))
}
$process = Start-Process -FilePath $node `
    -ArgumentList $arguments `
    -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $outputLog -RedirectStandardError $errorLog

[PSCustomObject]@{
    ProcessId = $process.Id
    OutputLog = $outputLog
    ErrorLog = $errorLog
} | ConvertTo-Json -Compress
