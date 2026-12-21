# Real audio CD playback

Insert an audio CD in the Dell's optical drive, pick **CD** in
Entertainment, and the real disc plays through the SYNC CD screen.
No disc (or a data disc, or a non-Windows server) → the CD source keeps
the AS shim's fake ABBA disc exactly as before.

## Route chosen: rip-and-stream (and why not the others)

| Route | Verdict |
|---|---|
| **Raw-sector rip → WAV stream** (chosen) | `IOCTL_CDROM_RAW_READ` reads CD-DA sectors; server streams the growing WAV to the existing `<audio>` element, so CD keeps the WebAudio **EQ chain, volume, prompt ducking**, seek (once cached), and elapsed-time machinery. Built-in Windows only, no admin, no installs. |
| MCI `cdaudio` (`winmm` `mciSendString`) | Instant start, but plays outside the browser: **no EQ, no ducking**, separate volume, needs a persistent helper process (MCI aliases are per-process), and `mcicda.dll` is unmaintained/flaky on modern Windows (mode/notify bugs reported for years). Eject still uses MCI — that part works fine on Win11. |
| Windows Media Player COM (`WMPlayer.OCX`) | No rip API is exposed; playback would be another opaque player outside the EQ chain, driven by fragile COM automation from PowerShell. |
| ffmpeg | Not bundled; adding a ~30 MB binary to read sectors we can read with one IOCTL isn't worth it. |

How it works:

1. The embedded helper (spawned by `cd.js`, `-ExecutionPolicy Bypass`,
   user-level) enumerates CD-ROM drives and parses the `Track##.cda`
   stubs Windows synthesises for audio CDs (44-byte RIFF/CDDA: track
   number @0x16, start frame @0x1C, length in frames @0x20; 75
   frames/sec, start frame = LBA + 150). Status emits that detection
   result as a first JSON line BEFORE compiling its C# / reading the
   raw TOC (`IOCTL_CDROM_READ_TOC`, second JSON line), so a slow
   first compile can never gate detection; `cd.js` parses the last
   valid line and keeps the detection line on timeout. The server
   only trusts the TOC lead-out when its MSF addresses exactly match
   the .cda starts. A ready drive with no .cda stubs (enhanced /
   mixed-mode disc: Windows mounts the data session and hides them)
   is TOC-probed and audio tracks are synthesised from the TOC
   (`discSource:"toc"` in status); a data-only TOC is still no disc.
   A failed/timed-out check keeps the last known disc and surfaces
   `error` — only a successful status with no audio tracks clears it.
   `/api/cd/status` also carries `helper`, `helperExists`,
   `pinnedDrive`, and per-drive `letter/ready/format/label/
   audioTracks/error` for diagnosis; the debug CD line shows them.
