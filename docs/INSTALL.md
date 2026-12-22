# Installing SYNC 2 MyFord Touch Simulator

## The easy way — 3 steps

1. **Download** `SYNC2-Host-portable.exe` (or the `SYNC2-Host-Setup.exe`
   installer) from Releases and run it.
   Unsigned exe: SmartScreen → *More info* → *Run anyway*. No admin needed.
2. **Drag your firmware into the setup window** — extracted folder, a .zip
   of it, the Ford update .zip, or `EA5T-14D544-BA.sec` itself. It extracts
   and installs automatically into the app's data folder. Pick a music
   folder too, or keep the Windows Music default.
3. **Start SYNC 2.** One window. Debug is `Ctrl+D`, gauge cluster is
   `Ctrl+G`, both only when you ask. Setup never shows again
   (re-run any time via **SYNC → First-run setup…**).

That's the whole install. Everything else below is optional detail.

## Firmware category, plainly

You bring **one thing**: Ford update package **`EA5T-14D544-BA`**
(SYNC Gen2 V3.10, CCPU 16180), obtained from Ford for your vehicle.
Drag in whatever form you have it — folder / zip / update zip / `.sec` —
and setup extracts the app tree (`8inchSkins/`, `Animations/`, `Nuance/`)
for you. Full checklist: [FIRMWARE.md](FIRMWARE.md).

Settings and the installed firmware live in `%APPDATA%\SYNC2-Host\`
(`firmware\`, `asr\`, `sync2-config.json`, `sync2-state.json`,
`launch.log` for diagnostics).

## Optional extras — checked automatically in setup

- **Voice pack (free, open-source)**: one click in setup downloads
  whisper.cpp + the ggml model for the voice button and "Hey SYNC".
  Local-only recognition; nothing leaves the PC.
- **Samantha voice**: setup detects it if installed and uses it
  for unrecorded lines. Get it from the free Classic Voices app
  (linked in setup): download **iOS → iOS 6 (6.1.6) → English
  (United States) → Samantha (Enhanced)**, then click Re-check in
  setup. Samantha Compact also works if you already have it.
  Recorded Samantha prompts work without it; unrecorded lines are
  silent until it's installed.
- **Bluetooth Audio**: pair your phone with the PC in Windows Settings
  first; the backend is embedded, nothing else to install. Use a decent
  adapter in a rear USB 2.0 port; in Device Manager, uncheck "Allow the
  computer to turn off this device to save power" for the Bluetooth
  adapter and USB Root Hubs, and disable USB selective suspend. Cheap
  dongles dropping the route every few minutes is the #1 cause of
  "Bluetooth keeps cutting out" — the app auto-recovers, but a good
  adapter stops it happening.
- **CD**: any optical drive; the helper is embedded.

## From source

Requirements: Windows 10/11, Node.js 18+.

```bat
git clone https://github.com/noelduncan1-cyber/Sync2-MyFord-Touch-Simulator.git
cd Sync2-MyFord-Touch-Simulator
npm install
npm start
```

Or double-click **`Start SYNC2.bat`** — it installs dependencies on first
run and launches into the same drag-your-firmware setup.

| Command | What it does |
|---|---|
| `npm start` | Fetch Ruffle, launch the Electron app |
| `npm run server` | Headless server only (http://127.0.0.1:8077) |
| `npm test` | Run the test suites |
| `npm run dist:win` | Build portable exe into `dist/` |
| `npm run dist:win:installer` | Build NSIS installer into `dist/` |
| `python tools/extract-firmware.py <path>` | Validate + install firmware from the command line |

Environment overrides: `SYNC_FS` (firmware folder), `SYNC_MUSIC_DIR`,
`SYNC_ASR_DIR` (voice pack folder), `PORT`, `SYNC_BT=0` (disable
Bluetooth backend).
