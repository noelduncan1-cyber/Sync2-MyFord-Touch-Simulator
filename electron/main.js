// SYNC 2 fake-backend host — Electron shell.
// Clean SYNC window (just the 800x480 stage, scaled to fit, resizable) +
// separate hideable debug window (SWF force list, audio browser, vehicle
// sim, voice controls). Both load the same local server; debug commands
// reach the clean window over BroadcastChannel (same origin).
const { app, BrowserWindow, Menu, session, ipcMain, dialog, screen, shell } = require('electron');
const { installFirmware } = require('./firmware-install');
const deps = require('./deps');
const { loadPositions, validPosition, trackWindowPosition } = require('./window-pos');
const path = require('path');
const fs = require('fs');

let syncWin = null, debugWin = null, clusterWin = null, baseUrl = '';

/* ---- First-run setup (easy install) ----
   Config lives in userData/sync2-config.json. If a valid extracted
   firmware folder is already findable (config, SYNC_FS env, an
   extracted-fs folder beside the portable exe / app / cwd), setup is
   skipped entirely. Otherwise a one-time setup window asks for the
   firmware + music folders, saves them, and never shows again.
   server.js reads SYNC_FS/SYNC_MUSIC_DIR at require time, so it is
   required lazily in startApp() after env is set. */
const configFile = () => path.join(app.getPath('userData'), 'sync2-config.json');
function loadConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')) || {}; }
  catch (e) { return {}; }
}
function saveConfig(cfg) {
  try { fs.mkdirSync(path.dirname(configFile()), { recursive: true });
    fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2)); } catch (e) {}
}
/* Remember whether the debug / cluster windows were open, so a
   relaunch restores the same set of windows the user left (first
   run: SYNC only). Closing a window yourself records closed;
   windows closing because the app is quitting (goodbye playing /
   done) must NOT overwrite the remembered open state. */
