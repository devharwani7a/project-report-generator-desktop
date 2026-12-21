# Fix Windows MSI Build Error (LGHT0094 Missing Icon)

Resolves the WiX linker failure (`error LGHT0094: The identifier 'Icon:ArthaReportDesktopIcon.exe' could not be found`) when packaging **ArthaReport Desktop** as a Windows `.msi` installer.

## User Review & Critical Decisions

> [!IMPORTANT]
> The installer build failed because no Windows icon file was supplied for `electron-builder` to embed into the generated WiX `.msi` script. Adding a valid multi-resolution `.ico` file and referencing it in the installer configuration fixes the missing icon reference.

- **Icon Design (Recommended Default)**: Generate a genuine multi-resolution Windows icon (16×16, 32×32, 48×48, and 256×256) matching the existing ArthaReport Forest Green (`#1B4332`) and warm brass (`#D4AF6A`) document emblem.
- **Shortcut Configuration**: Keep Desktop and Start Menu shortcuts enabled so the installed app displays its custom icon on both Windows shortcuts and the app taskbar/window.

## 1. Overview & Core Concept

- **Root Cause**: When building a Windows `.msi` package using WiX v4, `electron-builder` emits a shortcut icon reference (`Icon:ArthaReportDesktopIcon.exe`) in its generated `project.wxs` file. Without a valid Windows `.ico` file in `build/icon.ico` (or explicitly referenced in the Windows build configuration), WiX cannot resolve that identifier and exits with code 94.
- **What This Fix Delivers**: A real, multi-size Windows icon bundled into the app executable, installer wizard, and shortcuts, plus clean cache/artifact handling in the PowerShell build script so stale WiX files do not linger between builds.
- **Target Audience**: Developers building the offline Windows desktop installer for ArthaReport Desktop.

## 2. User Experience & Visual Design

- **Branded Windows Icon**: Clean Forest Green rounded-square backdrop with a crisp white document outline and muted brass ledger accent lines—consistent with the sidebar brand mark already used inside the app.
- **Desktop & Taskbar Consistency**: The same icon appears on the `.msi` installer shortcuts, the Windows Start Menu entry, the desktop shortcut, and the application window title bar/taskbar.

## 3. Key Product Decisions & Trade-Offs

- **Generate a Genuine Multi-Resolution `.ico` File**
  - *Chosen Approach*: Create a valid binary `.ico` containing embedded PNG frames at 16×16, 32×32, 48×48, and 256×256 pixels and place it in the standard `build/` resources folder.
  - *Why*: WiX and Windows require genuine `.ico` format (not a renamed PNG). Multi-resolution frames keep icons crisp at every Windows DPI scaling level.
  - *Alternatives Considered*: Disabling shortcuts entirely (`createDesktopShortcut: false` / `createStartMenuShortcut: false`)—rejected because users expect Start Menu/Desktop shortcuts and WiX may still reference the app icon.
- **Clean Stale MSI Artifacts Before Rebuilding**
  - *Chosen Approach*: Update the PowerShell build script to remove any old `release\__msi-x64` staging folder before invoking `electron-builder`.
  - *Why*: Prevents cached `.wxs`/`.wixobj` leftovers from an earlier failed build from interfering with the fresh build.
- **Also Include Icon Notice in Build Guide**
  - *Chosen Approach*: Add a short note in the Windows build guide explaining the `build/icon.ico` requirement and how to clear `release\` if rebuilding after a failed packaging run.

## 4. Technical Architecture & Data Strategy

```text
┌───────────────────────────┐
│  ArthaReport Icon Asset   │
│  (16/32/48/256px .ico)    │
└─────────────┬─────────────┘
              │
      ┌───────┴───────────────────────┐
      ▼                               ▼
┌─────────────────────┐      ┌────────────────────────┐
│  electron-builder   │      │  Electron Main Window  │
│  (root & win.icon)  │      │  (runtime window icon) │
└──────────┬──────────┘      └────────────────────────┘
           │
           ▼
┌─────────────────────────────┐
│  WiX v4 Linker (light.exe)  │
│  Resolves Icon identifier   │
│  -> ArthaReport-Setup.msi   │
└─────────────────────────────┘
```

- **Packaging Flow**: `npm run build:msi` compiles the web app and local SQLite backend, verifies `build/icon.ico` is present, passes it into both the top-level and `win` icon configuration so `electron-builder` embeds the icon resource and writes a valid `<Icon>` element in `project.wxs`, and links the final `.msi` installer.
- **Verification**: Validate the binary `.ico` header/directory entries and embedded frame dimensions with a quick Node.js verification check, confirm the YAML configuration and TypeScript/app build still compile cleanly, and provide exact Windows commands to remove stale `release/` output and re-run `npm run build:msi`.
