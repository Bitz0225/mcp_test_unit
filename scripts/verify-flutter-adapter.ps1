param(
  [string]$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path $RepoRoot).Path
$FixtureRoot = Join-Path $RepoRoot 'fixtures/flutter-adapter'
$NodeScript = Join-Path $RepoRoot 'scripts/verify-flutter-adapter.mjs'

Push-Location $FixtureRoot
try {
  flutter pub get
  if ($LASTEXITCODE -ne 0) {
    throw "flutter pub get failed (exit code $LASTEXITCODE)."
  }
} finally {
  Pop-Location
}

Push-Location $RepoRoot
try {
  node --import tsx $NodeScript
  if ($LASTEXITCODE -ne 0) {
    throw "Flutter adapter verification failed (exit code $LASTEXITCODE)."
  }
} finally {
  Pop-Location
}
