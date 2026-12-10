<#
  Installe le layout Benni et ses mods dans Herdr sous Windows, puis l'active : le pendant d'install.sh.
    powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 [-AppHome <dossier Herdr>]
  A lancer depuis un clone du depot. Windows PowerShell 5.1 suffit. Texte en ASCII : 5.1 lit un .ps1
  sans BOM comme de l'ANSI.
#>
param(
  [string]$AppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $HOME '.config\herdr-app' })
)
$ErrorActionPreference = 'Stop'

$RepoUrl = 'https://github.com/jobenni/hc-layout.git'
$LayoutName = 'benni'
$Mods = @('benni-pane', 'benni-spaces', 'benni-settings', 'benni-toast', 'tabs-graph', 'gh-issues', 'git-graph', 'claude-workflow', 'benni-routines', 'benni-wsl', 'benni-cockpit')
$IgnoredNames = @('gpui-kit.d.ts', 'types')

$SourceDir = $PSScriptRoot
$BackupDir = Join-Path $AppHome ('backups\hc-layout-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Say([string]$Message) { Write-Output "==> $Message" }
function Warn([string]$Message) { Write-Output "!!  $Message" }

# Native programs write progress to stderr, which 5.1 turns into terminating errors under 'Stop'.
function Get-NativeExitCode([scriptblock]$Command) {
  $ErrorActionPreference = 'Continue'
  & $Command *> $null
  $LASTEXITCODE
}

function Test-Program([string]$Name) { [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

function Test-Prerequisites {
  if (-not (Test-Program 'herdr-app')) { Warn "herdr-app introuvable dans le PATH : installe Herdr d'abord" }
  if (-not (Test-Program 'gh')) { Warn 'gh introuvable : les panneaux Issues et les cartes PR ne marcheront pas' }
  elseif ((Get-NativeExitCode { gh auth status }) -ne 0) { Warn "gh n'est pas connecte : lance 'gh auth login'" }
}

# Relative path -> SHA-256, leaving out what install.sh's diff -x leaves out.
function Get-FileDigests([string]$Root) {
  $digests = @{}
  $item = Get-Item -LiteralPath $Root -Force
  if (-not $item.PSIsContainer) { $digests[''] = (Get-FileHash -LiteralPath $Root).Hash; return $digests }
  $rootLength = $item.FullName.TrimEnd('\').Length + 1
  foreach ($file in Get-ChildItem -LiteralPath $Root -Recurse -File -Force) {
    $relative = $file.FullName.Substring($rootLength)
    if (@($relative -split '\\' | Where-Object { $IgnoredNames -contains $_ }).Count -gt 0) { continue }
    $digests[$relative] = (Get-FileHash -LiteralPath $file.FullName).Hash
  }
  $digests
}

function Test-SameContent([string]$Source, [string]$Target) {
  $left = Get-FileDigests $Source
  $right = Get-FileDigests $Target
  if ($left.Count -ne $right.Count) { return $false }
  foreach ($key in $left.Keys) { if ($right[$key] -ne $left[$key]) { return $false } }
  $true
}

function Backup-IfDifferent([string]$Source, [string]$Target, [string]$Relative) {
  if (-not (Test-Path -LiteralPath $Target)) { return }
  if (Test-SameContent $Source $Target) { return }
  $destination = Join-Path $BackupDir $Relative
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
  Copy-Item -LiteralPath $Target -Destination $destination -Recurse -Force
  Say "Sauvegarde de $Relative dans $BackupDir"
}

function Install-Mod([string]$Mod) {
  $source = Join-Path $SourceDir "mods\$Mod"
  $target = Join-Path $AppHome "mods\$Mod"
  if (-not (Test-Path -LiteralPath $source)) { throw "mod absent du depot : $Mod" }
  Backup-IfDifferent $source $target "mods\$Mod"
  if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
  New-Item -ItemType Directory -Force -Path (Join-Path $AppHome 'mods') | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -Recurse -Force
  Remove-Item -LiteralPath (Join-Path $target 'gpui-kit.d.ts') -Force -ErrorAction SilentlyContinue
  if ((Test-Program 'herdr-app') -and (Get-NativeExitCode { herdr-app check $target }) -ne 0) {
    Warn "herdr-app check signale un probleme sur $Mod"
  }
  Say "Mod $Mod installe"
}

function Install-Layout {
  $source = Join-Path $SourceDir "layouts\$LayoutName.json"
  $target = Join-Path $AppHome "layouts\$LayoutName.json"
  Backup-IfDifferent $source $target "layouts\$LayoutName.json"
  New-Item -ItemType Directory -Force -Path (Join-Path $AppHome 'layouts') | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -Force
  Say "Layout $LayoutName installe"
}

function Set-LayoutInSharedJson {
  $path = Join-Path $AppHome 'shared.json'
  $shared = New-Object PSObject
  if (Test-Path -LiteralPath $path) { $shared = [IO.File]::ReadAllText($path) | ConvertFrom-Json }
  $shared | Add-Member -NotePropertyName 'layout' -NotePropertyValue $LayoutName -Force
  [IO.File]::WriteAllText($path, ($shared | ConvertTo-Json -Depth 100 -Compress), $Utf8NoBom)
  Say "Layout $LayoutName choisi pour le prochain lancement de Herdr"
}

function Save-InstalledCommit {
  $ErrorActionPreference = 'Continue'
  $commit = (& git -C $SourceDir rev-parse HEAD 2>$null | Out-String).Trim()
  $installedAt = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
  $record = '{"repo":"' + $RepoUrl + '","commit":"' + $commit + '","installed_at":"' + $installedAt + '"}' + "`n"
  [IO.File]::WriteAllText((Join-Path $AppHome 'hc-layout.json'), $record, $Utf8NoBom)
}

function Enable-Layout {
  if ((Test-Program 'herdr-app') -and (Get-NativeExitCode { herdr-app do layout.switch --name $LayoutName }) -eq 0) {
    Say "Layout $LayoutName affiche dans la fenetre ouverte"
  } else {
    Set-LayoutInSharedJson
  }
}

try {
  if (-not (Test-Path -LiteralPath (Join-Path $SourceDir "layouts\$LayoutName.json"))) {
    throw "lance install.ps1 depuis un clone de $RepoUrl"
  }
  Test-Prerequisites
  Say "Installation depuis $SourceDir vers $AppHome"
  foreach ($mod in $Mods) { Install-Mod $mod }
  Install-Layout
  Save-InstalledCommit
  Enable-Layout
  Say 'Termine.'
} catch {
  Write-Output "xx  $($_.Exception.Message)"
  exit 1
}