2. Track names: MusicBrainz disc ID (SHA-1 over the TOC, verified
   against the MB wiki worked example in `test/cd-unit.mjs`) → exact
   lookup, then fuzzy TOC lookup. Offline/no match → `Track 1…N`,
   `Unknown Artist`, `Audio CD`. Set `SYNC_CD_NO_MB=1` to never query
   MusicBrainz (the disc's TOC id is the only thing sent).
3. Playback: the helper's embedded C# (compiled at runtime via
   `Add-Type`, cached as a DLL in the temp cache dir) reads raw sectors
   (`DiskOffset = LBA × 2048`, 2352 B/sector out, 26-sector chunks,
   single-sector retry then zero-fill on scratches) into a temp WAV
   whose header already carries the exact final size. The server
   tail-streams that growing file, so audio starts while the disc is
   still being read. Track 1 pre-rips on disc detection; the next track
   pre-rips while the current one plays. Rips are cached per-disc in
   `%TEMP%\sync2-cd\<discKey>\` and deleted when the disc changes.
4. `public/app.js` polls `/api/cd/status` (3 s), and drives the media
   element. Element ownership (`usb` vs `cd`) is tracked so AUX resume
   after CD reloads the USB track at its saved position instead of
   replaying the CD WAV, and AUX transport commands don't touch the
   element while CD owns it.

## Endpoints (localhost server, `cd.js`)

- `GET /api/cd/status` (`?refresh=1` bypasses the poll cache) →
  `{supported, present, drive, discKey, discId, artist, album, art,
  metaSource, tracks:[{n,title,artist,durationSec,startFrame,frames,
  url,rip:{state,pct,errors}}], session:{track,playing,position}, …}`
- `GET /api/cd/track/<n>.wav` → WAV stream (Range supported, including
  ranges into the still-ripping file; pads silence if the rip died)
- `POST /api/cd/transport` `{action: play|pause|stop|next|prev|track|
  prerip|mode|ended, track?, position?, discKey?, repeat?, shuffle?,
  scan?}` → `{ok, stopped, session:{track,playing,position,
  mode:{repeat:'off'|'one'|'all',shuffle,scan}}, track}`.
  `mode` stores the SYNC CD options server-side (AS enums 1=on/2=off
  accepted; repeat 1=one, 2=off, 3=all assumed — string form
  preferred). Manual `next` honours shuffle. `ended` is the player
  reporting end-of-track (or `{action:'ended', scan:true}` for the
  10 s intro-scan advance): response track is what to play next —
  repeat-one replays, shuffle picks random ≠ current, repeat-off at
  disc end returns `stopped:true`. Default mode is repeat-all /
  shuffle off / scan off (the old wrap-sequential behaviour), and
  mode persists across disc changes. A `discKey` that no longer
  matches the inserted disc → 409, same as `?disc=` on track URLs.
  Status also carries `trackCount` + `totalDurationSec`; the track
  list itself is never capped server-side.
- `POST /api/cd/eject`

Env: `SYNC_CD_DRIVE=E:` pin a drive, `SYNC_CD_HELPER=<path>` exact
helper script, `SYNC_CD_CACHE=<dir>`,
`SYNC_CD_NO_MB=1`, `SYNC_CD_FAKE=1` synthetic disc + generated tones
(Linux dev/tests: `node test/cd-unit.mjs`, `test/cd-browser.mjs`,
`node test/cd-detect.mjs` mock-helper detection regressions).

Packaging: helper source is **embedded in `cd.js`** (base64,
sha256-pinned) and materialised by the app into its temp cache
(`%TEMP%\sync2-cd\cd-helper-<hash>.ps1`) at runtime, so CD fixes
deploy with the asar alone — no external `.ps1` to copy beside the
app. `cd/cd-helper.ps1` in the repo is the source of truth;
regenerate the embedded block in `cd.js` when it changes
(`test/cd-detect.mjs` asserts byte-identity). A legacy
`resources/cd/cd-helper.ps1` is only a fallback if the temp write
fails; `SYNC_CD_HELPER` still pins an exact script.

## AS shim contract (for the bootstrap agent)

JS already sends (ignored by AS today, no crash):

- `hostEvent('cdDisc', recs, meta)` on disc insert/remove/name arrival.
  `recs` uses the same `\x1f`/`\x1e` record format as `library`
  (index, title, artist, album, genre, file, folder, durationSec, art);
  empty string = no disc. `meta` is `o:present=1&discId=…&artist=…&
  album=…&drive=E:`.
- `hostEvent('cdState', 'o:track=N&op=2|3|1&time=S&duration=S&total=N')`
  on CD transport changes.

JS already handles from AS:

- `syncHost('cd', action, arg)` with `play|pause|stop|next|prev|
  track N|seek sec|seekRel sec` (aliases `disc`, `cdTransport`).

Until the shim adopts these, JS infers CD activity from signals the
shim already emits: AS log `setResource 1 …` (CD source selected →
start/resume real disc; other resource → pause), AS log
`SetTrack <n>,…` (CD browse select → play that track), and
`hostEvent('mediaPlay', play|pause|next|prev)` from steering wheel /
voice / debug transport while the CD source is active.

Known gaps until the AS side lands:

- **On-screen SWF CD transport buttons** (play/pause/next/prev on the
  CD screen itself) call `MediaCommands` inside AS and are invisible to
  JS — pressing pause there won't pause the real audio yet. Wheel,
  voice, debug-panel and browse-select transport all work.
- The CD screen still shows the fake ABBA titles/durations and its
  elapsed ticker runs on ABBA track lengths, so screen elapsed/total
  and auto-advance won't match the real disc (real audio advances on
  real track end). `cdDisc`/`cdState` above are the fix.
- Real discs with more than 12 tracks: server returns all tracks
  (never capped) and AS now adopts `cdDisc` wholesale (all tracks,
  real durations, album art), so browse/`SetTrack` are uncapped once
  the rebuilt bootstrap.swf ships. Per-track artists are not carried
  into AS yet (`cdDisc` tracks are [title,duration] pairs; announce
  uses the disc artist) — compilations will show the album artist on
  every track in the SWF, though JS/debug show per-track artists.
- Repeat/shuffle/intro-scan: server now stores mode and decides
  next-track (`mode`/`ended` above). AS (landed during fix4) adopts
  `cdDisc`/`cdState` and forwards `CDSetRepeat`/`CDSetShuffle`/
  `CDSetIntroScan` as `syncHost('cdTransport','repeat'|'shuffle'|
  'scan', <AS enum>)`. Still missing in JS: `cdTransport()` in
  app.js has no repeat/shuffle/scan cases (they fall through as
  no-ops) — map each to `POST /api/cd/transport {action:'mode',
  repeat:<v>}` etc. (server accepts AS enums), and make
  `cdOnEnded` post `{action:'ended'}` and play the returned track
  (or stop on `stopped:true`); intro scan = 10 s timer posting
  `{action:'ended', scan:true}`.
  **Pick ONE next-track decider.** AS ticker/`cdSkip` already picks
  shuffle/repeat/scan tracks internally but does not forward the
  chosen track to JS; if JS also asks the server on element-ended,
  the two will diverge. Either JS/server decides (then AS must not
  advance its own ticker for a real disc — `cdState` syncs it) or AS
  decides (then `cdSetTrack` must forward `cdTransport track N` and
  JS should not post `ended`). Until JS wiring lands, JS wraps at
  disc end, mirroring the AS ticker default.

## Dell + real CD test checklist (not yet verified on Windows)

The VM is Linux: everything above is verified against the fake disc
and unit vectors only. On the Dell with a real audio CD:

1. Start the app, insert a CD. Debug panel → Media tab should show
   `💿 Artist - Album · N tracks · <drive>:` within a few seconds
   (names via MusicBrainz if online; `Track N` otherwise), and the log
   should show `[cd] audio CD detected…` + track 1 ripping.
   - If it says no disc: the debug CD line now shows every drive
     Windows reported (`E: ready CDFS "Audio CD", N .cda` /
     `not ready` / per-drive error / no drive letter at all) plus
     any helper error. Then, in PowerShell on the Dell (disc in,
     replace `E:` with the SU-208's letter from Explorer), capture:
     ```powershell
     Get-CimInstance Win32_CDROMDrive | Format-List Drive,Name,MediaLoaded,Status
     [System.IO.DriveInfo]::GetDrives() | Where-Object DriveType -eq 'CDRom' |
       Format-List Name,DriveType,IsReady,DriveFormat,VolumeLabel
     Get-ChildItem -LiteralPath E:\ | Format-Table Name,Length
     powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass `
       -File "<app>\resources\cd\cd-helper.ps1" -Mode status
     ```
     Reading it: `MediaLoaded=False` / `IsReady=False` with a disc
     in = Windows/drive not seeing the disc (try eject/reinsert,
     another disc, Device Manager). Ready + `Track*.cda` listed but
     helper JSON has 0 tracks = helper parse bug (send the JSON).
     Ready, data files, no `.cda` = enhanced/data disc — helper
     second JSON line should carry a TOC; `tocDrive` + audio entries
     but status still no-disc = `tracksFromToc` bug (send the JSON).
     No drive letter in either listing = assign one in Disk
     Management. Helper error text = spawn/policy/AV (check
     `%TEMP%\sync2-cd\sync-cd-helper-v1.dll` exists after a status
     run with a ready disc).
2. Entertainment → CD source: real audio should start within ~1–3 s
   (first-ever rip also compiles the helper C#, cached after that),
   through the EQ (change bass in Sound settings to confirm).
3. Steering-wheel seek ±, voice "next track"/"pause", debug CD
   transport, CD browse track select: all should move the real disc.
4. Switch to USB/radio and back: CD pauses, resumes where it left off;
   USB resumes its own track/position.
5. Eject (debug button), insert a different CD: names/tracks update,
   old rip cache is pruned. Data CD/DVD: falls back to fake ABBA.
6. Scratched disc: log reports zero-filled sectors; audio should have
   brief silences, not stalls. Note rip speed/drive noise — pre-rip
   keeps the drive spinning during playback.