function rememberWindowOpen(key, open) {
  if (goodbyeState !== 'idle') return;
  const cfg = loadConfig();
  if (cfg[key] === open) return;
  cfg[key] = open;
  saveConfig(cfg);
}
const fsValid = p => !!p && fs.existsSync(path.join(p, '8inchSkins'));
function findFirmware(cfg) {
  const cands = [process.env.SYNC_FS, cfg.syncFs, path.join(app.getPath('userData'), 'firmware'),
    process.env.PORTABLE_EXECUTABLE_DIR &&
      path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'extracted-fs'),
    path.join(path.dirname(app.getPath('exe')), 'extracted-fs'),
    path.join(process.cwd(), 'extracted-fs'),
    path.join(__dirname, '..', 'extracted-fs'),
    path.join(__dirname, '..', '..', 'extracted-fs')].filter(Boolean);
  return cands.find(fsValid) || '';
}
let setupWin = null, appStarted = false;
const asrDir = () => path.join(app.getPath('userData'), 'asr');
ipcMain.handle('sync2:setup-get', async () => {
  const cfg = loadConfig();
  const fw = findFirmware(cfg);
  return { syncFs: fw || cfg.syncFs || '', musicDir: cfg.musicDir || '',
           fsValid: fsValid(fw || cfg.syncFs),
           samantha: await deps.samanthaStatus(path.join(__dirname, '..')),
           voicePack: deps.voicePackStatus(asrDir()),
           vcRedist: await deps.vcRedistStatus(),
           samanthaUrl: deps.SAMANTHA_INFO_URL };
});
ipcMain.handle('sync2:setup-install-firmware', async (e, srcPath) => {
  const dest = path.join(app.getPath('userData'), 'firmware');
  const send = (stage, n) => { if (setupWin && !setupWin.isDestroyed())
    setupWin.webContents.send('sync2:setup-progress', { stage, n }); };
  try {
    const r = await installFirmware(srcPath, dest, send);
    return { ok: true, path: r.tree, swfs: r.swfs };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
});
ipcMain.handle('sync2:setup-pick-firmware-file', async () => {
  const r = await dialog.showOpenDialog(setupWin, {
    title: 'Choose your SYNC 2 firmware (folder contents, .zip, or EA5T-14D544-BA.sec)',
    properties: ['openFile'],
    filters: [{ name: 'Firmware', extensions: ['zip', 'sec'] }, { name: 'All files', extensions: ['*'] }] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});
ipcMain.handle('sync2:setup-install-voice-pack', async () => {
  const send = (stage, done, total) => { if (setupWin && !setupWin.isDestroyed())
    setupWin.webContents.send('sync2:setup-progress', { stage, done, total }); };
  try { return { ok: true, ...(await deps.installVoicePack(asrDir(), send)) }; }
  catch (err) { return { ok: false, error: String(err.message || err) }; }
});
ipcMain.handle('sync2:setup-open-external', (e, url) => {
  if (/^https:\/\//.test(String(url))) shell.openExternal(String(url));
  return true;
});
ipcMain.handle('sync2:setup-pick', async (e, kind) => {
  const r = await dialog.showOpenDialog(setupWin, {
    title: kind === 'fs' ? 'Choose your extracted SYNC 2 firmware folder'
                         : 'Choose your music folder',
    properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths.length) return null;
  const p = r.filePaths[0];
  // Forgive picking the parent: if it contains extracted-fs/8inchSkins, use that.
  const inner = path.join(p, 'extracted-fs');
  const chosen = kind === 'fs' && !fsValid(p) && fsValid(inner) ? inner : p;
  return { path: chosen, valid: kind === 'fs' ? fsValid(chosen) : true };
});
ipcMain.handle('sync2:setup-finish', (e, cfg) => {
  saveConfig({ ...loadConfig(), syncFs: cfg.syncFs || '',
    musicDir: cfg.musicDir || '', forceSetup: false });
  // server.js reads these at require time in startApp(); without this
  // the first launch after setup cannot find userData/firmware.
  if (cfg.syncFs) process.env.SYNC_FS = cfg.syncFs;
  if (cfg.musicDir) process.env.SYNC_MUSIC_DIR = cfg.musicDir;
  if (setupWin && !setupWin.isDestroyed()) setupWin.close();
  startApp();
  return true;
});
function maybeSetupThenStart() {
  const cfg = loadConfig();
  const fw = findFirmware(cfg);
  if (fw && !cfg.forceSetup) {
    process.env.SYNC_FS = fw;
    if (cfg.musicDir && !process.env.SYNC_MUSIC_DIR)
      process.env.SYNC_MUSIC_DIR = cfg.musicDir;
    return startApp();
  }
  setupWin = new BrowserWindow({ width: 680, height: 900, title: 'SYNC 2 setup',
    webPreferences: { contextIsolation: true, nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js') } });
  setupWin.setMenuBarVisibility(false);
  setupWin.loadFile(path.join(__dirname, 'setup.html'));
  setupWin.on('closed', () => { setupWin = null;
    if (!appStarted) app.quit(); });
}

/* Exit goodbye : closing SYNC / quitting the app
   first plays the official departure animation in the SYNC and
   debug windows and the glow-out in the cluster, THEN closes.
   Renderers ack via 'sync2:goodbye-done' (preload goodbyeDone);
   a timeout closes anyway so a hung renderer can never trap the
   app open. Departure anim is 6.97s (ffprobe webm); playSplash
   caps at 8s, so 9s fallback. Already-powered-off windows ack
   immediately (app.js/cluster.html). */
let goodbyeState = 'idle'; // idle | playing | done
let goodbyeAcks = null, goodbyeTimer = null, goodbyeThen = null;
function beginGoodbye(then) {
  if (goodbyeState === 'done') { then(); return; }
  if (goodbyeState === 'playing') { goodbyeThen = then; return; }
  const wins = [syncWin, debugWin, clusterWin]
    .filter(w => w && !w.isDestroyed());
  if (!wins.length) { goodbyeState = 'done'; then(); return; }
  goodbyeState = 'playing';
  goodbyeThen = then;
  // Only visible windows are awaited: a hidden debug window still
  // gets the message but must not delay exit by a full departure
  // animation nobody can see.
  goodbyeAcks = new Set(wins.filter(w => w.isVisible())
    .map(w => w.webContents.id));
  const finish = () => {
    if (goodbyeState === 'done') return;
    goodbyeState = 'done';
    clearTimeout(goodbyeTimer);
    const t = goodbyeThen; goodbyeThen = null;
    if (t) t();
  };
  goodbyeTimer = setTimeout(finish, 9000);
  for (const w of wins) {
    try { w.webContents.send('sync2:goodbye'); }
    catch (e) { goodbyeAcks.delete(w.webContents.id); }
  }
  if (!goodbyeAcks.size) finish();
}
ipcMain.on('sync2:goodbye-done', e => {
  if (goodbyeState !== 'playing' || !goodbyeAcks) return;
  goodbyeAcks.delete(e.sender.id);
  if (!goodbyeAcks.size) {
    goodbyeState = 'done';
    clearTimeout(goodbyeTimer);
    const t = goodbyeThen; goodbyeThen = null;
    if (t) t();
  }
});
/* First-open flash : windows stay hidden until
   the renderer has painted its real first frame (ready-to-show),
   so no window can flash the old debug menu / unstyled page.
   index.html also hides the old chrome pre-paint.
   Launch safety (2026-12-21, "app not launching" on the indexing
   3s-fix build; rollback opened, no crash log, no userData
   writes): ready-to-show must NEVER be the only path to visible.
   If the renderer hangs before first paint (SWF/Ruffle fault),
   did-fail-load fires, or ready-to-show simply never arrives,
   the window shows anyway within 5s instead of the app looking
   dead with hidden windows. Every launch step is appended to
   userData/launch.log so a recurrence is diagnosable from disk. */
function launchLog(msg) {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'launch.log'),
      new Date().toISOString() + ' ' + msg + '\n');
  } catch (e) { /* logging must never break launch */ }
}
function showWhenReady(win, name) {
  let shown = false;
  const show = why => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    launchLog(name + ' show (' + why + ')');
    win.show();
  };
  win.once('ready-to-show', () => show('ready-to-show'));
  win.webContents.once('did-fail-load', (e, code, desc) =>
    show('did-fail-load ' + code + ' ' + desc));
  win.webContents.on('render-process-gone', (e, details) =>
    launchLog(name + ' render-process-gone ' + JSON.stringify(details)));
  win.on('unresponsive', () => launchLog(name + ' unresponsive'));
  setTimeout(() => show('fallback-5s'), 5000);
}

// Window size modes: ALL 5:3 (800x480 native). the user: no black bars
// AND no stretch — so 900p/1080p mean 1500x900 / 1800x1080 content,
// aspect-locked, stage fills exactly. Legacy 1600x900 / 1920x1080
// choices map to those. Fullscreen on a 16:9 monitor pillarboxes
// minimally in the renderer (never distorted).
const WIN_SIZES = [[800, 480], [1200, 720], [1500, 900], [1600, 960], [1800, 1080]];
const LEGACY_SIZES = { '1600x900': [1500, 900], '1920x1080': [1800, 1080] };
const sizeFile = () => path.join(app.getPath('userData'), 'window-size.json');
function normalizeSize(w, h) {
  w = Math.round(Number(w)); h = Math.round(Number(h));
  if (LEGACY_SIZES[w + 'x' + h]) return LEGACY_SIZES[w + 'x' + h];
  if (!(w >= 400 && w <= 4000 && h >= 240 && h <= 2400)) return null;
  return [w, Math.round(w * 480 / 800)]; // snap any saved/manual size to 5:3
}
function saveWinSize(w, h) {
  const n = normalizeSize(w, h); if (!n) return null;
  try { fs.writeFileSync(sizeFile(), JSON.stringify(n)); } catch (e) {}
  return n;
}
function loadWinSize() {
  try {
    const [w, h] = JSON.parse(fs.readFileSync(sizeFile(), 'utf8'));
    const n = normalizeSize(w, h);
    if (n) return n;
  } catch (e) { /* first run */ }
  return [800, 480];
}
// ROOT CAUSE of "click 800x480, it goes there then snaps back
// stretched" : setAspectRatio on Windows fights
// setContentSize when a menu bar is present, and getContentSize()
// includes the menu bar height, so the actual web viewport was
// never 5:3. The resize enforcer then "corrected" the window based
// on content size (menu included), landing on a stretched viewport,
// and saveBounds persisted that polluted size. Fix: NO aspect lock;
// enforce/preset/save based on the renderer's reported VIEWPORT
// (innerWidth/innerHeight), adding the measured menu delta back
// when calling setContentSize. Presets get a grace period so the
// enforcer/save handlers can't fight them mid-flight.
let viewportDelta = { w: 0, h: 0 }; // contentSize - viewport (menu bar)
let lastViewport = null;
let presetUntil = 0, pendingPreset = null, presetVerifyTimer = null;
function setContentForViewport(vw, vh) {
  if (!syncWin || syncWin.isDestroyed()) return;
  syncWin.setContentSize(Math.round(vw + viewportDelta.w),
                         Math.round(vh + viewportDelta.h));
}
function applyWinSize(w, h) {
  const n = saveWinSize(w, h); if (!n) return false;
  if (syncWin && !syncWin.isDestroyed()) {
    if (syncWin.isFullScreen()) syncWin.setFullScreen(false);
    if (syncWin.isMaximized()) syncWin.unmaximize();
    pendingPreset = n;
    presetUntil = Date.now() + 1500;
    setContentForViewport(n[0], n[1]);
    // Verify once settled; correct with fresh delta if menu height
    // was unknown/stale at click time. Then clear pending so the
    // enforcer can never snap it back afterwards.
    clearTimeout(presetVerifyTimer);
    presetVerifyTimer = setTimeout(async () => {
      if (!syncWin || syncWin.isDestroyed() || !pendingPreset) return;
      try {
        const [iw, ih] = await syncWin.webContents.executeJavaScript(
          '[innerWidth, innerHeight]');
        const [cw, ch] = syncWin.getContentSize();
        viewportDelta = { w: Math.max(0, cw - iw), h: Math.max(0, ch - ih) };
        lastViewport = [iw, ih];
        if (Math.abs(iw - pendingPreset[0]) > 2 ||
            Math.abs(ih - pendingPreset[1]) > 2)
          setContentForViewport(pendingPreset[0], pendingPreset[1]);
      } catch (e) { /* window closing */ }
      setTimeout(() => { pendingPreset = null; }, 400);
    }, 700);
  }
  return true;
}
ipcMain.on('sync2:set-window-size', (e, w, h) => applyWinSize(Number(w), Number(h)));
ipcMain.on('sync2:viewport', (e, w, h) => {
  if (!syncWin || syncWin.isDestroyed() || e.sender !== syncWin.webContents) return;
  w = Math.round(Number(w)); h = Math.round(Number(h));
  if (!(w > 0 && h > 0)) return;
  const [cw, ch] = syncWin.getContentSize();
  viewportDelta = { w: Math.max(0, Math.min(200, cw - w)),
                    h: Math.max(0, Math.min(200, ch - h)) };
  lastViewport = [w, h];
});
function setFullscreen(v) {
  if (!syncWin) return;
  syncWin.setFullScreen(!!v); // exiting restores the prior windowed size
}
ipcMain.on('sync2:toggle-fullscreen', () => syncWin && setFullscreen(!syncWin.isFullScreen()));
ipcMain.on('sync2:set-fullscreen', (e, v) => setFullscreen(v));
ipcMain.handle('sync2:get-window-size', () => loadWinSize());
// Music folder picker returning a real filesystem path, so the folder
// (and cached library index) persists across exit/relaunch with no
// re-pick and no full tag rescan. webkitdirectory File objects can't.
ipcMain.handle('sync2:pick-music-folder', async () => {
  const win = debugWin || syncWin;
  const r = await dialog.showOpenDialog(win, {
    title: 'Pick your music folder (subfolders included)',
    properties: ['openDirectory'] });
  return (r.canceled || !r.filePaths.length) ? null : r.filePaths[0];
});
// "Play song from file": same native-dialog route as the folder pick.
// The debug row forwards to the clean window over BroadcastChannel, so
// a programmatic hidden-file-input click there has no user activation
// and Chromium silently suppresses the picker. Native dialog needs none.
ipcMain.handle('sync2:pick-music-files', async () => {
  const win = debugWin || syncWin;
  const r = await dialog.showOpenDialog(win, {
    title: 'Play song from file',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Audio',
      extensions: ['mp3','m4a','mp4','flac','wav','ogg','opus','aac','wma','aiff','aif'] },
      { name: 'All files', extensions: ['*'] }] });
  return r.canceled ? null : r.filePaths;
});

const posFile = () => path.join(app.getPath('userData'), 'window-positions.json');
function savedPos(key, w, h) {
  // Restore where the user left the window, validated against current
  // displays (unplugged monitor -> default placement, not lost).
  const pos = validPosition(loadPositions(posFile())[key],
    screen.getAllDisplays().map(d => d.workArea), w, h);
  return pos || {};
}
function createSyncWindow() {
  const [w, h] = loadWinSize();
  syncWin = new BrowserWindow({
    ...savedPos('sync', w, h),
    width: w, height: h, useContentSize: true, show: false,
    title: 'SYNC 2', icon: path.join(__dirname,'..','build','icon.png'), autoHideMenuBar: false, backgroundColor: '#000000',
    webPreferences: { contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false, // Ruffle/AS must keep running occluded/behind SYNC or debug boot stalls on normal SYNC 
      preload: path.join(__dirname, 'preload.js') },
  });
  // Once the page loads, re-apply the saved size as a VIEWPORT size
  // (adds menu delta) so launch size is exactly what the user left.
  syncWin.webContents.once('did-finish-load', () => {
    const [w, h] = loadWinSize(); applyWinSize(w, h);
  });
  // Enforce 5:3 VIEWPORT after a manual resize settles. Never during
  // a preset grace period — that fight caused the snap-back.
  let enforceTimer = null, enforcing = false;
  syncWin.on('resize', () => {
    if (enforcing || syncWin.isFullScreen() || syncWin.isMaximized()) return;
    if (Date.now() < presetUntil) return;
    clearTimeout(enforceTimer);
    enforceTimer = setTimeout(() => {
      if (!syncWin || syncWin.isDestroyed() || syncWin.isFullScreen() ||
          syncWin.isMaximized() || Date.now() < presetUntil || !lastViewport) return;
      const [vw, vh] = lastViewport;
      const wantH = Math.round(vw * 480 / 800);
      if (Math.abs(vh - wantH) > 2) {
        enforcing = true;
        setContentForViewport(vw, wantH);
        setTimeout(() => { enforcing = false; }, 300);
      }
    }, 250);
  });
  // Persist the VIEWPORT size (not content incl. menu), synchronously
  // on close so exit/relaunch restores exactly what the user left.
  let saveTimer = null;
  const saveBounds = () => {
    if (!syncWin || syncWin.isDestroyed() || syncWin.isFullScreen() ||
        syncWin.isMaximized() || syncWin.isMinimized()) return;
    if (Date.now() < presetUntil && pendingPreset) {
      saveWinSize(pendingPreset[0], pendingPreset[1]); return;
    }
    if (lastViewport) saveWinSize(lastViewport[0], lastViewport[1]);
  };
  syncWin.on('resize', () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveBounds, 300); });
  syncWin.on('close', saveBounds);
  trackWindowPosition(syncWin, 'sync', posFile());
  // Esc exits fullscreen, F11 toggles it (menu bar is hidden in fullscreen,
  // so keys are handled here, not only via menu accelerators).
  syncWin.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape' && syncWin.isFullScreen()) { setFullscreen(false); e.preventDefault(); }
    else if (input.key === 'F11') { setFullscreen(!syncWin.isFullScreen()); e.preventDefault(); }
  });
  syncWin.on('enter-full-screen', () => broadcastFullscreen(true));
  syncWin.on('leave-full-screen', () => broadcastFullscreen(false));
  showWhenReady(syncWin, 'sync');
  syncWin.loadURL(baseUrl + '/?clean=1&demo=1');
  // Closing SYNC exits the app: goodbye animations first (above).
  syncWin.on('close', e => {
    if (goodbyeState === 'done') return;
    e.preventDefault();
    beginGoodbye(() => { if (syncWin && !syncWin.isDestroyed()) syncWin.close(); });
  });
  syncWin.on('closed', () => { syncWin = null; if (debugWin) debugWin.close(); if (clusterWin) clusterWin.close(); });
}
function broadcastFullscreen(v) {
  for (const win of [syncWin, debugWin])
    if (win && !win.isDestroyed()) win.webContents.send('sync2:fullscreen', v);
}
function createDebugWindow() {
  rememberWindowOpen('debugOpen', true);
  if (debugWin) { debugWin.show(); debugWin.focus(); return; }
  debugWin = new BrowserWindow({
    ...savedPos('debug', 800, 480),
    width: 800, height: 480, useContentSize: true, show: false, title: 'MyFord Touch (Sync 2) Debug', icon: path.join(__dirname,'..','build','icon.png'),
    autoHideMenuBar: true, backgroundColor: '#0d1117',
    webPreferences: { contextIsolation: true, nodeIntegration: false, autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false, // Ruffle/AS must keep running occluded/behind SYNC or debug boot stalls on normal SYNC 
      preload: path.join(__dirname, 'preload.js') },
  });
  trackWindowPosition(debugWin, 'debug', posFile());
  showWhenReady(debugWin, 'debug');
  debugWin.loadURL(baseUrl + '/?debug=1&demo=1&splash=none');
  debugWin.on('close', () => rememberWindowOpen('debugOpen', false));
  debugWin.on('closed', () => { debugWin = null; });
}
function createClusterWindow() {
  rememberWindowOpen('clusterOpen', true);
  if (clusterWin) { clusterWin.show(); clusterWin.focus(); return; }
  /* Physical-size scaling . Measured from his 1920x1080
     screenshot: SYNC content is exactly 800x480 (x1036-1835,
     y469-948), matching loadWinSize()'s [800,480] default.
     SYNC 8" 800x480 panel physical width
     8*(5/3)/sqrt(1+(5/3)^2) = 6.86", so his SYNC renders at
     800/6.86 = 116.6 px/inch. Cluster 4.2" 480x272 panel
     physical width 4.2*(480/272)/sqrt(1+(480/272)^2) = 3.65"
     (height 2.07"), ratio 3.65/6.86 = 0.533. Cluster content =
     800*0.533 = 426px wide, 426*272/480 = 241px tall -- smaller
     than native 480x272, as it should be next to a 1:1 SYNC.
     Canvas backing stays 480x272, CSS scales it down
     (cluster.html). Normal framed window, size locked. */
  clusterWin = new BrowserWindow({ ...savedPos('cluster',426,241), width:426, height:241, useContentSize:true, show:false,
    minWidth:426, maxWidth:426, minHeight:241, maxHeight:241,
    resizable:false, maximizable:false, fullscreenable:false,
    title:'Gauge Cluster', autoHideMenuBar:true, backgroundColor:'#000000',
    icon: path.join(__dirname,'..','build','icon.png'),
    webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:path.join(__dirname,'preload.js')} });
  clusterWin.setMenuBarVisibility(false);
  clusterWin.setContentSize(426,241);
  /* No zoom scaling beyond the fixed CSS scale. */
  clusterWin.webContents.setZoomFactor(1);
  clusterWin.webContents.setVisualZoomLevelLimits(1,1);
  clusterWin.webContents.on('zoom-changed',e=>e.preventDefault());
  trackWindowPosition(clusterWin,'cluster',posFile());
  showWhenReady(clusterWin, 'cluster');
  clusterWin.loadURL(baseUrl + '/cluster.html');
  clusterWin.on('close',()=>rememberWindowOpen('clusterOpen', false));
  clusterWin.on('closed',()=>{clusterWin=null});
}
function toggleDebug() {
  if (!debugWin) return createDebugWindow();
  if (debugWin.isVisible()) { debugWin.hide(); rememberWindowOpen('debugOpen', false); }
  else { debugWin.show(); debugWin.focus(); rememberWindowOpen('debugOpen', true); }
}

