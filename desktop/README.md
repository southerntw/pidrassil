# pidrassil desktop (Windows)

**Prototype.** A Tauri 2 shell around the keeper's web UI: a native window that opens your keeper's page, plus

- a tray icon (Open, Reconnect, Change keeper…, Quit); closing the window keeps it in the tray,
- Windows notifications when a chat needs you or finishes, unless the window is already in front; clicking one
  while it is on screen opens that chat (not once it has moved to the Action Center),
- a first-run screen that asks for the keeper URL with its token and checks it before saving,
- no Windows title bar: the app draws its own minimize, maximize and close buttons (`src-tauri/src/winctl.js`,
  injected into every page) and the page headers marked `data-drag` move the window. Double-click one to maximize,
- links in a chat open in your default browser.

The keeper's page may only minimize, maximize, close and move the window (a capability added at runtime for the
keeper's origin when you connect); only the bundled setup page (`dist/index.html`) can call the app's two commands. The keeper URL, token included, is saved in `%APPDATA%\dev.southerntw.pidrassil\keeper.json`.

## Build

```bash
./build-windows.sh
```

Builds on Linux inside Docker (cargo-xwin, NSIS), so no Rust or Windows SDK on the host. The first build
downloads the MSVC CRT and Windows SDK headers (by running it you accept Microsoft's license for those)
and takes a few minutes; later builds take about a minute. The installer is not code-signed, so Windows
SmartScreen warns on first run ("More info" → "Run anyway").

## Icon

`node make-icon.mjs` renders `app-icon.png` from the pixel tree in `../public/index.html` (cropped to the canopy
and trunk), then `npx tauri icon app-icon.png` regenerates `src-tauri/icons`.

## Use

Install `pidrassil_<version>_x64-setup.exe` on the Windows PC, make sure Tailscale is connected there, and
paste the keeper URL with its token on the first screen. Notifications show the app's name properly only
when installed through the installer, not when the bare `.exe` is run.

Known gaps: without the system title bar, Windows 11 does not show the snap-layout flyout when you hover the
maximize button (Win+Z and dragging to a screen edge still snap). If the keeper's page fails to load, the window
has no buttons; use the tray icon (Reconnect, Quit).
