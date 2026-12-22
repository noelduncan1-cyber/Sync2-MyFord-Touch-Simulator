<div align="center">

# SYNC 2 MyFord Touch Simulator

**Ford SYNC 2, running on your Windows PC.**

It runs Ford’s official SYNC 2 screens, but underneath is a
from-scratch backend — not the real SYNC 2 OS or APIM. That’s why
it’s a simulator.

MyFord Touch on Windows. Play your music, stream Bluetooth Audio from
your phone, play a CD, use voice commands, and open the gauge cluster
and debug window when you want them.

[![Platform](https://img.shields.io/badge/platform-Windows-0078D6)](#install)
[![Built with Electron](https://img.shields.io/badge/built%20with-Electron-47848F)](https://www.electronjs.org/)
[![Flash via Ruffle](https://img.shields.io/badge/Flash%20via-Ruffle-FFAD33)](https://ruffle.rs/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<img src="docs/screenshots/home.png" width="800" alt="SYNC 2 Home screen with Ford wallpaper">

</div>

## Home & brands · Simulation

The four-corner Home screen above — Phone, Information, Entertainment,
and Climate — with editable shortcuts and a wallpaper editor. Ford,
Lincoln, Raptor, and Mercury brands, each with welcome, departure, and
door animations.

| Ford | Lincoln | Raptor | Mercury |
|---|---|---|---|
| <img src="docs/screenshots/splash-ford.png" width="195" alt="Ford splash"> | <img src="docs/screenshots/splash-lincoln.png" width="195" alt="Lincoln splash"> | <img src="docs/screenshots/splash-raptor.png" width="195" alt="Raptor splash"> | <img src="docs/screenshots/splash-mercury.png" width="195" alt="Mercury splash"> |

**Lincoln theme** — Home, Entertainment, Phone, and Climate in the
Lincoln skin.

| Lincoln Home | Lincoln Entertainment | Lincoln Phone | Lincoln Climate |
|---|---|---|---|
| <img src="docs/screenshots/lincoln-home.png" width="195" alt="Lincoln Home"> | <img src="docs/screenshots/lincoln-entertainment.png" width="195" alt="Lincoln Entertainment"> | <img src="docs/screenshots/lincoln-phone.png" width="195" alt="Lincoln Phone"> | <img src="docs/screenshots/lincoln-climate.png" width="195" alt="Lincoln Climate"> |

## Install

**1. Download** `SYNC2-Host-portable.exe` from
[Releases](../../releases) and run it.
<sub>Unsigned, so SmartScreen will warn: *More info → Run anyway*. No admin rights needed.</sub>

**2. Drag your firmware into the setup window.** Folder, `.zip`, Ford
update `.zip`, or the raw `.sec` file — setup extracts and installs it
automatically, then asks for your music folder.

**3. Start SYNC 2.** That's it — one window, ready to use.

<div align="center">
<img src="docs/screenshots/setup.png" width="640" alt="First-run setup — drag your firmware here">
</div>

> [!IMPORTANT]
> **Firmware needed:** **`EA5T-14D544-BA`** (SYNC Gen2 V3.10, CCPU 16180).
> Drag in the folder, `.zip`, update `.zip`, or `.sec` file. See [docs/FIRMWARE.md](docs/FIRMWARE.md).

Setup also offers the optional voice pack and detects Samantha Compact if installed.

## Features

**Works** = uses your PC, phone, or files · **Simulation** = simulated in the app.

Each main tab below leads with its main screen, then its subcategories.

### Phone · Simulation

<div align="center">
<img src="docs/screenshots/phone.png" width="640" alt="Phone — dialer">
<br><sub>Phone — dialer, Quick Dial, and call history</sub>
</div>

**Phonebook, texts, and pairing.** Contact list with photo, text inbox,
and Add Device pairing with PIN confirmation.

| Phonebook | Texts | Pairing |
|---|---|---|
| <img src="docs/screenshots/phone-phonebook.png" width="260" alt="Phonebook"> | <img src="docs/screenshots/phone-texts.png" width="260" alt="Text inbox"> | <img src="docs/screenshots/phone-pairing.png" width="260" alt="Pairing — Add Device"> |

**Calls, settings, and ringtones.** Incoming and active call screens,
Do Not Disturb, phone settings, and ringtone selection.

| Incoming call | Active call | Phone settings | Ringtones |
|---|---|---|---|
| <img src="docs/screenshots/phone-incoming.png" width="195" alt="Incoming call"> | <img src="docs/screenshots/phone-active-call.png" width="195" alt="Active call"> | <img src="docs/screenshots/phone-settings.png" width="195" alt="Phone settings"> | <img src="docs/screenshots/phone-ringer.png" width="195" alt="Phone ringer selection"> |

### Information · Simulation

<div align="center">
<img src="docs/screenshots/info.png" width="640" alt="Information — Alerts, Calendar, Apps, Where Am I">
<br><sub>Information — Alerts</sub>
</div>

- **Alerts** — vehicle alert list, sorted by date or icon
- **Calendar** — calendar view
- **Apps** — installed SYNC apps
- **Where Am I?** — current location and compass heading

### Entertainment · Works + Simulation

<div align="center">
<img src="docs/screenshots/entertainment-usb.png" width="640" alt="Entertainment — USB music">
<br><sub>Entertainment — USB music</sub>
</div>

**USB music — Works.** Your music folder with indexing, browse by
artist / album / genre / folder, album art, shuffle, repeat, and seek.
SD Card shares the library. **USB options** covers sound settings,
media player settings, device information, and Update Media Index.
**CD — Works.** Audio CDs from your PC drive, with track list and eject
(no-disc popup pictured).

| USB options | CD — no disc |
|---|---|
| <img src="docs/screenshots/entertainment-options.png" width="390" alt="USB media options"> | <img src="docs/screenshots/entertainment-cd.png" width="390" alt="CD — no disc popup"> |

**Bluetooth Audio — Works.** Paired-phone streaming with title, artist,
and transport controls. Auto-play, volume-wheel control, ducking under
Samantha and calls, and pause for voice commands and 911 Assist.
Optional debug toggles add album-art lookup (left) and cluster
title/artist. Stock Bluetooth is shown right.

| Bluetooth Audio — album-art toggle on | Bluetooth Audio — stock |
|---|---|
| <img src="docs/screenshots/entertainment-bluetooth.png" width="390" alt="Bluetooth Audio with lookup album art"> | <img src="docs/screenshots/entertainment-bluetooth-stock.png" width="390" alt="Bluetooth Audio, stock"> |

**AM / FM / SiriusXM — Simulation.** Presets, direct tune, seek/scan,
station lineups, and SiriusXM guide.

| FM | AM | SiriusXM |
|---|---|---|
| <img src="docs/screenshots/entertainment-fm.png" width="260" alt="FM radio"> | <img src="docs/screenshots/entertainment-am.png" width="260" alt="AM radio"> | <img src="docs/screenshots/entertainment-sirius.png" width="260" alt="SiriusXM"> |

### Climate · Simulation

<div align="center">
<img src="docs/screenshots/climate.png" width="640" alt="Climate">
<br><sub>Climate — dual-zone controls</sub>
</div>

Dual-zone temperature, fan, Auto, A/C, Max A/C, Dual, recirculation,
and defrost. Home, Climate, cluster, voice, and Debug stay in sync.
The matching Debug Climate page is pictured in the Debug tour below.

<div align="center">
<img src="docs/screenshots/cluster-climate.png" width="390" alt="Cluster climate">
<br><sub>Cluster — Climate</sub>
</div>

### Settings · Simulation

<div align="center">
<img src="docs/screenshots/settings.png" width="640" alt="Settings">
<br><sub>Settings — Clock, Display, Sound, Vehicle, Settings, Help</sub>
</div>

**Clock, system, vehicle, and Valet Mode.** Clock settings, system
settings, vehicle settings, and the Valet Mode PIN lock. Display,
sound, and help settings are in the same menu.

| Clock | System | Vehicle | Valet Mode |
|---|---|---|---|
| <img src="docs/screenshots/settings-menu.png" width="195" alt="Clock settings"> | <img src="docs/screenshots/settings-system.png" width="195" alt="System settings"> | <img src="docs/screenshots/settings-vehicle.png" width="195" alt="Vehicle settings"> | <img src="docs/screenshots/valet-pin.png" width="195" alt="Valet Mode PIN"> |

### 911 Assist · Simulation

Trigger a crash from the debug window and the full 911 Assist sequence runs. Music ducks down for the **10-second cancel countdown** while Samantha tells you to touch Cancel if you don't need help. Cancel in time and the call never happens; let it run and the music pauses, SYNC dials 911, and the emergency-call screen takes over.

Samantha speaks first, using her recorded prompts: she announces the crash and your brand — Ford, Lincoln, or Mercury — reads the latitude and longitude digit by digit, then reports the impact type, airbag and seat-belt status, and speed change before the line opens and the call ends. The coordinates and crash details are set in the debug window. You can also run the Assist-off and no-phone versions. When it's over, Bluetooth Audio resumes if it was playing, and USB music comes back at half volume. No real call is placed.

<div align="center">
<a href="https://youtu.be/ehorLGfmecg"><img src="https://img.youtube.com/vi/ehorLGfmecg/hqdefault.jpg" width="640" alt="Watch the 911 Assist simulation on YouTube"></a>
<br><sub>▶ Watch the 911 Assist simulation on YouTube</sub>
</div>

| 911 countdown | Emergency call |
|---|---|
| <img src="docs/screenshots/emergency-countdown.png" width="390" alt="911 Assist countdown"> | <img src="docs/screenshots/emergency-call.png" width="390" alt="Emergency call screen"> |

### Voice & Samantha · Works

Call, play, tune, climate, source, and volume commands, with recorded Samantha prompts. Optional voice pack adds offline recognition and “Hey SYNC.”

<div align="center">
<img src="docs/screenshots/voice.png" width="640" alt="Voice dialog">
<br><sub>Voice dialog — the Information debug page is pictured in the Debug tour below</sub>
</div>

### Gauge cluster · Simulation

Fusion 4.2″ cluster (`Ctrl+G`) with category menu, now playing, source switching, compass, phone, and climate (pictured under Climate above). Optional debug toggle adds Bluetooth title/artist (below, right).

| Category menu | Entertainment (USB) | Compass |
|---|---|---|
| <img src="docs/screenshots/cluster-menu.png" width="260" alt="Cluster category menu"> | <img src="docs/screenshots/cluster-entertainment.png" width="260" alt="Cluster entertainment"> | <img src="docs/screenshots/cluster-compass.png" width="260" alt="Cluster compass"> |

| Phone | Bluetooth — title/artist toggle on |
|---|---|
| <img src="docs/screenshots/cluster-phone.png" width="390" alt="Cluster phone"> | <img src="docs/screenshots/cluster-bluetooth.png" width="390" alt="Cluster Bluetooth with title/artist toggle on"> |

### Debug window · Works

`Ctrl+D` opens a second SYNC 2 screen. It is set up like SYNC 2
itself: the same four corners stay in the same places, and each corner
opens the debug page for that same tab. The Settings gear in the
middle opens the main debug page.

- **Phone** corner → Phone debug
- **Information** corner → Information / voice debug
- **Entertainment** corner → Entertainment debug
- **Climate** corner → Climate debug
- **Settings gear** → main debug page and its subpages

<div align="center">
<img src="docs/screenshots/debug-main.png" width="640" alt="Debug main page">
<br><sub>Debug — main page (Settings gear)</sub>
</div>

**Main page options:** Vehicle brand, Splash, Crash, Scene player,
Samantha player, and Misc. Brand and splash changes reboot the debug
window into the matching theme. Crash, Scene player, Samantha player,
and Misc are covered under Settings gear below.

#### Phone debug

<div align="center">
<img src="docs/screenshots/debug-phone.png" width="640" alt="Debug Phone page">
<br><sub>Debug — Phone page</sub>
</div>

- **Phone:** Connect, Disconnect, Hang up
- **Incoming call:** Generic, Caller 1, Caller 2
- **Phone name:** type a name, then Apply phone name

#### Information debug

<div align="center">
<img src="docs/screenshots/debug-voice.png" width="640" alt="Debug Information and voice page">
<br><sub>Debug — Information / voice page</sub>
</div>

- **Talk:** Push to talk, Voice button
- **Hey SYNC wake word:** On / Off
- **Last heard:** shows the last recognized command
- **Type a command / Say it:** run a voice command by typing it
- **More:** Volume − / Mute / Volume +, Seek − / Seek +, Phone,
  Source, and the steering-wheel pad — Left, Up, OK, Down, Right

#### Entertainment debug

<div align="center">
<img src="docs/screenshots/debug-entertainment.png" width="640" alt="Debug Entertainment page">
<br><sub>Debug — Entertainment page</sub>
</div>

- **Pick music folder**
- **Pick music files**
- **Index music (server dir)**
- **USB transport:** Prev, Play, Pause, Next
- **CD transport:** Prev, Play, Pause, Next, Eject
- **Current song:** shown in the Entertainment corner

**More** opens the two optional Bluetooth toggles. Both are off by
default, so stock behavior is unchanged until you turn one on.

<div align="center">
<img src="docs/screenshots/debug-entertainment-more.png" width="390" alt="Debug Entertainment More page with Bluetooth toggles">
<br><sub>Debug — Entertainment, More</sub>
</div>

- **BT album art (lookup):** finds cover art for the Bluetooth song
  and shows it on the Bluetooth Audio screen
- **BT cluster title/artist:** shows the connected device, song title,
  and artist on the gauge cluster

#### Climate debug

<div align="center">
<img src="docs/screenshots/debug-climate.png" width="640" alt="Debug Climate page">
<br><sub>Debug — Climate page</sub>
</div>

- **Climate power / Auto:** Power, Auto, A/C, Dual
- **Temp / fan:** Driver − / +, Passenger − / +, Fan − / +
- **Defrost / recirc:** Front defrost, Rear defrost, Recirc

#### Settings gear — main debug subpages

The Settings gear returns to the main debug page pictured above. Its
subpages are Crash, Scene player, Samantha player, and Misc.

**Crash** sets up the 911 Assist simulation.

<div align="center">
<img src="docs/screenshots/debug-crash.png" width="640" alt="Debug crash simulator">
<br><sub>Debug — Crash page</sub>
</div>

- **Crash actions:** Simulate, Cancel, Assist OFF, No phone
- **Impact:** frontal, side, rear, rollover, or multiple
- **Speed change (mph)**
- **Safety:** Airbags On / Off, Seatbelts On / Off
- **Lat / Long:** coordinates Samantha reads during the call

**Scene player** searches and force-loads firmware screens and
animations. **Samantha player** searches and plays her recorded
prompts.

**Misc** covers the rest of the vehicle and window controls:

- **Window:** Window size, Fullscreen
- **Boot chime + 99041:** On / Off
- **Departure animation**
- **Restart:** Restart SYNC, Shutdown
- **More — vehicle state:** Outside temp, Heading, Day / night,
  Door, Reverse
- **More — warnings and restrictions:** Warning ID, Trigger warning,
  Clear warning, Restrictions, Valet hints
- **DataManager:** Notify name/value, DM key/value, Publish, Set DM,
  Clear log, Map, Drive

Brand, volume, presets, climate, settings, wallpaper, and toggles are saved between runs.

## Vehicle configuration

This build is configured like a non-navigation, non-hybrid SYNC 2 car.
The firmware SWFs also contain screens for other vehicle configurations
and options, but those are not provisioned in this config. More
provisioning options may come at a later date.

## Works vs. simulation

| Works | Simulation |
|---|---|
| Bluetooth Audio, USB music, CD, voice commands, Samantha prompts, debug window | Phone calls/texts, AM/FM/SiriusXM, climate, 911 Assist, gauge cluster |

Firmware is not included.

## How it works

Electron + Ruffle run the SYNC 2 screens, with local backends for media, Bluetooth Audio, CD, voice, and vehicle state.

<details>
<summary><strong>Run from source</strong></summary>

<br>

Needs Windows + [Node.js 18+](https://nodejs.org/) for the full
experience (Bluetooth Audio, CD, and Samantha Compact are Windows
features; the UI itself runs anywhere Electron does).

```bat
git clone https://github.com/noelduncan1-cyber/Sync2-MyFord-Touch-Simulator.git
cd Sync2-MyFord-Touch-Simulator
npm install
npm start
```

First run opens the same drag-your-firmware-here setup. Build your own
portable exe or installer with `npm run dist:win` /
`npm run dist:win:installer`. See [docs/INSTALL.md](docs/INSTALL.md).

</details>

## Legal

Original code is MIT-licensed ([LICENSE](LICENSE)). Ford, Lincoln, Mercury, SYNC, and MyFord Touch are trademarks of Ford Motor Company. This project is not affiliated with or endorsed by Ford. Firmware is not included. See [NOTICE.md](NOTICE.md).

## Looking for SYNC 2.11 or older

If you have SYNC 2 version 2.11 or older (2.11 is `BT4T-14D544-BM`,
CCPU 11134) — the look from before the redesign — please open an
issue or contact me on GitHub. I'm interested in it for this project.