/* Single instance (launch safety 2026-12-21): if a previous
   instance is alive with hidden/hung windows, a fresh launch
   must surface those windows, not silently do nothing while
   the user concludes the app won't launch. */
const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    launchLog('second-instance: surfacing existing windows');
    for (const w of [syncWin, clusterWin])
      if (w && !w.isDestroyed()) { w.show(); }
    // A debug window the user toggled off stays off.
    if (debugWin && !debugWin.isDestroyed() && debugWin.isVisible()) debugWin.show();
    if (syncWin && !syncWin.isDestroyed()) syncWin.focus();
  });
  app.whenReady().then(() => {
  launchLog('app ready');
  maybeSetupThenStart();
  });
}
function startApp() {
  if (appStarted) return; appStarted = true;
  launchLog('starting server');
  // microphone for Web Speech voice button; no other permissions
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) =>
    cb(perm === 'media' || perm === 'audioCapture'));
  // Durable settings/library-cache file in userData (survives the
  // random localhost port changing localStorage origin each launch).
  if (!process.env.SYNC_ASR_DIR) process.env.SYNC_ASR_DIR = asrDir();
  process.env.SYNC_STATE_FILE =
    path.join(app.getPath('userData'), 'sync2-state.json');
  const { createServer } = require('../server.js');
  const server = createServer();
  server.listen(0, '127.0.0.1', () => {
    baseUrl = `http://127.0.0.1:${server.address().port}`;
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'SYNC', submenu: [
        { label: 'Gauge Cluster', accelerator: 'CmdOrCtrl+G', click: createClusterWindow },
        { label: 'Toggle Debug Window', accelerator: 'CmdOrCtrl+D', click: toggleDebug },
        { label: 'Reload SYNC', accelerator: 'CmdOrCtrl+R', click: () => syncWin && syncWin.reload() },
        { label: 'First-run setup…', click: () => { saveConfig({ ...loadConfig(), forceSetup: true }); app.relaunch(); app.exit(0); } },
        { type: 'separator' }, { role: 'quit' },
      ]},
      { label: 'View', submenu: [
        ...WIN_SIZES.map(([w, h]) => ({
          label: `${w}×${h}` + (h === 900 ? ' (900p)' : h === 1080 ? ' (1080p)' : ''),
          click: () => applyWinSize(w, h),
        })),
        { label: 'Toggle Fullscreen (F11, Esc to exit)', click: () => syncWin && setFullscreen(!syncWin.isFullScreen()) },
      ]},
    ]));
    launchLog('server listening ' + baseUrl + ', creating windows');
    createSyncWindow(); // SYNC always; debug (Ctrl+D) and cluster
    // (Ctrl+G) reopen only if they were open when the app last quit.
    const winCfg = loadConfig();
    if (winCfg.debugOpen) createDebugWindow();
    if (winCfg.clusterOpen) createClusterWindow();
  });
}
app.on('window-all-closed', () => app.quit());
app.on('before-quit', e => {
  if (!gotInstanceLock || goodbyeState === 'done') return;
  e.preventDefault();
  beginGoodbye(() => app.quit());
});
