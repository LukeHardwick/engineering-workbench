<#
.SYNOPSIS
  Installs the Engineering Workbench .vsix extensions into VS Code in dependency order.

.PARAMETER Build
  Run 'npm run package' before installing.

.PARAMETER OfflineOnly
  Install only the local .vsix files (skip the team-starter-pack Marketplace bundle).

.PARAMETER CodeCmd
  VS Code CLI command to use (default: code; e.g. code-insiders).
#>
[CmdletBinding()]
param(
  [switch]$Build,
  [switch]$OfflineOnly,
  [string]$CodeCmd = "code"
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $PSScriptRoot

if (-not (Get-Command $CodeCmd -ErrorAction SilentlyContinue)) {
  Write-Error "'$CodeCmd' CLI not found on PATH. Ensure VS Code is installed and its bin directory is on PATH."
  exit 1
}

if ($Build) {
  Write-Host "Packaging extensions..."
  Push-Location $RootDir
  try {
    npm run package
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }
}

function Install-TeamVsix {
  param(
    [string]$RelativeDir,
    [string]$Pattern,
    [switch]$Optional
  )
  $searchPath = Join-Path $RootDir $RelativeDir
  $vsix = Get-ChildItem -Path $searchPath -Filter $Pattern -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

  if (-not $vsix) {
    if ($Optional) {
      Write-Host "Skipping $Pattern (not included in this release)."
      return
    }
    Write-Error "No .vsix found matching $RelativeDir/$Pattern (run 'npm run package' first)."
    exit 1
  }

  Write-Host "Installing $($vsix.Name)..."
  & $CodeCmd --install-extension $vsix.FullName --force
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

# 1. Base extension (owns the shared Engineering Workbench Radar Activity Bar container)
Install-TeamVsix -RelativeDir "extensions/single-pane" -Pattern "engineering-workbench-*.vsix"

# 2. Domain extensions (depend on engineering-workbench)
Install-TeamVsix -RelativeDir "extensions/sim-domain" -Pattern "team-sim-domain-*.vsix" -Optional

# 3. Curated Marketplace starter pack (requires Marketplace access)
if (-not $OfflineOnly) {
  Install-TeamVsix -RelativeDir "extensions/starter-pack" -Pattern "team-starter-pack-*.vsix" -Optional
} else {
  Write-Host "Skipping team-starter-pack (-OfflineOnly)."
}

Write-Host "Done. Reload VS Code to activate updated extensions."
