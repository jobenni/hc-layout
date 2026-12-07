<#
  Reglages > Mise a jour under Windows, where bash and nohup are missing (or bash is WSL's): run by the
  dialog as an hc terminal, which outlives the mod reload the install causes. Clones -Branch of -Repo into
  a temp folder and runs its install.ps1, logging to -LogFile between "install-start <epoch s>" and
  "install-exit <code>", like the bash path, so the dialog follows both the same way.
  Log in UTF-8 without BOM and LF line ends: the dialog matches its lines with ^...$.
#>
param(
  [Parameter(Mandatory = $true)][string]$Repo,
  [Parameter(Mandatory = $true)][string]$Branch,
  [Parameter(Mandatory = $true)][string]$AppHome,
  [Parameter(Mandatory = $true)][string]$LogFile
)

$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Write-LogLine([string]$Line) { [IO.File]::AppendAllText($LogFile, $Line + "`n", $Utf8NoBom) }

[IO.File]::WriteAllText($LogFile, "install-start $([DateTimeOffset]::UtcNow.ToUnixTimeSeconds())`n", $Utf8NoBom)
$source = Join-Path ([IO.Path]::GetTempPath()) ('hc-layout-' + [guid]::NewGuid().ToString('N'))
$exitCode = 1
try {
  & git clone --depth 1 --quiet --branch $Branch $Repo $source 2>&1 | ForEach-Object { Write-LogLine "$_" }
  if ($LASTEXITCODE -ne 0) { throw "git clone a echoue (code $LASTEXITCODE)" }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $source 'install.ps1') -AppHome $AppHome 2>&1 |
    ForEach-Object { Write-Output "$_"; Write-LogLine "$_" }
  $exitCode = $LASTEXITCODE
} catch {
  Write-LogLine "$($_.Exception.Message)"
} finally {
  Remove-Item -LiteralPath $source -Recurse -Force -ErrorAction SilentlyContinue
  Write-LogLine "install-exit $exitCode"
}
exit $exitCode
