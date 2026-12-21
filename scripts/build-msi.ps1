$ErrorActionPreference = "Stop"

Write-Host "1/4 Building web UI and local Express/SQLite server..." -ForegroundColor Cyan
npm run build

Write-Host "2/4 Running deterministic financial & storage unit tests..." -ForegroundColor Cyan
npm test

Write-Host "3/4 Ensuring Electron desktop packager dependencies are installed..." -ForegroundColor Cyan
if (-not (Test-Path "node_modules\electron") -or -not (Test-Path "node_modules\electron-builder")) {
  npm install --save-dev electron electron-builder
}

Write-Host "4/4 Verifying Windows icon and packaging .msi installer via electron-builder..." -ForegroundColor Cyan
if (-not (Test-Path "build\icon.ico")) {
  throw "Missing build\icon.ico required for the Windows .msi installer and shortcuts."
}
if (Test-Path "release\__msi-x64") {
  Remove-Item -Recurse -Force "release\__msi-x64"
}
npx electron-builder --win msi --x64 --config electron-builder.yml

Write-Host "`nDone! Your .msi installer is located in the .\release\ folder." -ForegroundColor Green
Get-ChildItem -Path ".\release" -Filter "*.msi" | Select-Object Name, Length, LastWriteTime
