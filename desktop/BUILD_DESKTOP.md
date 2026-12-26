# SuperAI 音乐魔盒 · Desktop builds

Build from a trusted checkout on the target OS. Run `npm ci` and `npm run build` at the repository root with Node 22.13+ first. Check `dist/index.html` and `dist/assets/`. Both shells serve the built UI on loopback, not `file://`; neither needs an upstream account for Demo. They do **not** embed a model, Python audio runtime, or bridge.

## Python / pywebview

Use Python 3.11+ in a virtual environment. Windows requires WebView2; macOS uses the system WebKit. From the repository root:

```sh
python -m pip install pywebview pyinstaller
python desktop/pywebview_launcher.py --host 127.0.0.1 --port 0 --dist-dir dist
python -m unittest discover -s desktop -v
```

`--port 0` binds a free UI port. If the requested port is already in use, the launcher binds a free loopback port instead and opens the actual URL. Other bind failures are reported. Extensionless UI routes fall back to `index.html`; missing assets and `/api` requests return 404. The static server closes on window exit. Use `--browser` for the stdlib-only browser fallback (automatic if pywebview is missing); Ctrl+C stops it. Demo browser storage is origin-specific: use a stable UI port and browser profile or export JSON to move presets between sessions. Files contain prompts and lyrics; treat them as private.

Optional native bundle (PyInstaller 6+, run from root on each OS):

```sh
python -m PyInstaller --noconfirm --windowed --name SonicBox --distpath desktop/release --workpath desktop/build --specpath desktop --add-data "../dist:dist" --add-data "../THIRD_PARTY_LICENSES.txt:." desktop/pywebview_launcher.py
```

The data paths are relative to the generated spec under `desktop/`. Use a clean UI build containing only `index.html` and `assets/`. Do not output the desktop bundle into the web `dist/` tree. Windows produces a folder with `SonicBox.exe`; distribute the entire folder. On macOS sign the `.app` before creating and notarizing a disk image.

## Electron installer / disk image

In `desktop/` use `npm install --bin-links=true` (the parent project may disable bin links; use a native filesystem that supports them). Retain the generated lockfile for reproducible release builds, then use `npm ci --bin-links=true`. `npm start` opens the already-built UI. Run **one** target per native build host:

```sh
# Windows x64: NSIS installer .exe
npm run pack -- --win --x64
# macOS: .dmg for Apple silicon (use --x64 on Intel)
npm run pack -- --mac --arm64
```

Artifacts are in `desktop/release/`. `electron-config.json` allowlists the shell, web bundle and MIT notices. The renderer has no Node access. Publishing is disabled. Use an isolated, reviewed build environment; never include `.env`, credentials, signing material, source workspaces, `bridge/.data`, saved presets or user audio. For distribution, use the platform certificate store or secure CI signing service, sign and timestamp Windows releases, and sign, notarize and staple macOS releases. Verify signatures and test on a clean machine; unsigned local builds are not release-ready.

## Live smoke test

Start the separately installed bridge in `bridge/` with `npm ci`, `npm run build`, `npm start`. Leave the UI bridge setting blank for the default loopback port 8787. Live presets use bridge storage. Confirm the **Mock** label, save/export/import a preset, queue two prompts, cancel one, play the other and clear completed jobs. Ctrl+K (⌘K on macOS) or `?` opens commands. Exit the shell, then stop the bridge independently. Never expose either server on a network interface or weaken origin checks. Configure real upstream access only in the bridge process environment.
