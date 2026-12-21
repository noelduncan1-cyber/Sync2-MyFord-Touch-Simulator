# Notice

This is an unofficial preservation/hobby project. It is not affiliated with,
endorsed by, or supported by Ford Motor Company.

- Ford, Lincoln, Mercury, SYNC, and MyFord Touch are trademarks of Ford
  Motor Company.
- The app requires the user to supply their own legally obtained copy of
  Ford update package **EA5T-14D544-BA** (SYNC Gen2 V3.10) and extract the
  main firmware tree themselves. See `docs/FIRMWARE.md`. Some small
  firmware-derived assets (splash transcodes, cluster icons/fonts, package
  extras) are bundled for convenience; rights in them remain Ford's.
- `public/data/*.json` contains factual interface metadata (screen/state/
  prompt inventories) derived from studying that firmware, included so the
  backend can answer the screens correctly.
- Ruffle is fetched from npm at install/build time under its own MIT/Apache
  licenses. Electron is MIT-licensed. The Bluetooth backend bundles an
  embedded Python runtime and pywinrt wheels under their respective licenses.
- The MIT license in `LICENSE` covers only the original code written for
  this project. It grants no rights to Ford software or trademarks.
- Never use this software to flash, modify, or connect to a real vehicle.
