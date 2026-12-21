'use strict';
/* SYNC 2 fake-backend JS host. Owns files/audio/voice/debug UI.
   AS2 shim (bootstrap.swf) owns fake Plugins.* and talks here via
   ExternalInterface: window.syncHost(kind,a,b,c) <- AS, hostEvent() -> AS. */
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const WINMODE = params.get('clean') === '1' ? 'clean' : params.get('debug') === '1' ? 'debug' : 'main';
const bc = ('BroadcastChannel' in window) ? new BroadcastChannel('sync2-debug') : null;
/* Debug window has no speakers of its own in the two-window layout: every
   audible action is forwarded to the clean SYNC window (which owns audio).
   Previously debug was simply muted (volume=0), so manual prompt/audio-
   browser playback was silent and only unmuted TTS was heard. */
function remoteAudio(fn, args) {
  if (WINMODE === 'debug' && bc) { bc.postMessage({ t: 'cmd', fn, args }); return true; }
  return false;
}
const state = {
  player: null, ready: false, brand: params.get('brand') || localStorage.getItem('sync2-brand') || 'Ford',
  tracks: [], currentTrack: -1, volume: 0.8, doorOpen: false, reverse: false,
  distract: false, swfs: [], warnings: [], prompts: [], sounds: [], packages: null,
  crashTimer: null, logLines: [], heading: 45, outsideTempF: 72, navDest: '', driveTimer: null, ttsLines: [],
  _elemOwner: 'usb',   // who owns <audio id=mediaAudio>: 'usb' queue or 'cd'
  /* Cluster call mirror: idle|ringing|outgoing|active. Ringing from
     hostEvent phone/incoming intercept; active only from AS phoneState
     (cluster Accept -> phone/answer -> AS PhoneAnswer -> call=2). */
  call: { state: 'idle', name: '', number: '', ringingSince: null,
          startedAt: null, muted: false, hold: false, privacy: false },
  callActive: false,
  _usbSaved: null,     // {index,time} to restore after CD takes the element
  /* Real audio CD (server /api/cd/*; see cd/README.md). present=false ->
     SYNC CD source keeps the no-disc state in the AS shim, as before. */
  cd: { present: false, supported: null, discKey: null, discId: null,
        drive: null, artist: '', album: '', art: '', metaSource: 'none',
        tracks: [], current: 1, playing: false, position: 0,
        resource: 8, active: false, _uiSig: '', _namesSig: '' },
  /* Real Bluetooth Audio (server /api/bt; A2DP sink + AMS
     title/artist/controls, bt/bt.js). Cluster stays metadata-free
     (authentic SYNC 2 cluster BT screen); SYNC what's-playing and
     AUX title/artist getters get the real AMS metadata. */
  bt: { available: false, started: false, opened: false, device: '',
        devices: [], title: '', artist: '', album: '', playing: false,
        duration: 0, elapsed: 0, ams: false, error: '', _sig: '' }
};
/* Vehicle brand: Ford 0 / Mercury 1 / Lincoln 2 (CppmConst). Mercury
   has no 8inchSkins theme in firmware, so it runs the Ford skin with
   Mercury splash, VehicleBrand=1 (SMS signature 351, 911 make slot)
   and blank Home wallpaper only (AS forces Default.png; no Logo
   option, quadrants/UI normal). */
const splashForBrand = b => b === 'Lincoln' ? 'lincoln' : b === 'Mercury' ? 'mercury' : 'ford';
const skinForBrand = b => b === 'Lincoln' ? 'Lincoln' : 'Ford';
const vehicleBrandCode = b => b === 'Mercury' ? 1 : b === 'Lincoln' ? 2 : 0;
const smsSignature = b => 'This SMS was sent from my ' + (['Ford','Mercury','Lincoln'].includes(b) ? b : 'Ford') + '.';
/* Departure per splash selection; Mercury departure is its
   official welcome animation reversed . */
const departKindForSplash = splash => ({ raptor: 'departRaptor',
  lincoln: 'departLincoln', mercury: 'departMercury' }[splash] || 'departFord');

/* ---------------- durable persistence ----------------
   Electron serves on a RANDOM localhost port each launch, so
   localStorage (per-origin) does not survive exit/relaunch. The
   server-side state file (/api/state, userData/sync2-state.json)
   is the source of truth; localStorage is only a mirror/fallback
   for plain-browser use. Clean window owns saving; debug forwards. */
let persist = {};            // loaded server state
let persistLoaded = false;
const persistStats = { loads: 0, saves: 0, lastSaveAt: 0, resumed: 0, resumeSkipped: '' };
window.__sync2PersistStats = persistStats;
let _persistTimer = null, _persistPending = {};
function flushPersist(beacon) {
  _persistTimer = null;
  const body = _persistPending; _persistPending = {};
  if (!Object.keys(body).length) return;
  persistStats.saves++; persistStats.lastSaveAt = Date.now();
  const payload = JSON.stringify(body);
  // sendBeacon survives window close / app quit (fetch races teardown
  // and was losing settings on exit); fetch for normal saves.
  if (beacon && navigator.sendBeacon &&
      navigator.sendBeacon('/api/state', new Blob([payload], { type: 'application/json' })))
    return;
  fetch('/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: payload, keepalive: true }).catch(e => log('persist save err ' + e));
}
function savePersist(patch, immediate) {
  Object.assign(persist, patch);
  // Single writer: the debug window forwards patches to the clean
  // window instead of saving from its stale copy of state (which
  // clobbered brand/splash/phone saved by the clean window).
  if (WINMODE === 'debug' && bc) {
    bc.postMessage({ t: 'persist', patch });
    // Fallback if no clean window is listening (debug-only browser):
    Object.assign(_persistPending, patch);
    if (!_persistTimer) _persistTimer = setTimeout(() => flushPersist(false), 4000);
    return;
  }
  Object.assign(_persistPending, patch);
  if (immediate) { if (_persistTimer) clearTimeout(_persistTimer); flushPersist(false); }
  else if (!_persistTimer) _persistTimer = setTimeout(() => flushPersist(false), 150);
}
async function loadPersist() {
  try {
    const r = await fetch('/api/state');
    if (r.ok) { persist = await r.json(); persistLoaded = true; persistStats.loads++; }
  } catch (e) { log('persist load err ' + e); }
  // localStorage fallback/migration (browser mode, first Electron run)
  const ls = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch (e) { return d; } };
  if (!persist.brand && localStorage.getItem('sync2-brand')) persist.brand = localStorage.getItem('sync2-brand');
  if (!persist.eq) persist.eq = ls('sync2-eq', null);
  if (!persist.voiceSettings) persist.voiceSettings = ls('sync2-voice-settings', null);
  if (!persist.crashCfg) persist.crashCfg = ls('sync2-crash-cfg', null);
  if (persist.bootChime == null && localStorage.getItem('sync2-boot-chime') != null)
    persist.bootChime = localStorage.getItem('sync2-boot-chime') !== '0';
  log('persist loaded: ' + Object.keys(persist).join(','));
  return persist;
}
function applyPersistEarly() {
  // Before splash/ruffle: brand, splash, volume, EQ, boot toggle.
  if (persist.brand && !params.get('brand')) state.brand = persist.brand;
  if (typeof persist.volume === 'number') state.volume = Math.max(0, Math.min(1, persist.volume));
  if (persist.eq) Object.assign(eqState, persist.eq);
  if (typeof persist.outsideTempF === 'number') state.outsideTempF = persist.outsideTempF;
  if (typeof persist.heading === 'number') state.heading = persist.heading;
  // Settings (incl. prompt/voice volume) are parsed before the async
  // persist load, so re-apply them here or Samantha's volume reset
  // to 20/20 every boot until a slider was touched .
  if (persist.settings && state.settings) Object.assign(state.settings, persist.settings);
}
let _exitFlushed = false;
const flushOnExit = () => {
  if (_exitFlushed) return; _exitFlushed = true;
  try { saveLastTrack(false); } catch (e) {}
  if (WINMODE !== 'debug') Object.assign(_persistPending, { volume: state.volume });
  if (_persistTimer) clearTimeout(_persistTimer);
  flushPersist(true); // sendBeacon: survives quit
};
addEventListener('beforeunload', flushOnExit);
addEventListener('pagehide', flushOnExit);
function log(msg, cls) {
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  state.logLines.push(line); if (state.logLines.length > 800) state.logLines.shift();
  const el = $('log');
  if (el && (cls !== 'trace' || $('logTrace').checked)) {
    el.textContent += line + '\n'; el.scrollTop = el.scrollHeight;
  }
  console.log('[sync2]', msg);
}
function hostEvent(kind, a, b, c) {
  /* Steering-wheel / voice / debug transport reaches the AS shim through
     here (mediaPlay play|pause|next|prev, dispatched by resource in AS).
     When the CD source is active and a real disc is in the drive, mirror
     the same transport onto the real CD. On-screen SWF transport buttons
     call MediaCommands directly in AS and are NOT visible here yet -
     they need the AS shim to call syncHost('cd', action) (handled below). */
  if (kind === 'phone' && a === 'rename' && WINMODE !== 'debug')
    savePersist({ phoneName: b }, true);
  if (kind === 'phone' && (a === 'connect' || a === 'disconnect') && WINMODE !== 'debug')
    savePersist({ phone: { ...(persist.phone || {}), connected: a === 'connect' } });
  // Valet lock: entertainment stays OFF (boot/viewSet entOn
  // must not undo it; the user).
  if (kind === 'entOn' && state.valet && WINMODE !== 'debug') kind = 'entOff';
  clusterHostEventIntercept(kind, a, b); // cluster call/climate mirror
  if (kind === 'mediaPlay' && state.cd.active && state.cd.present &&
      ['play', 'pause', 'next', 'prev'].includes(a) && WINMODE !== 'debug')
    cdTransport(a);
  // Bluetooth Audio transport (voice/wheel/debug mediaPlay while BT
  // is the source): real AMS remote command to the iPhone. AS still
  // receives it below for btOpMode/UI; USB element untouched.
  if (kind === 'mediaPlay' && WINMODE !== 'debug' &&
      ['play', 'pause', 'next', 'prev'].includes(a) &&
      typeof voiceState !== 'undefined' && voiceState.audio &&
      voiceState.audio.source === 'BT') {
    if (a === 'pause' || a === 'play')
      cancelVoiceHoldResume('BT ' + a);
    if (a === 'pause' && state._crashMusic) state._crashMusic.btWasPlaying = false;
    btPost(a);
  }
  if (WINMODE === 'debug' && !hostEvent._local) {
    // Debug controls drive the CLEAN window; the debug window's own
    // player is only the decorative Settings scene and must not
    // receive control events (it would navigate away from Settings).
    if (bc && !hostEvent._remote) bc.postMessage({ t: 'hostEvent', kind, a, b, c });
    return;
  }
  if (!state.player) { log('hostEvent before player: ' + kind); return; }
  try { state.player.ruffle().callExternalInterface('hostEvent', kind, a, b, c); }
  catch (e) { log('hostEvent err ' + kind + ': ' + e); }
}
const notify = (name, enc) => hostEvent('notify', name, enc);
/* ---- Real Bluetooth Audio (server /api/bt) ----
   Backend spawns with the server (= SYNC open, StartAsync sink
   advertisement). This window: OpenAsync on BT source select,
   close on source-away, poll AMS title/artist/playing and push
   changes into AS (btMeta) for AUX getters/announce. Debug window
   never polls/posts (debug preserved; clean window owns BT). */
function btPost(action, extra) {
  if (WINMODE === 'debug') return Promise.resolve(null);
  return fetch('/api/bt', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...(extra || {}) }) })
    .then(r => r.json()).catch(e => { log('bt POST failed: ' + e); return null; });
}
/* Volume wheel tie : BT music bypassed state.volume
   entirely (A2DP at Windows/iPhone volume). The wheel level now
   goes to the backend, which scales the A2DP SNK WASAPI session
   to wheel x duck-factor -- same math as the USB element
   (a.volume = state.volume * 0.25 while ducked), so wheel moves
   during a Samantha/call/crash duck move the ducked level and
   unduck lands on the new wheel level. Sent on every wheel
   change (coalesced 50ms for slider drags), on BT select, and
   at boot with the restored volume; backend retains it across
   source away/back, dropout recovery and theme reboot, and
   restores the session's original mixer level on close/quit. */
let _btVolTimer = null;
function btSyncVolume(immediate) {
  if (WINMODE === 'debug') return;
  const send = () => { _btVolTimer = null;
    btPost('volume', { level: state.volume }); };
  if (immediate) { if (_btVolTimer) clearTimeout(_btVolTimer); send(); return; }
  if (_btVolTimer) clearTimeout(_btVolTimer);
  _btVolTimer = setTimeout(send, 50);
}
/* Entertainment debug More toggles , both
   default OFF = stock SYNC 2: BT album art via Gracenote-style
   iTunes lookup (server /api/bt-art, cached), and BT title/artist
   on the gauge cluster like USB (device name on top). */
const btArtEnabled = () => !!persist.btAlbumArt;
const btClusterEnabled = () => !!persist.btClusterMeta;
function setBtToggle(which, v) {
  // Separate toggles . Cluster toggle must NOT force a btMeta
  // resend/announce -- that recreated the player screen and the
  // art dedupe then blocked re-firing the cover. Art toggle
  // must not touch the cluster broadcast either.
  if (which === 'btArt') {
    savePersist({ btAlbumArt: !!v }, true);
    log('debug toggle btArt ' + (v ? 'ON' : 'OFF (stock)'));
    btForceMetaRefresh('btArt-toggle');
    if (WINMODE !== 'debug') pollBt();
  } else {
    savePersist({ btClusterMeta: !!v }, true);
    log('debug toggle btCluster ' + (v ? 'ON' : 'OFF (stock)'));
    clusterBroadcast();
  }
}
let _btArtUrl = '', _btArtKey = '';
async function btArtFor(s) {
  if (!btArtEnabled() || !s.title || !s.artist) { _btArtUrl=''; _btArtKey=''; return ''; }
  const key = [s.artist, s.album, s.title].join('|').toLowerCase();
  if (key === _btArtKey) return _btArtUrl;
  _btArtKey = key; _btArtUrl = '';
  try {
    const r = await fetch('/api/bt-art', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: s.title, artist: s.artist, album: s.album }) });
    const j = await r.json();
    if (_btArtKey === key) _btArtUrl = j.art || '';
    log('bt album art ' + (_btArtUrl ? 'hit ' + (j.matched || '') +
        (j.cached ? ' (cached)' : '') : 'none (' + (j.why || '') + ')'));
  } catch (e) { log('bt album art lookup err ' + e); }
  return _btArtUrl;
}
let _btSourceOpen = false;
/* Samantha/ringtone duck over BT: TURN DOWN, never pause . Backend ducks the
   WASAPI session volume of its own A2DP stream to 25% (same ratio
   as the media-element duck) and restores the exact original. */
let _btDucked = false;
/* Theme/brand reboot hold : changing themes
   reboots SYNC, so Bluetooth Audio must reboot with it. Before,
   restartSync never touched BT: _btSourceOpen stayed true, the
   A2DP stream kept playing through departure/boot, the resume
   path's btSourceChanged(true) early-returned as a no-op, and
   pollBt's metadata signature never changed, so the fresh AS
   scene never received btMeta (UI stuck Unknown/stale --
   intermittent because a track change during boot healed it).
   Suspend = AMS pause + A2DP close before departure; hold blocks
   the restored AS sourceState from reopening mid-boot;
   maybeResumeLastSong clears the hold, reopens (autoplay) and
   forces a metadata resend to the new scene. */
let _btRebootHold = false;
function btForceMetaRefresh(why) {
  if (!state.bt) state.bt = {};
  state.bt._sig = '';
  state.bt._sentDevice = '\0' + (why || 'refresh');
}
async function btSuspendForReboot(reason) {
  if (WINMODE === 'debug') return;
  btForceMetaRefresh(reason || 'reboot');
  if (!_btSourceOpen) return;
  _btSourceOpen = false;
  _btDucked = false; // backend close() unducks; never leave turned down
  _btRebootHold = true;
  if (voiceHold) voiceHold.btWasPlaying = false;
  if (state._crashMusic) state._crashMusic.btWasPlaying = false;
  log('bt reboot suspend (' + (reason || 'restart') +
      '): pause + close, resume after boot');
  await btPost('pause');
  await btPost('close');
}
function btSourceChanged(isBt) {
  if (WINMODE === 'debug') return;
  if (isBt && _btRebootHold && bootSeq && !bootSeq.resumeDone) {
    // Restored AS state re-selecting BT during boot: remember it,
    // but stay closed/silent until boot resume (after safety line).
    log('bt source selected during reboot hold -> deferred to boot resume');
    return;
  }
  if (!isBt) _btRebootHold = false;
  if (isBt === _btSourceOpen) return;
  _btSourceOpen = isBt;
  if (isBt) {
    state.bt._sig = ''; // force btMeta resend+announce on select
    // Source away/back : BT album art did not
    // reappear until the toggle was cycled. The immediate resend
    // can land before the recreated player screen settles, so
    // resend once more after it does (AS dedupe is clip-identity
    // aware, so this re-fires art into the new clip only).
    setTimeout(() => {
      if (_btSourceOpen) { btForceMetaRefresh('bt-reselect'); pollBt(); }
    }, 1200);
  }
  else if (_btDucked) { _btDucked = false; btPost('unduck'); }
  if (voiceHold) voiceHold.btWasPlaying = false;
  if (!isBt && state._crashMusic) state._crashMusic.btWasPlaying = false;
  log('bt source ' + (isBt ? 'selected -> OpenAsync' : 'away -> close'));
  if (isBt) btSyncVolume(true); // wheel level lands before/with open
  btPost(isBt ? 'open' : 'close');
  // Selected (autoplay) while Samantha/voice session is already
  // ducking: turn it down as it starts; restore at duck zero.
  try {
    if (isBt && duckCount > 0) { _btDucked = true;
      btPost('duck', { level: 0.25 });
      log('bt duck: turned down on select during Samantha/voice'); }
  } catch (e) { /* duckCount TDZ at very early boot */ }
}
async function pollBt() {
  if (WINMODE === 'debug') return;
  try {
    const r = await fetch('/api/bt/status');
    if (!r.ok) return;
    const s = await r.json();
    for (const k of ['title','artist','album'])
      if (s[k] === 'null' || s[k] === 'undefined') s[k] = '';
    const metaSig = [s.title, s.artist, s.album, s.playing, s.opened,
                     s.device, Math.round(s.duration || 0),
                     btArtEnabled() ? 'art' : 'noart'].join('|');
    const diagSig = [s.available, s.started, s.opened, s.device,
      JSON.stringify(s.devices || []), s.a2dpStatus, s.a2dpSources,
      s.a2dpStartedSources, s.noA2dpSource, s.ams,
      JSON.stringify(s.errors || {})].join('|');
    Object.assign(state.bt, s);
    if (diagSig !== state.bt._diagSig) {
      state.bt._diagSig = diagSig;
      log('bt state available=' + s.available +
          ' started=' + s.started + ' opened=' + s.opened +
          ' a2dpStatus=' + s.a2dpStatus +
          ' a2dpSources=' + s.a2dpSources +
          ' a2dpStartedSources=' + s.a2dpStartedSources +
          ' noA2dpSource=' + s.noA2dpSource +
          ' device=' + JSON.stringify(s.device || '') +
          ' devices=' + JSON.stringify(s.devices || []) +
          ' ams=' + s.ams +
          ' errors=' + JSON.stringify(s.errors || {}));
    }
    if ((metaSig !== state.bt._sig ||
         (s.device || '') !== (state.bt._sentDevice || '')) && state.player) {
      state.bt._sentDevice = s.device || '';
      state.bt._sig = metaSig;
      log('bt metadata title=' + JSON.stringify(s.title) +
          ' artist=' + JSON.stringify(s.artist) +
          ' playing=' + s.playing);
      // AS btMeta: title/artist/album/duration/playing for AUX
      // getters + announce (object stays AVRCP_SUPP_BT 12).
      const art = await btArtFor(s);
      hostEvent('btMeta', s.title || '', s.artist || '',
        (s.album || '') + '|' + Math.round(s.duration || 0) +
        '|' + (s.playing ? '1' : '0') + '|' +
        String(s.device || '').replace(/\|/g, '/') + '|' + art);
    }
  } catch (e) { /* server restarting; next poll retries */ }
}
if (WINMODE !== 'debug') setInterval(pollBt, 1000);
/* Debug Settings scene: local-only events for the decorative second
   SYNC instance in the debug window (never forwarded to clean). */
let debugSceneScreen = '';
let _debugBounceTimer = null;
let _debugMenuApplied = '';
/* Debug corner entertainment label follows the CLEAN window's
   valet state : valet = Entertainment Off in
   debug too, while debug itself stays usable (valet-exempt).
   Fed by the clean window's clusterState heartbeat. */
function debugEntLabel() {
  sceneHostEvent(state._debugValet ? 'entOff' : 'entOn', '');
  if (state._debugValet) sceneHostEvent('debugNowPlaying', '', '');
  state._debugNowPlaying = null; // heartbeat resends title when allowed
}
function sceneHostEvent(kind, a, b, c) {
  hostEvent._local = true;
  try { hostEvent(kind, a, b, c); } finally { hostEvent._local = false; }
}
function setupDebugScene() {
  // NO HTML overlay : debug window is only the
  // 800x480 real Settings scene; controls are native AS2 clips
  // (DebugShim.as). Hidden panel DOM stays as action plumbing only.
  const scene = $('debugScene');
  if (!scene) return;
  scene.hidden = false;
  $('debugSceneStage').appendChild($('stage')); // real bootstrap stage
  const fit = () => {
    const sc = Math.min(scene.clientWidth / 800, scene.clientHeight / 480) || 1;
    const st = $('debugSceneStage');
    st.style.left = ((scene.clientWidth - 800 * sc) / 2) + 'px';
    st.style.top = ((scene.clientHeight - 480 * sc) / 2) + 'px';
    st.style.transform = `scale(${sc})`;
  };
  addEventListener('resize', fit); fit();
  log('debug Settings scene: native AS2 controls, no HTML overlay');
}
function debugScenePhone() {
  // Corner reads just "Phone" : device renamed Phone and
  // DebugShim tick forces txtButtonLabel to "Phone" (native text
  // would be "<device> Connected").
  sceneHostEvent('phone', 'rename', 'Phone');
  sceneHostEvent('phone', 'connect');
}
/* Brand change reboots the debug companion into the matching theme
   : departure of the old brand, DM8 open,
   maintenance (startRuffle reloads bootstrap with the new brand's
   8inchSkins syncRoot, so backgrounds/assets are that brand's),
   then the brand welcome splash. No chimes/99041 in debug, same
   as its initial boot. Deduped: a debug-initiated change forwards
   to clean, whose broadcast back here must not reboot twice. */
let _debugRebootTarget = null;
let _debugRebooting = false;
async function rebootDebugTheme(brand, splash, force) {
  if (WINMODE !== 'debug') return;
  splash = splash || splashForBrand(brand);
  if (_debugRebooting) { log('debug reboot already running — ignored duplicate'); return; }
  if (!force && (brand === state._sceneBrand || brand === _debugRebootTarget)) {
    log('debug theme already ' + brand + ' — no reboot');
    return;
  }
  _debugRebooting = true;
  _debugRebootTarget = brand;
  _debugShutdown = false; // power-on/restart clears shutdown state
  $('powerOff')?.classList.remove('on');
  const oldSplash = $('splashSel').value;
  state.brand = brand;
  localStorage.setItem('sync2-brand', brand);
  $('brandSel').value = brand;
  const b2 = $('brandSel2'); if (b2) b2.value = brand;
  $('splashSel').value = splash;
  const s2 = $('splashSel2'); if (s2) s2.value = splash;
  document.body.classList.add('debugbooting');
  _debugMenuApplied = ''; debugSceneScreen = '';
  if (_debugBounceTimer) { clearTimeout(_debugBounceTimer); _debugBounceTimer = null; }
  log('debug theme reboot -> ' + brand + ' (splash ' + splash + ')');
  try {
    await playSplash(departKindForSplash(oldSplash));
    await playBootOrder(splash, null);
  } finally {
    document.body.classList.remove('debugbooting');
    _debugRebootTarget = null;
    _debugRebooting = false;
    log('debug theme reboot done — ' + brand + ' Settings scene');
  }
}
/* Restart SYNC also restarts the debug companion :
   same departure -> DM8 -> maintenance -> welcome splash -> Settings
   main, no chimes/99041 in debug. Guarded by _debugRebooting so the
   debug-initiated path + clean window broadcast don't double-boot. */
/* Shutdown SYNC also shuts down the debug companion : official departure animation, then the same
   power-off screen the clean window shows. Deduped: a
   debug-initiated shutdown runs this locally AND receives the
   clean window's shutdownCompanions broadcast. */
let _debugShutdown = false;
async function shutdownDebugCompanion() {
  if (WINMODE !== 'debug' || _debugShutdown) return;
  _debugShutdown = true;
  log('debug companion shutdown (with SYNC)');
  const dk = departKindForSplash($('splashSel')?.value);
  await playSplash(dk);
  $('powerOff').classList.add('on');
}
function restartDebugCompanion() {
  if (WINMODE !== 'debug') return;
  const cur = $('splashSel')?.value;
  const splash = ['ford','lincoln','raptor','mercury'].includes(cur) ? cur
    : splashForBrand(state.brand);
  log('debug companion restart (with SYNC)');
  rebootDebugTheme(state.brand, splash, true);
}
function debugSceneReady() {
  log('debug scene bootstrap ready');
  // Enable NOW, not after the 2.5s vals delay: DebugShim.enabled
  // is what exempts this instance from the valet lock, and until
  // it flips the tick forces the PIN screen here, then the JS
  // bounce yanks it to Settings -- random screens during boot
  // whenever a valet PIN is persisted .
  sceneHostEvent('debugScene', '1');
  setTimeout(() => {
    debugScenePhone();
    sceneHostEvent('debugScene', '1'); // native AS2 debug rows
    const cc = persist.crash || {};
    const dv = { lat: cc.lat ?? $('crashLat')?.value, lon: cc.lon ?? $('crashLon')?.value,
      deltaV: cc.deltaV ?? $('crashDeltaV')?.value, impact: cc.impact ?? $('crashImpact')?.value,
      airbag: (cc.airbag ?? $('crashAirbag')?.checked) ? 1 : 0,
      seatbelt: (cc.seatbelt ?? $('crashSeatbelt')?.checked) ? 1 : 0,
      outsideTemp: state.outsideTempF, heading: state.heading,
      phoneName: persist.phoneName || "My iPhone",
      wake: wakeEnabled() ? 1 : 0, bootChime: bootChimeEnabled() ? 1 : 0,
      btArt: btArtEnabled() ? 1 : 0, btCluster: btClusterEnabled() ? 1 : 0,
      brand: state.brand, splash: $('splashSel')?.value || 'ford', lastHeard: state.lastHeard || '(nothing yet)' };
    sceneHostEvent('debugVals', Object.entries(dv).map(([k,v]) => k + '=' + encodeURIComponent(v ?? '')).join('&'));
    const clean = v => String(v ?? '').replace(/[\t\n]/g, ' ');
    sceneHostEvent('debugList', 'scene', allForceEntries()
      .map(e => [clean(e.label), clean(e.state || ''), clean(e.url)].join('\t')).join('\n'));
    sceneHostEvent('debugList', 'samantha', state.prompts
      .map(pr => [clean(pr.id), clean(pr.description || '')].join('\t')).join('\n'));
    debugEntLabel(); // Entertainment, or Entertainment Off in valet
    state._debugNowPlaying = null; // heartbeat resends title/icon to ready scene (cache was poisoned pre-player)
    sceneHostEvent('climate', 'set', 'power=0'); // Climate Off corner
    sceneHostEvent('vehicle', 'set', `heading=${state.heading}&outsideTemp=${state.outsideTempF}&speed=0`);
  }, 2500);
  if (!state._sceneVehIv) state._sceneVehIv = setInterval(() =>
    sceneHostEvent('vehicle', 'set', `heading=${state.heading}&outsideTemp=${state.outsideTempF}&speed=0`), 8000);
}
/* Debug watchdog . The debug
   scene can miss its one-shot bounce/enable when the window boots
   occluded (Chromium throttles Ruffle; maintenance times out and
   uncovers Home) or a brand reboot races the viewSets. Whatever
   the trigger, the debug window must self-heal to the debug menu:
   Home/PIN/stuck-booting after boot -> re-enable DebugShim and
   force Menu.Settings; already on Menu.Settings -> re-enable only
   (AS ensure() is a no-op when debug rows are already applied, so
   this never yanks a sub-page). Never during a theme reboot or
   shutdown companion sequence. */
function debugWatchdog() {
  if (WINMODE !== 'debug' || _debugRebooting || _debugShutdown) return;
  if (document.body.classList.contains('debugbooting')) return;
  if (!state.player) return;
  const scr = debugSceneScreen || '';
  if (/^Home(\.|$)/.test(scr) || /EnableValetMode/.test(scr) ||
      scr === '' || scr === 'booting…') {
    log('debug watchdog: scene on ' + (scr || '(none)') +
      ' — forcing debug menu');
    sceneHostEvent('debugScene', '1');
    sceneHostEvent('forceState', 'Menu.Settings', '');
  } else if (scr === 'Menu.Settings') {
    sceneHostEvent('debugScene', '1');
  }
}
if (WINMODE === 'debug') {
  setInterval(debugWatchdog, 3000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) setTimeout(debugWatchdog, 800);
  });
}
/* AppConsole ACStates queues ONE pending state while a transition
   runs and replays it later; a forceState burst (Display>Sound>
   Display) ended on Sound with missing content, and the queued
   Display replayed stale after a later PhoneSettings jump
   (pile-up audit 2026-12-18). Coalesce bursts here: latest wins,
   spaced 1200ms so transitions settle; intermediates dropped.
   Redundant re-forces of the screen already shown / in flight /
   queued are dropped outright, NOT coalesced: voice-settings apply()
   re-forced VoiceControl after every toggle, so a following
   "display settings" queued behind a no-op transition and the AS
   queue replayed VoiceControl over it (display routing failure,
   flaky in spot-check). Asking for the current screen also cancels
   a queued different destination (latest wins). */
let _forceAt = 0, _forceTimer = null, _forcePending = null;
let _forceLast = null, _forceFrom = null;
const forceState = s => { if (s === 'Media') s = 'Media.MediaPlayer';
  // Valet lock: Home/Settings/Information/etc. must not escape
  // the PIN screen (native corner taps blocked in NavShim).
  if (state.valet && WINMODE !== 'debug' && !/EnableValetMode|EmergencyAssist/.test(s)) {
    log('forceState blocked valet-locked -> ' + s); return; }
  const now = Date.now();
  if (s === _forcePending) { log('forceState dup queued ' + s); return; }
  if (s === state.screen) {
    if (_forcePending) { log('forceState ' + s + ' current, cancel queued ' + _forcePending);
      _forcePending = null; }
    else log('forceState dup current ' + s);
    return;
  }
  if (s === _forceLast && now - _forceAt < 1200 && state.screen === _forceFrom) {
    log('forceState dup in-flight ' + s); return;   // transition not landed yet
  }
  if (now - _forceAt < 1200) {
    _forcePending = s;
    if (!_forceTimer) _forceTimer = setTimeout(() => {
      _forceTimer = null; const p = _forcePending; _forcePending = null;
      if (p) forceState(p);
    }, 1200 - (now - _forceAt));
    log('forceState coalesced ' + s);
    return;
  }
  _forceAt = now; _forceLast = s; _forceFrom = state.screen;
  log('forceState ' + s);
  // During a voice session the change is VR-driven: fromVR keeps the real
  // VUI popup/VoiceConsoleObject up (AppConsole.ActivateApp hides them otherwise).
  hostEvent('forceState', s, (typeof voiceSession !== 'undefined' && voiceSession) ? 'fromVR' : '');
  if (s === 'Media.MediaPlayer') setTimeout(() => hostEvent('mediaAnnounce'), 900); };

/* ---------------- audio: beep / chime / prompts / TTS ---------------- */
let actx = null;
function audioCtx() {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended')
    actx.resume().catch(e => log('AudioContext resume rejected: ' + e.name + ' ' + e.message));
  return actx;
}
/* Master gain: every WebAudio source (beep/chime/dtmf/tone, prompt
   recordings) routes through here so wheel/debug/voice volume
   changes apply live, including mid-prompt. Music/CD use the media
   element volume (EQ chain), TTS uses utterance.volume. */
function masterGain() {
  const ctx = audioCtx();
  if (!state._masterGain) {
    state._masterGain = ctx.createGain();
    state._masterGain.gain.value = state.volume;
    state._masterGain.connect(ctx.destination);
  }
  return state._masterGain;
}
/* System Prompt Volume / Voice Control Volume (Settings): Samantha
   prerecorded prompts + TTS route through promptGainNode. Slider
   value 20 = unity (CERF bar ~half). BOTH sliders cascade into her
   gain: Voice Control Volume previously updated state only, so the
   softer/louder sample (99100/99101) played at unchanged volume
   . */
state.settings = Object.assign({ promptVolume: 20, voiceVolume: 20,
  beep: true, language: 0, distance: 1, temperature: 1,
  interactionMode: 0, confirmationPrompts: 0,
  mediaCandidateLists: 0, phoneCandidateLists: 0 },
  (typeof persist !== 'undefined' && persist.settings) || {});
function samanthaGain() {
  const pv = Number(state.settings && state.settings.promptVolume);
  const vv = Number(state.settings && state.settings.voiceVolume);
  const p = isFinite(pv) ? pv / 20 : 1;
  const v = isFinite(vv) ? vv / 20 : 1;
  return Math.max(0, Math.min(2, p * v));
}
/* Bluetooth Audio bypassed BOTH state.volume and duckMedia: the
   A2DP stream sounded at Windows/iPhone volume, not through the
   media element, while Samantha is scaled by masterGain
   (state.volume) x samanthaGain() (unity at 20/20) and recorded
   prompts carry another -3 dB (decodeAdpcm 0.71) -- so over BT
   music she was buried . Fix: duckMedia now turns
   the BT session volume down/restores it (below, never pauses),
   her base prompt gain is
   raised +3.5 dB everywhere, with a further +2.6 dB while BT is
   the open source (~+6 dB total there). A limiter-style
   compressor sits in the prompt chain so the boosts (or maxed
   20->40 sliders, gain cap 2) raise her average level without
   clipping/distortion. */
const SAMANTHA_BASE_BOOST = 1.5;
const SAMANTHA_BT_BOOST = 1.35;
function samanthaBtBoost() {
  return (typeof _btSourceOpen !== 'undefined' && _btSourceOpen &&
          state.bt && state.bt.opened) ? SAMANTHA_BT_BOOST : 1;
}
function promptGainNode() {
  const ctx = audioCtx();
  if (!state._promptGain) {
    state._promptGain = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 18;
    comp.ratio.value = 12; comp.attack.value = 0.003;
    comp.release.value = 0.18;
    state._promptComp = comp;
    state._promptGain.connect(comp); comp.connect(masterGain());
  }
  state._promptGain.gain.value = samanthaGain() * SAMANTHA_BASE_BOOST * samanthaBtBoost();
  return state._promptGain;
}
function tone(freq, t0, dur, gain = 0.18, type = 'sine') {
  const ctx = audioCtx(), o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(gain, ctx.currentTime + t0);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t0 + dur);
  o.connect(g).connect(masterGain());
  o.start(ctx.currentTime + t0); o.stop(ctx.currentTime + t0 + dur + 0.02);
}
/* Tap beep / chime: native-generated in the car (SyncUtil.Beep -> host),
   no original file exists in the image. public/assets/beep.wav is a real
   SYNC 3 touch-beep recording (662 Hz, same beep as SYNC 2 per the user,
   approved 2026-12-16); chime.wav still synthesized. Both replaceable
   by filename. Synthesized fallback below if an asset fails to load. */
const assetCache = {};
async function playAsset(name, waitForEnd = false, viaPrompt = false) {
  const ctx = audioCtx();
  if (!(name in assetCache)) {
    try {
      const res = await fetch('assets/' + name);
      if (!res.ok) throw new Error('asset ' + res.status);
      assetCache[name] = await ctx.decodeAudioData(await res.arrayBuffer());
    } catch (e) { assetCache[name] = null; }
  }
  if (!assetCache[name]) return false;
  const src = ctx.createBufferSource(); src.buffer = assetCache[name];
  // viaPrompt (ringtone through prompt chain):
  // official Ringtone1 prompt (89500) -- prompt/voice sliders,
  // BT boost and limiter -- instead of masterGain alone, so both
  // ringtones sit at the same level over Bluetooth Audio.
  src.connect(viaPrompt ? promptGainNode() : masterGain()); src.start();
  if (!waitForEnd) return true;
  return new Promise(resolve => {
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(true); } };
    src.onended = done;
    // Never let a suspended/blocked AudioContext stall the boot line.
    setTimeout(done, Math.ceil(assetCache[name].duration * 1000) + 1000);
  });
}
function beep() { if (state.settings && state.settings.beep === false) { log('beep suppressed (Touch Beep Off)'); return; } if (remoteAudio('beep', [])) return; playAsset('beep.wav').then(ok => { if (!ok) tone(1568, 0, 0.07, 0.12); }); }
/* Official PhoneRinger/TextNotifications SWFs render lists; no HTML picker . */
/* Chime asset by brand: Ford (incl. Raptor splash) -> chime.wav,
   Lincoln -> chime-lincoln.wav, falling back to the Ford chime.wav
   while that asset does not exist yet, then to synth tones. Warning
   popups reach here via AS MessageCenter_Chime -> syncHost('chime'),
   so they keep chiming exactly as before (Ford: chime.wav). */
const chimeStats = { calls: 0, assets: [], played: [], fallbacks: 0 };
window.__sync2ChimeStats = chimeStats;
const chimeAssetForBrand = brand =>
  String(brand).toLowerCase() === 'lincoln' ? 'chime-lincoln.wav' : 'chime.wav';
async function playChimeAsset(asset, waitForEnd = false) {
  if (await playAsset(asset, waitForEnd)) { chimeStats.played.push(asset); return true; }
  if (asset !== 'chime.wav') {
    chimeStats.fallbacks++;
    log('chime asset ' + asset + ' missing — falling back to chime.wav');
    if (await playAsset('chime.wav', waitForEnd)) { chimeStats.played.push('chime.wav'); return true; }
  }
  tone(880, 0, 0.22, 0.16); tone(659, 0.24, 0.34, 0.16);
  chimeStats.played.push('(synth)');
  if (waitForEnd) await new Promise(r => setTimeout(r, 620));
  return false;
}
/* A single chime resolves once it has STARTED, preserving existing
   caller behavior. With repeatCount > 1, each repeat waits for the
   previous chime to finish, so repeats never overlap; the returned
   promise then resolves after the final repeat. assetOverride is for
   the boot chime, where splash kind (ford/raptor/lincoln) picks it. */
async function chime(id, assetOverride, repeatCount = 1, onRepeat) {
  if (remoteAudio('chime', [id, assetOverride, repeatCount])) return false;
  const asset = assetOverride || chimeAssetForBrand(state.brand);
  const repeats = Math.max(1, Math.floor(Number(repeatCount) || 1));
  let result = false;
  for (let i = 0; i < repeats; i++) {
    if (onRepeat) onRepeat(i + 1, repeats, asset);
    chimeStats.calls++; chimeStats.assets.push(asset);
    log('chime ' + id + ' (' + asset + ')' + (repeats > 1 ? ' ' + (i + 1) + '/' + repeats : ''));
    result = await playChimeAsset(asset, repeats > 1);
  }
  if (String(id) === '3') setTimeout(() => playChimeAsset(asset), 620);
  return result;
}
function dtmf(d) {
  const rows = { '1':[697,1209],'2':[697,1336],'3':[697,1477],'4':[770,1209],'5':[770,1336],
    '6':[770,1477],'7':[852,1209],'8':[852,1336],'9':[852,1477],'*':[941,1209],'0':[941,1336],'#':[941,1477] };
  const f = rows[d]; if (f) { tone(f[0], 0, 0.15, 0.1); tone(f[1], 0, 0.15, 0.1); }
}
/* IMA ADPCM, 4-bit LOW-nibble first, mono 22050 Hz. Verified: low-first
   decodes intelligibly (Whisper transcripts + the user listening); high-first
   was garbled loud noise — that was the 'Samantha silent/wrong' bug. */
const IMA_STEP = [7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
const IMA_IDX = [-1,-1,-1,-1,2,4,6,8,-1,-1,-1,-1,2,4,6,8];
function decodeAdpcm(bytes) {
  const out = new Float32Array(bytes.length * 2);
  let pred = 0, idx = 0;
  for (let i = 0; i < bytes.length; i++) {
    for (let half = 0; half < 2; half++) {
      const nib = half === 0 ? bytes[i] & 15 : (bytes[i] >> 4) & 15;
      const step = IMA_STEP[idx];
      let diff = step >> 3;
      if (nib & 4) diff += step;
      if (nib & 2) diff += step >> 1;
      if (nib & 1) diff += step >> 2;
      pred += (nib & 8) ? -diff : diff;
      pred = Math.max(-32768, Math.min(32767, pred));
      idx = Math.max(0, Math.min(88, idx + IMA_IDX[nib]));
      out[i * 2 + half] = pred / 32768 * 0.71;   // -3 dB headroom
    }
  }
  return out;
}
function decodePcm(bytes) {
  const n = Math.floor(bytes.length / 2), out = new Float32Array(n), dv = new DataView(bytes.buffer, bytes.byteOffset);
  for (let i = 0; i < n; i++) out[i] = dv.getInt16(i * 2, true) / 32768;
  return out;
}
const promptCache = {};
function findSound(id) {
  id = String(id);
  const s = state.sounds;
  const cands = [
    `Nuance/VCA/data/ENU/run/soundfiles/${id}_ENU.adpcm`,
    `Nuance/VCA/data/ENU/run/soundfiles/${id}.adpcm`,
    `Nuance/VCA/data/common/run/soundfiles/ENU/${id}.adpcm`,
    `Nuance/VCA/data/common/run/soundfiles/${id}.pcm`,
    `Nuance/VCA/data/common/run/soundfiles/${id}.adpcm`];
  for (const c of cands) if (s.includes(c)) return c;
  // prefix match (89102_Sirius_Traffic_Alert.pcm, 101025_a_ENU.adpcm, FS1000_..._hlp_1)
  const pref = s.filter(p => {
    const base = p.split('/').pop();
    return base.startsWith(id + '_') || base.startsWith(id + '.') || base === id + '.adpcm';
  }).sort((a, b) => {
    const score = p => (p.includes('/ENU/') || p.includes('_ENU') ? 0 : 2) + (p.includes('_FRC') ? 5 : 0);
    return score(a) - score(b);
  });
  return pref[0] || null;
}
const NEGATIVE_JINGLE = 'Nuance/VCA/data/common/run/soundfiles/Negative_jingle_Fs_22050_.pcm';
async function playSoundFile(rel) {
  if (remoteAudio('playSoundFile', [rel])) return;
  const ctx = audioCtx();
  if (!promptCache[rel]) {
    const res = await fetch('/fs/' + rel);
    if (!res.ok) { log('sound fetch FAILED ' + res.status + ' ' + rel); throw new Error('sound ' + res.status); }
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const samples = rel.endsWith('.pcm') ? decodePcm(bytes) : decodeAdpcm(bytes);
    const ab = ctx.createBuffer(1, samples.length, 22050);
    ab.copyToChannel(samples, 0);
    promptCache[rel] = ab;
  }
  const src = ctx.createBufferSource(); src.buffer = promptCache[rel];
  src.connect(promptGainNode());
  duckMedia(true);
  // Track live prompt sources so 911 cancel can stop Samantha
  // mid-line instead of talking over the "cancelled" prompt.
  if (!state._promptSrcs) state._promptSrcs = new Set();
  state._promptSrcs.add(src);
  return new Promise(res => { src.onended = () => {
    state._promptSrcs.delete(src); duckMedia(false); res(); }; src.start(); });
}
function stopPromptAudio() {
  if (!state._promptSrcs || !state._promptSrcs.size) return;
  for (const src of [...state._promptSrcs]) {
    try { src.stop(); } catch (e) { /* already ended */ }
  }
  state._promptSrcs.clear();
  duckMedia(false);
}
async function playPrompt(id) {
  if (remoteAudio('playPrompt', [id])) { log('prompt forwarded to SYNC window: ' + id); return true; }
  const rel = findSound(id);
  const desc = (state.prompts.find(p => p.id === String(id)) || {}).description || '';
  log(`prompt ${id} ${rel || '(no file)'} ${desc}`);
  voiceLog(`🔊 prompt ${id}${desc ? ' — ' + desc : ''}`);
  if (!rel) { log('prompt has no audio file; not speaking its description'); return false; }
  try { await playSoundFile(rel); return true; }
  catch (e) { log('prompt play err ' + e); return false; }
}
function pickTtsVoice() {
  const vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
  const score = v => {
    let n = 0;
    if (/en[-_]US/i.test(v.lang)) n += 4;
    if (/samantha/i.test(v.name)) n += 10;              // closest namesake to Nuance Samantha
    if (/zira|aria|jenny|female|google us english/i.test(v.name)) n += 6;
    if (/david|mark|male|daniel|alex/i.test(v.name)) n -= 6;
    if (v.localService) n += 1;
    return n;
  };
  return vs.sort((a, b) => score(b) - score(a))[0] || null;
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => pickTtsVoice();

let _ttsSapi = null;
let _ttsSapiRetryAt = 0;
/* A failed probe must NEVER permanently silence Samantha . One transient status failure at
   boot (helper cold start / timeout) used to cache false forever.
   Re-probe with refresh after a short backoff instead. */
async function ensureTtsSapi(why) {
  if (_ttsSapi === true) return true;
  if (_ttsSapi === false && Date.now() < _ttsSapiRetryAt) return false;
  const refresh = _ttsSapi === false;
  try {
    const ctl = ('AbortController' in window) ? new AbortController() : null;
    const killer = ctl ? setTimeout(() => ctl.abort(), 25000) : null;
    let st;
    try {
      st = await (await fetch('/api/tts/status' + (refresh ? '?refresh=1' : ''),
        ctl ? { signal: ctl.signal } : {})).json();
    } finally { if (killer) clearTimeout(killer); }
    _ttsSapi = !!st.available;
    log('SAPI TTS' + (why ? ' (' + why + ')' : '') + ': ' +
        (_ttsSapi ? st.selected : 'unavailable - ' + st.error +
         ' (will re-probe)'));
  } catch (e) {
    _ttsSapi = false;
    log('SAPI TTS probe failed (' + e + ') — will re-probe');
  }
  if (!_ttsSapi) _ttsSapiRetryAt = Date.now() + 8000;
  return _ttsSapi;
}
/* Invocation counters (headless proof + debug): exactly one of
   sapiStarted/osStarted may increment per tts() call. */
const ttsStats = { calls: 0, sapiStarted: 0, sapiEnded: 0, osStarted: 0, fallback: 0 };
window.__sync2TtsStats = ttsStats;
async function ttsSapi(text) {
  if (!(await ensureTtsSapi())) return false;
  /* Phase 1 (acquire): probe + render + decode. NOTHING has sounded yet,
     so failing/timing out here may safely fall back to the OS voice.
     The acquire fetch is abortable: if it times out, the WAV can never
     start playing later underneath the fallback (the old double-voice
     bug: a 15s Promise.race around the WHOLE SAPI call fired ttsOs()
     while Samantha was still rendering/speaking on a cold first line). */
  let ab;
  try {
    const ctl = ('AbortController' in window) ? new AbortController() : null;
    const killer = ctl ? setTimeout(() => ctl.abort(), 25000) : null;
    try {
      const r = await fetch('/api/tts', { method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({text}),
        ...(ctl ? { signal: ctl.signal } : {}) });
      if (!r.ok) {
        let detail = '';
        try { detail = (await r.json()).error || ''; } catch (e) {}
        log('SAPI TTS render failed HTTP ' + r.status + ' ' + detail);
        if (r.status === 501) { _ttsSapi = false;
          _ttsSapiRetryAt = Date.now() + 8000; }
        return false;
      }
      ab = await audioCtx().decodeAudioData(await r.arrayBuffer());
    } finally { if (killer) clearTimeout(killer); }
  } catch(e){ log('SAPI TTS acquire failed, OS fallback: '+e); return false; }
  /* Phase 2 (playback): Samantha is committed. Await her to the end and
     NEVER fall back from here, however long the line takes. */
  const ctx = audioCtx();
  if (ctx.state === 'suspended')
    await Promise.race([ctx.resume().catch(() => {}),
                        new Promise(r => setTimeout(r, 1000))]);
  const src = ctx.createBufferSource(); src.buffer = ab;
  // Unity here: promptGainNode (System Prompt Volume) and masterGain
  // (wheel volume) already scale her. Multiplying state.volume again
  // made TTS volume-squared vs recorded prompts.
  const g = ctx.createGain(); g.gain.value = 1;
  // master prompt gain if present (volume workstream)
  try { src.connect(g); if (typeof promptGainNode==='function') g.connect(promptGainNode()); else g.connect(ctx.destination); } catch(e){ g.connect(ctx.destination); }
  if (!state._promptSrcs) state._promptSrcs = new Set();
  state._promptSrcs.add(src); duckMedia(true);
  if ('speechSynthesis' in window) speechSynthesis.cancel(); // kill any stray OS utterance
  ttsStats.sapiStarted++;
  await new Promise(res => {
    let done = false;
    const finish = () => { if (done) return; done = true;
      state._promptSrcs.delete(src); duckMedia(false); ttsStats.sapiEnded++; res(); };
    src.onended = finish;
    setTimeout(finish, (ab.duration + 5) * 1000); // safety only; still no fallback
    src.start();
  });
  return true;
}
/* Serialize TTS: concurrent callers queue instead of talking over
   each other (pairing sequence vs voice replies vs What's Playing). */
let _ttsChain = Promise.resolve();
let _ttsGen = 0;
function stopTts() {
  _ttsGen++;                                   // queued lines never start
  stopPromptAudio();                           // cut current Samantha/prompt
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
function tts(text) {
  if (remoteAudio('tts', [text])) return Promise.resolve();
  const gen = _ttsGen;
  const run = async () => {
    if (gen !== _ttsGen) return;               // cancelled while queued
    ttsStats.calls++;
    log('TTS: ' + text); voiceLog('🗣 ' + text);
    if (await ttsSapi(text)) return;
    // No PC/OS voice ever : if Samantha Compact is unavailable,
    // stay silent rather than speak in the wrong voice.
    ttsStats.fallback++;
    log('TTS: Samantha Compact unavailable, not using PC voice for: ' + text);
    return;
  };
  const p = _ttsChain.then(run, run);
  _ttsChain = p.catch(() => {});
  return p;
}
function ttsOs(text) {
  ttsStats.osStarted++;
  if (!('speechSynthesis' in window)) return Promise.resolve();
  return new Promise(res => {
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.0; u.pitch = 1.05; u.lang = 'en-US'; u.volume = Math.max(0, Math.min(1, state.volume * samanthaGain()));
    const v = pickTtsVoice();
    if (v) { u.voice = v; log('TTS voice: ' + v.name); }
    duckMedia(true);
    const done = () => { duckMedia(false); res(); };
    u.onend = done; u.onerror = done;
    setTimeout(done, 15000); // safety: never hang a sequence on TTS
    speechSynthesis.speak(u);
  });
}
/* Add Device pairing voice sequence. the user approved 2026-12-18:
   firmware wording wins over his video transcription
   (FAKE-LINES-48 #33-36): APDB 99008, 99015, 99041, 99032.
   The syncmyride tail had no APDB counterpart and is removed.
   Silence until the Add Device screen, then line 1; PIN line while
   the PIN shows; device connects before the safety/Bluetooth tail. */
async function addDeviceSequence() {
  if (state._pairingSeq) return; state._pairingSeq = true;
  try {
    await tts("Search for sync on your device and select sync once it is found."); // APDB 99008
    await playSoundFile('Nuance/VCA/data/common/run/soundfiles/listening_tone_170ms.pcm').catch(() => {});
    await new Promise(r => setTimeout(r, 2500)); // searching / PIN appears
    await tts('Confirm that the pin displayed on sync matches the pin displayed on your device.'); // APDB 99015
    await new Promise(r => setTimeout(r, 3000)); // user confirms on device
    hostEvent('phone', 'connect');
    await tts("For your safety, please stay alert to changing road conditions, and use sync's voice activated features, while your vehicle is in motion."); // APDB 99041
    await tts('To use this device for bluetooth audio, change your source to bluetooth stereo, in the entertainment screen.'); // APDB 99032
  } finally { state._pairingSeq = false; }
}
/* ---- Sound settings EQ: real BiquadFilter chain on music playback ---- */
const eqState = Object.assign({ bass: 0, mid: 0, treble: 0, balance: 0, fade: 0 },
  JSON.parse(localStorage.getItem('sync2-eq') || '{}'));
let eqNodes = null;
function ensureEqChain() {
  if (eqNodes) return eqNodes;
  const ctx = audioCtx(), a = mediaAudio();
  let src = null;
  try {
    // NOTE: once createMediaElementSource succeeds the element ONLY sounds
    // through this graph — if wiring then failed, music would be silent
    // while currentTime advances. Fall back to a direct connection.
    src = ctx.createMediaElementSource(a);
    const bass = ctx.createBiquadFilter(); bass.type = 'lowshelf'; bass.frequency.value = 120;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.8;
    const treble = ctx.createBiquadFilter(); treble.type = 'highshelf'; treble.frequency.value = 6000;
    const pan = ctx.createStereoPanner();
    const gain = ctx.createGain();
    src.connect(bass).connect(mid).connect(treble).connect(pan).connect(gain).connect(ctx.destination);
    eqNodes = { src, bass, mid, treble, pan, gain };
    applyEq();
  } catch (e) {
    log('EQ chain err ' + e + (src ? ' — wiring element direct to destination' : ''));
    if (src) { try { src.disconnect(); src.connect(ctx.destination); eqNodes = { src, direct: true }; } catch (e2) { log('EQ direct fallback err ' + e2); } }
  }
  return eqNodes;
}
function eqInfo() {
  return { ctxState: actx ? actx.state : 'none', chain: eqNodes ? (eqNodes.direct ? 'direct' : 'eq') : 'none',
           gain: eqNodes && eqNodes.gain ? eqNodes.gain.gain.value : null,
           pan: eqNodes && eqNodes.pan ? eqNodes.pan.pan.value : null, eqState: { ...eqState } };
}
/* test hook: RMS at the EQ output (analyser tap, not in series) */
async function eqAnalyserRms(ms) {
  ensureEqChain();
  if (!eqNodes) return null;
  const ctx = audioCtx();
  if (!eqNodes._analyser) {
    eqNodes._analyser = ctx.createAnalyser(); eqNodes._analyser.fftSize = 2048;
    (eqNodes.gain || eqNodes.src).connect(eqNodes._analyser);
  }
  const buf = new Float32Array(eqNodes._analyser.fftSize);
  let peak = 0; const t0 = Date.now();
  while (Date.now() - t0 < (ms || 800)) {
    eqNodes._analyser.getFloatTimeDomainData(buf);
    let sum = 0; for (const v of buf) sum += v * v;
    peak = Math.max(peak, Math.sqrt(sum / buf.length));
    await new Promise(r => setTimeout(r, 50));
  }
  return peak;
}
function applyEq() {
  if (!eqNodes || eqNodes.direct) return;
  // SYNC levels are roughly -7..+7 (balance/fade -7..+7); map to dB/pan
  eqNodes.bass.gain.value = eqState.bass * 1.7;
  eqNodes.mid.gain.value = eqState.mid * 1.4;
  eqNodes.treble.gain.value = eqState.treble * 1.7;
  eqNodes.pan.pan.value = Math.max(-1, Math.min(1, eqState.balance / 7));
  eqNodes.gain.gain.value = 1 - Math.abs(eqState.fade) * 0.03; // front/rear fade approximated on stereo
  log(`EQ bass=${eqState.bass} mid=${eqState.mid} treble=${eqState.treble} bal=${eqState.balance} fade=${eqState.fade}`);
}
function setEq(o) {
  Object.assign(eqState, o);
  localStorage.setItem('sync2-eq', JSON.stringify(eqState));
  savePersist({ eq: { ...eqState } });
  ensureEqChain(); applyEq();
}
/* Ducking is refcounted (prompt + TTS can overlap) with a safety unduck,
   so a lost onended can never leave music stuck at 25% volume. */
let duckCount = 0, duckTimer = null;
const heldDucks = new Set(); // long-lived: 'call', 'crash'
/* Volume-down (never pause) for the whole phone call and the
   whole crash/EmergencyAssist sequence too ,
   same 25% duck as Samantha/ringtone, USB element + BT session.
   Held ducks are exempt from the 30s safety unduck. */
function heldDuck(name, on) {
  if (on === heldDucks.has(name)) return;
  if (on) heldDucks.add(name); else heldDucks.delete(name);
  log('duck: ' + name + (on ? ' volume down' : ' volume restored'));
  duckMedia(on);
}
function duckMedia(on) {
  const was = duckCount;
  duckCount = Math.max(0, duckCount + (on ? 1 : -1));
  const a = $('mediaAudio');
  a.volume = state.volume * (duckCount > 0 ? 0.25 : 1);
  /* BT music is not on the media element, so the 25% duck above
     never touched it. On the 0->1 duck transition (Samantha
     prompt/TTS, ringtone -- NOT the voice button, which pauses) turn the BT session
     volume down to 25% -- NOT pause  -- and
     restore the exact original on ->0. Duck regardless of
     playing state: a paused phone stays paused, just quieter
     when it resumes; explicit BT pause needs no cancel. */
  if (WINMODE !== 'debug' && was === 0 && duckCount > 0 &&
      _btSourceOpen && state.bt && state.bt.opened) {
    _btDucked = true; btPost('duck', { level: 0.25 });
    log('bt duck: turned BT volume down for Samantha');
  } else if (WINMODE !== 'debug' && was > 0 && duckCount === 0 &&
             _btDucked) {
    _btDucked = false; btPost('unduck');
    log('bt duck: BT volume restored after Samantha');
  }
  if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
  if (duckCount > 0) duckTimer = setTimeout(function safety() {
    if (heldDucks.size) { // call/crash still holding: re-check later
      duckTimer = setTimeout(safety, 30000); return;
    }
    log('duck safety unduck (was ' + duckCount + ')'); duckCount = 0; duckMedia(false);
  }, 30000);
}
/* Voice-session music hold : music PAUSES for the
   whole voice command -- listening, Samantha speaking, candidate
   lists -- and resumes when the session ends. Ducking alone left
   it playing underneath. The element is paused directly (AS
   opMode/UI unchanged, like the real car interrupting audio).
   Play requests during the hold (play song X / next / CD) load
   but do not sound until release; an explicit pause/stop/power-
   off/source-away during the session cancels the resume so the
   command's own effect stands. */
let voiceHold = null; // {wasPlaying, btWasPlaying, pendingPlay, cancelled}
function engageVoiceHold() {
  if (voiceHold || WINMODE === 'debug') return;
  const a = mediaAudio();
  const wasPlaying = !!(a && !a.paused && !a.ended && a.src);
  /* Distinction : the voice-command BUTTON
     pauses the song for the whole session (USB element above,
     BT via AMS pause here) and resumes it after. Samantha
     prompts and ringtones OUTSIDE the button only turn BT
     volume down (duckMedia) -- never pause. Prompts inside
     the session still duck, but the song is already paused. */
  const btWasPlaying = !!(_btSourceOpen && state.bt &&
                          state.bt.opened && state.bt.playing);
  voiceHold = { wasPlaying, btWasPlaying, pendingPlay: false,
                cancelled: false };
  if (wasPlaying) { a.pause(); log('voice: music paused for voice command'); }
  if (btWasPlaying) { btPost('pause');
    log('voice: BT song paused for voice command'); }
}
function cancelVoiceHoldResume(why) {
  if (!voiceHold) return;
  voiceHold.cancelled = true; voiceHold.pendingPlay = false;
  log('voice: music resume cancelled (' + why + ')');
}
function releaseVoiceHold(why) {
  if (!voiceHold) return;
  const h = voiceHold; voiceHold = null;
  // BT song paused by the voice button resumes after the
  // session, unless explicitly paused/stopped/source-away
  // during it (cancelled / btWasPlaying cleared).
  if (h.btWasPlaying && !h.cancelled && _btSourceOpen) {
    btPost('play'); log('voice: BT song resumed (' + why + ')');
  }
  // Source switched to Bluetooth/Line In during the session: the
  // held USB element stays paused (AS setAux pause normally
  // cancels the hold; this covers every other ordering).
  try {
    if (['BT', 'LineIn'].includes(voiceState.audio.source)) {
      log('voice: music resume skipped, source is ' + voiceState.audio.source);
      return;
    }
  } catch (e) { /* voiceState TDZ early boot */ }
  if ((h.wasPlaying || h.pendingPlay) && !h.cancelled) {
    const a = mediaAudio();
    if (a && a.src && a.paused) {
      ensureEqChain(); audioCtx();
      a.volume = state.volume * (duckCount > 0 ? 0.25 : 1);
      log('voice: music resumed (' + why + ')');
      mediaPlay(a, 'voice session end');
    }
  }
}
function dropVoiceHold() { // 911 etc: never resume into it
  voiceHold = null; // BT/USB stay paused; no resume owed
}

/* ---------------- media engine ---------------- */
const mediaAudio = () => $('mediaAudio');
function setupMedia() {
  const a = mediaAudio();
  a.volume = state.volume;
  a.addEventListener('timeupdate', () => {
    if (state._elemOwner === 'cd') { state.cd.position = a.currentTime; return; }
    if (state.currentTrack >= 0) {
      hostEvent('mediaTime', String(a.currentTime), String(a.duration || 0));
      saveLastTrackThrottled();
    }
  });
  a.addEventListener('ended', () => {
    log('media ended (' + state._elemOwner + ')');
    if (state._elemOwner === 'cd') cdOnEnded();
    else hostEvent('mediaEnded');
  });
  a.addEventListener('loadedmetadata', () => {
    if (state._elemOwner === 'cd') return;
    const t = state.tracks[state.currentTrack];
    if (t && a.duration) { t.duration = Math.floor(a.duration); }
    log(`media metadata: duration=${a.duration ? a.duration.toFixed(1) : '?'}s readyState=${a.readyState}`);
  });
  a.addEventListener('playing', () => { log(`media playing t=${a.currentTime.toFixed(2)} vol=${a.volume} ctx=${actx ? actx.state : 'none'}`); saveLastTrack(false); });
  a.addEventListener('pause', () => { if (state._elemOwner !== 'cd') saveLastTrack(false); });
  a.addEventListener('waiting', () => log('media waiting (buffering) t=' + a.currentTime.toFixed(2)));
  a.addEventListener('stalled', () => log('media stalled t=' + a.currentTime.toFixed(2)));
  a.addEventListener('error', () => log('media element error ' +
    (a.error ? a.error.code + ' ' + a.error.message : '?') +
    ' src=' + (a.src || '(empty)').slice(0, 80) + ' networkState=' + a.networkState), true);
}
function mediaPlay(a, why, force) {
  if (voiceHold && !force) { // load/cue now, sound after the voice session
    voiceHold.pendingPlay = true; voiceHold.cancelled = false;
    log('voice: play held until session end (' + why + ')');
    return Promise.resolve();
  }
  const p = a.play();
  if (p && p.catch) p.catch(e => log(`audio play() rejected (${why}): ${e.name} ${e.message}` +
    ` src=${(a.src || '(empty)').slice(0, 80)} readyState=${a.readyState} networkState=${a.networkState}` +
    ` ctx=${actx ? actx.state : 'none'} vol=${a.volume}`));
  return p;
}
function playTrackIndex(i, opts) {
  const t = state.tracks[i];
  if (!t) { log('playTrackIndex: no track at index ' + i + ' (' + state.tracks.length + ' tracks)'); return; }
  if (state._elemOwner === 'cd') {   // USB takes the element back from CD
    state.cd.position = mediaAudio().currentTime || state.cd.position;
    state.cd.playing = false; state._elemOwner = 'usb';
  }
  ensureEqChain();
  const ctx = audioCtx();   // resume() kicked off; element+EQ need ctx running to be audible
  const prevCurrent = state.currentTrack;
  state.currentTrack = i;
  const a = mediaAudio();
  // a.src is always absolute; t.url may be relative (/music/...) — compare
  // absolute forms or every replay needlessly reloads/restarts the track.
  const abs = new URL(t.url, location.href).href;
  // Boot-cued track (loaded+seeked during Samantha's safety line):
  // starting it must NOT reset to 0 -- that reset was the
  // first-second glitch/repeat after the boot beep .
  const cuedHere = state._cuedTrack && state._cuedTrack.idx === i && a.src === abs;
  // Random-restart guard : a
  // spurious same-track play command mid-listen must not reset the
  // song to 0. Explicit restarts (USB Previous past 3s, repeat-one,
  // browse/voice/debug track select) arrive with opts.restart from
  // AS (host media/play/<idx>/restart); a paused/ended element or a
  // track still in its first 3s restarts as before.
  if (a.src === abs && !cuedHere && !(opts && opts.restart) &&
      prevCurrent === i && !a.paused && !a.ended &&
      a.currentTime > 3 && state._elemOwner !== 'cd') {
    log('playTrackIndex: same track already playing at ' +
        a.currentTime.toFixed(1) + 's -- restart suppressed');
    state._cuedTrack = null; state._bootCuePending = false;
    a.muted = false;
    a.volume = state.volume * (duckCount > 0 ? 0.25 : 1);
    return;
  }
  if (a.src !== abs) { a.src = t.url; a.load(); try { a.currentTime = 0; } catch (e) {} } // new track starts at beginning
  else if (!cuedHere) { try { a.currentTime = 0; } catch (e) {} } // replay/restart same track (USB Previous past 3s)
  // Any explicit play supersedes the boot cue. Leaving a stale
  // _cuedTrack/_bootCuePending behind (fresh shuffle during the
  // safety line) made saveLastTrack no-op forever and the next
  // library load re-cue (pause + seek to the stale resume
  // position) mid-listen -- a random restart.
  state._cuedTrack = null; state._bootCuePending = false;
  a.muted = false;
  a.volume = state.volume * (duckCount > 0 ? 0.25 : 1);
  if (ctx.state === 'suspended')
    ctx.resume().then(() => mediaPlay(a, 'track ' + i + ' after ctx resume'))
      .catch(e => { log('ctx resume before play rejected: ' + e.name + ' ' + e.message); mediaPlay(a, 'track ' + i); });
  else mediaPlay(a, 'track ' + i);
  $('nowPlaying').textContent = `♪ ${t.title} — ${t.artist} (${t.album})`;
  document.querySelectorAll('.trackRow').forEach((r, j) => r.classList.toggle('playing', j === i));
  log('playing ' + t.title);
  saveLastTrack(false);
}
/* ROOT-CAUSE FIX (music loaded but never played, USB screen Unknown 00:00):
   library load populated the AS queue but never set the audio element's src
   or state.currentTrack. Pressing play in the SWF sends
   AUXSetOperationMode(2); with a non-empty queue the shim took its "resume"
   branch -> host media/resume -> au.play() on an element with NO src, which
   silently did nothing (rejection was swallowed by .catch(()=>{})).
   Resume must start a track when nothing is loaded yet. */
function resumeMedia() {
  // Bluetooth Audio / Line In have no USB element to resume;
  // AS guards this too (AUXSetOperationMode/ON_OFF), this is the
  // JS belt for powerOn/voice paths that reach resume directly.
  try {
    if (['BT', 'LineIn'].includes(voiceState.audio.source)) {
      log('resume skipped: source is ' + voiceState.audio.source +
          ', not USB'); return;
    }
  } catch (e) { /* voiceState TDZ early boot */ }
  const a = mediaAudio();
  if (state._elemOwner === 'cd') {
    // Element still holds the CD WAV; AUX resume must reload the USB
    // track (at its saved position), not just play() the CD again.
    const saved = state._usbSaved;
    const idx = saved && state.tracks[saved.index] ? saved.index
      : (state.currentTrack >= 0 ? state.currentTrack : 0);
    if (!state.tracks.length) { log('resume: CD owns element, no USB tracks'); return; }
    log('resume: restoring USB track ' + idx + ' after CD');
    playTrackIndex(idx);
    if (saved && saved.time > 1) {
      const seek = () => { try { a.currentTime = saved.time; } catch (e) {} };
      if (a.readyState >= 1) seek();
      else a.addEventListener('loadedmetadata', seek, { once: true });
    }
    return;
  }
  const t = state.tracks[state.currentTrack];
  if (!t || !a.src) {
    if (!state.tracks.length) { log('resume: no tracks loaded'); return; }
    log('resume with nothing loaded -> starting track ' + Math.max(0, state.currentTrack));
    playTrackIndex(state.currentTrack >= 0 ? state.currentTrack : 0);
    return;
  }
  ensureEqChain(); audioCtx();
  a.muted = false;
  a.volume = state.volume * (duckCount > 0 ? 0.25 : 1);
  mediaPlay(a, 'resume');
}
function sendLibrary(deviceName, cue) {
  const recs = state.tracks.map((t, i) =>
    [i, t.title, t.artist, t.album, t.genre, t.file, t.folder, t.duration || 0, t.art || '']
      .map(x => String(x).replace(/[\x1e\x1f]/g, ' ')).join('\x1f')).join('\x1e');
  // cue {idx,pos}: AS cues the resumed song in the same announce
  // (Home shows it during the safety line, fresh shuffle queue).
  hostEvent('library', recs, deviceName || 'USB',
            cue ? cue.idx + '|' + Math.floor(cue.pos || 0) : '');
  renderTracks();
  // ASR prompt bias regenerates from the library index: sendLibrary
  // runs after every scan/cache load/rescan, so new tracks/artists
  // are included automatically. Artists, then albums, then titles.
  if (WINMODE !== 'debug' && state.tracks.length) {
    const seen = new Set(), names = [];
    for (const f of ['artist', 'album', 'title'])
      for (const t of state.tracks) {
        const v = String(t[f] || '').trim(), k = v.toLowerCase();
        if (v && !seen.has(k) && !/^(unknown|various)/i.test(v)) { seen.add(k); names.push(v); }
      }
    state._asrVocabP = fetch('/api/asr-vocab', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names: names.slice(0, 2000) }) })
      .then(() => log('ASR vocab: ' + names.length + ' library names'))
      .catch(() => {});
  }
}
function renderTracks() {
  $('trackList').innerHTML = state.tracks.map((t, i) =>
    `<div class="trackRow${i === state.currentTrack ? ' playing' : ''}" data-i="${i}">${i + 1}. ${esc(t.title)} <span class="tag">${esc(t.artist)} · ${esc(t.album)}</span></div>`).join('')
    || '<p class="hint">No tracks yet.</p>';
  document.querySelectorAll('.trackRow').forEach(r =>
    r.onclick = () => hostEvent('mediaPlay', 'track', r.dataset.i));
}

/* Last-song persistence + cached library index. Track identity is
   rel path (server library) or rel/file/title (picked files). */
function saveLastTrack(immediate) {
  if (WINMODE === 'debug') return;
  const a = mediaAudio();
  const t = state.tracks[state.currentTrack];
  if (!t) return;
  if (state._bootCuePending) return; // cued for boot resume: don't flip playing->paused
  if (state._poweringDown) return; // shutdown/goodbye pause must not flip playing->paused (resume gate)
  const playing = (!a.paused && !a.ended && state._elemOwner !== 'cd') ||
    !!(voiceHold && voiceHold.wasPlaying && !voiceHold.cancelled);
  if (!playing && Date.now() < (state._resumingUntil || 0)) return; // mid-resume pause
  savePersist({ lastTrack: {
    rel: t.rel || '', file: t.file || '', folder: t.folder || '',
    title: t.title || '', artist: t.artist || '', album: t.album || '',
    index: state.currentTrack, position: Math.floor(a.currentTime || 0),
    duration: Math.floor(a.duration || t.duration || 0),
    playing, source: 'USB', savedAt: Date.now() } }, immediate);
}
/* Locate the persisted last song in the current library. */
function findLastTrackIndex() {
  const last = persist.lastTrack;
  if (!last || !state.tracks.length) return -1;
  let idx = -1;
  if (last.rel) idx = state.tracks.findIndex(t => t.rel === last.rel);
  if (idx < 0 && last.file) idx = state.tracks.findIndex(t =>
    t.file === last.file && (!last.folder || t.folder === last.folder));
  if (idx < 0 && last.title) idx = state.tracks.findIndex(t =>
    t.title === last.title && t.artist === last.artist);
  if (idx < 0 && state.tracks[last.index]) idx = last.index;
  return idx;
}
/* Cue the resumed song in the element during boot (loaded, seeked,
   paused) so Home/debug show it immediately and playback after
   Samantha's safety line is a plain play() -- no reload, no
   seek-from-zero, no first-second repeat. */
function cueTrackElement(idx, pos) {
  const t = state.tracks[idx];
  if (!t || WINMODE === 'debug') return false;
  const a = mediaAudio();
  state.currentTrack = idx;
  state._cuedTrack = { idx, pos: pos || 0 };
  state._bootCuePending = true;
  const abs = new URL(t.url, location.href).href;
  if (a.src !== abs) { a.src = t.url; a.load(); }
  a.pause();
  const seek = () => { try {
    if (state.currentTrack === idx && a.src === abs && pos > 1 &&
        a.readyState >= 1 && (!a.duration || pos < a.duration - 2))
      a.currentTime = pos;
  } catch (e) {} };
  if (a.readyState >= 1) seek();
  else a.addEventListener('loadedmetadata', seek, { once: true });
  $('nowPlaying').textContent = `♪ ${t.title} — ${t.artist} (${t.album})`;
  document.querySelectorAll('.trackRow').forEach((r, j) =>
    r.classList.toggle('playing', j === idx));
  log(`boot cue: "${t.title}" at ${Math.floor(pos || 0)}s (shown during safety line)`);
  return true;
}
let _lastTrackSaveAt = 0;
function saveLastTrackThrottled() {
  const now = Date.now();
  if (now - _lastTrackSaveAt < 5000) return;
  _lastTrackSaveAt = now; saveLastTrack(false);
}
/* Cache library metadata server-side so relaunch is instant: only
   files whose mtime/size changed get tag-scanned again. Album art:
   folder-cover refs are kept; embedded data-URL art kept only when
   reasonably small (else re-read on demand for that one track). */
async function saveLibraryCache(dir) {
  if (WINMODE === 'debug' || !state.tracks.length) return;
  const tracks = state.tracks.map(t => ({
    rel: t.rel || ((t.folder && t.folder !== 'USB' ? t.folder + '/' : '') + t.file),
    file: t.file, folder: t.folder, title: t.title, artist: t.artist,
    album: t.album, genre: t.genre || '', duration: t.duration || 0,
    mtime: t.mtime || 0, size: t.size || 0,
    // Never cache embedded data-URL art: 745 tracks x up to
    // 256KB blew past the server body limit, the POST was
    // silently truncated to bad JSON, and the index cache
    // never saved -- relaunch re-scanned everything . Folder
    // cover refs are cheap URLs; embedded art re-reads on
    // the one track that needs it.
    art: (t.art && (t.art.startsWith('/library-file/') ||
          t.art.startsWith('/music/'))) ? t.art : '' }));
  try {
    const r = await fetch('/api/library-cache', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir: dir || persist.musicDir || '', tracks }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) log('library cache save FAILED ' + r.status + ' ' + (j.error || ''));
    else log('library cache saved: ' + (j.cached ?? '?') + ' tracks');
  } catch (e) { log('library cache save err ' + e); }
}
function bytesToDataUrl(bytes, mime) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 32768)
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return 'data:' + (mime || 'image/jpeg') + ';base64,' + btoa(bin);
}
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
/* Upload/storage names carry a UUID prefix ("<uuid>-IMG_0525.mp4",
   demo library = upload folder). It is not metadata: strip it before
   the artist/title split, or the split makes artist="<uuid head>" and
   title="<uuid tail>-IMG 0525", which candidate lists then speak. */
const stripUuidPrefix = s => String(s ?? '')
  .replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[-_ ]+/i, '');
const fileBaseTitle = name => stripUuidPrefix(
  String(name).replace(/\.[^.]+$/, '')).replace(/_+/g, ' ').trim();

/* ID3v2 (MP3) tag + art extraction; filename fallback for everything else */
async function parseTrack(file, url, folder) {
  const base = fileBaseTitle(file.name);
  let title = base, artist = 'Unknown Artist', album = 'Unknown Album', genre = '', art = '';
  const m = base.match(/^(.+?)\s*[-–]\s*(.+)$/);
  if (m) { artist = m[1].trim(); title = m[2].trim(); }
  try {
    if (/\.(mp3|flac|m4a|mp4)$/i.test(file.name)) {
      const buf = new Uint8Array(await file.slice(0, 8 * 1024 * 1024).arrayBuffer());
      const tags = parseTagsByExt(file.name, buf);
      if (tags.title) title = tags.title;
      if (tags.artist) artist = tags.artist;
      if (tags.album) album = tags.album;
      if (tags.genre) genre = tags.genre;
      if (tags.art) art = tags.art;
    }
  } catch (e) { log('tag parse err ' + file.name + ': ' + e); }
  return { title, artist, album, genre, file: file.name, folder: folder || 'USB', url, art, duration: 0 };
}
function parseId3(b) {
  const out = {};
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return out;
  const ver = b[3], size = ((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127);
  let p = 10; const end = Math.min(b.length, 10 + size);
  const txt = (bytes) => {
    const encb = bytes[0];
    if (encb === 1 || encb === 2) return new TextDecoder('utf-16').decode(bytes.slice(1)).replace(/\0.*$/, '');
    if (encb === 3) return new TextDecoder('utf-8').decode(bytes.slice(1)).replace(/\0.*$/, '');
    return new TextDecoder('iso-8859-1').decode(bytes.slice(1)).replace(/\0.*$/, '');
  };
  while (p + 10 <= end) {
    const id = String.fromCharCode(b[p], b[p+1], b[p+2], b[p+3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const sz = ver >= 4 ? ((b[p+4]&127)<<21)|((b[p+5]&127)<<14)|((b[p+6]&127)<<7)|(b[p+7]&127)
                        : (b[p+4]<<24)|(b[p+5]<<16)|(b[p+6]<<8)|b[p+7];
    if (sz <= 0 || p + 10 + sz > b.length + 10) break;
    const body = b.slice(p + 10, Math.min(b.length, p + 10 + sz));
    if (id === 'TIT2') out.title = txt(body);
    else if (id === 'TPE1') out.artist = txt(body);
    else if (id === 'TALB') out.album = txt(body);
    else if (id === 'TCON') out.genre = txt(body).replace(/^\(\d+\)/, '');
    else if (id === 'APIC' && body.length > 14) {
      let q = 1; while (q < body.length && body[q] !== 0) q++;      // mime
      const mime = new TextDecoder().decode(body.slice(1, q)) || 'image/jpeg';
      q += 2;                                                        // pic type + desc enc... desc follows
      if (body[0] === 1 || body[0] === 2) { while (q + 1 < body.length && !(body[q] === 0 && body[q+1] === 0)) q += 2; q += 2; }
      else { while (q < body.length && body[q] !== 0) q++; q++; }
      if (q < body.length) out.art = bytesToDataUrl(body.slice(q), mime);
    }
    p += 10 + sz;
  }
  return out;
}
/* FLAC (Vorbis comment + PICTURE block) and M4A (ilst ©nam/©ART/©alb/covr) */
function parseFlac(b) {
  const out = {};
  if (b.length < 8 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'fLaC') return out;
  let p = 4;
  const u32 = o => (b[o] << 24 | b[o+1] << 16 | b[o+2] << 8 | b[o+3]) >>> 0;
  const u32le = o => (b[o] | b[o+1] << 8 | b[o+2] << 16 | b[o+3] << 24) >>> 0;
  while (p + 4 <= b.length) {
    const last = b[p] & 0x80, type = b[p] & 0x7f;
    const len = (b[p+1] << 16) | (b[p+2] << 8) | b[p+3];
    const d = p + 4;
    if (d + len > b.length && type !== 6) break;
    if (type === 4) { // Vorbis comment
      let q = d + 4 + u32le(d);
      const n = u32le(q); q += 4;
      for (let i = 0; i < n && q + 4 <= d + len; i++) {
        const l = u32le(q); q += 4;
        const s = new TextDecoder().decode(b.slice(q, q + l)); q += l;
        const eq = s.indexOf('='); if (eq < 0) continue;
        const k = s.slice(0, eq).toUpperCase(), v = s.slice(eq + 1);
        if (k === 'TITLE') out.title = v; else if (k === 'ARTIST') out.artist = v;
        else if (k === 'ALBUM') out.album = v; else if (k === 'GENRE') out.genre = v;
      }
    } else if (type === 6) { // PICTURE
      let q = d + 4;
      const mimeLen = u32(q); q += 4;
      const mime = new TextDecoder().decode(b.slice(q, q + mimeLen)) || 'image/jpeg'; q += mimeLen;
      const descLen = u32(q); q += 4 + descLen + 16;
      const dataLen = u32(q); q += 4;
      if (q + dataLen <= b.length)
        out.art = bytesToDataUrl(b.slice(q, q + dataLen), mime);
    }
    p = d + len;
    if (last) break;
  }
  return out;
}
function parseM4a(b) {
  const out = {};
  const u32 = o => (b[o] << 24 | b[o+1] << 16 | b[o+2] << 8 | b[o+3]) >>> 0;
  const typeAt = o => String.fromCharCode(b[o], b[o+1], b[o+2], b[o+3]);
  function walk(start, end, path) {
    let p = start;
    while (p + 8 <= end && p + 8 <= b.length) {
      let size = u32(p); const type = typeAt(p + 4);
      if (size === 1) size = u32(p + 12); // 64-bit size low word (files <4GB)
      if (size < 8) break;
      const body = p + 8, bodyEnd = Math.min(p + size, b.length);
      if (['moov', 'udta', 'ilst'].includes(type)) walk(body, bodyEnd, path + type + '/');
      else if (type === 'meta') walk(body + 4, bodyEnd, path + 'meta/');
      else if (path.endsWith('ilst/')) {
        // find 'data' child
        let q = body;
        while (q + 8 <= bodyEnd) {
          const ds = u32(q), dt = typeAt(q + 4);
          if (ds < 8) break;
          if (dt === 'data' && q + 16 <= bodyEnd) {
            const flags = u32(q + 8);
            const payload = b.slice(q + 16, q + ds);
            if (type === 'covr') {
              const mime = flags === 14 ? 'image/png' : 'image/jpeg';
              out.art = bytesToDataUrl(payload, mime);
            } else {
              const v = new TextDecoder().decode(payload);
              if (type === '\xa9nam') out.title = v;
              else if (type === '\xa9ART' || type === 'aART') out.artist = out.artist || v;
              else if (type === '\xa9alb') out.album = v;
              else if (type === '\xa9gen') out.genre = v;
            }
          }
          q += ds;
        }
      }
      p += size;
    }
  }
  walk(0, b.length, '');
  return out;
}
function parseTagsByExt(name, buf) {
  if (/\.mp3$/i.test(name)) return parseId3(buf);
  if (/\.flac$/i.test(name)) return parseFlac(buf);
  if (/\.(m4a|mp4|aac)$/i.test(name)) return parseM4a(buf);
  return {};
}

function mediaScanStatus(msg) {
  const el = $('mediaScanStatus'); if (el) el.textContent = msg;
  const np = $('nowPlaying'); if (np && WINMODE !== 'debug') np.textContent = msg;
  log('music scan: ' + msg);
  if (bc && WINMODE !== 'debug') { try { bc.postMessage({ t: 'mediaScan', msg }); } catch (e) {} }
}
function pickFiles(fileList) {
  // webkitdirectory already recurses: fileList contains every file in the
  // picked folder AND all its subfolders, with webkitRelativePath set.
  // Files picked in debug window must live in clean window (blob URLs are
  // per-window); BroadcastChannel structured-clones File objects, but the
  // clone loses webkitRelativePath, so carry the relative path alongside.
  const items = [...fileList].map(f => ({ f, rel: f.webkitRelativePath || f.name }));
  mediaScanStatus(`Scanning ${items.length} files (including subfolders)…`);
  if (WINMODE === 'debug' && bc) {
    try { bc.postMessage({ t: 'cmd', fn: 'loadFiles', args: [items, 'USB'] }); }
    catch (e) { mediaScanStatus('Could not forward folder to SYNC window: ' + e); }
    return;
  }
  loadFiles(items, 'USB');
}
function setVolume(v) {
  state.volume = Math.max(0, Math.min(1, Number(v) || 0));
  mediaAudio().volume = state.volume * (duckCount > 0 ? 0.25 : 1); // music/CD
  btSyncVolume(); // Bluetooth Audio follows the wheel too
  if (actx) masterGain().gain.value = state.volume; // prompts/beep/TTS-file, live
  const slider = $('volSlider');
  if (slider) slider.value = Math.round(state.volume * 100);
  const level = Math.round(state.volume * 30);   // SYNC volume scale 0-30
  log('volume ' + level + '/30 (' + Math.round(state.volume * 100) + '%)');
  savePersist({ volume: state.volume }, true); // immediate: debounced save could lose to quit
  // Real overlay path (decompiled Media/MediaConsoleObject):
  // AS hostEvent 'volume' -> MediaStates "Volume" event to both
  // native listeners (Media.mcVolume bar inside Entertainment via
  // DisplayTransientMessage, console-tab bar elsewhere). No
  // AppConsole.VOLUMECHANGE exists in the firmware.
  hostEvent('volume', String(level), String(Math.round(state.volume * 100)));
  return state.volume;
}
async function loadFiles(fileList, deviceName) {
  // Picked folder = plugging in a different USB stick: same
  // indexing flow as Update Media Index (force USB now playing,
  // A2 box + Samantha, browse refresh, start playback) instead
  // of a silent scan that left SYNC sitting on Select Media
  // with a stale browse list and no index .
  return runMediaIndexing(() => loadFilesInner(fileList, deviceName),
    { wait: true, pick: () => 0, label: 'picked folder' });
}
async function loadFilesInner(fileList, deviceName) {
  // Accept raw Files or {f, rel} items (debug forwarding preserves the
  // subfolder path that structured clone strips from File objects).
  const all = [...fileList].map(x => x && x.f ? x : { f: x, rel: (x && x.webkitRelativePath) || (x && x.name) || '' })
    .sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
  const dirOf = rel => rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : '';
  const subfolders = new Set(all.map(x => dirOf(x.rel)).filter(Boolean));
  mediaScanStatus(`Scanning ${all.length} files in ${subfolders.size} folder(s)…`);
  const covers = {};
  for (const { f, rel } of all) {
    if (/^(cover|folder|front|album)\.(jpe?g|png)$/i.test(f.name)) {
      try { covers[dirOf(rel)] = bytesToDataUrl(new Uint8Array(await f.arrayBuffer()), f.type || 'image/jpeg'); }
      catch (e) { log('cover read err ' + rel + ': ' + e); }
    }
  }
  const files = all.filter(({ f, rel }) =>
    /\.(mp3|m4a|mp4|flac|wav|ogg|opus|aac|wma|aiff?)$/i.test(f.name) &&
    !/(^|\/)\./.test(rel)); // skip hidden files/folders
  if (!files.length) {
    state.tracks = []; sendLibrary(deviceName || 'USB');
    mediaScanStatus(`No audio files found in that folder (${all.length} files scanned, ${subfolders.size} subfolder(s)).`);
    return;
  }
  mediaScanStatus(`Found ${files.length} songs in ${subfolders.size} folder(s) — reading tags… 0/${files.length}`);
  const tracks = new Array(files.length);
  let done = 0;
  const BATCH = 8; // parallel tag reads; sequential looked like "nothing happens" on big libraries
  for (let i = 0; i < files.length; i += BATCH) {
    await Promise.all(files.slice(i, i + BATCH).map(async ({ f, rel }, j) => {
      const folder = dirOf(rel) || 'USB';
      try {
        const tr = await parseTrack(f, URL.createObjectURL(f), folder);
        tr.rel = rel; tr.mtime = f.lastModified || 0; tr.size = f.size || 0; tr._file = f;
        if (!tr.art && covers[dirOf(rel)]) tr.art = covers[dirOf(rel)]; // folder cover fallback
        tracks[i + j] = tr;
      } catch (e) { log('track load err ' + rel + ': ' + e); }
      done++;
    }));
    mediaScanStatus(`Found ${files.length} songs — reading tags… ${done}/${files.length}`);
    await new Promise(r => setTimeout(r, 0)); // let the status paint
  }
  state.tracks = tracks.filter(Boolean);
  mediaScanStatus(`Library loaded: ${state.tracks.length} songs from ${subfolders.size} folder(s).`);
  sendLibrary(deviceName || 'USB');
  // No saveLibraryCache here: picked File objects can't reload
  // after relaunch, and saving them (dir='') overwrote the
  // music-folder index cache, so the next launch forgot it.
  // Playback start is the indexing wrapper's job (new song
  // before the box hides); server/demo library at boot
  // deliberately does NOT autoplay.
}
let libraryReadyResolve = null;
const libraryReady = new Promise(r => { libraryReadyResolve = r; });
let _libraryLoadInFlight = null;
async function loadServerLibrary(prefetched, fresh) {
  // Dedupe concurrent loads (boot load vs Update Media Index):
  // two interleaved scans would replace state.tracks twice. But an
  // explicit index (fresh) must not be satisfied by a scan that
  // started before the user added files -- that stale dedupe is
  // "must restart to see new music". Wait it out, then rescan.
  if (!prefetched && _libraryLoadInFlight) {
    if (!fresh) return _libraryLoadInFlight;
    try { await _libraryLoadInFlight; } catch (e) {}
    if (_libraryLoadInFlight) return loadServerLibrary(null, true);
  }
  const run = loadServerLibraryInner(prefetched);
  if (!prefetched) {
    _libraryLoadInFlight = run;
    run.finally(() => { if (_libraryLoadInFlight === run) _libraryLoadInFlight = null; });
  }
  return run;
}
async function loadServerLibraryInner(prefetched) {
  // Identity of the song playing/cued right now, so a re-index
  // keeps it current instead of resetting the UI to track 1.
  const prevTrack = state.tracks[state.currentTrack] || null;
  const data = prefetched || await (await fetch('/api/library')).json();
  if (data.dir) persist.musicDir = data.dir;
  // Cached index: reuse tags/art for unchanged files (mtime+size
  // match), tag-scan only new/changed files. Relaunch = instant.
  const cache = (data.cache && data.cache.dir === data.dir && Array.isArray(data.cache.tracks))
    ? new Map(data.cache.tracks.map(t => [t.rel, t])) : new Map();
  state.tracks = [];
  let cached = 0, scanned = 0;
  const needScan = [];
  for (const t of data.tracks) {
    const base = fileBaseTitle(t.file);
    let track = { title: base, artist: 'Unknown Artist',
                  album: 'Unknown Album', genre: '', file: t.file, folder: t.folder,
                  rel: t.rel, mtime: t.mtime || 0, size: t.size || 0,
                  url: t.url, art: t.cover || '', duration: 0 };
    const fm = base.match(/^(.+?)\s*[-–]\s*(.+)$/);
    if (fm) { track.artist = fm[1].trim(); track.title = fm[2].trim(); }
    const c = cache.get(t.rel);
    if (c && c.mtime === track.mtime && c.size === track.size) {
      // Pre-fix caches stored the UUID split as artist/title; don't
      // resurrect it — filename-derived values above win for those.
      const uuidDerived = v => /^[0-9a-f]{4,8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(v || '') ||
        /^[0-9a-f]{8}$/i.test(v || '');
      Object.assign(track, {
        title: (c.title && !uuidDerived(c.title)) ? c.title : track.title,
        artist: (c.artist && !uuidDerived(c.artist)) ? c.artist : track.artist,
        album: c.album || track.album, genre: c.genre || '', duration: c.duration || 0,
        art: c.art || track.art });
      cached++;
    } else needScan.push(track);
    state.tracks.push(track);
  }
  if (needScan.length) {
    mediaScanStatus(`Library: ${cached} cached, scanning ${needScan.length} new/changed…`);
    let done = 0; const BATCH = 8;
    for (let i = 0; i < needScan.length; i += BATCH) {
      await Promise.all(needScan.slice(i, i + BATCH).map(async track => {
        try {
          const buf = new Uint8Array(await (await fetch(track.url, { headers: { Range: 'bytes=0-8388607' } })).arrayBuffer());
          const tags = parseTagsByExt(track.file, buf);
          Object.assign(track, Object.fromEntries(Object.entries(tags).filter(([, v]) => v)));
        } catch (e) { /* filename fallback */ }
        done++; scanned++;
      }));
      mediaScanStatus(`Library: scanning tags… ${done}/${needScan.length} (${cached} from cache)`);
      await new Promise(r => setTimeout(r, 0));
    }
  }
  log(`library: ${state.tracks.length} tracks from ${data.dir} (${cached} cached, ${scanned} scanned)`);
  mediaScanStatus(state.tracks.length
    ? `Library loaded: ${state.tracks.length} songs (${cached} cached${scanned ? ', ' + scanned + ' scanned' : ''}).`
    : 'No audio files found in music folder.');
  // Re-index: remap the current song to its new index; the element
  // keeps playing untouched (same /library-file URL for same rel).
  let cue = null;
  if (prevTrack && state.currentTrack >= 0) {
    let ni = prevTrack.rel ? state.tracks.findIndex(t => t.rel === prevTrack.rel) : -1;
    if (ni < 0) ni = state.tracks.findIndex(t =>
      t.file === prevTrack.file && t.folder === prevTrack.folder);
    if (ni >= 0) {
      if (ni !== state.currentTrack)
        log(`re-index: current song "${prevTrack.title}" ${state.currentTrack} -> ${ni}`);
      state.currentTrack = ni;
      if (state._cuedTrack) state._cuedTrack.idx = ni;
      // Restart boot: fresh AS scene has no queue yet, so cue the
      // current song in this announce (fresh shuffle, shown during
      // safety line). Plain re-index: AS preserve-branch ignores it.
      // Only re-cue a still-paused boot cue. If the element is
      // already playing, _bootCuePending is stale (user started a
      // song during the safety line): cueing here would pause it
      // and seek back to the stale resume position mid-listen.
      if (state._bootCuePending && mediaAudio().paused)
        cue = { idx: ni, pos: state._cuedTrack ? state._cuedTrack.pos
                                               : mediaAudio().currentTime || 0 };
      else if (state._bootCuePending) {
        log('re-index: dropping stale boot cue (song already playing)');
        state._cuedTrack = null; state._bootCuePending = false;
      }
    } else {
      log(`re-index: current song "${prevTrack.title}" no longer in folder; element keeps playing it`);
      state.currentTrack = -1; state._cuedTrack = null; state._bootCuePending = false;
    }
  } else if (!state._bootCued && WINMODE !== 'debug' && state.tracks.length) {
    // First library load this boot: cue the resumed song (or track
    // 1 under shuffle, for a fresh mix) in the same AS announce.
    state._bootCued = true;
    const last = persist.lastTrack;
    const idx = findLastTrackIndex();
    if (idx >= 0) cue = { idx, pos: Math.max(0, Number(last.position) || 0) };
    else if (persist.asState && Number(persist.asState['media.shuffle']) === 3)
      cue = { idx: 0, pos: 0 };
  }
  sendLibrary('USB', cue);
  if (cue) cueTrackElement(cue.idx, cue.pos);
  else if (state.currentTrack >= 0 && state.tracks[state.currentTrack]) {
    const t = state.tracks[state.currentTrack];
    $('nowPlaying').textContent = `♪ ${t.title} — ${t.artist} (${t.album})`;
  }
  // Picked single files must not overwrite the music-folder cache.
  // Always save (not only when something scanned): the cached
  // track LIST itself is the remembered index -- skipping the
  // save when all tags were cached left a stale/absent list
  // after folder changes, so relaunch forgot the index.
  if (!data.picked) await saveLibraryCache(data.dir);
  if (libraryReadyResolve) { libraryReadyResolve(state.tracks.length); libraryReadyResolve = null; }
  return data;
}
/* Update Media Index (MPOptions Start -> AUXSetMediaIndex -> AS
   host mediaIndex/start). Real SYNC announces indexing and
   rebuilds the index; proven line FS1000_Indexing_Please_Wait_0001
   (tts-lines.json): "sync is downloading audio information from
   your device". The rescan re-reads the music folder server-side
   (/api/library scanMusic) and loadServerLibrary preserves the
   current song/queue -- no track-1 reset, no reboot. */
let _indexing = false;
/* Shared indexing flow: Update Media Index AND folder switch
   . Folder pick used to loadServerLibrary()
   directly -- no mediaIndexStart, so no A2 box, no Samantha
   line, browseStack never rebuilt/cleared (SYNC sat on
   "Select Media" with the old list) and playback start was a
   bare mediaPlay behind whatever screen was up. Now both go
   through here: force USB now playing with the indexing box
   from ANY screen , Samantha line,
   real load/rescan, box held until truly done, new song
   starts, then mediaIndexDone refreshes/clears browse. */
async function runMediaIndexing(loadFn, opts) {
  opts = opts || {};
  if (_indexing) {
    if (!opts.wait) { log('media index: already indexing'); return false; }
    // Folder switch during an index: queue behind it rather
    // than dropping the pick on the floor.
    log('media index: queueing ' + (opts.label || 'index') +
        ' behind running index');
    while (_indexing) await new Promise(r => setTimeout(r, 250));
  }
  _indexing = true;
  log('media index: start (' + (opts.label || 'rescan music folder') + ')');
  // Force USB now playing first (any screen -> MediaPlayer),
  // source included, so the box sits over USB now playing --
  // not over Browse/Select Media, Home, FM, CD or BT. The AS
  // watchdog re-shows the A2 on the player if the native
  // Device dialog dies with the Browse layer during the
  // transition.
  try { voiceState.audio.source = 'USB'; voiceState.audio.power = true; }
  catch (e) { /* voiceState TDZ early boot */ }
  if (state.ready) hostEvent('source', 'usb');
  forceState('Media.MediaPlayer');
  // Official indexing UI (decompiled MediaPlayer/Device):
  // AS sets IndexStatus=0 and fires AUXIndexState(0) ->
  // ShowIndexingMessage transient "Indexing device..." (infinite)
  // + AUXDeviceIndexing -> SyncDialog A2 "Indexing USB...
  // Please wait" (spinner is the compTypeA2 timeline in the
  // official Dialog SWF).
  hostEvent('mediaIndexStart');
  // Snapshot library identity before the load so newly added
  // tracks can be spotted (and started) after indexing.
  const relsBefore = new Set(state.tracks.map(t => t.rel || (t.folder + '|' + t.file)));
  const curBefore = state.currentTrack;
  let ok = false;
  try {
    // Exact APDB line FS1000_Indexing_Please_Wait_0001
    // (tts-lines.json, firmware-extracted): "sync is downloading
    // audio information from your device" -- no _0002 exists.
    const speakP = vrSpeak('SYNC is downloading audio information from your device.')
      .catch(e => log('indexing line err ' + e));
    await loadFn();
    // Box stays until indexing is TRULY complete : rescan + tag scan + library announce are in
    // the load, cache save is awaited there, ASR vocab
    // regeneration (voice grammar) is tracked in sendLibrary,
    // and Samantha's line must finish -- no race cap cutting
    // completion short, no hiding on a fast cached rescan while
    // work is still running behind the box.
    if (state._asrVocabP) await state._asrVocabP;
    await speakP;
    ok = true;
    log('media index: complete, ' + state.tracks.length + ' tracks');
  } catch (e) {
    log('media index load err ' + e);
    if (opts.onError) opts.onError(e);
  }
  if (!ok || !state.tracks.length) {
    if (ok && !state.tracks.length)
      mediaScanStatus('No audio files found in that folder.');
    _indexing = false;
    hostEvent('mediaIndexDone');
    return false;
  }
  // Now playing refresh + start a NEW song from the updated
  // library . Folder switch starts track 1 of the
  // new folder; plain re-index starts the first newly indexed
  // track if any were added, otherwise a different track than
  // the one playing (random under shuffle-all, next in list
  // otherwise). AS mediaPlay/track rebuilds the queue (fresh
  // shuffle mix) and announces, so Now Playing/cluster/debug
  // all refresh. Source was forced to USB at index start, so
  // this always starts -- no CD/FM/BT guard swallowing it.
  let pick = opts.pick ? opts.pick(relsBefore, curBefore) : -1;
  if (pick == null || pick < 0 || pick >= state.tracks.length) {
    pick = state.tracks.findIndex(t =>
      !relsBefore.has(t.rel || (t.folder + '|' + t.file)));
    if (pick < 0) {
      const shuffle = persist.asState &&
        Number(persist.asState['media.shuffle']) === 3;
      if (shuffle && state.tracks.length > 1) {
        do { pick = Math.floor(Math.random() * state.tracks.length); }
        while (pick === state.currentTrack);
      } else {
        pick = (state.currentTrack + 1) % state.tracks.length;
        if (pick === curBefore && state.tracks.length > 1)
          pick = (pick + 1) % state.tracks.length;
      }
    }
  }
  const t = state.tracks[pick];
  log('media index: starting new song "' + (t && t.title) +
      '" idx ' + pick);
  if (state.ready) hostEvent('mediaPlay', 'track', String(pick));
  else playTrackIndex(pick);
  // Only now -- new library announced, browse refreshed by
  // mediaIndexDone, new song starting -- does the box go away.
  _indexing = false;
  hostEvent('mediaIndexDone');
  return true;
}
async function startMediaIndexing() {
  return runMediaIndexing(() => loadServerLibrary(null, true),
    { label: 'rescan music folder' });
}
/* Electron folder pick: real path -> server persists it, scans with
   cache, clean window loads instantly next launch (no re-pick). */
async function pickMusicFolderPath(dir) {
  if (WINMODE === 'debug' && bc) { bc.postMessage({ t: 'cmd', fn: 'pickMusicFolderPath', args: [dir] }); return; }
  // Switching folder = indexing a different USB stick: box +
  // Samantha + forced USB now playing + browse refresh +
  // playback, exactly like Update Media Index. The server
  // scan/persist runs INSIDE the indexing flow so the box is
  // up for the whole switch, not after it.
  return runMediaIndexing(async () => {
    mediaScanStatus('Scanning music folder (subfolders included)…');
    const r = await fetch('/api/library-dir', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dir }) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    persist.musicDir = dir;
    await loadServerLibrary(data);
  }, { wait: true, pick: () => 0, label: 'folder switch ' + dir,
       onError: e => mediaScanStatus('Could not use that folder: ' + e.message) });
}
/* "Play song from file" . Root cause: the
   debug row forwards debugAction to the clean window over
   BroadcastChannel, and the clean window's programmatic click on the
   hidden file input has no user activation there, so Chromium
   silently suppresses the picker. Native Electron dialog (like the
   folder pick) needs no activation; paths go to the server registry
   and the first picked song plays. Browser fallback keeps the input. */
async function pickMusicFilesNative() {
  if (window.sync2Window?.pickMusicFiles) {
    const files = await window.sync2Window.pickMusicFiles().catch(() => null);
    if (!files || !files.length) { log('pick music files: cancelled'); return; }
    if (WINMODE === 'debug' && bc) {
      bc.postMessage({ t: 'cmd', fn: 'playPickedFiles', args: [files] }); return;
    }
    playPickedFiles(files);
  } else $('filesInput')?.click();
}
async function playPickedFiles(files) {
  if (WINMODE === 'debug' && bc) {
    bc.postMessage({ t: 'cmd', fn: 'playPickedFiles', args: [files] }); return;
  }
  mediaScanStatus(`Loading ${files.length} picked file(s)…`);
  try {
    const r = await fetch('/api/library-files', { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }) });
    const data = await r.json();
    if (!r.ok) { mediaScanStatus('Could not play picked file: ' + (data.error || r.status)); return; }
    await loadServerLibrary(data);
    if (state.tracks.length) {
      if (state.ready) hostEvent('mediaPlay', 'track', '0'); else playTrackIndex(0);
    }
  } catch (e) { mediaScanStatus('Picked file error: ' + e); }
}

/* ---------------- real audio CD ----------------
   Server (cd.js) detects the disc in the Dell drive and streams ripped
   WAV tracks from /api/cd/track/<n>.wav into the same media element as
   USB music, so EQ/volume/ducking all apply. No disc -> nothing here
   engages and the CD source keeps the AS shim's no-disc state.
   Source/transport signals available today without AS changes:
     - AS log "setResource 1 ..." / "setResource <other>" (source switch)
     - AS log "SetTrack <n>,..." (CD browse select)
     - hostEvent mediaPlay play|pause|next|prev (wheel/voice/debug)
   On-screen SWF CD transport buttons are invisible to JS until the AS
   shim forwards them as syncHost('cd', action, arg) - handled below.
   JS also pushes hostEvent('cdDisc', recs, meta) / ('cdState', enc) for
   the AS shim to adopt real titles/durations; ignored until then. */
const cdFmt = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
function cdPost(action, extra) {
  return fetch('/api/cd/transport', { method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ action }, extra || {})) })
    .then(r => r.json()).catch(e => { log('CD transport POST failed: ' + e); return null; });
}
function cdSendDiscToAs() {
  const cd = state.cd;
  const recs = cd.present ? cd.tracks.map((t, i) =>
    [i, t.title, t.artist || cd.artist, cd.album, '', 'Track' +
     String(t.n).padStart(2, '0') + '.cda', 'CD', t.durationSec || 0, cd.art || '']
      .map(x => String(x).replace(/[\x1e\x1f]/g, ' ')).join('\x1f')).join('\x1e') : '';
  const meta = 'o:present=' + (cd.present ? 1 : 0) +
    '&discId=' + (cd.discId || '') + '&artist=' + String(cd.artist).replace(/&/g, ' ') +
    '&album=' + String(cd.album).replace(/&/g, ' ') + '&drive=' + (cd.drive || '');
  hostEvent('cdDisc', recs, meta);
  // Only count as delivered if the AS player was up: hostEvent before
  // ready is dropped, and a scene restart creates a fresh AS instance
  // with cdReal=false. pollCd re-sends until this key matches, so a
  // disc detected before boot / across restart still reaches AS
  // (was: "no disc" with a disc present, never re-sent).
  if (state.ready) cd._asDiscKey = cd.present ? cd.discKey : null;
}
function cdSendStateToAs(op) {
  const cd = state.cd, t = cd.tracks.find(x => x.n === cd.current);
  hostEvent('cdState', 'o:track=' + cd.current + '&op=' + op +
    '&time=' + Math.floor(mediaAudio().currentTime || cd.position || 0) +
    '&duration=' + (t ? t.durationSec : 0) + '&total=' + cd.tracks.length);
}
async function pollCd() {
  let s;
  try { s = await (await fetch('/api/cd/status')).json(); }
  catch (e) { return; }
  const cd = state.cd;
  const wasPresent = cd.present, oldKey = cd.discKey;
  cd.supported = s.supported; cd.present = !!s.present;
  cd.discKey = s.discKey; cd.discId = s.discId; cd.drive = s.drive;
  cd.artist = s.artist || ''; cd.album = s.album || ''; cd.art = s.art || '';
  cd.metaSource = s.metaSource; cd.tracks = s.tracks || [];
  cd.drives = s.drives || []; cd.error = s.error || '';
  cd.helper = s.helper || ''; cd.helperExists = s.helperExists;
  cd.diagText = s.diagText || '';
  if (cd.diagText && cd._diagLogged !== cd.diagText) {
    cd._diagLogged = cd.diagText; log(cd.diagText);
  }
  const diagEl = $('cdDiagAlways');
  if (diagEl && cd.diagText) diagEl.textContent = cd.diagText;
  if (s.error && cd._lastErr !== s.error) { cd._lastErr = s.error; log('CD: ' + s.error); }
  if (cd.present && cd.discKey !== oldKey) {
    cd.current = cd.tracks.length ? cd.tracks[0].n : 1;
    cd.position = 0; cd.playing = false;
    log(`💿 audio CD in ${cd.drive}: ${cd.tracks.length} tracks` +
        (s.fake ? ' (SYNC_CD_FAKE test disc)' : ''));
    cdSendDiscToAs();
    cdPost('prerip', { track: cd.current });   // track 1 ready on source select
    if (cd.active) cdPlayTrack(cd.current, 0); // disc inserted while on CD source
  } else if (!cd.present && wasPresent) {
    log('💿 audio CD removed/ejected - CD source back to no-disc state');
    if (state._elemOwner === 'cd') {
      mediaAudio().pause(); state._elemOwner = 'usb'; cd.playing = false;
    }
    cdSendDiscToAs();
  } else if (cd.present) {
    // Disc known to JS but not (or no longer) to this AS instance:
    // detected before bootstrap ready, or scene restarted since.
    if (state.ready && cd._asDiscKey !== cd.discKey) cdSendDiscToAs();
    // MusicBrainz names may land a poll or two after detection.
    const sig = cd.artist + '|' + cd.album + '|' +
                cd.tracks.map(t => t.title).join('|');
    if (sig !== cd._namesSig) {
      if (cd._namesSig) log(`💿 CD names: ${cd.artist} - ${cd.album} (${cd.metaSource})`);
      cd._namesSig = sig; cdSendDiscToAs();
    }
  }
  renderCdUi(s);
}
function startCdPolling() {
  pollCd();
  setInterval(pollCd, 3000);
}
function renderCdUi(s) {
  const cd = state.cd, el = $('cdStatus'), list = $('cdTrackList');
  if (!el || !list) return;
  let txt;
  if (cd.supported === false) txt = 'CD: real-disc playback needs Windows (server is ' +
    (s ? s.platform : '?') + ') - no-disc state only';
  else if (cd.present) txt = `💿 ${cd.artist} - ${cd.album} · ${cd.tracks.length} tracks · ` +
    `${cd.drive}${cd.metaSource === 'musicbrainz' ? ' · names via MusicBrainz' : ''}` +
    (cd.active ? ' · CD source active' : '') +
    (cd.error ? ' · last check: ' + cd.error : '');
  else {
    // Show what Windows actually reported, not just "no disc": a
    // ready data/enhanced disc, a not-ready drive, a per-drive
    // error, a missing helper, or no CD-ROM logical drive at all
    // (physical drive without a letter) each read differently here.
    const drv = (cd.drives || []).map(d =>
      d.letter + ' ' + (d.ready
        ? 'ready' + (d.format ? ' ' + d.format : '') +
          (d.label ? ' "' + d.label + '"' : '') +
          ', ' + d.audioTracks + ' .cda'
        : 'not ready') + (d.error ? ' [' + d.error + ']' : '')).join('; ');
    txt = 'CD: no audio disc' +
      (drv ? ' - drives: ' + drv : ' - no CD-ROM drive letter reported by Windows') +
      (cd.helperExists === false ? ' - HELPER MISSING: ' + cd.helper : '') +
      (cd.error ? ' - ' + cd.error : '');
  }
  const sig = txt + '|' + cd.current + '|' + cd.playing + '|' +
    cd.tracks.map(t => t.title + ':' + (t.rip ? t.rip.state + t.rip.pct : '')).join(',');
  if (sig === cd._uiSig) return;
  cd._uiSig = sig;
  el.textContent = txt;
  list.innerHTML = cd.tracks.map(t =>
    `<div class="trackRow${t.n === cd.current && cd.playing ? ' playing' : ''}" data-cd-track="${t.n}">` +
    `${t.n}. ${esc(t.title)} <span class="tag">${esc(t.artist || cd.artist)} · ${cdFmt(t.durationSec || 0)}` +
    `${t.rip && t.rip.state === 'ripping' ? ' · reading disc ' + t.rip.pct + '%' :
       t.rip && t.rip.state === 'done' ? ' · ready' :
       t.rip && t.rip.state === 'error' ? ' · read error' : ''}</span></div>`).join('');
  list.querySelectorAll('[data-cd-track]').forEach(r =>
    r.onclick = () => cdTransport('track', Number(r.dataset.cdTrack)));
}
function cdPlayTrack(n, position, forceRestart) {
  const cd = state.cd; cd._startedAt = Date.now();
  const t = cd.tracks.find(x => x.n === n);
  if (!cd.present || !t) { log('CD play: no disc/track ' + n); return false; }
  const a = mediaAudio();
  if (state._elemOwner !== 'cd') {
    state._usbSaved = { index: state.currentTrack, time: a.currentTime || 0 };
    state._elemOwner = 'cd';
  }
  cd.current = n; cd.playing = true; cd.position = position || 0;
  ensureEqChain(); const ctx = audioCtx();
  const url = '/api/cd/track/' + n + '.wav?disc=' + cd.discKey;
  const abs = new URL(url, location.href).href;
  if (!forceRestart && a.src === abs && !a.paused && a.currentTime > 0.25) {
    cd.current = n; cd.playing = true;   // already playing: don't restart
    return true;
  }
  if (a.src !== abs) { a.src = url; a.load(); }
  else if (!position) { try { a.currentTime = 0; } catch (e) {} }
  a.muted = false; a.playbackRate = 1;
  a.volume = state.volume * (duckCount > 0 ? 0.25 : 1);
  if (position > 0) {
    const seek = () => { try { a.currentTime = position; } catch (e) {} };
    if (a.readyState >= 1) seek();
    else a.addEventListener('loadedmetadata', seek, { once: true });
  }
  if (ctx.state === 'suspended')
    ctx.resume().then(() => mediaPlay(a, 'cd track ' + n))
      .catch(() => mediaPlay(a, 'cd track ' + n));
  else mediaPlay(a, 'cd track ' + n);
  $('nowPlaying').textContent = `💿 ${t.title} - ${t.artist || cd.artist} (${cd.album})`;
  log(`💿 CD playing track ${n}: ${t.title} (${cdFmt(t.durationSec || 0)})` +
      (t.rip && t.rip.state !== 'done' ? ' - streaming while disc reads' : ''));
  cdPost('track', { track: n, position: position || 0 });
  cdSendStateToAs(2);
  renderCdUi(null);
  return true;
}
function cdPause(why) {
  if (!why || !String(why).startsWith('source changed'))
    cancelVoiceHoldResume('CD pause');
  const cd = state.cd, a = mediaAudio();
  if (state._elemOwner === 'cd') { cd.position = a.currentTime || cd.position; a.pause(); }
  cd.playing = false;
  log('💿 CD paused at ' + cdFmt(cd.position) + (why ? ' (' + why + ')' : ''));
  cdPost('pause', { position: cd.position });
  cdSendStateToAs(3);
  renderCdUi(null);
}
function cdStep(dir) {
  const cd = state.cd;
  if (!cd.present || !cd.tracks.length) return;
  const a = mediaAudio();
  if (dir < 0 && state._elemOwner === 'cd' && a.currentTime > 3)
    return cdPlayTrack(cd.current, 0, true);  // prev = restart, like AS cdSkip
  const idx = cd.tracks.findIndex(x => x.n === cd.current);
  const next = cd.tracks[(idx + dir + cd.tracks.length) % cd.tracks.length];
  cdPlayTrack(next.n, 0, true);
}
function cdOnEnded() {
  const cd = state.cd;
  log('💿 CD track ' + cd.current + ' ended');
  cd.playing = false;
  if (cd.active && cd.present) cdStep(1);     // wrap, mirroring AS ticker
  else cdSendStateToAs(1);
}
function cdOnResource(r) {
  const cd = state.cd, was = cd.resource;
  cd.resource = r;
  if (r === 1) {
    cd.active = true;
    if (cd.present) {
      log('💿 CD source selected - real disc in ' + cd.drive);
      // AS CD() sets op=play on source select; resume at saved position.
      if (!cd.playing) cdPlayTrack(cd.current, cd.position);
    } else {
      log('CD source selected, no real disc - no-disc state (silent) as before');
      pollCd();   // maybe a disc was just inserted
    }
  } else if (was === 1) {
    cd.active = false;
    if (cd.playing) cdPause('source changed to resource ' + r);
  }
  renderCdUi(null);
}
function cdTransport(action, arg) {
  if (WINMODE === 'debug' && bc) {
    bc.postMessage({ t: 'cmd', fn: 'cdTransport', args: [action, arg] });
    log('CD transport forwarded to SYNC window: ' + action + (arg ? ' ' + arg : ''));
    return;
  }
  const cd = state.cd;
  log('💿 CD transport ' + action + (arg !== undefined ? ' ' + arg : ''));
  if (action === 'eject') {
    fetch('/api/cd/eject', { method: 'POST' }).then(r => r.json())
      .then(j => { log('CD eject: ' + JSON.stringify(j)); setTimeout(pollCd, 800); })
      .catch(e => log('CD eject failed: ' + e));
    return;
  }
  if (!cd.present) { log('CD transport ignored: no real disc (no disc)'); pollCd(); return; }
  if (action === 'play' || action === 'resume') {
    if (state._elemOwner === 'cd' && mediaAudio().src.includes('/api/cd/track/' + cd.current + '.wav') && cd.position > 0) {
      cd.playing = true; ensureEqChain(); audioCtx();
      mediaAudio().volume = state.volume * (duckCount > 0 ? 0.25 : 1);
      mediaPlay(mediaAudio(), 'cd resume');
      cdPost('play', { track: cd.current, position: cd.position });
      cdSendStateToAs(2); renderCdUi(null);
    } else cdPlayTrack(cd.current, cd.position);
  }
  else if (action === 'pause') cdPause();
  else if (action === 'stop') { cdPause('stop'); cd.position = 0; cdPost('stop'); cdSendStateToAs(1); }
  else if (action === 'next') cdStep(1);
  else if (action === 'prev') cdStep(-1);
  else if (action === 'track') cdPlayTrack(Number(arg), 0, true);
  else if (action === 'repeat' || action === 'shuffle' || action === 'scan' || action === 'mode') {
    const body = { action: 'mode' };
    if (action === 'repeat') body.repeat = ({'1':'one','2':'off','3':'all'})[String(arg)] || String(arg);
    else if (action === 'shuffle') body.shuffle = String(arg) === '1' || arg === true;
    else if (action === 'scan') body.scan = String(arg) === '1' || arg === true;
    else Object.assign(body, arg || {});
    cdPost('mode', body); log('CD mode -> server ' + JSON.stringify(body));
  }
  else if (action === 'seek') {
    if (state._elemOwner === 'cd') { try { mediaAudio().currentTime = Number(arg) || 0; } catch (e) {} }
  }
  else if (action === 'seekRel') {
    if (state._elemOwner === 'cd') {
      try { mediaAudio().currentTime = Math.max(0, mediaAudio().currentTime + (Number(arg) || 0)); } catch (e) {}
    }
  }
}

/* ---------------- AS -> JS bridge ---------------- */
window.syncHost = function (kind, a, b, c) {
  if (WINMODE === 'debug') {
    // Decorative Settings scene only: never let it drive media,
    // settings persistence, phone or climate in the clean window.
    if (kind === 'log') log('AS(scene): ' + a, /trace:|notify/.test(a) ? 'trace' : '');
    else if (kind === 'ready') debugSceneReady();
    else if (kind === 'beep') { log('debug touch beep'); beep(); } // touch tone, forwarded to clean
    else if (kind === 'debugCmd') {
      log('debugCmd ' + a);
      if (bc) bc.postMessage({ t: 'cmd', fn: 'debugAction', args: [a] });
      else debugAction(a);
      // Brand change reboots the debug companion into the new theme
      // too , not just the clean SYNC window.
      if (a === 'restart') restartDebugCompanion();
      const bm = /^set:brand=(Ford|Lincoln|Mercury)$/.exec(a || '');
      if (bm) rebootDebugTheme(bm[1], splashForBrand(bm[1]));
      else if (a === 'brandToggle') {
        const nb = state.brand === 'Ford' ? 'Lincoln' : state.brand === 'Lincoln' ? 'Mercury' : 'Ford';
        rebootDebugTheme(nb, splashForBrand(nb));
      } else {
        const sm = /^set:splash=(\w+)$/.exec(a || '');
        if (sm) { $('splashSel').value = sm[1];
          const s2 = $('splashSel2'); if (s2) s2.value = sm[1]; }
      }
    }
    else if (kind === 'viewSet') {
      const prevDebugScreen = debugSceneScreen;
      debugSceneScreen = a; $('screenReadout').textContent = a;
      log('debug scene screen: ' + a);
      if (/^Home(\.|$)/.test(a || '') || /EnableValetMode/.test(a || '')) {
        // ONE coalesced bounce, rechecked at fire time: boot emits
        // Home/PIN viewSets repeatedly, and a stale 600ms timer per
        // viewSet yanked the scene to Settings over whatever had
        // landed since -- random screens popping during boot.
        if (!_debugBounceTimer) _debugBounceTimer = setTimeout(() => {
          _debugBounceTimer = null;
          if (/^Home(\.|$)/.test(debugSceneScreen || '') ||
              /EnableValetMode/.test(debugSceneScreen || ''))
            sceneHostEvent('forceState', 'Menu.Settings', '');
        }, 600);
      } else if (_debugBounceTimer && /^Menu\./.test(a || '')) {
        clearTimeout(_debugBounceTimer); _debugBounceTimer = null;
      }
      // Reapply debug rows/lists only when the Menu screen actually
      // changes; boot repeats Menu viewSets and each reapply rebuilt
      // rows/lists visibly (flicker/random screens, the user).
      if (/^Menu\./.test(a || '') && a !== _debugMenuApplied) {
        _debugMenuApplied = a;
        debugScenePhone(); // corner: "Phone" only
        sceneHostEvent('debugScene', '1');
        const clean = v => String(v ?? '').replace(/[\t\n]/g, ' ');
        sceneHostEvent('debugList', 'scene', allForceEntries()
          .map(e => [clean(e.label), clean(e.state || ''), clean(e.url)].join('\t')).join('\n'));
        sceneHostEvent('debugList', 'samantha', state.prompts
          .map(pr => [clean(pr.id), clean(pr.description || '')].join('\t')).join('\n'));
        debugEntLabel();
        // Menu viewSet can follow a scene reload that wiped AS
        // vals.nowPlaying; resend title on next heartbeat instead
        // of trusting the dedupe cache .
        state._debugNowPlaying = null;
        sceneHostEvent('climate', 'set', 'power=0');
        sceneHostEvent('vehicle', 'set', `heading=${state.heading}&outsideTemp=${state.outsideTempF}&speed=0`);
      }
      if (!/^Menu\./.test(a || '') && prevDebugScreen !== a)
        _debugMenuApplied = ''; // left Menu: next entry reapplies
    }
    return '';
  }
  switch (kind) {
    case 'log': {
      log('AS: ' + a, /trace:|notify/.test(a) ? 'trace' : '');
      /* CD source/transport signals the current AS shim already emits
         (see CD section comment). Resource 1 = CD. */
      let m;
      if ((m = /^setResource (\d+)/.exec(a || ''))) cdOnResource(Number(m[1]));
      else if ((m = /^SetTrack (\d+)/.exec(a || '')) && state.cd.present &&
               state.cd.tracks.some(t => t.n === Number(m[1])))
        if (!(state.cd.current===Number(m[1]) && Date.now()-(state.cd._startedAt||0)<2500)) cdPlayTrack(Number(m[1]), 0, true); // browse select, dedupe vs cdTransport track
      break;
    }
    case 'cd': case 'disc': case 'cdTransport':
      /* Future AS shim contract: syncHost('cd', action, arg) with
         play|pause|stop|next|prev|track N|seek sec|seekRel sec. */
      cdTransport(String(a), b);
      break;
    case 'ready': state.ready = true;
      // Anchor for AS getTimer() (song rotation bucket, MediaUtil.
      // songBucket): 'ready' fires during bootstrap init, close to
      // SWF start, and re-fires on SWF reload when getTimer resets.
      state._swfReadyAt = Date.now();
      log('bootstrap ready, syncRoot=' + a); onBootstrapReady(); break;
    case 'viewSet':
      $('screenReadout').textContent = a; state.screen = a; log('screen: ' + a);
      if (a === 'Back') {
        // AS StateManager resolves Back through its navigation stack
        // (Bootstrap.resolveBack). Never force a source here: the old
        // Media.MediaPlayer fallback dumped Phone/Messaging/Sirius/CD
        // backs onto USB.
        log('back state (AS stack resolves; no JS fallback)');
      }
      // Proper Home detection only :
      // homeSeen counts only a Home viewSet from THIS boot's scene
      // (sceneStarted, set when the fresh Ruffle load begins), never
      // the previous boot's scene during departure/DM8, and never a
      // timer. If Home lands after splash+chimes, this handler is
      // what fires maybeSpeak99041.
      if (/^Home(\.|$)/.test(a || '') && bootSeq && bootSeq.sceneStarted &&
          !bootSeq.homeSeen) {
        bootSeq.homeSeen = true;
        bootEvent(bootSeq, 'homeSeen');
        // Re-assert Entertainment off-state once Home clips exist;
        // no-ritual boots (splash=none / toggle off) turn it on.
        hostEvent(bootSeq.welcome && bootChimeEnabled() && !bootSeq.jingleDone ? 'entOff' : 'entOn', '');
        maybeSpeak99041(bootSeq); // no-op until splash+chime done; once only
        maybeResumeLastSong(bootSeq);
      }
      if (/AddDevice/i.test(a) && state._lastPairScreen !== a) {
        state._lastPairScreen = a;
        addDeviceSequence(); // the user flow: nothing spoken before Add Device click
      }
      if (!/AddDevice/i.test(a)) state._lastPairScreen = '';
      if (/Map/.test(a) && !/Destination|Menu/.test(a)) showMap(true);
      break;
    case 'beep': log('beep'); beep(); break;
    case 'setting': {
      const v = Number(b);
      log('setting ' + a + '=' + b);
      const map = { SystemPromptVolume: 'promptVolume', VoiceVolume: 'voiceVolume',
        LanguageState: 'language', DistanceState: 'distance',
        TemperatureState: 'temperature', InteractionMode: 'interactionMode',
        ConfirmationPrompts: 'confirmationPrompts',
        MediaCandidatesLists: 'mediaCandidateLists',
        PhoneCandidatesLists: 'phoneCandidateLists' };
      if (a === 'TouchBeep') state.settings.beep = !!v;
      else if (map[a]) state.settings[map[a]] = v;
      if (a === 'VoiceVolume' || a === 'SystemPromptVolume') {
        // Samantha sample: 99100 increment / 99101 decrement
        // (prompts.json: "voice prompt volume" inc/dec).
        const key = a === 'VoiceVolume' ? '_lastVoiceVol' : '_lastPromptVol';
        const up = v >= (state[key] ?? v);
        state[key] = v;
        log(a + '=' + v + ' promptGain=' + promptGainNode().gain.value.toFixed(2));
        playPrompt(up ? '99100' : '99101');
      }
      // Voice Control settings -> voice engine
      voiceState.settings.interaction = state.settings.interactionMode ? 'advanced' : 'novice';
      voiceState.settings.confirmation = !!state.settings.confirmationPrompts;
      voiceState.settings.mediaCand = !!state.settings.mediaCandidateLists;
      voiceState.settings.phoneCand = !!state.settings.phoneCandidateLists;
      if (typeof vrSaveSettings === 'function') vrSaveSettings();
      savePersist({ settings: { ...state.settings } });
      break; }
    case 'masterReset': {
      // Fake reboot ~10s : show resetting, preserve ALL state.
      log('Master Reset: fake reboot 10s, state preserved');
      state.masterResetAt = Date.now();
      // Official SystemApp resetting dialog already showing; timer only.
      setTimeout(() => { log('Master Reset fake reboot done'); forceState('Home'); }, 10000);
      break; }
    case 'valet': {
      // Authentic valet lock : enabled =
      // entertainment off + PIN screen stuck (AS NavShim/
      // valetLockTick) until correct PIN deactivates.
      log('valet ' + a); if (WINMODE === 'debug') break; // debug scene exempt
      state.valet = a === 'on';
      if (state.valet) {
        cancelVoiceHoldResume('valet lock');
        try { mediaAudio().pause(); } catch (e) {}
        if (state.cd) state.cd.playing = false;
        hostEvent('entOff', '');
        clusterBroadcast();
      } else {
        hostEvent('entOn', '');
        clusterBroadcast();
        if (/ValetMode/.test(state.screen || ''))
          setTimeout(() => forceState('Home'), 300);
      }
      break; }
    case 'ringtone': { log('ringtone ' + a); state.ringtone = Number(a);
      if (WINMODE !== 'debug' && !isNaN(state.ringtone))
        savePersist({ ringtone: state.ringtone });
      break; }
    case 'e911Mode': { log('e911 mode ' + a); state.e911Mode = a;
      if (WINMODE !== 'debug') savePersist({ e911Mode: a });
      break; }
    case 'eq': setEq(parseEncObj(a)); break;
    case 'displayOff': state.displayOff = a === '1'; log('displayOff ' + state.displayOff); break;
    case 'chime': chime(a); break;
    case 'prompt': playPrompt(a); break;
    case 'tts': tts(a); break;
    case 'dtmf': dtmf(a); break;
    case 'media': {
      const au = mediaAudio();
      log('media cmd ' + a + (b !== undefined ? ' ' + b : ''));
      /* AUX transport must not touch the element while real CD owns it.
         In particular AS sends media/pause for the USB queue AFTER the
         setResource(1) log that starts CD playback. Power off still
         pauses everything. */
      const cdOwns = state._elemOwner === 'cd' && state.cd.active;
      if (a === 'play') playTrackIndex(Number(b), { restart: c === 'restart' });
      else if (a === 'resume' || a === 'powerOn') {
        if (cdOwns) cdTransport('play'); else resumeMedia();
      }
      else if (a === 'powerOff') { cancelVoiceHoldResume('power off'); au.pause(); state.cd.playing = false; }
      else if (a === 'pause') { if (!cdOwns) { cancelVoiceHoldResume('pause'); au.pause(); } }
      else if (a === 'stop') { if (!cdOwns) { cancelVoiceHoldResume('stop'); au.pause(); try { au.currentTime = 0; } catch (e) { log('media stop seek err ' + e); } } }
      else if (a === 'seek') { if (!cdOwns && au.src) au.currentTime = Number(b); }
      else if (a === 'seekRel') { if (!cdOwns && au.src) au.currentTime = Math.max(0, au.currentTime + Number(b)); }
      else if (a === 'rate') { if (!cdOwns) au.playbackRate = [0, 0.75, 1, 1.5][Number(b)] || 1; }
      break;
    }
    case 'mediaIndex':
      // Update Media Index Start (MPOptions): announce + real rescan.
      if (a === 'start') startMediaIndexing();
      break;
    case 'sourceState':
      // AS MediaUtil.setResource reports every source switch
      // (touchscreen/voice/cluster) -- mirror + cluster sync.
      clusterSourceState(Number(a), Number(b), String(c || ''));
      break;
    case 'bt':
      // AS touchscreen BT transport (AUXSetOperationMode/AUXSkipTrack
      // while BTStereo): real AMS remote command to the iPhone.
      if (['play', 'pause', 'next', 'prev'].includes(a)) {
        if (a === 'pause' || a === 'play')
          cancelVoiceHoldResume('BT ' + a);
        if (a === 'pause' && state._crashMusic) state._crashMusic.btWasPlaying = false;
        btPost(a);
      }
      break;
    case 'mediaState': {
      const o = parseEncObj(a);
      $('mediaState').textContent = o.title ? `${o.title} (${o.pos}/${o.total})` : '';
      break;
    }
    case 'climateState': {
      const o = parseEncObj(a);
      const power = o.power === '1' || o.power === 1 || o.power === true;
      $('climateState').textContent = `Driver ${o.driver}°F · Passenger ${o.pass}°F · Fan ${o.fan} · Power ${power ? 'on' : 'off'}`;
      const clim = { ...(persist.climate || {}) };
      if (o.driver != null) clim.driverTemp = Number(o.driver);
      if (o.pass != null) clim.passTemp = Number(o.pass);
      if (o.fan != null) clim.fan = Number(o.fan);
      if (o.power != null) clim.power = power;
      if (o.auto != null) clim.auto = o.auto === '1' || o.auto === 1;
      if (o.dual != null) clim.dual = o.dual === '1' || o.dual === 1;
      if (o.mode != null) clim.mode = Number(o.mode);
      if (WINMODE !== 'debug') savePersist({ climate: clim });
      // Keep the voice mirror coherent with AS-reported climate.
      if (clim.driverTemp != null) voiceState.climate.temp = clim.driverTemp;
      if (clim.fan != null) voiceState.climate.fan = clim.fan;
      if (clim.power != null) voiceState.climate.power = clim.power;
      if (clim.auto != null) voiceState.climate.auto = clim.auto;
      clusterBroadcast();
      break;
    }
    case 'asState': {
      // Full AS snapshot, flat dotted keys (climate/tuner/presets/phone/DM)
      const flat = parseEncObj(a);
      if (WINMODE !== 'debug' && Object.keys(flat).length) {
        const patch = { asState: flat };
        if (flat['climate.driverTemp'] != null) patch.climate = {
          ...(persist.climate || {}),
          driverTemp: Number(flat['climate.driverTemp']),
          passTemp: Number(flat['climate.passTemp']),
          fan: Number(flat['climate.fan']),
          power: Number(flat['climate.power']) === 1,
          auto: Number(flat['climate.auto']) === 1, ac: Number(flat['climate.ac']) === 1,
          dual: Number(flat['climate.dual']) === 1, recirc: Number(flat['climate.recirc']) === 1,
          frontDefrost: Number(flat['climate.frontDefrost']) === 1,
          rearDefrost: Number(flat['climate.rearDefrost']) === 1,
          maxAc: Number(flat['climate.maxAc']) === 1,
          maxDefrost: Number(flat['climate.maxDefrost']) === 1,
          mode: Number(flat['climate.mode']) };
        if (flat['phone.connected'] != null) patch.phone = {
          ...(persist.phone || {}),
          connected: Number(flat['phone.connected']) === 1,
          dnd: Number(flat['phone.dnd']) === 1 ||
          (!_asRestored && !!(persist.phone && persist.phone.dnd)) };
        savePersist(patch);
      }
      if (flat['climate.driverTemp'] != null) {
        voiceState.climate.temp = Number(flat['climate.driverTemp']);
        voiceState.climate.fan = Number(flat['climate.fan']);
        voiceState.climate.power = Number(flat['climate.power']) === 1;
        voiceState.climate.auto = Number(flat['climate.auto']) === 1;
      }
      // Tuner truth from AS (touchscreen preset/seek/direct-tune/
      // channel changes never reach the voice mirror otherwise, so
      // the cluster showed the previous station/channel).
      clusterTunerState(flat);
      clusterBroadcast();
      break;
    }
    case 'phoneState': { log('phone ' + a);
      const o = parseEncObj(a);
      const flag = v => v == null ? undefined
        : (v === '1' || v === 1 || v === true);
      const wasActive = state.call && state.call.state === 'active';
      const callN = o.call == null ? null : Number(o.call);
      if (callN != null && callN >= 2) {
        // Active transition (only AS can declare this; cluster Accept
        // sends phone/answer, AS PhoneAnswer reports call=2 here).
        const number = o.number || o.callNumber || state.call.number ||
          voiceState.phone.callNumber || '';
        const name = o.name || o.callName || state.call.name ||
          voiceState.phone.callName || '';
        state.call = { state: 'active', name, number,
          ringingSince: state.call.ringingSince || null,
          startedAt: wasActive && state.call.startedAt
            ? state.call.startedAt : Date.now(),
          muted: flag(o.mute ?? o.muted) ?? voiceState.phone.muted,
          hold: flag(o.hold) ?? voiceState.phone.hold,
          privacy: flag(o.privacy) ?? voiceState.phone.privacy };
        state.callActive = true;
        heldDuck('call', true);
        Object.assign(voiceState.phone, { inCall: true, callName: name,
          callNumber: number, muted: state.call.muted,
          hold: state.call.hold, privacy: state.call.privacy });
      } else if (callN === 1) {
        // Ringing/outgoing: AS has a call leg but it is NOT active
        // yet. Preserve the ringing/outgoing mirror set by the
        // incoming/voicedial intercept; never declare active/inCall
        // here (only call>=2 above may). Refresh identity if AS
        // supplies it, keep startedAt null until active.
        state.callActive = false;
        voiceState.phone.inCall = false;
        heldDuck('call', true); // ringing/outgoing: volume down too
        if (state.call && (state.call.state === 'ringing' ||
            state.call.state === 'outgoing')) {
          if (o.number || o.callNumber)
            state.call.number = o.number || o.callNumber;
          if (o.name || o.callName) state.call.name = o.name || o.callName;
        }
      } else if (callN === 0) {
        // No call leg: clear ringing/outgoing/active alike. The
        // idle clusterBroadcast below returns the cluster to its
        // pre-call screen. End-of-call fx only if it had actually
        // become active (a ringing call that stops is not a hangup
        // conversation ending).
        state.callActive = false;
        voiceState.phone.inCall = false;
        heldDuck('call', false);
        voiceState.phone.muted = voiceState.phone.hold =
          voiceState.phone.privacy = false;
        clusterCallClear();
        if (wasActive) callEndedFx('remote hangup');
      } else {
        // No call field: flag-only update, never clears/activates.
        const m = flag(o.mute ?? o.muted), h = flag(o.hold),
              pr = flag(o.privacy);
        if (m !== undefined) {
          voiceState.phone.muted = m;
          if (state.call) state.call.muted = m;
        }
        if (h !== undefined) {
          voiceState.phone.hold = h;
          if (state.call) state.call.hold = h;
        }
        if (pr !== undefined) {
          voiceState.phone.privacy = pr;
          voiceState.phone.handsFree = !pr;
          if (state.call) state.call.privacy = pr;
        }
      }
      clusterBroadcast();
      break; }
    case 'dmSet': {
      if (WINMODE !== 'debug' && (/^(ApplicationSettings|PhoneSettings|Media\.SiriusOptions)\./.test(a) ||
          a === 'E911Assist.E911Enable')) {
        const dm = { ...(persist.dm || {}) }; dm[a] = parseEnc(b); savePersist({ dm });
      }
      if (a === 'ApplicationSettings.ButtonBeepEnabled') {
        state.settings.beep = !!Number(parseEnc(b));
        log('setting TouchBeep=' + (state.settings.beep ? 1 : 0) + ' (DM)');
      }
      $('dmLog').innerHTML = `DM set <b>${esc(a)}</b> = ${esc(b)}<br>` + $('dmLog').innerHTML; break; }
    case 'asNotify': log(`AS notify ${a} = ${b}`, 'trace'); break;
    case 'notify': log(`notify ${a} = ${b}`, 'trace'); break;
    case 'e911Cancel': cancelCrash('on-screen cancel'); break;
    case 'cdNoDisc': {
      // CD selected with no disc: Media SWF shows "No disc..." popup;
      // negative chime (Nuance negative jingle, as call-end).
      // One tap fires this 3x (JS intercept + AS row press/release):
      // dedupe so the chime plays once.
      if (Date.now() - (state.cdNoDiscAt || 0) < 1200) break;
      state.cdNoDiscAt = Date.now();
      if (state.cd.present) {
        // AS/JS desync: server+JS have a disc, this AS instance
        // thinks cdReal=false (announce dropped / scene restart).
        // Re-announce so the next CD tap switches instead of
        // repeating "No disc" forever; chime still plays for this tap.
        log('CD: AS says no disc but JS has ' + state.cd.tracks.length +
            ' tracks in ' + state.cd.drive + ' - re-announcing cdDisc to AS');
        state.cd._asDiscKey = null;
        cdSendDiscToAs();
      } else log('CD: no disc in drive (negative chime)');
      // Official Media.compNoDisc shown by AS; no HTML popup.
      playSoundFile(NEGATIVE_JINGLE).catch(e => log('no-disc chime err ' + e));
      pollCd();
      break; }
    case 'qdChime': {
      // QuickDial A1 dialog shown: negative jingle, as CD no-disc.
      if (Date.now() - (state.qdChimeAt || 0) < 1200) break;
      log('QuickDial dialog (negative chime)');
      state.qdChimeAt = Date.now();
      playSoundFile(NEGATIVE_JINGLE).catch(e => log('qd chime err ' + e));
      break; }
    case 'noFilesChime': {
      // "There are no playable media files on USB" / "No playable
      // media found in USB" A1 message box (Media.NoPlayableMedia-
      // Dialog / MediaPlayer.showA1Dialog, decompiled): same
      // 2-beep negative jingle as the safety-message end, CD
      // no-disc and QuickDial boxes . Official
      // asset: Nuance soundfiles Negative_jingle_Fs_22050_.pcm.
      if (Date.now() - (state.noFilesChimeAt || 0) < 1200) break;
      log('no playable files message box (negative jingle)');
      state.noFilesChimeAt = Date.now();
      playSoundFile(NEGATIVE_JINGLE).catch(e => log('no-files chime err ' + e));
      break; }
    case 'phone911Row': {
      // AS greyed the Phone Settings 911 Assist row and
      // reports its stage bounds (x,y,w,h on 800x480) so the
      // tap intercept below can answer it.
      const n = String(a || '').split(',').map(Number);
      if (n.length === 4 && n.every(Number.isFinite))
        state._phone911Bounds = { x: n[0], y: n[1], w: n[2], h: n[3] };
      break; }
    case 'phone911GreyTap': phone911GreyTap(); break;
    case 'installAppsRow': {
      const n = String(a || '').split(',').map(Number);
      if (n.length === 4 && n.every(Number.isFinite))
        state._installAppsBounds = { x: n[0], y: n[1], w: n[2], h: n[3] };
      break; }
    case 'installAppsGreyTap': installAppsGreyTap(); break;
    case 'btOptionsDiag': {
      // AS MPOptions shape probe (root/list/vc/rows/btns):
      // round 1 label search never found rows live, so this
      // persists to launch.log for Dell diagnosis.
      log('btOptionsDiag ' + a);
      try { fetch('/api/splash-log', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msg: 'btOptionsDiag ' + a }) })
        .catch(() => {}); } catch (e) {}
      break; }
    case 'btOptionsRow': {
      // AS greyed BT Options rows (Media Player Settings /
      // Device Information) and reports stage bounds per row.
      const parts = String(a || '').split('|');
      const n = String(parts[1] || '').split(',').map(Number);
      if (parts[0] && n.length === 4 && n.every(Number.isFinite)) {
        state._btOptionsBounds = state._btOptionsBounds || {};
        state._btOptionsBounds[parts[0]] =
          { x: n[0], y: n[1], w: n[2], h: n[3] };
        log('btOptionsRow greyed ' + a);
        try { fetch('/api/splash-log', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg: 'btOptionsRow ' + a }) })
          .catch(() => {}); } catch (e) {}
      }
      break; }
    case 'btOptionsGreyTap': btOptionsGreyTap(); break;
    case 'indexingChime': {
      // Indexing A2 message box shown (MediaUtil.mediaIndexStart):
      // same 2-beep negative jingle as the other message boxes /
      // safety-message end .
      if (Date.now() - (state.indexingChimeAt || 0) < 1200) break;
      log('indexing message box (negative jingle)');
      state.indexingChimeAt = Date.now();
      playSoundFile(NEGATIVE_JINGLE).catch(e => log('indexing chime err ' + e));
      break; }
    case 'whatsPlaying': whatsPlaying(); break;  // album-art tap (AS hook: syncHost('whatsPlaying'))
    case 'vrListSelect': onVrListSelect(Number(a)); break;
    case 'vrCancel': onVrCancel(); break;
    case 'vrActive': log('VR active ' + a); break;
    case 'vrUtterance': log('VR utterance ' + a); break;
    case 'navMap': log('nav map ' + a); if (a === 'show' || a === 'start') showMap(true); break;
    case 'ambient': log('ambient lighting color ' + a); break;
    case 'installUpdate': log('software installation requested (no update media; searching)'); break;
    case 'pong': log('pong screen=' + a); break;
  }
  return '';
};
function parseEnc(s) {
  if (!s) return undefined;
  const t = String(s).slice(0, 2), rest = String(s).slice(2);
  if (t === 'b:') return rest === '1';
  if (t === 'n:') return Number(rest);
  if (t === 'u:') return undefined;
  return rest;
}
function parseEncObj(s) {
  const o = {}; if (!s || !s.startsWith('o:')) return o;
  for (const pair of s.slice(2).split('&')) {
    const i = pair.indexOf('='); if (i > 0) o[pair.slice(0, i)] = pair.slice(i + 1);
  }
  return o;
}

let _asRestored = false;
function restoreAsState() {
  // Climate (existing AS climate/set path works without AS rebuild)
  if (persist.climate) {
    const c = persist.climate, parts = [];
    for (const k of ['driverTemp','passTemp','fan','power','auto','ac','dual','recirc',
                     'frontDefrost','rearDefrost','maxAc','maxDefrost','mode','myTemp'])
      if (c[k] != null) parts.push(k + '=' + (typeof c[k] === 'boolean' ? (c[k] ? 1 : 0) : c[k]));
    if (parts.length) hostEvent('climate', 'set', parts.join('&'));
    Object.assign(voiceState.climate, {
      power: c.power !== false, ac: c.ac !== false, auto: !!c.auto,
      temp: c.driverTemp ?? voiceState.climate.temp, fan: c.fan ?? voiceState.climate.fan,
      recirc: !!c.recirc, defrost: !!c.frontDefrost, rearDefrost: !!c.rearDefrost,
      maxAc: !!c.maxAc, myTemp: c.myTemp ?? voiceState.climate.myTemp });
  }
  if (persist.ringtone != null) state.ringtone = Number(persist.ringtone);
  if (persist.e911Mode != null) state.e911Mode = persist.e911Mode;
  // Full AS snapshot (tuner/presets/resource/phone/DM) if shim supports it
  if (persist.dm) for (const [k, v] of Object.entries(persist.dm))
    hostEvent('dmSet', k, typeof v === 'boolean' ? 'b:' + (v ? 1 : 0)
      : typeof v === 'number' ? 'n:' + v : 's:' + v);
  if (persist.asState && typeof persist.asState === 'object') {
    try { hostEvent('restoreState', 'o:' + Object.entries(persist.asState)
      .filter(([, v]) => v != null && typeof v !== 'object')
      .map(([k, v]) => k + '=' + v).join('&')); } catch (e) {}
  }
  if (persist.voiceSettings) Object.assign(voiceState.settings, persist.voiceSettings);
  // state.settings (Settings screen) is source of truth; voiceState mirrors it.
  voiceState.settings.interaction = state.settings.interactionMode ? 'advanced' : 'novice';
  voiceState.settings.confirmation = !!state.settings.confirmationPrompts;
  voiceState.settings.mediaCand = !!state.settings.mediaCandidateLists;
  voiceState.settings.phoneCand = !!state.settings.phoneCandidateLists;
  if (persist.phone && persist.phone.dnd) {
    voiceState.phone.dnd = true;
    hostEvent('dmSet', 'PhoneSettings.DoNotDisturb', 'n:1');
    hostEvent('phone', 'dnd', '1');
  }
  if (persist.display) {
    const d = persist.display;
    if (d.dayNight != null) notify('AppConsole.UPDATEDAYNIGHTMODE', 'n:' + d.dayNight);
    if (d.buttonBeep != null) hostEvent('dmSet', 'ApplicationSettings.ButtonBeepEnabled', 'n:' + (d.buttonBeep ? 1 : 0));
    if (d.ambientColor != null) hostEvent('vehicle', 'set', 'ambientColor=' + d.ambientColor);
  }
  vrSaveSettings();
  _asRestored = true;
}
function onBootstrapReady() {
  /* Prewarm Samantha SAPI probe (PowerShell spawn on the Dell) so the
     first spoken line doesn't pay cold-start latency. */
  if (WINMODE !== 'debug') ensureTtsSapi('prewarm');
  if (params.get('demo') === '1' || params.get('autolib') === '1' ||
      persist.musicDir || (persist.libraryCache && persist.libraryCache.dir))
    loadServerLibrary();
  else if (libraryReadyResolve) { libraryReadyResolve(0); libraryReadyResolve = null; }
  if (state.cd.present) cdSendDiscToAs();
  restoreAsState();
  // Fresh AS scene (boot/theme reboot) has an empty btMeta store,
  // but pollBt only sends on signature change and the song usually
  // has not changed -- force one resend so Home/BT page/debug show
  // real title/artist/device instead of Unknown .
  if (WINMODE !== 'debug') { btForceMetaRefresh('bootstrap-ready'); pollBt(); }
  // refresh phone label/icons + compass/temp once corners exist
  setTimeout(() => {
    if (persist.phoneName) hostEvent('phone', 'rename', persist.phoneName);
    if (!persist.phone || persist.phone.connected !== false) hostEvent('phone', 'connect');
    sendVehicle();
  }, 3500);
  if (!state._vehIv) state._vehIv = setInterval(sendVehicle, 8000); // compass/temp refresh for late-loading corners
}
const DIRS = ['N','NE','E','SE','S','SW','W','NW'];
const dirName = h => DIRS[Math.round(((h % 360) + 360) % 360 / 45) % 8];
function sendVehicle() {
  // Non-nav unit: heading/temp only, no street name (Information
  // corner compass, CERF 01-home). Street publish removed in ShimUtil too.
  hostEvent('vehicle', 'set', `heading=${state.heading}&outsideTemp=${state.outsideTempF}&speed=0`);
}

/* ---------------- boot / splash ---------------- */
const SPLASH = {
  ford:    { video: '/fs/Animations/Ford/DM8/Ford_DM8_Wel_Anim.mp4', webm: 'splash/ford-welcome.webm', img: '/fs/Animations/Ford/DM8/Ford_DM8_Open_Img.bmp', holdMs: 3000 },
  lincoln: { video: '/fs/Animations/Lincoln/DM8/Linc_DM8_Wel_Anim.mp4', webm: 'splash/lincoln-welcome.webm', img: '/fs/Animations/Lincoln/DM8/Linc_DM8_Open_Img.bmp', holdMs: 3033 },
  raptor:  { video: '/packages/EA5T-14F496-MA/data/Custom/Raptor_DM8_Wel_Anim.mp4', webm: 'splash/raptor-welcome.webm', img: '/packages/EA5T-14F496-MA/data/Custom/Raptor_DM8_Open_Img.bmp', holdMs: 3466 },
  // Mercury: welcome only exists in firmware (no departure/open
  // img); departure below is that welcome reversed .
  mercury: { video: '/fs/Animations/Mercury/DM8/Mercury_DM8_Wel_Anim.mp4', webm: 'splash/mercury-welcome.webm', img: 'splash/mercury-welcome.png', holdMs: 4534 },
  departFord: { video: '/fs/Animations/Ford/DM8/Ford_DM8_Dep_Anim.mp4', webm: 'splash/ford-departure.webm', holdMs: 6966 },
  departLincoln: { video: '/fs/Animations/Lincoln/DM8/Linc_DM8_Dep_Anim.mp4', webm: 'splash/lincoln-departure.webm', holdMs: 6966 },
  departRaptor: { video: '/packages/EA5T-14F496-MA/data/Custom/Raptor_DM8_Dep_Anim.mp4', webm: 'splash/raptor-departure.webm', holdMs: 6966 },
  // No Mercury departure in firmware: official Mercury welcome
  // animation reversed , same 4.534s length.
  departMercury: { webm: 'splash/mercury-departure.webm', img: 'splash/mercury-welcome.png', holdMs: 4534 },
  // Door-open per brand , official files only:
  // Ford_door_open_anim (MPEG-4 Part 2, 0.734s glow) and
  // Linc_door_open_anim (H.264, 2.967s emblem) exist in firmware;
  // Raptor package has no door file, its DM8 Open anim is the same
  // 0.734s glow role; Mercury has NO door/open anim (welcome
  // only), so Mercury falls back to Ford door, same as its Ford
  // skin. Departure is the reversed welcome above .
  doorFord: { video: '/fs/Animations/Ford/DM8/Ford_door_open_anim.mp4', webm: 'splash/ford-door.webm', holdMs: 734 },
  doorLincoln: { video: '/fs/Animations/Lincoln/DM8/Linc_door_open_anim.mp4', webm: 'splash/lincoln-door.webm', holdMs: 2966 },
  openRaptor: { video: '/packages/EA5T-14F496-MA/data/Custom/Raptor_DM8_Open_Anim.mp4', webm: 'splash/raptor-open.webm', holdMs: 734 }
};
const doorKindForSplash = splash => ({ lincoln: 'doorLincoln',
  raptor: 'openRaptor' }[splash] || 'doorFord'); // ford/mercury/none
function playSplash(kind) {
  return new Promise(resolve => {
    const s = SPLASH[kind];
    if (!s) return resolve();
    const wrap = $('splash'), vid = $('splashVideo'), img = $('splashImg');
    wrap.classList.add('on'); img.style.display = 'none'; vid.style.display = 'block';
    // Official mp4s are MPEG-4 Part 2: Chromium can never play them,
    // so the webm transcode of the same animation is what always
    // actually showed, via an error fallback. That fallback race
    // (mp4 error + play() rejection + stale ended from the previous
    // splash on this shared element) could finish the Mercury
    // splash in ~0.1s on the Dell . Play the webm
    // directly; mp4 only when no webm exists (departLincoln).
    const gen = (vid._splashGen = (vid._splashGen || 0) + 1);
    const startedAt = Date.now();
    vid.muted = true; vid.playsInline = true;
    vid.src = s.webm || s.video;
    let done = false;
    const splashLog = msg => { log(msg);
      try { fetch('/api/splash-log', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msg: WINMODE + ' ' + msg }) }).catch(() => {}); } catch (e) {} };
    const finish = why => { if (done || gen !== vid._splashGen) return;
      // Welcome splash must stay up its full animation length even
      // if the Dell decoder errors / a click lands early: Mercury
      // finished in ~1ms there while headless played 4.53s
      // . Error/click/early-ended before holdMs
      // only log; the hold timer below finishes it.
      const elapsed = Date.now() - startedAt;
      if (s.holdMs && elapsed < s.holdMs - 250 && why !== 'timeout') {
        splashLog('splash hold: ' + kind + ' ' + why + ' at ' + elapsed +
          'ms, holding to ' + s.holdMs + 'ms t=' + vid.currentTime.toFixed(2) +
          '/' + (vid.duration || 0).toFixed(2) +
          ' err=' + (vid.error ? vid.error.code : 'none'));
        if (why === 'error' && s.img) { vid.style.display = 'none';
          img.src = s.img; img.style.display = 'block'; }
        return; }
      done = true; wrap.classList.remove('on');
      vid.onended = null; vid.oncanplay = null; vid.onerror = null;
      wrap.onclick = null; vid.pause();
      splashLog('splash done: ' + kind + ' ' + (why || '') + ' elapsed=' +
        (Date.now() - startedAt) + 'ms t=' +
        vid.currentTime.toFixed(2) + '/' + (vid.duration || 0).toFixed(2));
      resolve(); };
    // Only a real end-of-video finishes: stale ended from the
    // previous splash / superseded src must not cut this one.
    vid.onended = () => { if (gen !== vid._splashGen) return;
      if (vid.ended && vid.duration &&
          vid.currentTime >= vid.duration - 0.25) finish('ended');
      else if (vid.ended) { // ended early: resume where it stopped
        vid.currentTime = Math.max(0, vid.currentTime - 0.05);
        vid.play().catch(() => {}); } };
    // Click-to-skip, but ignore the click-through from the debug
    // dropdown tap that started this splash (onPress shows the
    // overlay, the browser click then lands on it).
    wrap.onclick = () => { if (Date.now() - startedAt > 600) finish('click'); };
    if (s.holdMs) setTimeout(() => finish('hold'),
      params.get('fast') === '1' ? 2500 : s.holdMs);
    setTimeout(() => finish('timeout'),
      params.get('fast') === '1' ? 2500 : 9000);
    let triedFallback = false;
    const tryImg = () => {
      if (s.img) { vid.style.display = 'none'; img.src = s.img; img.style.display = 'block';
        setTimeout(() => finish('img'), s.holdMs || 1800); } else finish('error');
    };
    vid.onerror = () => { if (gen !== vid._splashGen || done) return;
      // Error for a superseded src (currentSrc already moved on)
      // is not this splash failing.
      if (!triedFallback && s.webm && !vid.currentSrc.endsWith(s.webm)) {
        triedFallback = true; vid.src = s.webm;
        vid.oncanplay = () => vid.play().catch(() => {});
        vid.play().catch(() => {}); }
      else if (!triedFallback && s.webm) { triedFallback = true;
        splashLog('splash retry: ' + kind + ' err=' +
          (vid.error ? vid.error.code : 'none') + ' src=' + vid.currentSrc);
        vid.src = s.webm + '?r=' + Date.now(); vid.load();
        vid.play().catch(() => {}); }
      else if (vid.currentSrc.includes(s.webm || s.video)) tryImg(); };
    vid.play().catch(() => { if (gen === vid._splashGen && !done &&
      vid.error) vid.onerror(); });
    log('splash: ' + kind + ' ' + (s.webm || s.video));
  });
}
/* ---- boot order : Raptor DM8 open animation ->
   maintenance screen (AppConsole WelcomeScreen while apps load) ->
   Ford/Lincoln(/Raptor) welcome splash, chime x4 -> Home 99041 ->
   end jingle. Door chime plays four times , sequentially without overlap, when the
   welcome (Ford/Lincoln/Raptor logo) splash shows; Samantha then
   speaks APDB 99041 via the normal tts() path
   (Samantha Compact SAPI, two-phase acquire/playback, serialized —
   single voice, no OS double) once Home has loaded AND the splash is
   gone, whichever finishes last, followed by the call-end negative
   jingle. Restart/brand-switch/power-on are a
   new boot, so the sequence runs again; returning to Home within a
   boot never repeats it. splash=none (debug window + headless tests)
   shows no logo, so no chime and no line. Debug toggle (panel top,
   localStorage sync2-boot-chime, default ON) suppresses both. */
const BOOT_99041 = "for your safety, please stay alert to changing road conditions, and use sync's voice activated features, while your vehicle is in motion";
const bootStats = { gen: 0, chimes: 0, lines: 0, jingles: 0, events: [] };
window.__sync2BootStats = bootStats;
let bootSeq = null;
const bootChimeEnabled = () => persist.bootChime != null ? !!persist.bootChime : localStorage.getItem('sync2-boot-chime') !== '0';
function setBootChime(v) {
  v = !!v;
  localStorage.setItem('sync2-boot-chime', v ? '1' : '0');
  savePersist({ bootChime: v });
  const t = $('bootChimeToggle'); if (t) t.checked = v;
  log('boot chime + 99041 safety line: ' + (v ? 'ON' : 'OFF'));
  remoteAudio('setBootChime', [v]); // debug window -> clean SYNC window
}
function bootEvent(seq, ev, extra) {
  bootStats.events.push({ gen: seq.gen, ev, at: performance.now(), ...(extra || {}) });
  log('boot[' + seq.gen + '] ' + ev + (extra && extra.asset ? ' ' + extra.asset : ''));
}
function beginBootSequence() {
  if (WINMODE === 'debug') return null; // clean/main window owns audio
  const seq = { gen: ++bootStats.gen, kind: null, welcome: false,
    chimeDone: false, splashDone: false, sceneStarted: false,
    homeSeen: false, lineDone: false };
  bootSeq = seq;
  // BT was last source: keep it closed/silent through boot (theme
  // reboot included); boot resume reopens it after the safety line.
  if (persist.lastSource === 'BT') _btRebootHold = true;
  // the user: Entertainment shows label + off button until Samantha's
  // safety warning is done, then turns on and resumes.
  if (bootChimeEnabled()) hostEvent('entOff', '');
  bootEvent(seq, 'begin', { enabled: bootChimeEnabled() });
  return seq;
}
/* Called right before startRuffle() loads this boot's scene: from
   here on, a Home viewSet is this boot's Home. Clear the previous
   boot's screen so stale "Home" can never be accepted as detection
   (that stale-state acceptance + the 6s watchdog are gone — the user
   rejected the timer fallback; 99041 waits for real Home). */
function markBootSceneLoading(seq) {
  if (seq) { seq.sceneStarted = true; state.screen = ''; }
  $('screenReadout').textContent = 'booting…';
}
function maybeSpeak99041(seq) {
  if (!seq || seq !== bootSeq || seq.lineDone || !seq.welcome ||
      !seq.chimeDone || !seq.splashDone || !seq.homeSeen ||
      !bootChimeEnabled()) return;
  seq.lineDone = true;
  bootStats.lines++;
  bootEvent(seq, 'tts99041', { text: BOOT_99041 });
  // Never blocks UI; tts() serializes and resolves when Samantha (or
  // the OS fallback) finishes. the user wants the same negative jingle as
  // call-end immediately after the 99041 safety line.
  tts(BOOT_99041).catch(() => {}).then(async () => {
    if (seq !== bootSeq) return; // shutdown/restart superseded this boot
    bootEvent(seq, 'tts99041Done');
    bootStats.jingles++;
    bootEvent(seq, 'endJingle', { asset: NEGATIVE_JINGLE });
    await playSoundFile(NEGATIVE_JINGLE)
      .catch(e => log('boot end-jingle err ' + e));
    if (seq === bootSeq) { seq.jingleDone = true; bootEvent(seq, 'endJingleDone');
      hostEvent('entOn', ''); maybeResumeLastSong(seq); }
  });
}

/* After boot sequence (chimes -> 99041 -> end jingle), automatically
   resume the last song that was playing, at its saved position.
   Nothing playing at exit -> no autoplay. Toggle-off boot still
   resumes once Home+splash are done. */
async function maybeResumeLastSong(seq) {
  if (!seq || seq !== bootSeq || seq.resumeDone || WINMODE === 'debug') return;
  if (!seq.splashDone || !seq.homeSeen) return;
  if (seq.welcome && bootChimeEnabled() && !seq.jingleDone) return; // after safety line + end jingle
  seq.resumeDone = true;
  // Resume Bluetooth Audio if it was the last source : switch source (OpenAsync) and backend auto-plays
  // via AMS. No USB song resume on top of it.
  if (persist.lastSource === 'BT' &&
      !(persist.phone && persist.phone.connected === false)) {
    log('resume: last source Bluetooth Audio -> switch + auto-play');
    bootEvent(seq, 'resumeBt', {});
    state._bootCuePending = false;
    _btRebootHold = false; // boot over: reopen + autoplay now
    btForceMetaRefresh('boot-resume');
    if (state.ready) hostEvent('source', 'bt');
    btSourceChanged(true); // real OpenAsync: suspend reset _btSourceOpen
    pollBt(); // push title/artist/device into the fresh AS scene now
    return;
  }
  _btRebootHold = false; // not resuming BT: never block manual select
  const last = persist.lastTrack;
  if (!last || !last.playing) {
    persistStats.resumeSkipped = last ? 'was paused' : 'no last track';
    bootEvent(seq, 'resumeSkipped', { why: persistStats.resumeSkipped });
    state._bootCuePending = false; // cued song stays shown, paused
    return;
  }
  await Promise.race([libraryReady, new Promise(r => setTimeout(r, 20000))]);
  if (seq !== bootSeq) return;
  const idx = findLastTrackIndex();
  if (idx < 0 || !state.tracks[idx]) {
    persistStats.resumeSkipped = 'track not in library';
    bootEvent(seq, 'resumeSkipped', { why: persistStats.resumeSkipped, title: last.title || '' });
    log('resume: last track not found in library (' + (last.title || last.file) + ')');
    state._bootCuePending = false; state._cuedTrack = null;
    return;
  }
  const pos = Math.max(0, Number(last.position) || 0);
  bootEvent(seq, 'resumeSong', { title: state.tracks[idx].title, index: idx, position: pos });
  log(`resume: last song "${state.tracks[idx].title}" at ${pos}s`);
  state._resumingUntil = Date.now() + 8000; // don't save paused state mid-resume
  // Cued during the safety line (element loaded+seeked, AS queue
  // already on this track with a fresh shuffle): plain resume --
  // no track reload, no position reset, no first-second repeat.
  const cued = state._cuedTrack && state._cuedTrack.idx === idx &&
    state.currentTrack === idx;
  // Restored BT/LineIn mirror would swallow USB resume (resumeMedia
  // early-returns); switch source to USB first, like a real car
  // resuming its last USB song.
  try {
    if (['BT', 'LineIn'].includes(voiceState.audio.source) &&
        (last.source || 'USB') === 'USB' && state.ready)
      hostEvent('source', 'usb');
  } catch (e) {}
  if (cued) {
    state._cuedTrack = null; state._bootCuePending = false;
    // Notify AS (opMode/announce) AND play the cued element
    // directly. mediaPlay/play alone is resource-gated in AS
    // (Bootstrap mediaPlay dispatch: only resource 8 reaches
    // AUXSetOperationMode; a restored FM/CD/Sirius resource
    // silently swallowed the resume) and mediaPlay() alone does
    // not resume a suspended AudioContext, so the element could
    // advance silently through the EQ graph. Fresh shuffle worked
    // because mediaPlay/track is unconditional + playTrackIndex
    // resumes the ctx . Double play() is harmless.
    if (state.ready) hostEvent('mediaPlay', 'play');
    resumeMedia();
  } else if (state.ready) hostEvent('mediaPlay', 'track', String(idx));
  else playTrackIndex(idx);
  const a = mediaAudio();
  // Guard: seek timers must NEVER apply the resume position to the
  // NEXT song if the track changes within the retry window (next
  // song started mid-song at the resume offset — the user bug).
  const resumeUrl = new URL(state.tracks[idx].url, location.href).href;
  const seek = () => { try { if (state.currentTrack === idx && a.src === resumeUrl &&
    pos > 1 && a.readyState >= 1 &&
    (!a.duration || pos < a.duration - 2) && Math.abs(a.currentTime - pos) > 2)
    a.currentTime = pos; } catch (e) {} };
  // Song pulling up on screen != element playing (AS opMode can leave
  // it paused). Verify and force direct playback + seek until the
  // element is actually advancing.
  let attempts = 0;
  const ensurePlaying = () => {
    if (seq !== bootSeq || state.currentTrack !== idx) return; // user skipped: stop forcing resume track
    seek();
    // Audibility, not just advancement: a suspended ctx (EQ graph)
    // or a muted/zeroed element advances silently and used to
    // pass this check as "playing verified".
    if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
    a.muted = false;
    if (duckCount > 0) { duckCount = 0; } // safety line over: no duck
    if (a.volume < state.volume * 0.9) a.volume = state.volume;
    const advanced = a.currentTime > (ensurePlaying._lastT ?? -1);
    ensurePlaying._lastT = a.currentTime;
    if (!a.paused && a.currentTime > 0 && advanced &&
        (!actx || actx.state === 'running') &&
        a.volume >= state.volume * 0.9) {
      log(`resume: playing verified t=${a.currentTime.toFixed(1)} vol=${a.volume} ctx=${actx ? actx.state : 'none'}`);
      bootEvent(seq, 'resumePlaying', { t: Math.round(a.currentTime),
        vol: a.volume, ctx: actx ? actx.state : 'none' });
      return;
    }
    if (++attempts > 6) { log('resume: element still paused after retries'); return; }
    // Retry WITHOUT restarting the track: playTrackIndex on the
    // same src resets currentTime=0, which replayed the first
    // second after the boot beep . Only reload if the
    // element somehow holds a different song.
    log('resume: element paused, forcing play attempt ' + attempts);
    // Escalate: plain mediaPlay can be held by a stuck voiceHold
    // (wake-word false trigger on Samantha's own line) forever;
    // after two held/failed attempts the boot resume wins.
    if (a.src === resumeUrl) mediaPlay(a, 'resume retry', attempts > 2);
    else playTrackIndex(idx);
    setTimeout(seek, 250);
    setTimeout(ensurePlaying, 900);
  };
  [300, 800, 1500, 3000].forEach(ms => setTimeout(seek, ms));
  a.addEventListener('loadedmetadata', () => setTimeout(seek, 100), { once: true });
  setTimeout(ensurePlaying, 900);
  persistStats.resumed++;
}
/* Welcome splash + its chime. Departure/door/raw animations keep using
   plain playSplash() and stay silent. */
async function playBootSplash(kind, seq) {
  if (seq) {
    seq.kind = kind;
    seq.welcome = ['ford', 'lincoln', 'raptor', 'mercury'].includes(kind);
  }
  const done = playSplash(kind); // logo is on screen synchronously
  if (seq && seq.welcome) {
    bootEvent(seq, 'splashShown', { kind });
    if (bootChimeEnabled()) {
      const asset = kind === 'lincoln' ? 'chime-lincoln.wav' : 'chime.wav';
      // the user wants four chimes. chime(..., 4) plays them back-to-back
      // with no overlap and resolves only after the third finishes;
      // the callback records each actual start for ordering checks.
      await Promise.race([
        chime('boot', asset, 4, (repeat, repeats) => {
          bootStats.chimes++;
          bootEvent(seq, 'chime', { asset, repeat, repeats });
        }).catch(() => {}),
        // A hung chime fetch must never swallow Samantha's line.
        new Promise(r => setTimeout(() => {
          bootEvent(seq, 'chimeTimeout'); r();
        }, 20000))]);
      seq.chimeDone = true; // 99041 requires all four chimes actually played
    } else bootEvent(seq, 'chimeSuppressed');
    maybeSpeak99041(seq);
  }
  await done;
  if (seq) {
    seq.splashDone = true;
    // No watchdog, no stale-state acceptance : homeSeen is set only by a Home viewSet from
    // this boot's scene (sceneStarted gate in the viewSet handler,
    // stale screen cleared in markBootSceneLoading). If Home has
    // not landed yet, 99041 simply waits — the viewSet handler
    // calls maybeSpeak99041 when it does.
    bootEvent(seq, 'splashDone', { homeSeen: seq.homeSeen });
    maybeSpeak99041(seq);
    maybeResumeLastSong(seq);
  }
}

/* Maintenance phase: start Ruffle, AppConsole WelcomeScreen
   ("Performing scheduled system maintenance...") renders while
   child apps load; wait Home, min 3s so screen is seen. */
async function playMaintenance(seq) {
  if (seq) bootEvent(seq, 'maintenance');
  state.brand = $('brandSel').value;
  markBootSceneLoading(seq);
  startRuffle();
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    await new Promise(r => setTimeout(r, 500));
    if (Date.now() - t0 >= 3000 &&
        (/^Home(\.|$)/.test($('screenReadout').textContent) ||
         // Debug scene bounces Home -> Menu.Settings; waiting for
         // Home alone stalled maintenance up to 30s with boot
         // screens visible .
         (WINMODE === 'debug' &&
          $('screenReadout').textContent === 'Menu.Settings'))) break;
  }
  if (seq) bootEvent(seq, 'maintenanceDone');
}
/* the user boot order: Raptor DM8 open -> maintenance -> welcome splash. */
async function playBootOrder(kind, seq) {
  if (kind === 'none') {
    markBootSceneLoading(seq);
    startRuffle();
    return playBootSplash(kind, seq);
  }
  // Debug scene boots the same way (open -> maintenance -> splash)
  // but seq is null in debug, so playBootSplash plays no chimes and
  // no 99041 line; overlay controls stay hidden until boot finishes.
  if (seq) bootEvent(seq, 'openAnim', { kind: 'openRaptor' });
  // the user: cluster key-on glow and DM8 open screen show at
  // the same time because they match. Signal cluster the moment DM8
  // open starts; 734ms = DM8 open anim duration (ffprobe mp4/webm).
  // Clean/main window only (debug boots seq=null, would double-fire).
  if (bc && WINMODE !== 'debug')
    bc.postMessage({ t: 'clusterKeyOn', durationMs: 734, ts: Date.now() });
  await playSplash('openRaptor');
  await playMaintenance(seq);
  await playBootSplash(kind, seq);
}
let cleanFullscreen = false;
function fitCleanStage() {
  if (WINMODE !== 'clean') return;
  // Windowed: stage fills the content area EXACTLY, edge to edge, no
  // black border/margin/letterbox . Main
  // process enforces 5:3 content size, so fill == uniform scale (no
  // stretch) in practice; fill both axes regardless so an OS-forced
  // off-ratio window never letterboxes. Fullscreen 16:9 keeps uniform
  // scale (minimal pillarbox, never distorted).
  const stage = $('stage'), wrap = $('stageWrap');
  wrap.style.width = innerWidth + 'px';
  wrap.style.height = innerHeight + 'px';
  wrap.style.margin = '0';
  // Uniform scale ALWAYS — never stretch . Main
  // process keeps the viewport at 5:3, so this fills edge-to-edge
  // with no bars in windowed mode; fullscreen pillarboxes minimally.
  const s = Math.min(innerWidth / 800, innerHeight / 480);
  stage.style.transform = `translate(${(innerWidth - 800 * s) / 2}px, ${(innerHeight - 480 * s) / 2}px) scale(${s}, ${s})`;
  if (window.sync2Window?.reportViewport)
    window.sync2Window.reportViewport(innerWidth, innerHeight);
}
/* Window size modes (debug selector + View menu). The clean window owns
   the Electron window, so debug forwards here over BroadcastChannel;
   main process persists the choice and restores it on launch. */
function toggleFullscreen() {
  if (window.sync2Window) window.sync2Window.toggleFullscreen();
  else if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
function exitFullscreen() {
  if (window.sync2Window) window.sync2Window.setFullscreen(false);
  else if (document.fullscreenElement) document.exitFullscreen();
}
function setWindowSize(w, h) {
  w = Number(w); h = Number(h);
  // Legacy 16:9 choices -> 5:3 equivalents (no bars, no stretch).
  if (w === 1600 && h === 900) { w = 1500; }
  if (w === 1920 && h === 1080) { w = 1800; }
  h = Math.round(w * 480 / 800);
  localStorage.setItem('sync2-winsize', w + 'x' + h);
  savePersist({ windowSize: [w, h] }, true);
  const sel = $('winSizeSel'); if (sel) sel.value = w + 'x' + h;
  if (window.sync2Window) window.sync2Window.setSize(w, h);
  else log('window size ' + w + 'x' + h + ' (browser mode: resize the window manually)');
}
async function boot() {
  // Mode class FIRST, before the persist fetch: adding it after
  // `await loadPersist()` flashed the old HTML debug menu in the
  // clean and debug windows on first open .
  // index.html also hides it pre-paint from the URL params.
  document.body.classList.add(WINMODE === 'clean' ? 'clean' : WINMODE === 'debug' ? 'debugonly' : 'mainwin');
  await loadPersist();
  applyPersistEarly();
  if (WINMODE === 'clean') { document.title = 'SYNC 2'; addEventListener('resize', fitCleanStage); fitCleanStage();
    if (window.sync2Window && window.sync2Window.onFullscreen)
      window.sync2Window.onFullscreen(v => { cleanFullscreen = !!v; fitCleanStage(); }); }
  if (WINMODE === 'debug') { document.title = 'MyFord Touch (Sync 2) Debug'; setupDebugScene(); } // audio forwarded to clean window, not muted
  if (bc) bc.onmessage = e => {
    const m = e.data || {};
    if (m.t === 'hostEvent' && WINMODE === 'clean') {
      hostEvent._remote = true; hostEvent(m.kind, m.a, m.b, m.c); hostEvent._remote = false;
    } else if (m.t === 'cmd' && WINMODE === 'clean' && typeof window.__sync2?.[m.fn] === 'function') {
      window.__sync2[m.fn](...(m.args || []));
    } else if (m.t === 'persist' && WINMODE === 'clean') {
      savePersist(m.patch || {}, true);
      bc.postMessage({ t: 'persistAck' });
    } else if (m.t === 'persistAck' && WINMODE === 'debug') {
      _persistPending = {}; if (_persistTimer) clearTimeout(_persistTimer);
    } else if (m.t === 'brandTheme' && WINMODE === 'debug') {
      rebootDebugTheme(m.brand, m.splash);
    } else if (m.t === 'restartDebug' && WINMODE === 'debug') {
      restartDebugCompanion();
    } else if (m.t === 'shutdownCompanions' && WINMODE === 'debug') {
      shutdownDebugCompanion();
    } else if (m.t === 'clusterState' && WINMODE === 'debug') {
      // Entertainment tab shows the current song ,
      // presented exactly as SYNC2's MediaConsoleObject tab does
      // when another tab is active (decompiled MediaConsoleObject):
      // txtSourceSecondaryInfo carries ONE native-size line --
      // DisplayAUXTitleArtist / DisplayCDTrackName /
      // DisplaySATSongTitleArtist set it to the song TITLE only
      // (artist is read but never shown there), radio sets it to
      // the PS name / frequency (SetSourceSecondaryInfoByRadio-
      // TextMode). The old "title — artist" label was invented
      // presentation and had to be shrunk to fit, which is why it
      // looked wrong. Reuse the clean window's 500ms clusterState
      // heartbeat; send to the AS scene only on change, with the
      // source id so DebugShim can show the same device icon
      // UpdateDeviceIcon shows (USB/CD/Sirius/AM-FM/BT/SD/LineIn).
      const valetNow = !!(m.s && (m.s.valet || m.s.entOff));
      if (valetNow !== !!state._debugValet) {
        state._debugValet = valetNow;
        log('debug corner entertainment ' + (valetNow ? 'Off (valet)' : 'on'));
        if (state.player) debugEntLabel();
      }
      const song = (m.s && m.s.song) || {};
      const srcId = (m.s && m.s.sourceId) || '';
      let label = (srcId === 'am' || srcId === 'fm')
        ? (song.channel || '')
        : (srcId === 'linein' ? 'Line In'
           : ((m.s && m.s.debugTitle) || song.title || ''));
      // Never show literal null/undefined metadata in the corner
      // .
      if (label === 'null' || label === 'undefined') label = '';
      const key = srcId + '|' + label;
      if (!state._debugValet && key !== state._debugNowPlaying && state.player) {
        state._debugNowPlaying = key;
        sceneHostEvent('debugNowPlaying', label, srcId);
      }
    } else if (m.t === 'wakeState' && WINMODE === 'debug') {
      const el = $('wakeState');
      if (el) el.textContent = m.msg || '';
    } else if (m.t === 'lastHeard' && WINMODE === 'debug') {
      state.lastHeard = m.text;
      sceneHostEvent('debugVals', 'lastHeard=' + encodeURIComponent(m.text || ''));
    } else if (m.t === 'mediaScan' && WINMODE === 'debug') {
      const el = $('mediaScanStatus'); if (el) el.textContent = m.msg;
      log('music scan: ' + m.msg);
    }
  };
  $('cleanWinBtn').onclick = () => window.open(location.pathname + '?clean=1&demo=1', 'sync2-clean', 'width=820,height=520');
  $('debugWinBtn').onclick = () => window.open(location.pathname + '?debug=1&demo=1&splash=none', 'sync2-debug', 'width=800,height=480');
  // Touch tone on debug buttons : same approved SYNC beep as stage
  // taps, on press like a touchscreen; respects Touch Beep Off setting.
  document.getElementById('panel')?.addEventListener('pointerdown', e => {
    const b = e.target.closest('button,.fileBtn');
    if (b && !b.disabled) beep();
  });
  $('panelToggleBtn').onclick = () => {
    document.body.classList.toggle('nopanel');
    $('panelToggleBtn').textContent = document.body.classList.contains('nopanel') ? 'Show panel' : 'Hide panel';
  };
  $('brandSel').value = state.brand;
  // Debug URL carries splash=none, which must not block the
  // persisted/brand splash: debug booted Ford splash + Ford in the
  // Splash dropdown under Mercury brand .
  if (params.get('splash') && params.get('splash') !== 'none') $('splashSel').value = params.get('splash');
  else if (persist.splash) $('splashSel').value = persist.splash;
  else $('splashSel').value = splashForBrand(state.brand);
  { const vs = $('volSlider'); if (vs) vs.value = Math.round(state.volume * 100); }
  try { mediaAudio().volume = state.volume; } catch (e) {}
  log('volume restored: ' + Math.round(state.volume * 30) + '/30 (' + Math.round(state.volume * 100) + '%)');
  btSyncVolume(true); // backend retains wheel level for BT resume
  $('brandSel').onchange = () => setBrand($('brandSel').value, splashForBrand($('brandSel').value));
  // Debug window hides the header, so Brand/Splash also live at the top
  // of the debug panel (brandSel2/splashSel2); changes forward to the
  // clean SYNC window, which owns the player + restart.
  const b2 = $('brandSel2'), s2 = $('splashSel2');
  if (b2 && s2) {
    b2.value = state.brand; s2.value = $('splashSel').value;
    b2.onchange = () => {
      s2.value = splashForBrand(b2.value);
      if (remoteAudio('setBrand', [b2.value, s2.value])) {
        localStorage.setItem('sync2-brand', b2.value);
        log('brand switch forwarded to SYNC window: ' + b2.value);
        rebootDebugTheme(b2.value, s2.value);
      } else setBrand(b2.value, s2.value);
    };
    s2.onchange = () => {
      $('splashSel').value = s2.value;
      if (WINMODE === 'debug' && bc) bc.postMessage({ t: 'cmd', fn: 'setSplash', args: [s2.value] });
      log('splash: ' + s2.value);
    };
  }
  // Window size selector (debug panel top): forwards to the clean SYNC
  // window, which resizes the Electron window via the preload bridge.
  const wsSel = $('winSizeSel');
  if (wsSel) {
    const saved = localStorage.getItem('sync2-winsize');
    if (saved && [...wsSel.options].some(o => o.value === saved)) wsSel.value = saved;
    if (window.sync2Window?.getSize) window.sync2Window.getSize().then(([w, h]) => {
      if ([...wsSel.options].some(o => o.value === w + 'x' + h)) wsSel.value = w + 'x' + h;
    }).catch(() => {});
    wsSel.onchange = () => {
      const [w, h] = wsSel.value.split('x').map(Number);
      localStorage.setItem('sync2-winsize', wsSel.value);
      if (!remoteAudio('setWindowSize', [w, h])) setWindowSize(w, h);
      log('window size: ' + wsSel.value);
    };
  }
  const fsBtn = $('fullscreenBtn');
  if (fsBtn) {
    fsBtn.onclick = () => { if (!remoteAudio('toggleFullscreen', [])) toggleFullscreen(); };
    if (window.sync2Window?.onFullscreen) window.sync2Window.onFullscreen(v => {
      fsBtn.textContent = v ? '⛶ Exit fullscreen (Esc)' : '⛶ Fullscreen';
    });
  }
  // Esc/F11 also work from the debug window focus (clean window handles
  // its own keys in the Electron main process).
  addEventListener('keydown', e => {
    if (e.key === 'F11') { e.preventDefault(); if (!remoteAudio('toggleFullscreen', [])) toggleFullscreen(); }
    else if (e.key === 'Escape' && WINMODE === 'debug' && bc)
      bc.postMessage({ t: 'cmd', fn: 'exitFullscreen', args: [] });
  });
  const bootToggle = $('bootChimeToggle');
  if (bootToggle) {
    bootToggle.checked = bootChimeEnabled();
    bootToggle.onchange = () => setBootChime(bootToggle.checked);
  }
  const wakeToggle = $('wakeToggle');
  if (wakeToggle) {
    wakeToggle.checked = wakeEnabled();
    wakeToggle.onchange = () => setWakeWord(wakeToggle.checked);
  }
  if (WINMODE === 'clean') setTimeout(() => startWakeLoop(), 4000);
  setupMedia();
  startCdPolling();   // real CD detection (both windows; debug only displays)
  // Debug scene: same maintenance+splash boot, no chimes. Ignore the
  // splash=none in the debug URL; follow Brand/Splash selection.
  const splashKind = WINMODE === 'debug' ? $('splashSel').value
    : (params.get('splash') || $('splashSel').value);
  if (WINMODE === 'debug')
    document.body.classList.add('debugbooting');
  const seq = beginBootSequence();
  const splashDone = playBootOrder(splashKind, seq);
  await loadData();
  buildDebugUI();
  await splashDone;
  document.body.classList.remove('debugbooting');
  log('boot splash done — Home should be up');
}
function startRuffle() {
  window.RufflePlayer = window.RufflePlayer || {};
  window.RufflePlayer.config = { autoplay: 'on', unmuteOverlay: 'hidden',
    backgroundColor: '#000000', letterbox: 'on', warnOnUnsupportedContent: false,
    fontSources: [location.origin + '/fonts/helvetica-neue-lt-std.swf'],
    defaultFonts: { sans: ['HelveticaNeueLT Std'] } };
  const ruffle = window.RufflePlayer.newest();
  const player = ruffle.createPlayer();
  $('ruffleContainer').innerHTML = '';
  $('ruffleContainer').appendChild(player);
  state.player = player;
  state._sceneBrand = state.brand;
  const syncRoot = `/fs/8inchSkins/${skinForBrand(state.brand)}/Sync/`; // Mercury: Ford skin (no Mercury theme exists)
  player.ruffle().load({
    url: 'bootstrap.swf', base: location.origin + '/',
    allowScriptAccess: true, autoplay: 'on', unmuteOverlay: 'hidden',
    backgroundColor: '#000000',
    parameters: { syncRoot, vehicleBrand: String(vehicleBrandCode(state.brand)) }
  }).then(() => log('ruffle loaded bootstrap.swf syncRoot=' + syncRoot))
    .catch(e => log('ruffle load err: ' + e));
}
async function loadData() {
  const get = async u => { try { return await (await fetch(u)).json(); } catch (e) { log('data err ' + u); return null; } };
  // parallel fetch (was sequential — boot optimization)
  // clean SYNC window: skip debug-only catalogs at boot (lazy-load later)
  const debugData = WINMODE !== 'clean';
  const [swfs, warnings, p, packages, animations, audio, ttsLines, recorded] = await Promise.all([
    debugData ? get('data/swfs.json') : null, get('data/warnings.json'), get('data/prompts.json'),
    debugData ? get('data/packages.json') : null, debugData ? get('data/animations.json') : null,
    debugData ? get('data/audio.json') : null, debugData ? get('data/tts-lines.json') : null,
    get('data/recorded-lines.json')]);
  state.recordedLines = recorded || {};
  state.swfs = swfs || []; state.warnings = warnings || [];
  state.prompts = (p || {}).prompts || []; state.sounds = (p || {}).sounds || [];
  state.packages = packages; state.animations = animations || [];
  state.audio = audio || []; state.ttsLines = ttsLines || [];
  log(`data loaded: ${state.swfs.length} swfs, ${state.audio.length} audio, ${state.ttsLines.length} TTS lines`);
}

/* ---------------- audio browser ---------------- */
function renderAudioList() {
  const q = ($('audioSearch').value || '').toLowerCase();
  const cat = $('audioCat').value, lang = $('audioLang').value;
  const ttsEntries = (state.ttsLines || []).map(e => ({
    name: e.name, id: e.name, lang: 'ENU', cat: 'TTS Lines', sub: 'Samantha APDB',
    dur: '', desc: e.text, path: '', ttsText: e.text }));
  const all = [...(state.audio || []), ...ttsEntries];
  const hits = all.filter(e =>
    (!cat || e.cat === cat) &&
    (!lang || (lang === 'en' ? ['ENU', 'common'].includes(e.lang) : e.lang === lang)) &&
    (!q || (e.name + ' ' + e.id + ' ' + e.lang + ' ' + e.cat + ' ' + (e.sub||'') + ' ' + e.desc).toLowerCase().includes(q)));
  $('audioCount').textContent = hits.length + ' / ' + all.length + ' sounds' +
    (hits.length > 400 ? ' (showing 400)' : '');
  $('audioList').innerHTML = hits.slice(0, 400).map((e, i) =>
    `<div class="swfRow"><button data-audio="${esc(e.path)}" data-tts="${esc(e.ttsText || '')}" title="Play">▶</button>
     <span class="swfName" title="${esc(e.path)}">${esc(e.name)}
     <small>[${esc(e.cat)}${e.sub ? ' · ' + esc(e.sub) : ''} · ${esc(e.lang)} · ${e.dur}s] ${esc((e.desc || '').trim().slice(0, 110))}</small></span></div>`).join('');
  $('audioList').querySelectorAll('[data-audio]').forEach(b => b.onclick = async () => {
    if (b.dataset.tts) { log('TTS line play'); tts(b.dataset.tts); return; }
    log('audio browser play ' + b.dataset.audio);
    try { await playSoundFile(b.dataset.audio); } catch (e) { log('audio play err ' + e); }
  });
}

/* ---------------- debug UI ---------------- */
function buildDebugUI() {
  document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach(t => t.hidden = t.id !== 'tab-' + b.dataset.tab);
  });
  renderSwfList();
  // audio browser
  const cats = [...new Set([...(state.audio || []).map(e => e.cat), 'TTS Lines'])];
  const order = ['Voice Prompts', 'TTS Lines', 'Tones', 'Chimes', 'Ringtones', 'Warnings', 'Other'];
  cats.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  $('audioCat').innerHTML = '<option value="">All categories</option>' + cats.map(c =>
    `<option value="${esc(c)}">${esc(c)} (${c === 'TTS Lines' ? (state.ttsLines||[]).length : state.audio.filter(e => e.cat === c).length})</option>`).join('');
  const langs = [...new Set((state.audio || []).map(e => e.lang))].sort();
  $('audioLang').innerHTML = '<option value="en">ENU/common only</option><option value="">All languages</option>' +
    langs.map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
  renderAudioList();
  $('audioSearch').oninput = renderAudioList;
  $('audioCat').onchange = renderAudioList;
  $('audioLang').onchange = () => { if ($('audioLang').value && $('audioLang').value !== 'en') {
      const v = $('audioLang').value;
      // single-language filter via search-independent path
      state.audioLangExact = v; } else state.audioLangExact = null;
    renderAudioList(); };
  $('swfSearch').oninput = renderSwfList;
  $('swfBothBrands').onchange = renderSwfList;
  $('hideRawBtn').onclick = () => hostEvent('hideDebugSwf');
  $('cycleBtn').onclick = () => log('cycleScreens: use State buttons (screenArray cycling is in-app)');
  // warnings
  $('warnSel').innerHTML = state.warnings.map(w =>
    `<option value="${w.id}">${w.id} — ${esc(w.lines.join(' '))}</option>`).join('');
  $('warnOnBtn').onclick = () => triggerWarning($('warnSel').value, true);
  $('warnOffBtn').onclick = () => triggerWarning($('warnSel').value, false);
  // prompts
  $('promptSel').innerHTML = state.prompts
    .filter(p => p.description).slice(0, 400)
    .map(p => `<option value="${p.id}">${p.id} — ${esc(p.description.slice(0, 90))}</option>`).join('');
  $('promptSel').onchange = e => $('promptId').value = e.target.value;
  $('promptBtn').onclick = () => playPrompt($('promptId').value);
  $('ttsBtn').onclick = () => log('debug TTS test line removed (FAKE-LINES-48 #40: no sourced equivalent)');
  // vehicle
  const saveCrashCfg = () => { const cfg = {
    airbag: $('crashAirbag').checked, seatbelt: $('crashSeatbelt').checked,
    impact: $('crashImpact').value, deltaV: Number($('crashDeltaV').value) || 35,
    lat: $('crashLat').value, lon: $('crashLon').value };
    localStorage.setItem('sync2-crash-cfg', JSON.stringify(cfg));
    savePersist({ crashCfg: cfg }, true); };
  // Restore saved cfg into the fields (boot used to overwrite the
  // stored lat/long with HTML defaults via saveCrashCfg()).
  try { const c = persist.crashCfg || JSON.parse(localStorage.getItem('sync2-crash-cfg') || '{}');
    if (c.lat) $('crashLat').value = c.lat;
    if (c.lon) $('crashLon').value = c.lon;
    if (c.deltaV) $('crashDeltaV').value = c.deltaV;
    if (c.impact) $('crashImpact').value = c.impact;
    if (c.airbag != null) $('crashAirbag').checked = !!c.airbag;
    if (c.seatbelt != null) $('crashSeatbelt').checked = !!c.seatbelt;
  } catch (e) {}
  ['crashAirbag','crashSeatbelt','crashImpact','crashDeltaV','crashLat','crashLon']
    .forEach(id => { $(id).onchange = saveCrashCfg; $(id).oninput = saveCrashCfg; });
  $('crashBtn').onclick = () => simulateCrash('normal');
  $('crashCancelBtn').onclick = () => cancelCrash('debug cancel');
  $('crashOffBtn').onclick = () => simulateCrash('off');
  $('crashNoPhoneBtn').onclick = () => simulateCrash('nophone');
  if (persist.outsideTempF != null) $('outsideTemp').value = persist.outsideTempF;
  if (persist.heading != null) { $('heading').value = persist.heading;
    $('headingVal').textContent = persist.heading + '° ' + dirName(persist.heading); }
  if (persist.display && persist.display.dayNight != null) $('dayNight').value = persist.display.dayNight;
  $('outsideTempBtn').onclick = () => {
    state.outsideTempF = Number($('outsideTemp').value);
    savePersist({ outsideTempF: state.outsideTempF });
    sendVehicle();   // AS publishes {Fahrenheit, Celsius} object + DM keys
    log('outside temp ' + state.outsideTempF + 'F');
  };
  $('heading').oninput = e => {
    state.heading = Number(e.target.value);
    savePersist({ heading: state.heading });
    $('headingVal').textContent = state.heading + '° ' + dirName(state.heading);
    sendVehicle(); drawMap();
  };
  $('mapBtn').onclick = () => showMap($('mapOverlay').hidden);
  $('mapClose').onclick = () => showMap(false);
  $('driveBtn').onclick = () => simulateDrive();
  $('dayNightBtn').onclick = () => { notify('AppConsole.UPDATEDAYNIGHTMODE', 'n:' + $('dayNight').value);
    savePersist({ display: { ...(persist.display || {}), dayNight: Number($('dayNight').value) } }); };
  $('doorBtn').onclick = () => { state.doorOpen = !state.doorOpen; notify('AppConsole.DRIVERDOORSTATUS', 'b:' + (state.doorOpen ? 1 : 0)); log('driver door ' + (state.doorOpen ? 'open' : 'closed'));
    if (state.doorOpen) { const sp = $('splashSel')?.value;
      const kind = doorKindForSplash(sp === 'none' ? splashForBrand(state.brand) : sp);
      if (sp === 'mercury' || state.brand === 'Mercury')
        log('door anim: no Mercury door anim exists, Ford fallback');
      playSplash(kind); } };
  $('reverseBtn').onclick = () => { state.reverse = !state.reverse; notify('RearViewCam.REVERSEGEARSTATE', 'b:' + (state.reverse ? 1 : 0)); log('reverse ' + state.reverse); };
  $('distractBtn').onclick = () => { state.distract = !state.distract; notify('AppConsole.DRIVINGRESTRICTIONSACTIVE', 'b:' + (state.distract ? 1 : 0)); };
  $('valetBtn').onclick = () => { notify('AppConsole.VEHICLECARMODE', 'n:2'); log('vehicle car mode sent'); };
  // media
  $('folderInput').onchange = e => { pickFiles(e.target.files); e.target.value = ''; };
  // Electron: native folder dialog gives a real path that persists
  // (no re-pick, cached library). Intercept the label click.
  if (window.sync2Window?.pickMusicFolder) {
    const label = $('folderInput').closest('label');
    if (label) label.addEventListener('click', async e => {
      e.preventDefault();
      const dir = await window.sync2Window.pickMusicFolder().catch(() => null);
      if (dir) pickMusicFolderPath(dir);
    });
  }
  $('filesInput').onchange = e => { pickFiles(e.target.files); e.target.value = ''; };
  if (window.sync2Window?.pickMusicFiles) {
    const label = $('filesInput').closest('label');
    if (label) label.addEventListener('click', e => {
      e.preventDefault(); pickMusicFilesNative();
    });
  }
  $('serverLibBtn').onclick = () => startMediaIndexing();
  document.querySelectorAll('[data-transport]').forEach(b =>
    b.onclick = () => hostEvent('mediaPlay', b.dataset.transport));
  document.querySelectorAll('[data-cd]').forEach(b =>
    b.onclick = () => cdTransport(b.dataset.cd));
  // phone / climate
  $('phoneConnBtn').onclick = () => hostEvent('phone', 'connect');
  $('phoneDiscBtn').onclick = () => hostEvent('phone', 'disconnect');
  // forceState first: a state change after the ring hides the incoming dialog
  // Incoming call: native dialog + ringtone (89500) + Samantha
  // announcement, APDB 89503_0001 "incoming call from <name>".
  window.__sync2AnnounceIncoming = async (num, name) => {
    if (!name) {
      const hit = VR_CONTACTS.find(c => Object.values(c[1])
        .some(n => n.replace(/\D/g, '') === String(num).replace(/\D/g, '')));
      name = hit ? hit[0] : num;
    }
    state.lastIncomingAnnouncement = 'Incoming call from ' + name + '.';
    voiceLog('📞 ' + state.lastIncomingAnnouncement);
    await playPrompt('89500'); // official Ringtone1 prompt
    await tts(state.lastIncomingAnnouncement);
  };
  const incomingFrom = (num, name) => {
    // Incoming popup must fire AFTER the Phone transition settles:
    // firing during forceState('Phone') lets the PhoneDialer grant
    // close all popups (dialog flashed and vanished).
    const onPhone = String(state.screen || '').startsWith('Phone');
    if (!onPhone) forceState('Phone');
    setTimeout(() => hostEvent('phone', 'incoming', num), onPhone ? 600 : 3000);
    window.__sync2AnnounceIncoming(num, name); };
  $('phoneIncomingBtn').onclick = () => incomingFrom('555-0142');
  $('caller1CallBtn').onclick = () => incomingFrom('5550101', 'Alex Rivera');
  $('caller2CallBtn').onclick = () => incomingFrom('5550102', 'Brooke Lane');
  $('phoneHangupBtn').onclick = () => { hostEvent('phone', 'hangup'); callEndedFx('debug hangup'); };
  const phoneNameInput = $('phoneNameInput');
  if (phoneNameInput) {
    phoneNameInput.value = persist.phoneName || "My iPhone";
    const applyPhoneName = () => {
      const name = phoneNameInput.value.trim() || "My iPhone";
      phoneNameInput.value = name;
      savePersist({ phoneName: name }, true);
      hostEvent('phone', 'rename', name);
      log('phone name: ' + name);
    };
    $('phoneNameBtn').onclick = applyPhoneName;
    phoneNameInput.onchange = applyPhoneName;
  }
  document.querySelectorAll('[data-climate]').forEach(b =>
    b.onclick = () => {
      // Passenger temp was broken: AS climatePress overwrites
      // passTemp with driverTemp whenever DUAL is off (the default),
      // so Pass +/- appeared dead while Driver worked. Real SYNC
      // enables DUAL when the passenger side is adjusted: set dual=1
      // first (temps preserved), then the press code applies.
      if (b.dataset.climate === '9' || b.dataset.climate === '10')
        hostEvent('climate', 'set', 'dual=1');
      hostEvent('climate', 'press', b.dataset.climate);
    });
  // DM / notify
  $('notifyBtn').onclick = () => notify($('notifyName').value, $('notifyVal').value);
  $('dmSetBtn').onclick = () => hostEvent('dmSet', $('dmKey').value, $('dmVal').value);
  $('clearLogBtn').onclick = () => $('log').textContent = '';
  // wheel bar
  document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => forceState(b.dataset.nav));
  $('voiceBtn').onclick = () => startVoice();
  $('pttBtn').onclick = () => startVoice();
  $('voiceCmdBtn').onclick = () => runVoiceCommand($('voiceCmd').value);
  $('voiceCmd').addEventListener('keydown', e => { if (e.key === 'Enter') runVoiceCommand(e.target.value); });
  $('volSlider').oninput = e => { const v = e.target.value / 100; if (!remoteAudio('setVolume', [v])) setVolume(v); };
  if (window.sync2Window?.onGoodbye) {
    let goodbyeRunning = false;
    window.sync2Window.onGoodbye(async () => {
      if (goodbyeRunning) return;
      goodbyeRunning = true;
      try {
        if ($('powerOff').classList.contains('on')) {
          log('goodbye: already powered off, closing now');
        } else {
          log('goodbye: departure animation before close');
          bootSeq = null;
          saveLastTrack(true); // capture playing+position BEFORE pausing
          state._poweringDown = true;
          try { mediaAudio().pause(); } catch (e) {}
          state.cd.playing = false;
          const dk = departKindForSplash($('splashSel')?.value);
          await playSplash(dk);
          $('powerOff').classList.add('on');
        }
      } finally {
        window.sync2Window.goodbyeDone();
      }
    });
  }
  $('rebootBtn').onclick = () => restartSync();
  const rb2 = $('restartBtn2'); if (rb2) rb2.onclick = () => restartSync();
  const sd = $('shutdownBtn'); if (sd) sd.onclick = () => shutdownSync();
  const po = $('powerOnBtn'); if (po) po.onclick = () => { $('powerOff').classList.remove('on'); restartSync(); };
  document.querySelectorAll('[data-wheel]').forEach(b =>
    b.onclick = () => wheelAction(b.dataset.wheel));
  $('departBtn').onclick = () => playSplash(departKindForSplash($('splashSel')?.value));
  setInterval(() => $('clock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 1000);
  fetch('/api/asr').then(r => r.json()).then(j => {
    $('asrStatus').textContent = j.available
      ? 'Local whisper ASR ready — speak commands (PS Eye mic)'
      : 'Local ASR not bundled — typed fallback only';
  }).catch(() => { $('asrStatus').textContent = 'ASR status unknown'; });
}
function allForceEntries() {
  const both = $('swfBothBrands').checked;
  const entries = state.swfs
    .filter(s => both || s.brand === state.brand)
    .map(s => ({ label: s.path, name: s.name, state: s.state, kind: 'swf',
                 url: '/fs/' + s.path, tag: s.brand + ' .sec' }));
  // update-package SWFs
  if (state.packages) for (const pkg of state.packages.packages)
    for (const f of pkg.files) if (f.path.endsWith('.swf'))
      entries.push({ label: f.path, name: f.name, state: null, kind: 'swf',
                     url: '/' + f.path, tag: pkg.package + (f.secCounterpart && f.secCounterpart.identical ? ' = .sec' : ' NEW') });
  // splash / animation assets
  for (const a of state.animations || [])
    entries.push({ label: a, name: a.split('/').pop(), state: null, kind: 'anim', url: '/fs/' + a, tag: 'Animations' });
  if (state.packages) for (const pkg of state.packages.packages)
    for (const f of pkg.files) if (/\.(mp4|bmp)$/.test(f.path))
      entries.push({ label: f.path, name: f.path.split('/').pop(), state: null, kind: 'anim', url: '/' + f.path, tag: pkg.package });
  return entries;
}
function renderSwfList() {
  const q = ($('swfSearch').value || '').toLowerCase();
  const all = allForceEntries();
  const list = all.filter(e => !q || e.label.toLowerCase().includes(q));
  $('swfCount').textContent = `${list.length} / ${all.length} entries`;
  $('swfList').innerHTML = list.slice(0, 400).map((e, i) =>
    `<div class="swfRow"><span class="nm">${esc(e.label)}</span><span class="tag">${esc(e.tag)}</span>
     ${e.state ? `<button data-force="${i}">State</button>` : ''}
     <button data-raw="${i}">${e.kind === 'anim' ? 'Play' : 'Raw'}</button></div>`).join('')
    + (list.length > 400 ? `<p class="hint">…${list.length - 400} more, refine search</p>` : '');
  $('swfList').querySelectorAll('[data-force]').forEach(b =>
    b.onclick = () => forceState(list[Number(b.dataset.force)].state));
  $('swfList').querySelectorAll('[data-raw]').forEach(b =>
    b.onclick = () => {
      const e = list[Number(b.dataset.raw)];
      if (e.kind === 'anim') playAnimUrl(e.url);
      else { log('raw load ' + e.url); hostEvent('forceSwf', e.url); }
    });
}
function playAnimUrl(url) {
  const wrap = $('splash'), vid = $('splashVideo'), img = $('splashImg');
  wrap.classList.add('on');
  if (url.endsWith('.bmp')) { vid.style.display = 'none'; img.src = url; img.style.display = 'block'; }
  else { img.style.display = 'none'; vid.style.display = 'block'; vid.src = url; vid.muted = false; vid.play().catch(() => {}); }
  wrap.onclick = () => { wrap.classList.remove('on'); vid.pause(); };
  log('anim ' + url);
}
function triggerWarning(id, on) {
  const w = state.warnings.find(x => String(x.id) === String(id)) || {};
  log(`warning ${id} ${on ? 'ON' : 'off'} via ${w.notify || '(no notify name)'}`);
  if (!w.notify) { log('warning has no MessageCenter notification (e.g. 2201)'); return; }
  if (w.notifyValue !== undefined) notify(w.notify, 'n:' + (on ? w.notifyValue : 0));
  else notify(w.notify, 'b:' + (on ? 1 : 0));
  // chime comes from AS2 MessageCenter_Chime -> host chime event; no double chime
}

/* Call ended (any path: 911 complete/cancel-after-dial, normal
   hangup voice/debug/wheel, remote hangup via phoneState): negative
   jingle + little "call ended" box popup. Popup is AS-rendered:
   JS sends hostEvent('callEnded', reason) + notify; bootstrap hook
   needed to show the transient box (no AS kind exists yet).
   Deduped: several paths fire for one ending. */
function callEndedFx(reason) {
  heldDuck('call', false);
  clusterCallClear();
  const now = Date.now();
  if (state._callEndedAt && now - state._callEndedAt < 3000) return;
  state._callEndedAt = now;
  log('call ended: ' + reason + ' (negative jingle + popup)');
  playSoundFile(NEGATIVE_JINGLE)
    .catch(e => log('call-ended jingle err ' + e));
  hostEvent('callEnded', reason);
  notify('AppConsole.CALLENDED', 's:' + reason);
}
/* ---------------- crash / EmergencyAssist ---------------- */
/* Single exit path for EVERY crash mode (normal complete, cancel in
   countdown/after dial, Assist OFF, no phone): clear the in-process
   flag + 911 bezel/corner, reconnect the phone if nophone mode
   disconnected it, and return Home. The old off/nophone branches
   returned after the complaint line without any of this, leaving
   the unit stuck in 911 with cancel dead (crashActive already
   false). EA's own timers can yank the screen back to
   EmergencyAssist/PhoneDialer a few seconds later, so re-check. */
function exitCrashState(why) {
  const gen = state.crashGen || 0;
  heldDuck('crash', false);
  state.crashActive = false; state.crashDialed = false;
  if (state.crashTimer) { clearTimeout(state.crashTimer); state.crashTimer = null; }
  hostEvent('dmSet', 'E911Assist.EmergencyAssistInProcess', 'n:0');
  notify('E911Assist.SHOWCRASHSCREEN', 'b:0');          // hide EA screen (stops re-show yank)
  hostEvent('crashIcon', '0');                         // clear 911 bezel/corner
  if (state.crashMode === 'nophone') hostEvent('phone', 'connect'); // corner revert
  state.crashMode = null;
  // Music kept playing through the countdown and only stopped when
  // dialing began; resume it at 50% of the pre-crash volume. Cancel
  // during countdown / off / nophone never stopped it: flag is null
  // and volume is untouched.
  if (state._crashMusic) {
    const cm = state._crashMusic; state._crashMusic = null;
    if (cm.wasPlaying) {
      setVolume(cm.volume * 0.5);
      log('crash: resuming music at 50% volume (' + Math.round(state.volume * 100) + '%)');
      resumeMedia();
    }
    if (cm.btWasPlaying && _btSourceOpen) {
      btPost('play');
      log('crash: resuming BT song after 911');
    }
  }
  log('crash: exit emergency state (' + why + ') -> Home');
  forceState('Home');
  for (const delay of [1200, 3400, 6500, 11000])
    setTimeout(() => {
      if (!state.crashActive && (state.crashGen || 0) === gen &&
          /PhoneDialer|EmergencyAssist|BluetoothSetup/.test(state.screen || '')) {
        log('crash exit: countering EA timer -> Home');
        hostEvent('crashIcon', '0');
        forceState('Home');
      }
    }, delay);
}
async function simulateCrash(mode) {
  if (remoteAudio('simulateCrash', [mode])) return;
  log('CRASH simulation: ' + mode);
  // Generation guard: cancelCrash bumps crashGen + clears crashActive,
  // and every await point in the dial/PSAP script checks it, so a
  // cancel at ANY stage (countdown, dialing, connected) stops the
  // script instead of the old crashTimer-only check that ignored
  // cancel once dialing started.
  const gen = state.crashGen = (state.crashGen || 0) + 1;
  state.crashActive = true; state.crashDialed = false; state.crashMode = mode;
  heldDuck('crash', true); // countdown: volume down (USB+BT), restore on exit; BT pauses only after 10s dial
  stopPromptAudio();
  const alive = () => state.crashActive && state.crashGen === gen;
  state._crashAlive = alive;
  hostEvent('dmSet', 'E911Assist.EmergencyAssistInProcess', 'n:1');
  forceState('EmergencyAssist');
  notify('E911Assist.SHOWCRASHSCREEN', 'b:1');
  // Negative jingle before Samantha : exact Nuance file, awaited
  // so log/audio order is jingle -> prompt.
  log('crash: negative jingle');
  await playSoundFile(NEGATIVE_JINGLE)
    .catch(e => log('negative jingle err ' + e));
  if (!alive()) return;
  if (mode === 'off') {
    notify('E911Assist.CRASHEVENTSTATUS', 'n:2');
    await playPrompt('101030');                        // 911 Assist is off complaint
    if (alive()) exitCrashState('assist off');
    return;
  }
  if (mode === 'nophone') {
    hostEvent('phone', 'disconnect');
    notify('E911Assist.CRASHEVENTSTATUS', 'n:4');
    await playPrompt('101016');                        // no phone connected complaint
    if (alive()) exitCrashState('no phone');
    return;
  }
  // Read config fresh at crash start: main window DOM fields win
  // (and are saved), clean/debug windows use the shared localStorage
  // the debug panel writes. Screen + spoken coords both use cfg.
  if (WINMODE === 'main' && $('crashLat')) {
    localStorage.setItem('sync2-crash-cfg', JSON.stringify({
      airbag: $('crashAirbag').checked, seatbelt: $('crashSeatbelt').checked,
      impact: $('crashImpact').value, deltaV: Number($('crashDeltaV').value) || 35,
      lat: $('crashLat').value, lon: $('crashLon').value }));
  }
  const cfg = Object.assign({ airbag: true, seatbelt: true, impact: '101123a', deltaV: 35, lat: '41.8781', lon: '-87.6298' },
    JSON.parse(localStorage.getItem('sync2-crash-cfg') || '{}'), persist.crashCfg || {});
  log('crash cfg lat=' + cfg.lat + ' lon=' + cfg.lon + ' deltaV=' + cfg.deltaV);
  hostEvent('dmSet', 'E911Assist.Latitude', 's:' + cfg.lat);
  hostEvent('dmSet', 'E911Assist.Longitude', 's:' + cfg.lon);
  hostEvent('dmSet', 'Nav.CurrentLatitude', 's:' + cfg.lat);
  hostEvent('dmSet', 'Nav.CurrentLongitude', 's:' + cfg.lon);
  // EA screen lat/long must match the spoken script; non-nav unit
  // has no street name (EA shows road-name N/A text).
  hostEvent('vehicle', 'set',
    `lat=${cfg.lat}&lon=${cfg.lon}&heading=${state.heading}&outsideTemp=${state.outsideTempF}&speed=0`);
  notify('E911Assist.CRASHEVENTSTATUS', 'n:3');       // attempt call emergency number
  // 101040 = touchscreen variant ("touch cancel on your screen..."), plays
  // inside the real 10s cancel countdown; dial at t+10s.
  const promptDone = playPrompt('101040');
  state.crashTimer = setTimeout(async () => {
    state.crashTimer = null;
    if (!alive()) { log('crash: dial aborted by cancel'); return; }
    state.crashDialed = true;                         // cancel now = hangup
    // Song stops only now, when dialing begins (it played through
    // the whole countdown). Remember volume for 50% resume.
    state._crashMusic = { wasPlaying: !mediaAudio().paused, volume: state.volume,
      btWasPlaying: !!(_btSourceOpen && state.bt && state.bt.opened && state.bt.playing) };
    if (state._crashMusic.wasPlaying) {
      log('crash: pausing music for 911 call');
      mediaAudio().pause(); state.cd.playing = false;
    }
    // After the 10s countdown BT pauses until the 911 sequence is
    // over (countdown itself only ducks, like USB -- the user confirm).
    if (state._crashMusic.btWasPlaying) {
      btPost('pause');
      log('crash: pausing BT song for 911 call');
    }
    // Negative jingle again after the countdown, before dialing
    // (in addition to the start jingle, the user).
    log('crash: negative jingle (pre-dial)');
    await playSoundFile(NEGATIVE_JINGLE)
      .catch(e => log('negative jingle err ' + e));
    if (!alive()) { log('crash: dial aborted by cancel during pre-dial jingle'); return; }
    notify('E911Assist.CRASHEVENTSTATUS', 'n:5');     // calling emergency operator
    // EA SWF itself dials: E911PhoneDialNumber -> PhoneDial("E911Services",911).
    // Host must NOT also dial (double dial + failure dialog, the user's bug).
    notify('E911Assist.E911PHONEDIALNUMBER', 's:911');
    await playPrompt('101050');   // occupants: "A 911 Assist call is being placed. SYNC will speak first…"
    if (!alive()) { log('crash: PSAP script aborted by cancel'); return; }
    notify('E911Assist.CRASHEVENTSTATUS', 'n:10');    // call connected, wait for operator
    log('crash: PSAP connected — exact script per voice-samples/911-script.txt');
    // PSAP intro 101027 (ENU/run set): "Attention, a crash has occurred in a
    // <Ford|Lincoln> vehicle. Press 1… press 2… press 0…"
    await playPrompt('101027_a');
    // Brand slot: Ford/Lincoln common-tree fragments; Mercury has no
    // 101118, its recorded fragment is Mercury_ENU in the ENU/run tree
    // (911 prompts spec the make slot Ford/Lincoln/Mercury).
    await playSoundFile(state.brand === 'Mercury'
      ? 'Nuance/VCA/data/ENU/run/soundfiles/Mercury_ENU.adpcm'
      : 'Nuance/VCA/data/common/run/soundfiles/ENU/' + (state.brand === 'Lincoln' ? '101117' : '101116') + '.adpcm');
    await playPrompt('101027_b');
    if (!alive()) { log('crash: PSAP script aborted by cancel'); return; }
    notify('E911Assist.CRASHEVENTSTATUS', 'n:29');    // PSAP played: "Connected to 911 Assist"
    // Operator presses 1: location with latitude AND longitude, digit by digit
    // (101034_a "…coordinates, latitude" + digits + 101034_b "and longitude"
    //  + digits + 101034_c repeat/occupants options). Fake GPS from vehicle sim.
    notify('E911Assist.CRASHEVENTSTATUS', 'n:19');    // sending location information
    log('crash: PSAP press 1 — location script with coordinates');
    const digitFile = ch => ch === '.' ? '101060' : ch === '-' ? '101061' : String(101064 + Number(ch));
    const speakCoord = async val => {
      for (const ch of val) await playSoundFile(
        'Nuance/VCA/data/common/run/soundfiles/ENU/' + digitFile(ch) + '.adpcm');
    };
    await playPrompt('101034_a');            // "A vehicle crash has occurred at the following coordinates, latitude"
    await speakCoord(String(cfg.lat).replace(/[^0-9.-]/g, ''));
    await playPrompt('101034_b');            // "and longitude"
    await speakCoord(String(cfg.lon).replace(/[^0-9.-]/g, ''));
    await playPrompt('101034_c');            // "press one to repeat coordinates, or press zero…"
    if (!alive()) { log('crash: PSAP script aborted by cancel'); return; }
    // Operator presses 2: more information — full crash-data fragment script
    log('crash: PSAP press 2 — more info ' + JSON.stringify(cfg));
    const frag = id => playSoundFile('Nuance/VCA/data/common/run/soundfiles/ENU/' + id + '.adpcm');
    await playPrompt('101053_a');            // "More information."
    await frag(cfg.impact);                  // "frontal" / "side" / "rear" / "rollover" / "Multiple impacts detected"
    if (cfg.impact !== '101134') await frag('101131'); // "detected"
    if (cfg.airbag) await frag('101129');    // "Airbags deployed" (no negative fragment exists)
    if (cfg.seatbelt) await frag('101132a'); // "Seat belts fastened" (no negative fragment exists)
    await frag('101135a');                   // "The maximum speed change was"
    await frag(String(101200 + Math.max(10, Math.min(100, Number(cfg.deltaV) || 35)))); // spoken number 10-100
    await frag('101121');                    // "miles per hour"
    await playPrompt('101053_b');            // "Press three, for vehicle information."
    if (!alive()) { log('crash: PSAP script aborted by cancel'); return; }
    notify('E911Assist.CRASHEVENTSTATUS', 'n:26');    // connected to emergency operator
    notify('E911Assist.CRASHEVENTSTATUS', 'n:20');    // line open
    await playPrompt('101114');   // "Line open."
    if (!alive()) { log('crash: PSAP script aborted by cancel'); return; }
    notify('E911Assist.CRASHEVENTSTATUS', 'n:9');     // ended
    await playPrompt('101055');   // "Call ended. 911 assist call attempts complete."
    if (!alive()) return;
    hostEvent('phone', 'hangup');
    callEndedFx('911 complete');
    exitCrashState('call complete');
  }, 10000);                                           // real cancel window
  await promptDone;
}
async function cancelCrash(why) {
  if (remoteAudio('cancelCrash', [why])) return;
  // Works during countdown AND after dialing (hangup). Old code
  // ignored cancel once crashTimer fired, and let 101040 keep
  // talking over 101031; EA then re-showed the 911 bezel and its
  // 3s dialog timer yanked the screen to PhoneDialer.
  const stuck = /EmergencyAssist/.test(state.screen || '');
  if (!state.crashActive && !stuck) {
    log('crash cancel ignored (no crash in progress): ' + why); return;
  }
  const wasDialed = !!state.crashDialed;
  const mode = state.crashMode;
  state.crashGen = (state.crashGen || 0) + 1;          // kill the script at next await
  if (state.crashTimer) { clearTimeout(state.crashTimer); state.crashTimer = null; }
  stopPromptAudio();                                   // cut Samantha mid-line
  log(`crash cancelled (mode=${mode || 'stuck'} ${wasDialed ? 'hangup after dial' : 'countdown'}): ${why}`);
  if (wasDialed) { hostEvent('phone', 'hangup'); callEndedFx('911 cancel'); }
  if (mode === 'off' || mode === 'nophone' || !state.crashActive) {
    // No call was ever placed: dismiss the complaint screen, no
    // "Call to 911 cancelled" line. Also recovers a stuck 911 screen
    // left by an already-finished off/nophone complaint.
    exitCrashState('cancel ' + (mode || 'stuck'));
    return;
  }
  state.crashActive = false;
  notify('E911Assist.CRASHEVENTSTATUS', 'n:16');       // CALL_CANCELLED
  await playPrompt('101031');                          // "Call to 911 cancelled"
  notify('E911Assist.CRASHEVENTSTATUS', 'n:17');       // CALL_CANCELLED_OK
  exitCrashState('cancel countdown/dialed');
}

/* ---------------- voice (VUI) ----------------
   Fix4: every command in CERF Help > Voice Command List (141 across
   Audio/Browse/Climate/Global/Media/Other/Phone/Radio/Voice
   Instructions/Voice Settings; ../cerf-reference/voice-commands-full.md)
   plus the WCIS sub-dialogues (voice-dialogues-full.md) and Sirius
   by name/number. Wiring available from JS only: hostEvent
   climate/phone/mediaPlay/vr/dmSet/notify + forceState screens.
   There is NO hostEvent for tuner band/freq/preset or phone
   hold/mute/privacy/DND, so radio/Sirius source, band, preset and
   direct-tune are driven by synthetic taps on the real SWF source
   list / preset grid / direct-tune keypad (shadow-DOM canvas;
   coords from test/button-audit-map.json, verified headless), and
   call-state toggles live in voiceState (spoken + screen effect).
   voiceState mirrors everything voice owns so tests can assert
   spoken/state/screen without listening. voiceState.fast (or
   ?voicefast=1) stubs TTS/mic delays: spoken lines are recorded in
   voiceState.spokenLog instead of synthesized. */
function voiceLog(msg) {
  const el = $('voiceLog');
  if (el) el.innerHTML = esc(msg) + '<br>' + el.innerHTML;
  log('voice: ' + msg);
}
/* Real VUI SWFs render every voice screen (AppConsole ACVoice ->
   VoiceConsoleObject.swf state tab + VUI.swf/WCISHalf.swf popups); the
   host only supplies backend state/audio, like native VCA did.
   ACVoice.VR_SetStateOnly merely stores the session — nothing shows
   until VR_SetCommandOnly arrives and calls VR_SetState(session,
   command). So always send the pair: session 0 Inactive, 1 Prompt,
   2 Listening, 3 Paused, 4 Processing; command 0 Pending, 1 TryAgain,
   2 Success, 3 Failure, 4 Timeout, 5 Cancelled, 6 Terminated
   (SyncConst VR_SS_x / VR_CS_x). Prompt+Pending at session start shows
   the VoiceConsoleObject tab and the What-Can-I-Say list. */
let voiceSession = false, voiceEndTimer = null, voiceRec = null;
let voiceListCommands = null;   // GenericList popup rows -> command text
function vrState(session, command = 0) {
  hostEvent('vr', 'state', String(session));
  hostEvent('vr', 'command', String(command));
}
function vrBegin() {
  if (voiceEndTimer) { clearTimeout(voiceEndTimer); voiceEndTimer = null; }
  engageVoiceHold(); // pause music for the whole command 
  if (!voiceSession) {
    voiceLevel = 'main'; voiceStack = [];
    hostEvent('vr', 'dialogue', 'FS1000_MainMenu');
    hostEvent('vr', 'ready');
    voiceSession = true;
    voiceState.session = true;
    vrState(1, 0);                              // Prompt + Pending
  }
}
function vrEnd(command = 6, delay = 0) {
  if (voiceEndTimer) clearTimeout(voiceEndTimer);
  voiceEndTimer = setTimeout(() => {
    voiceEndTimer = null; voiceSession = false; voiceListCommands = null;
    voiceState.session = false; voiceState.pending = null;
    vrState(0, command);                        // Inactive: hide VCO + popup
    releaseVoiceHold('session ended');          // music resumes after command
  }, voiceState.fast ? Math.min(delay, 60) : delay);
}
/* Multi-level dialogue engine, driven by the real WCIS.db dialogues.
   Real SYNC flow: press voice -> tone -> "Say a command" (Main Menu
   WCIS list). Saying a category ("Climate") -> Samantha speaks the
   category prompt -> listening tone again -> next level WCIS list ->
   command. Spoken lines are Samantha's APDB prompt text rendered by
   OS voice (her synth engine is native ARM, no open reader);
   recorded prompts stay real Samantha. NON-NAV unit: no Navigation
   category in the CERF 141-command list; nav asks get a spoken
   refusal, never the Nav screen. */
const VR_LEVELS = {
  main:       { dlg: 'FS1000_MainMenu', say: '' },
  phone:      { dlg: 'FS6000_PhoneMenu', say: 'Phone.', screen: 'Phone' },
  callname:   { dlg: 'FS6200_CallName', say: 'What name?', screen: 'Phone' },
  dialnumber: { dlg: 'FS6100_DialNumber', say: 'Start saying a phone number.', screen: 'Phone' },
  messages:   { dlg: 'FS6400_Messages', say: '', screen: 'Phone.TextMessaging' }, // say computed by vrLevelSay (unread count)
  climate:    { dlg: 'FS3000_ClimateMenu', say: 'Climate.', screen: 'Climate' },
  audio:      { dlg: 'FS2000_AudioMenu_Sirius', say: 'Audio. Please say a command.', screen: 'Media' },
  radio:      { dlg: 'FS2200_RadioMenu', say: 'Radio. Say a frequency or preset.', screen: 'Media.AMFM' },
  sirius:     { dlg: 'FS2400_SiriusMenu', say: 'Sirius. Please say a command.', screen: 'Media.SIRIUS' },
  usb:        { dlg: 'FS5000_MediaMenu', say: 'U S B. Say a command.', screen: 'Media.MediaPlayer' },
  sd:         { dlg: 'FS5000_MediaMenu', say: 'S D card. Say a command.', screen: 'Media.MediaPlayer' },
  bt:         { dlg: 'FS5000_MediaMenuBluetooth', say: 'Bluetooth stereo. Say a command.', screen: 'Media.MediaPlayer' },
  cd:         { dlg: 'FS2600_DiscMenu', say: 'C D.', screen: 'Media.CD' },
  browse:     { dlg: 'FS5010_BrowseMenu', say: 'What would you like to browse?', screen: 'Media.Browse' },
  browsedev:  { dlg: 'FS2010_Disam_Browse', say: 'Which device would you like to browse?' },
  mediadev:   { dlg: 'FS1100_MediaDisambigMenu', say: 'Which device would you like?' },
  voiceset:   { dlg: 'FS1500_VoiceSettingsMenu', say: 'Voice settings.', screen: 'Menu.Settings.VoiceControl' },
  travellink: { dlg: 'FS7000_TravelLinkMenu', say: 'Travel link. Which do you want; weather, traffic, fuel prices, or sports scores.', screen: 'Info' },
  instructions:{ dlg: 'FS9000_VoiceInstructionsMenu', say: 'I have four voice instructions available. Say a line number, or say main menu.' }, // APDB hlp_0001 + ini2_0005
  activecall: { dlg: 'FS1600_MainMenuOnActiveCall', say: 'Phone.', screen: 'Phone' },
};
// Voice Instructions Line 1-4: APDB FS9000 ini1..ini4 fragment sets
// (tts-lines.json), spoken in order, then re-prompt on same screen.
const VR_INSTRUCTION_LINES = {
  1: "To control the system by voice commands, press the voice button on your steering wheel, and you'll hear a tone. After you hear that last tone, say a device name, like radio. Then, I'll prompt you with the various things you can say. I can understand a number of different commands, but remember, I'm just a computer. If I have trouble understanding you, you'll hear this sound. Then, I'll give you extra hints, on what you can do and say. You can always interrupt me at any time by pressing the voice button. For more, say a line number, or say main menu.",
  2: "Global commands, are commands that can be spoken at any time. For example, to start from the beginning, say main menu, or to go back only one step, say, go back. You can always end a voice recognition session, by saying cancel, or by holding the voice button, until you hear this sound. And remember, if you're ever stuck, you can say help, or what can I say. Say a line number, or say main menu.",
  3: "There are two ways you can adjust how you interact with the voice system. One way is through the touch screen, press the menu button, select settings, and then voice control. Here, you'll be able to control the interaction mode, the confirmation prompts, and so on. Another way to change the interaction mode, would be to simply say the command, interaction mode standard, or advanced. In advanced mode the system will speak less. You can also change how often the system confirms a command. If you want the system to confirm less, say the command, confirmation prompts off, otherwise say the command, confirmation prompts on.",
  4: "Through the voice control screen, or by voice command, you can enable or disable the media or phone candidate lists. You can simply say the command, media candidate list, on, or, phone candidate list, on. This feature allows you to choose from a list, when the system is not sure what you said. If you turn the feature off, the system will automatically select the best result for you.",
};
let voiceLevel = 'main', voiceStack = [], voiceListening = false;
function vrSetLevel(level, push = true) {
  if (push && voiceLevel !== level) voiceStack.push(voiceLevel);
  voiceLevel = level;
  voiceState.level = level;
  hostEvent('vr', 'dialogue', VR_LEVELS[level].dlg);
  voiceLog('level: ' + level + ' (' + VR_LEVELS[level].dlg + ')');
}
function vrDialogue(dlg) { hostEvent('vr', 'dialogue', dlg); voiceLog('dialogue: ' + dlg); }
async function vrSpeak(text) {
  if (!text) return;
  voiceState.lastSpoken = text;
  voiceState.spokenLog.push(text);
  if (voiceState.spokenLog.length > 200) voiceState.spokenLog.shift();
  voiceLog('🗣 ' + text);
  if (voiceState.fast) return;                 // test stub: no synth delay
  // Samantha pre-recorded line where one exists (exact text match in
  // recorded-lines.json, built from ENU audio_info); Compact TTS only
  // when needed. Never the PC/OS voice.
  const key = text.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const rec = state.recordedLines && state.recordedLines[key];
  if (rec) {
    voiceState.lastVoiceSource = 'recorded';
    await Promise.race([playSoundFile(rec).catch(() => tts(text)),
      new Promise(r => setTimeout(r, 20000))]);
    return;
  }
  voiceState.lastVoiceSource = 'compact';
  await Promise.race([tts(text), new Promise(r => setTimeout(r, text.length > 220 ? 20000 : 8000))]);
}
async function vrListenTone() {
  if (voiceState.fast) return;
  await playSoundFile('Nuance/VCA/data/common/run/soundfiles/listening_tone_170ms.pcm').catch(() => beep());
}
const vrSleep = ms => new Promise(r => setTimeout(r, voiceState.fast ? Math.min(ms, 450) : ms));
/* ---- voice-owned mirror state (exported as __sync2.voiceState) ---- */
const VR_SETTINGS_KEY = 'sync2-voice-settings';
const voiceState = {
  fast: params.get('voicefast') === '1',
  session: false, level: 'main', pending: null, page: 1,
  lastCommand: '', lastSpoken: '', lastOk: null, spokenLog: [], history: [],
  drivingDisclaimerSpoken: 0,
  // Voice Settings / Other Commands: persisted + real effect below
  // (confirmation -> yes/no before call/dial/send; candidate lists ->
  // line-number disambiguation vs best-match; interaction -> prompt
  // verbosity). CERF defaults (06-settings-voice-control): Novice,
  // Confirmation Off, Media/Phone Candidate Lists Off.
  settings: Object.assign({ confirmation: false, interaction: 'novice',
    mediaCand: false, phoneCand: false },
    JSON.parse(localStorage.getItem(VR_SETTINGS_KEY) || '{}')),
  climate: { power: true, ac: true, auto: true, temp: 72, fan: 3,
    mode: 'panel', recirc: false, defrost: false, rearDefrost: false,
    maxAc: false, myTemp: 72 },
  audio: { source: 'USB', power: true, band: 1, bandLabel: 'FM1',
    freq: 101.1, preset: 1, lastFm: 1, lastAm: 4, lastSat: 9,
    bandMem: { 1: { freq: 101.1, preset: 1 }, 2: { freq: 93.9, preset: 3 },
      3: { freq: 95.5, preset: 2 }, 4: { freq: 760, preset: 2 },
      5: { freq: 950, preset: 3 }, 6: { freq: 94.7, preset: 2 },
      9: { chan: 2, preset: 1 }, 10: { chan: 15, preset: 2 },
      11: { chan: 26, preset: 1 } } },
  sirius: { chan: 2, name: 'SiriusXM Hits 1', preset: 1 },
  cd: { track: 1, repeat: false, shuffle: false },
  phone: { dnd: false, hold: false, muted: false, privacy: false,
    joined: false, handsFree: true, inCall: false, callName: '',
    callNumber: '', lastMsg: 1, unread: 2, replySent: '', forwardedTo: '' },
  browse: { device: 'USB', kind: '' },
  _srcScroll: false, _keypad: false,
};
voiceState._reset = () => {
  voiceState.pending = null; voiceState.page = 1; voiceState.spokenLog = [];
  voiceState.history = []; voiceState.lastSpoken = ''; voiceState.lastOk = null;
};
function vrSaveSettings() {
  localStorage.setItem(VR_SETTINGS_KEY, JSON.stringify(voiceState.settings));
  savePersist({ voiceSettings: { ...voiceState.settings } });
  // DM keys: Profile.VoiceRecognition* verified in decompiled
  // SyncVoice.as; candidate keys unverified (plugin Query/Request
  // is the verified path for those two).
  const s = voiceState.settings;
  hostEvent('dmSet', 'Profile.VoiceRecognitionConfirmationPrompts', 'n:' + (s.confirmation ? 1 : 0));
  hostEvent('dmSet', 'Profile.VoiceRecognitionInteractionMode', 'n:' + (s.interaction === 'advanced' ? 1 : 0));
  hostEvent('dmSet', 'ApplicationSettings.MediaCandidateLists', 'n:' + (s.mediaCand ? 1 : 0));
  hostEvent('dmSet', 'ApplicationSettings.PhoneCandidateLists', 'n:' + (s.phoneCand ? 1 : 0));
}
/* Tuner/Sirius/CD data mirrors src/bootstrap/MediaData.as (the shim's
   fake-but-realistic lineup) so spoken names/freqs match the screen.
   Entry songs are MediaData's [artist,title] rotation lists verbatim
   (AS pty/category fields omitted: nothing in JS displays them), so
   the cluster bridge can show the exact song SYNC shows -- see
   clusterPickSong/clusterTunerState at the bridge. */
const VR_BANDS = { 1: 'FM1', 2: 'FM2', 3: 'FM AST', 4: 'AM', 5: 'AM AST',
  6: 'FM3', 9: 'SAT1', 10: 'SAT2', 11: 'SAT3' };
const VR_STATIONS = {   // band -> [freq, psName, [[artist,title],...]]
  1: [
    [101.1,'101.1 FOX',[['Fleetwood Mac','Go Your Own Way'],['Eagles','Hotel California'],['Boston','More Than a Feeling']]],
    [92.3,'92.3 KISS',[['Dua Lipa','Levitating'],['The Weeknd','Blinding Lights'],['Olivia Rodrigo','good 4 u']]],
    [95.5,'95.5 BULL',[['Luke Combs','Forever After All'],['Morgan Wallen','Sand in My Boots'],['Lainey Wilson','Heart Like a Truck']]],
    [98.7,'98.7 BRZE',[['Ed Sheeran','Perfect'],['Adele','Easy on Me'],['John Legend','All of Me']]],
    [104.3,'104.3 OLD',[['ABBA','Dancing Queen'],['Bee Gees','Stayin\' Alive'],['Earth, Wind & Fire','September']]],
    [107.5,'107.5 HOT',[['Beyonce','Break My Soul'],['SZA','Kill Bill'],['Usher','Yeah!']]]],
  2: [
    [88.7,'88.7 PUB',[['Morning Edition','Top stories this hour'],['Fresh Air','Interview of the day'],['All Things Considered','Evening report']]],
    [90.9,'90.9 JAZZ',[['Miles Davis','So What'],['John Coltrane','Naima'],['Billie Holiday','God Bless the Child']]],
    [93.9,'93.9 RIVR',[['Tom Petty','Free Fallin\''],['Sheryl Crow','All I Wanna Do'],['Coldplay','Yellow']]],
    [99.5,'99.5 FAN',[['The Fan Morning Show','Playoff race breakdown'],['Drive Time Sports','Trade deadline talk'],['Postgame Live','Callers react']]],
    [102.7,'102.7 STAR',[['Taylor Swift','Anti-Hero'],['Harry Styles','As It Was'],['Lizzo','About Damn Time']]],
    [106.7,'106.7 LITE',[['Celine Dion','My Heart Will Go On'],['Whitney Houston','I Will Always Love You'],['Elton John','Your Song']]]],
  3: [
    [92.3,'92.3 KISS',[['Dua Lipa','Levitating'],['The Weeknd','Blinding Lights'],['Olivia Rodrigo','good 4 u']]],
    [95.5,'95.5 BULL',[['Luke Combs','Forever After All'],['Morgan Wallen','Sand in My Boots'],['Lainey Wilson','Heart Like a Truck']]],
    [98.7,'98.7 BRZE',[['Ed Sheeran','Perfect'],['Adele','Easy on Me'],['John Legend','All of Me']]],
    [101.1,'101.1 FOX',[['Fleetwood Mac','Go Your Own Way'],['Eagles','Hotel California'],['Boston','More Than a Feeling']]],
    [104.3,'104.3 OLD',[['ABBA','Dancing Queen'],['Bee Gees','Stayin\' Alive'],['Earth, Wind & Fire','September']]],
    [107.5,'107.5 HOT',[['Beyonce','Break My Soul'],['SZA','Kill Bill'],['Usher','Yeah!']]]],
  6: [
    [89.1,'89.1 CLSC',[['Beethoven','Symphony No. 9'],['Mozart','Eine kleine Nachtmusik'],['Bach','Brandenburg Concerto No. 3']]],
    [94.7,'94.7 ALT',[['Billie Eilish','bad guy'],['Imagine Dragons','Believer'],['Arctic Monkeys','Do I Wanna Know?']]],
    [96.3,'96.3 ROCK',[['Metallica','Enter Sandman'],['AC/DC','Back in Black'],['Guns N\' Roses','Sweet Child O\' Mine']]],
    [100.3,'100.3 MIX',[['Maroon 5','Memories'],['Pink','Just Give Me a Reason'],['Bruno Mars','Just the Way You Are']]],
    [103.5,'103.5 CNTRY',[['Carrie Underwood','Before He Cheats'],['Blake Shelton','God\'s Country'],['Dolly Parton','Jolene']]],
    [105.9,'105.9 R&B',[['Alicia Keys','Fallin\''],['Mary J. Blige','Family Affair'],['Boyz II Men','End of the Road']]]],
  4: [
    [590,'590 FAN',[['The Fan Morning Show','Playoff race breakdown'],['Drive Time Sports','Trade deadline talk'],['Postgame Live','Callers react']]],
    [760,'760 NEWS',[['Newsradio 760','Traffic and weather together'],['Newsradio 760','Top local stories'],['Newsradio 760','Business report']]],
    [950,'950 TALK',[['The Morning Talk Show','Open lines'],['Midday Talk','Your calls'],['Evening Talk','News of the day']]],
    [1130,'1130 GAME',[['The Game','Pregame show'],['The Game','Halftime report'],['The Game','Postgame wrap']]],
    [1270,'1270 OLD',[['The Temptations','My Girl'],['Sam Cooke','Twistin\' the Night Away'],['The Four Tops','I Can\'t Help Myself']]],
    [1500,'1500 GOSP',[['Kirk Franklin','Love Theory'],['CeCe Winans','Goodness of God'],['Donnie McClurkin','Stand']]]],
  5: [
    [590,'590 FAN',[['The Fan Morning Show','Playoff race breakdown'],['Drive Time Sports','Trade deadline talk'],['Postgame Live','Callers react']]],
    [760,'760 NEWS',[['Newsradio 760','Traffic and weather together'],['Newsradio 760','Top local stories'],['Newsradio 760','Business report']]],
    [950,'950 TALK',[['The Morning Talk Show','Open lines'],['Midday Talk','Your calls'],['Evening Talk','News of the day']]],
    [1130,'1130 GAME',[['The Game','Pregame show'],['The Game','Halftime report'],['The Game','Postgame wrap']]],
    [1270,'1270 OLD',[['The Temptations','My Girl'],['Sam Cooke','Twistin\' the Night Away'],['The Four Tops','I Can\'t Help Myself']]],
    [1500,'1500 GOSP',[['Kirk Franklin','Love Theory'],['CeCe Winans','Goodness of God'],['Donnie McClurkin','Stand']]]],
};
const VR_SIRIUS = [   // [chan, name, [[artist,title],...]]
  [2,'SiriusXM Hits 1',[['Taylor Swift','Anti-Hero'],['Miley Cyrus','Flowers'],['Dua Lipa','Dance the Night']]],
  [5,'\'50s on 5',[['Elvis Presley','Jailhouse Rock'],['Chuck Berry','Johnny B. Goode'],['The Platters','Only You']]],
  [6,'\'60s on 6',[['The Beatles','I Want to Hold Your Hand'],['The Supremes','Stop! In the Name of Love'],['The Beach Boys','Good Vibrations']]],
  [7,'\'70s on 7',[['ABBA','Dancing Queen'],['Bee Gees','Night Fever'],['Fleetwood Mac','Dreams']]],
  [8,'\'80s on 8',[['Michael Jackson','Billie Jean'],['Madonna','Like a Prayer'],['Bon Jovi','Livin\' on a Prayer']]],
  [9,'\'90s on 9',[['Mariah Carey','Fantasy'],['Backstreet Boys','I Want It That Way'],['Alanis Morissette','Ironic']]],
  [10,'Pop2K',[['Britney Spears','Toxic'],['*NSYNC','Bye Bye Bye'],['Kelly Clarkson','Since U Been Gone']]],
  [15,'The Pulse',[['Ed Sheeran','Shape of You'],['Adele','Hello'],['Imagine Dragons','Radioactive']]],
  [16,'The Blend',[['John Legend','All of Me'],['Norah Jones','Come Away with Me'],['Jason Mraz','I\'m Yours']]],
  [18,'The Beatles Channel',[['The Beatles','Hey Jude'],['The Beatles','Let It Be'],['Paul McCartney','Maybe I\'m Amazed']]],
  [25,'Classic Rewind',[['Journey','Don\'t Stop Believin\''],['REO Speedwagon','Keep On Loving You'],['Styx','Come Sail Away']]],
  [26,'Classic Vinyl',[['Led Zeppelin','Stairway to Heaven'],['Pink Floyd','Wish You Were Here'],['The Rolling Stones','Gimme Shelter']]],
  [27,'Deep Tracks',[['The Who','Baba O\'Riley'],['Neil Young','Heart of Gold'],['The Band','The Weight']]],
  [34,'Lithium',[['Nirvana','Smells Like Teen Spirit'],['Pearl Jam','Alive'],['Soundgarden','Black Hole Sun']]],
  [36,'Alt Nation',[['Billie Eilish','bad guy'],['The 1975','Somebody Else'],['Tame Impala','The Less I Know the Better']]],
  [38,'Ozzy\'s Boneyard',[['Black Sabbath','Paranoid'],['Ozzy Osbourne','Crazy Train'],['Judas Priest','Breaking the Law']]],
  [39,'Hair Nation',[['Def Leppard','Pour Some Sugar on Me'],['Poison','Every Rose Has Its Thorn'],['Motley Crue','Kickstart My Heart']]],
  [40,'Liquid Metal',[['Metallica','Master of Puppets'],['Slayer','Raining Blood'],['Pantera','Walk']]],
  [44,'Hip-Hop Nation',[['Drake','God\'s Plan'],['Kendrick Lamar','HUMBLE.'],['Cardi B','Bodak Yellow']]],
  [45,'Shade 45',[['Eminem','Lose Yourself'],['50 Cent','In da Club'],['Dr. Dre','Still D.R.E.']]],
  [46,'Backspin',[['Run-DMC','Walk This Way'],['LL Cool J','Mama Said Knock You Out'],['Salt-N-Pepa','Push It']]],
  [47,'Heart & Soul',[['Alicia Keys','No One'],['John Legend','Ordinary People'],['Mary J. Blige','Be Without You']]],
  [48,'The Heat',[['Beyonce','Crazy in Love'],['Usher','Yeah!'],['Rihanna','Umbrella']]],
  [49,'Soul Town',[['Marvin Gaye','What\'s Going On'],['Aretha Franklin','Respect'],['Stevie Wonder','Superstition']]],
  [50,'The Groove',[['Earth, Wind & Fire','Boogie Wonderland'],['Chic','Le Freak'],['Michael Jackson','Rock with You']]],
  [53,'BPM',[['Calvin Harris','Summer'],['David Guetta','Titanium'],['Avicii','Wake Me Up']]],
  [56,'The Highway',[['Luke Combs','Beautiful Crazy'],['Morgan Wallen','Whiskey Glasses'],['Maren Morris','The Bones']]],
  [57,'Y2Kountry',[['Shania Twain','Man! I Feel Like a Woman!'],['Tim McGraw','Live Like You Were Dying'],['Carrie Underwood','Jesus, Take the Wheel']]],
  [58,'Prime Country',[['George Strait','Amarillo by Morning'],['Alan Jackson','Chattahoochee'],['Reba McEntire','Fancy']]],
  [59,'Willie\'s Roadhouse',[['Willie Nelson','On the Road Again'],['Johnny Cash','Ring of Fire'],['Patsy Cline','Crazy']]],
  [60,'Outlaw Country',[['Waylon Jennings','Luckenbach, Texas'],['Merle Haggard','Mama Tried'],['Chris Stapleton','Tennessee Whiskey']]],
  [63,'The Message',[['MercyMe','I Can Only Imagine'],['Chris Tomlin','How Great Is Our God'],['Lauren Daigle','You Say']]],
  [66,'Watercolors',[['Kenny G','Songbird'],['George Benson','Breezin\''],['Boney James','Sweet Thing']]],
  [67,'Real Jazz',[['Miles Davis','So What'],['John Coltrane','My Favorite Things'],['Duke Ellington','Take the \'A\' Train']]],
  [70,'B.B. King\'s Bluesville',[['B.B. King','The Thrill Is Gone'],['Stevie Ray Vaughan','Pride and Joy'],['Muddy Waters','Hoochie Coochie Man']]],
  [71,'Siriusly Sinatra',[['Frank Sinatra','Fly Me to the Moon'],['Dean Martin','That\'s Amore'],['Tony Bennett','I Left My Heart in San Francisco']]],
  [76,'Symphony Hall',[['Beethoven','Symphony No. 5'],['Mozart','Eine kleine Nachtmusik'],['Tchaikovsky','1812 Overture']]],
  [78,'Kids Place Live',[['Kids Place Live','The Absolutely Mindy Show'],['Kids Place Live','Story time'],['Kids Place Live','Sing-along favorites']]],
  [81,'ESPN Radio',[['ESPN Radio','SportsCenter AllNight'],['ESPN Radio','First Take'],['ESPN Radio','The Dan Le Batard Show']]],
  [82,'Mad Dog Sports Radio',[['Christopher Russo','Mad Dog Unleashed'],['Mad Dog Sports Radio','Morning Men'],['Mad Dog Sports Radio','Press Coverage']]],
  [88,'SiriusXM NFL Radio',[['NFL Radio','The Opening Drive'],['NFL Radio','Movin\' the Chains'],['NFL Radio','Late Hits']]],
  [95,'Comedy Central Radio',[['Comedy Central Radio','Stand-up spotlight'],['Comedy Central Radio','The Daily Show clips'],['Comedy Central Radio','Roast replays']]],
  [97,'Jeff & Larry\'s Comedy Roundup',[['Jeff Foxworthy','You Might Be a Redneck'],['Larry the Cable Guy','Git-R-Done'],['Bill Engvall','Here\'s Your Sign']]],
  [100,'Howard 100',[['The Howard Stern Show','Live from the studio'],['The Howard Stern Show','Celebrity interview'],['The Howard Stern Show','Wrap Up Show']]],
  [101,'Howard 101',[['Howard 101','Stern Show replays'],['Howard 101','Specials'],['Howard 101','Best of the week']]],
  [102,'Radio Andy',[['Andy Cohen','Andy Cohen Live'],['Radio Andy','Reality Checked'],['Radio Andy','Deep & Shallow']]],
  [114,'FOX News Channel',[['FOX News','FOX & Friends'],['FOX News','The Five'],['FOX News','Hannity']]],
  [115,'FOX Business',[['FOX Business','Mornings with Maria'],['FOX Business','Varney & Co.'],['FOX Business','Making Money']]],
  [116,'CNN',[['CNN','CNN News Central'],['CNN','The Lead'],['CNN','Anderson Cooper 360']]],
  [117,'MSNBC',[['MSNBC','Morning Joe'],['MSNBC','Deadline: White House'],['MSNBC','The Rachel Maddow Show']]],
  [118,'BBC World Service',[['BBC World Service','Newshour'],['BBC World Service','The World Today'],['BBC World Service','Outlook']]],
  [122,'NPR Now',[['NPR','Morning Edition'],['NPR','All Things Considered'],['NPR','Fresh Air']]],
  [124,'POTUS',[['POTUS','The Briefing'],['POTUS','Politics of the United States'],['POTUS','Press pool coverage']]],
  [184,'SiriusXM Preview',[['SiriusXM Preview','Channel guide and offers'],['SiriusXM Preview','Weather and emergency info'],['SiriusXM Preview','How to subscribe']]]];
const VR_SAT_PRESETS = { 9: [2,8,25,36,44,56], 10: [6,15,34,47,58,66], 11: [26,39,49,60,100,114] };
const VR_CD_TRACKS = ['Dancing Queen','Knowing Me, Knowing You','Take a Chance on Me','Mamma Mia',
  'Lay All Your Love on Me','Super Trouper','I Have a Dream','The Winner Takes It All',
  'Money, Money, Money','SOS','Chiquitita','Fernando'];
/* Phonebook mirror of PhoneShim.phoneData (name -> location -> number).
   Emma Collins + Marcus Reed have two locations: the ambiguous case
   that drives FS6210 location / candidate-list selection. */
const VR_CONTACTS = [
  ['Alex Rivera', { cell: '5550101' }], ['Brooke Lane', { cell: '5550102' }],
  ['Casey Morgan', { home: '5550103' }], ['Dana Whitfield', { cell: '5550104' }],
  ['Emma Collins', { cell: '5550142', home: '5550121' }],
  ['Grace Nolan', { work: '5550106' }], ['Henry Brooks', { cell: '5550107' }],
  ['Julia Park', { cell: '5550108' }], ['Kevin Doyle', { home: '5550109' }],
  ['Laura Bennett', { cell: '5550110' }],
  ['Marcus Reed', { cell: '5550123', work: '5550122' }],
  ['Mom', { cell: '5550111' }], ['Dad', { cell: '5550112' }],
  ['Home', { home: '5550113' }], ['Nina Alvarez', { work: '5550124' }],
  ['Olivia Grant', { cell: '5550125' }], ['Peter Walsh', { home: '5550114' }],
  ['Rachel Kim', { cell: '5550115' }], ['Sam Ortiz', { cell: '5550116' }],
  ['Tina Harper', { work: '5550117' }], ['Victor Chen', { cell: '5550118' }],
  ['Wendy Foster', { home: '5550119' }], ['Zach Miller', { cell: '5550120' }],
  
];
const CONTACTS = {};   // legacy flat map (name -> first number)
for (const [n, locs] of VR_CONTACTS) CONTACTS[n.toLowerCase()] = Object.values(locs)[0];
/* Messages mirror PhoneShim (newest first for "listen to message <n>"). */
const VR_MESSAGES = [
  { from: 'Emma Collins', body: 'Tried calling, give me a ring when you get this!' },
  { from: 'Sam Ortiz', body: 'Running about ten minutes behind, see you soon.' },
  { from: 'Rachel Kim', body: 'Thanks for calling earlier, that helped a lot.' },
  { from: 'Marcus Reed', body: "Game starts at eight, don't be late this time." },
  { from: 'Julia Park', body: 'Sent you the photos from the lake house.' },
  { from: 'Alex Rivera', body: 'Morning! Are we still on for Saturday?' },
];
/* Canned reply lines for FS6480: the real preset-message list,
   Resource.Phone.Console.335-349 in public/data/resources.json
   (src/bootstrap/ResourceData13.as), in resource order. 350-352 are
   the Ford/Mercury/Lincoln SMS signature variants, not replies. */
const VR_REPLIES = ["I'll call you back in a few minutes.",
  "I just left, I'll be there soon.", 'Can you give me a call?',
  "I'm on my way.", "I'm running a few minutes late.",
  "I'm ahead of schedule, so I'll be there early.", "I'm outside.",
  "I'll call you when I get there.", 'OK', 'Yes', 'No', 'Thanks',
  'Stuck in traffic.', 'Call me later.', 'LOL'];
/* ---- spoken-number parsing (ASR gives words as often as digits) ---- */
const VR_NUMWORDS = { zero:0, oh:0, one:1, two:2, three:3, four:4, five:5,
  six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12, thirteen:13,
  fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19,
  twenty:20, thirty:30, forty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90 };
function vrParseNum(s) {          // "seventy two" | "101 point 1" | "one oh one point one" | "760"
  if (s == null) return null;
  s = String(s).trim().toLowerCase().replace(/-/g, ' ');
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(/\s+/).filter(Boolean);
  let total = 0, cur = 0, seen = false, frac = null;
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (w === 'point') { frac = ''; continue; }
    if (frac !== null) {
      if (/^\d$/.test(w)) frac += w;
      else if (VR_NUMWORDS[w] != null && VR_NUMWORDS[w] < 10) frac += VR_NUMWORDS[w];
      else return null;
      continue;
    }
    if (/^\d+$/.test(w)) { cur += Number(w); seen = true; }
    else if (VR_NUMWORDS[w] != null) { cur += VR_NUMWORDS[w]; seen = true; }
    else if (w === 'hundred') { cur = (cur || 1) * 100; seen = true; }
    else if (w === 'thousand') { total += (cur || 1) * 1000; cur = 0; seen = true; }
    else if (w === 'and') { /* skip */ }
    else return null;
  }
  if (!seen) return null;
  const n = total + cur;
  return frac ? Number(n + '.' + frac) : n;
}
function vrDigits(s) {            // digit-by-digit: "five five five oh one" | "555-0111"
  const out = [];
  for (const w of String(s).toLowerCase().replace(/-/g, ' ').split(/\s+/).filter(Boolean)) {
    if (/^\d+$/.test(w)) out.push(...w.split(''));
    else if (VR_NUMWORDS[w] != null && VR_NUMWORDS[w] < 10) out.push(String(VR_NUMWORDS[w]));
    else if (w === 'star') out.push('*');
    else if (w === 'pound' || w === 'hash') out.push('#');
    else return null;
  }
  return out.join('');
}
const vrNorm = raw => String(raw || '').trim().toLowerCase()
  .replace(/["“”]/g, ' ').replace(/[,;:!?]+/g, ' ')
  .replace(/\s+/g, ' ').trim().replace(/\.+$/, '')
  // One-breath wake+command: "hey sync play track ..." -> command only
  .replace(/^(hey|hi|ok|a|yeah|hay)\s+(sync|sink|synch|sing|think|zinc)\s+/, '')
  .replace(/^please /, '').replace(/\bu s b\b/g, 'usb')
  .replace(/\bs d\b/g, 'sd').replace(/\bc d\b/g, 'cd')
  .replace(/\ba v\b/g, 'av').replace(/\bf m\b/g, 'fm').replace(/\ba m\b/g, 'am')
  // Play-intent phrasings/mishearings -> canonical "play ..."
  .replace(/^(plate|played|playing|put on|i want to hear|let me hear|listen to)\s+/, 'play ')
  .replace(/^play (me |the )/, 'play ')
  .replace(/^play (song|track|title) (called|named) /, 'play $1 ')
  // ASR transcript variants (live mic, not typed): hyphens, degrees,
  // filler "the", turn on/off phrasing.
  .replace(/-/g, ' ')
  .replace(/\b(degrees|degree)\b/g, '')
  .replace(/\bset the (temperature|temp)\b/g, 'set temperature')
  .replace(/\btemperature to\b/g, 'temperature')
  .replace(/^turn (on|off) (the )?(.+)$/, '$3 $1')
  // Category/global priority: ASR prompt is full of "Play artist/
  // track ..." examples, so a bare "climate" can arrive as
  // "play climate" and the generic play catch-all then searches
  // the library for it ("could not find climate in your music
  // library"). A play/go-to/open/show whose whole target is a
  // category or global command IS that command, never a song.
  // Explicit "play track climate" is untouched (kind word kept).
  .replace(/^(?:play|go to|open|show) (?:the )?(climate(?: control)?|phone|radio|audio|entertainment|media|sirius(?: x ?m)?|browse|main menu|cancel|help|voice settings|voice instructions|travel link|text messages|messages)$/, '$1')
  .replace(/^(?:the )?(climate(?: control)?|phone|radio|audio|entertainment|media|sirius(?: x ?m)?|browse|main menu)(?: please)?$/, '$1')
  .replace(/\s+/g, ' ').trim();
/* ---- synthetic taps on the real SWF (source list/presets/keypad) ---- */
function vrTap(x, y) {
  const stage = $('stage'); if (!stage) return false;
  const r = stage.getBoundingClientRect();
  const cx = r.left + x / 800 * r.width, cy = r.top + y / 480 * r.height;
  const pl = document.querySelector('ruffle-player');
  const c = pl && pl.shadowRoot && pl.shadowRoot.querySelector('canvas');
  if (!c) { log('voice tap: no ruffle canvas'); return false; }
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    c.dispatchEvent(new (t.startsWith('pointer') ? PointerEvent : MouseEvent)(t,
      { bubbles: true, composed: true, cancelable: true, clientX: cx, clientY: cy,
        button: 0, buttons: t.endsWith('down') ? 1 : 0, pointerId: 1,
        pointerType: 'mouse', isPrimary: true }));
  log('voice tap ' + x + ',' + y);
  return true;
}
const VR_SRC_ROW = { am: 115, fm: 165, sirius: 215, cd: 265, usb: 315 };
/* Phone Settings 911 Assist row is greyed .
   Tap answers with the negative jingle + Samantha redirect
   instead of navigating. Wording follows her APDB patterns:
   "sorry, X is not available..." (FS5000_Command_Not_
   Available_0001), "nine one one assist" (101110), "please
   select settings, and then..." (FS9000_VoiceInstructions
   Menu_ini3_0002: "select settings, and then voice
   control"). No recorded fragment exists for this (recorded-
   lines.json is nav prompts), so Samantha Compact TTS. */
async function phone911GreyTap() {
  if (Date.now() - (state._phone911TapAt || 0) < 2500) return;
  state._phone911TapAt = Date.now();
  log('greyed Phone Settings 911 Assist tap (negative jingle + Samantha)');
  try { await playSoundFile(NEGATIVE_JINGLE); } catch (e) { /* beep best-effort */ }
  await tts('Sorry, nine one one assist is not available from ' +
    'phone settings. Please select settings, and then help, ' +
    'to access nine one one assist.');
}
// Block every pointer phase: blocking pointerdown alone let
// Ruffle's release handler navigate anyway .
for (const ev911 of ['pointerdown', 'pointerup', 'click',
                     'mousedown', 'mouseup']) {
  document.addEventListener(ev911, e => {
    const stage = $('stage');
    if (!stage || state.displayOff ||
        state.screen !== 'Phone.PhoneSettings') return;
    const b = state._phone911Bounds;
    if (!b) return;
    const r = stage.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * 800;
    const y = (e.clientY - r.top) / r.height * 480;
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) {
      e.stopPropagation(); e.preventDefault();
      e.stopImmediatePropagation();
      if (ev911 === 'pointerdown') phone911GreyTap();
    }
  }, true);
}
/* Settings>System Install Applications greyed : tap answers with
   negative jingle + Samantha redirect to Information>Apps.
   Wording follows her APDB patterns ("sorry, X is not
   available...", "please select..., and then..."). */
async function installAppsGreyTap() {
  if (Date.now() - (state._installAppsTapAt || 0) < 2500) return;
  state._installAppsTapAt = Date.now();
  log('greyed Install Applications tap (negative jingle + Samantha)');
  try { await playSoundFile(NEGATIVE_JINGLE); } catch (e) { /* beep best-effort */ }
  await tts('Sorry, install applications is not available from ' +
    'system settings. Please select information, and then apps, ' +
    'to install applications.');
}
for (const evIA of ['pointerdown', 'pointerup', 'click',
                    'mousedown', 'mouseup']) {
  document.addEventListener(evIA, e => {
    const stage = $('stage');
    if (!stage || state.displayOff ||
        state.screen !== 'Menu.Settings.SystemApp') return;
    const b = state._installAppsBounds;
    if (!b) return;
    const r = stage.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * 800;
    const y = (e.clientY - r.top) / r.height * 480;
    if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) {
      e.stopPropagation(); e.preventDefault();
      e.stopImmediatePropagation();
      if (evIA === 'pointerdown') installAppsGreyTap();
    }
  }, true);
}
/* BT audio Options greyed rows : Media
   Player Settings + Device Information greyed while BT source;
   tap = negative jingle beep only, NO Samantha/TTS. */
async function btOptionsGreyTap() {
  if (Date.now() - (state._btOptionsTapAt || 0) < 1200) return;
  state._btOptionsTapAt = Date.now();
  log('greyed BT option tap (negative jingle only, no TTS)');
  try { await playSoundFile(NEGATIVE_JINGLE); } catch (e) { /* beep best-effort */ }
}
for (const evBT of ['pointerdown', 'pointerup', 'click',
                    'mousedown', 'mouseup']) {
  document.addEventListener(evBT, e => {
    const stage = $('stage');
    if (!stage || state.displayOff ||
        state.screen !== 'Media.MediaPlayer.MPOptions') return;
    if (!(state.bt && state.bt.opened) &&
        !(typeof voiceState !== 'undefined' && voiceState.audio &&
          voiceState.audio.source === 'BT') &&
        !(typeof persist !== 'undefined' &&
          persist.lastSource === 'BT')) return;
    const bounds = state._btOptionsBounds || {};
    const r = stage.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * 800;
    const y = (e.clientY - r.top) / r.height * 480;
    for (const label of Object.keys(bounds)) {
      const b = bounds[label];
      if (x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) {
        e.stopPropagation(); e.preventDefault();
        e.stopImmediatePropagation();
        if (evBT === 'pointerdown') btOptionsGreyTap();
        return;
      }
    }
  }, true);
}
/* CD row with no disc: SWF row handler never fires in Ruffle, so
   intercept the tap (Media left list, CD row) and show the real
   compNoDisc "No disc" popup + negative chime via AS. */
document.addEventListener('pointerdown', e => {
  const stage = $('stage'); if (!stage || state.displayOff || !/^Media\./.test(state.screen || '')) return;
  if (state.cd && state.cd.present) return;
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 800;
  const y = (e.clientY - r.top) / r.height * 480;
  if (x >= 0 && x < 160 && y >= 240 && y < 290) {
    log('CD row tap, no disc -> No disc popup');
    hostEvent('cdPopup', '');
  }
}, true);
/* Home Information quadrant (compass) handler never fires in
   Ruffle (button audit 2026-12-18: dead quick+held; top-right
   Information label works). Intercept quadrant tap -> Info. */
document.addEventListener('pointerdown', e => {
  const stage = $('stage'); if (!stage || state.displayOff || state.screen !== 'Home') return;
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 800;
  const y = (e.clientY - r.top) / r.height * 480;
  if (x >= 410 && y >= 55 && y < 235) {
    log('Home Information quadrant tap -> Info');
    setTimeout(() => forceState('Info'), 150);
  }
}, true);
/* Bluetooth Devices "Add Device" row handler never fires in
   Ruffle (audit 2026-12-18). Intercept tap -> AddDevice. */
document.addEventListener('pointerdown', e => {
  const stage = $('stage');
  if (!stage || state.displayOff || state.screen !== 'Phone.BluetoothSetup.BluetoothDevices') return;
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 800;
  const y = (e.clientY - r.top) / r.height * 480;
  if (x >= 640 && y >= 90 && y < 140) {
    log('Add Device tap -> AddDevice');
    setTimeout(() => forceState('Phone.BluetoothSetup.AddDevice.DiscoverableMode'), 150);
  }
}, true);
/* Quick Dial empty slot: NO JS intercept. Native QuickDial already
   fires its own official SyncDialog A1 (IMPLEMENTATION-INVESTIGATION
   §1 log); the duplicate JS qdDialog path was deleted 2026-12-18.
   Rendering/depth of the native dialog is the remaining bug. */
/* Edit Wallpaper row handler never fires in Ruffle; intercept tap. */
document.addEventListener('pointerdown', e => {
  const stage = $('stage'); if (!stage || state.displayOff || state.screen !== 'Menu.Display') return;
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 800;
  const y = (e.clientY - r.top) / r.height * 480;
  if (x >= 165 && y >= 338 && y < 390) {
    log('Edit Wallpaper tap -> WallpaperEditor');
    setTimeout(() => forceState('Menu.Display.WallpaperEditor'), 150);
  }
}, true);
/* Sirius ALERT button handler never fires in Ruffle; intercept tap
   (native SetTagAlert -> Media.SIRIUS.SIRIUSSetAlerts, disassembled). */
document.addEventListener('pointerdown', e => {
  const stage = $('stage'); if (!stage || state.displayOff || state.screen !== 'Media.SIRIUS') return;
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 800;
  const y = (e.clientY - r.top) / r.height * 480;
  if (x >= 535 && x < 630 && y >= 122 && y < 172) {
    log('Sirius ALERT tap -> SIRIUSSetAlerts'); beep();
    setTimeout(() => forceState('Media.SIRIUS.SIRIUSSetAlerts'), 150);
  }
}, true);
const VR_SRC_ROW_SCROLLED = { sd: 165, bt: 215, linein: 265 };
function vrMediaScreen() {
  const s = voiceState.audio.source;
  return s === 'Radio' ? 'Media.AMFM' : s === 'Sirius' ? 'Media.SIRIUS'
    : s === 'CD' ? 'Media.CD' : 'Media.MediaPlayer';
}
async function vrShowSourceList() {
  forceState(vrMediaScreen());
  await vrSleep(1400);
  if (voiceState._srcScroll) { vrTap(75, 115); voiceState._srcScroll = false; await vrSleep(900); }
}
async function vrGotoSource(src) {   // USB|SD|BT|CD|LineIn (radio/sirius via vrGotoBand)
  if (voiceState.audio.source === src) { forceState(vrMediaScreen()); return; }
  if (src === 'BT' && !(persist.phone && persist.phone.connected === false)) {
    // Direct BT switch (same hostEvent('source') path as the
    // cluster -> MediaShim.directSource -> BTStereo -> AUX
    // BTStereo), not synthetic source-list taps: a missed tap
    // left the mirror/cluster claiming Bluetooth while AS stayed
    // on USB playing. Phone disconnected falls through to the
    // touchscreen rows so Media.as shows its real No-BT dialog.
    hostEvent('source', 'bt');
    forceState('Media.MediaPlayer');
    voiceState.audio.source = 'BT'; voiceState._keypad = false;
    clusterBroadcast();
    await vrSleep(900);
    return;
  }
  await vrShowSourceList();
  if (src === 'USB' || src === 'CD') {
    vrTap(75, VR_SRC_ROW[src.toLowerCase()]);
  } else {                            // SD / BT / LineIn live below the fold
    vrTap(75, 365); voiceState._srcScroll = true; await vrSleep(900);
    vrTap(75, VR_SRC_ROW_SCROLLED[src === 'LineIn' ? 'linein' : src.toLowerCase()]);
  }
  voiceState.audio.source = src; voiceState._keypad = false;
  clusterBroadcast();
  await vrSleep(1400);
}
async function vrGotoBand(band) {     // GET band num; taps cycle like the real source rows
  const a = voiceState.audio;
  const isSat = band >= 9, isAm = band === 4 || band === 5;
  const row = isSat ? 'sirius' : isAm ? 'am' : 'fm';
  const cycle = isSat ? [9, 10, 11] : isAm ? [4, 5] : [1, 2, 3];
  const srcName = isSat ? 'Sirius' : 'Radio';
  if (a.source === srcName && a.band === band) { forceState(vrMediaScreen()); return; }
  await vrShowSourceList();
  // First tap lands on the remembered band for that row; further taps cycle.
  let cur = a.source === srcName && cycle.includes(a.band) ? a.band
    : isSat ? a.lastSat : isAm ? a.lastAm : a.lastFm;
  let taps = a.source === srcName && cycle.includes(a.band) ? 0 : 1;
  while (cur !== band && taps < 5) { cur = cycle[(cycle.indexOf(cur) + 1) % cycle.length]; taps++; }
  for (let i = 0; i < taps; i++) { vrTap(75, VR_SRC_ROW[row]); await vrSleep(1200); }
  a.source = srcName; a.band = band; a.bandLabel = VR_BANDS[band];
  clusterBroadcast();
  if (isSat) a.lastSat = band; else if (isAm) a.lastAm = band; else a.lastFm = band;
  const mem = a.bandMem[band] || {};
  if (mem.freq) { a.freq = mem.freq; a.preset = mem.preset; }
  if (mem.chan) { voiceState.sirius.chan = mem.chan; voiceState.sirius.preset = mem.preset;
    voiceState.sirius.name = (VR_SIRIUS.find(c => c[0] === mem.chan) || [])[1] || ''; }
  voiceState._keypad = false;
  forceState(vrMediaScreen());
}
async function vrTapPreset(n) {       // preset grid on AMFM/SIRIUS screens
  forceState(vrMediaScreen()); await vrSleep(900);
  if (voiceState._keypad) { vrTap(720, 265); voiceState._keypad = false; await vrSleep(700); }
  vrTap([245, 400, 555][(n - 1) % 3], n <= 3 ? 320 : 365);
  await vrSleep(900);
}
async function vrDirectTune(digits) { // Direct Tune keypad: digits + Enter
  forceState(vrMediaScreen()); await vrSleep(900);
  if (!voiceState._keypad) { vrTap(720, 265); voiceState._keypad = true; await vrSleep(900); }
  const col = [205, 285, 365, 445, 525];
  for (const d of String(digits)) {
    const n = Number(d);
    vrTap(col[n === 0 ? 4 : (n - 1) % 5], (n >= 6 || n === 0) ? 365 : 320);
    await vrSleep(350);
  }
  vrTap(605, 365);                    // Enter
  await vrSleep(1100);
}
/* Mic capture -> 16kHz WAV -> local whisper.cpp (/api/asr). Electron
   Web Speech recognition has no Google backend and fails, so local
   ASR is primary; typed commands remain a secondary fallback. */
let micStream = null;
async function captureUtterance() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('no mic API');
  // EC/NS off: their artifacts mangle far-mic names; whisper handles
  // raw audio better. AGC on helps the quiet PS Eye.
  if (!micStream) micStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  const ctx = audioCtx();
  const src = ctx.createMediaStreamSource(micStream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks = []; let speech = false, silentMs = 0, totalMs = 0, noiseFloor = 0.004;
  let speechStartChunk = 0, lastSpeechChunk = 0;
  const done = new Promise(resolve => {
    proc.onaudioprocess = e => {
      const d = e.inputBuffer.getChannelData(0);
      chunks.push(new Float32Array(d));
      let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / (d.length / 4));
      const ms = d.length / ctx.sampleRate * 1000; totalMs += ms;
      if (!speech) noiseFloor = noiseFloor * 0.95 + Math.min(rms, 0.05) * 0.05;
      if (rms > Math.max(0.003, noiseFloor * 1.8)) {
        if (!speech) speechStartChunk = chunks.length - 1;
        speech = true; silentMs = 0; lastSpeechChunk = chunks.length - 1;
      }
      else if (speech) silentMs += ms;
      if ((speech && silentMs > 750) || totalMs > 9000) resolve();
    };
  });
  src.connect(proc); proc.connect(ctx.destination);
  await done;
  proc.disconnect(); src.disconnect();
  if (!speech) return null;
  // Trim leading/trailing silence (keep ~2 chunks pad): long silence
  // makes whisper hallucinate/drop names on short commands.
  const kept = chunks.slice(Math.max(0, speechStartChunk - 2),
    Math.min(chunks.length, lastSpeechChunk + 3));
  // downsample to 16kHz mono 16-bit WAV
  const flat = new Float32Array(kept.reduce((a, c) => a + c.length, 0));
  let off = 0; for (const c of kept) { flat.set(c, off); off += c.length; }
  // PS Eye is quiet/far: peak-normalize so whisper gets full-scale speech
  let peak = 0; for (let i = 0; i < flat.length; i += 8) peak = Math.max(peak, Math.abs(flat[i]));
  if (peak > 0.001 && peak < 0.95) { const g = Math.min(40, 0.95 / peak);
    for (let i = 0; i < flat.length; i++) flat[i] *= g; }
  log('mic peak ' + peak.toFixed(3) + (peak <= 0.01 ? ' (very quiet — check PS Eye level)' : ''));
  const ratio = ctx.sampleRate / 16000, n = Math.floor(flat.length / ratio);
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const wstr = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  wstr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); wstr(36, 'data');
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, flat[Math.floor(i * ratio)]));
    v.setInt16(44 + i * 2, s * 32767, true);
  }
  const r = await fetch('/api/asr', { method: 'POST', body: buf,
    headers: { 'Content-Type': 'audio/wav' } });
  if (!r.ok) throw new Error('ASR backend ' + r.status);
  const j = await r.json();
  return (j.text || '').trim() || null;
}
async function vrListen() {
  if (voiceListening) return;
  if (voiceState.fast) { vrState(2, 0); return; }   // test stub: stay listening
  if (params.get('asr') === '0') { vrState(2, 0); voiceFallback(); return; }
  voiceListening = true;
  vrState(2, 0);                                // Listening + Pending
  try {
    const text = await captureUtterance();
    voiceListening = false;
    if (!voiceSession) return;                  // cancelled while listening
    if (text) { await runVoiceCommand(text); return; }
    voiceLog('heard nothing');
    await vrNoMatch('Sorry, please say a command.'); // APDB FS1000_MainMenu_ni1
  } catch (e) {
    voiceListening = false;
    log('mic/ASR unavailable: ' + e.message);
    voiceFallback();
  }
}
function vrLevelSay(level) {
  if (level === 'messages') {  // APDB FS6400 ini fragments, real unread count
    const n = voiceState.phone.unread;
    const head = n === 0 ? 'You have no new messages.'
      : n === 1 ? 'You have one new message.'
      : 'You have ' + n + ' new messages.';
    return n === 0 ? head
      : head + ' Say listen to message to hear the first message, or, listen to message three.'; // FS6400_Messages_ni1
  }
  return VR_LEVELS[level].say;
}
async function vrReprompt(level, sayOverride) {
  // Category selected: speak her line, show that level's WCIS list,
  // beep, listen again — the real SYNC loop the user described.
  // Interaction Mode Advanced speaks less (short category name only).
  const L = VR_LEVELS[level];
  vrSetLevel(level);
  if (L.screen) forceState(L.screen);
  vrState(1, 0);                                // Prompt + Pending (WCIS list)
  let say = sayOverride != null ? sayOverride : vrLevelSay(level);
  if (voiceState.settings.interaction === 'advanced' && sayOverride == null && say)
    say = say.split('.')[0] + '.';
  await vrSpeak(say);
  if (!voiceSession) return;
  await vrListenTone();
  vrListen();
}
async function vrNoMatch(say) {
  vrCloseCandidatePopup();
  if (!voiceState.fast)
    await playSoundFile('Nuance/VCA/data/common/run/soundfiles/VR_Neg_Recog1_Fs_22050_.pcm').catch(() => {});
  vrState(1, 1);                                // Prompt + TryAgain
  await vrSpeak(say || 'Sorry, please say a command.');
  if (!voiceSession) return;
  await vrListenTone();
  vrListen();
}
/* ---- "Hey SYNC" wake word: always-listening, LOCAL only ----
   VAD (RMS) on the mic stream; speech segments go to local whisper
   (/api/asr, same as push-to-talk). Nothing leaves this PC.
   Default ON , debug toggle + dot indicator.
   Paused during voice sessions so Samantha/music don't retrigger. */
const wakeStats = { enabled: true, listening: false, segments: 0, triggers: 0, lastText: '' };
window.__sync2WakeStats = wakeStats;
const wakeEnabled = () => persist.wakeWord != null ? !!persist.wakeWord : true;
let wakeCooldownUntil = 0;
function wakeCheck(text, exactOnly) {
  // Tightened .
  // Wake phrase must START the segment: "hey/hay" + sync (sink/
  // synch/zinc are ASR spellings of SYNC). Dropped: bare "sync",
  // a/hi/ok/yeah/yo prefixes and think/since/seek/sing seconds --
  // "yeah I think", "hey since", "sing along" all triggered her.
  // exactOnly (music playing): only literal "hey sync".
  const toks = String(text || '').toLowerCase().replace(/[^a-z]+/g, ' ')
    .trim().split(' ').filter(Boolean);
  if (!toks.length) return false;
  if (toks[0] === 'heysync') return true;
  if (toks.length < 2) return false;
  if (exactOnly) return toks[0] === 'hey' && toks[1] === 'sync';
  return (toks[0] === 'hey' || toks[0] === 'hay') &&
    ['sync', 'sink', 'synch', 'zinc', 'zink'].includes(toks[1]);
}
function wakeMusicPlaying() {
  try { const a = mediaAudio(); return !!(a && !a.paused && a.currentTime > 0); }
  catch (e) { return false; }
}
function setWakeWord(v) {
  v = !!v;
  savePersist({ wakeWord: v }, true);
  const t = $('wakeToggle'); if (t) t.checked = v;
  if (remoteAudio('setWakeWord', [v])) return;
  wakeStats.enabled = v;
  log('Hey SYNC wake word: ' + (v ? 'ON (local only)' : 'OFF'));
  if (v) startWakeLoop(); else stopWakeLoop();
}
let wakeProc = null, wakeSrc = null, wakeBusy = false;
const wakeQueue = [];
async function pumpWakeQueue() {
  if (wakeBusy) return;
  const next = wakeQueue.shift();
  if (next) { await wakeSegment(next[0], next[1]); pumpWakeQueue(); }
}
function noteHeard(text) {
  if (!text) return;
  state.lastHeard = text;
  if (bc && WINMODE === 'clean') bc.postMessage({ t: 'lastHeard', text });
  if (WINMODE === 'debug') sceneHostEvent('debugVals', 'lastHeard=' + encodeURIComponent(text));
}
function wakeDot() {
  // No visible dot on the SYNC screen . State is
  // shown only in the debug window.
  if (bc && WINMODE === 'clean')
    bc.postMessage({ t: 'wakeState', msg: wakeStats.listening
      ? 'listening (local)' + (wakeStats.lastText ? ' · last heard: "' + wakeStats.lastText + '"' : '')
      : 'off' });
}
function stopWakeLoop() {
  wakeStats.listening = false;
  try { wakeProc && wakeProc.disconnect(); wakeSrc && wakeSrc.disconnect(); } catch (e) {}
  wakeProc = wakeSrc = null; wakeDot();
}
async function startWakeLoop() {
  if (WINMODE !== 'clean' || params.get('asr') === '0' || wakeProc || !wakeEnabled()) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    log('wake word: no mic API'); return;
  }
  try {
    if (!micStream) micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  } catch (e) { log('wake word: mic unavailable: ' + e.message); return; }
  const ctx = audioCtx();
  wakeSrc = ctx.createMediaStreamSource(micStream);
  wakeProc = ctx.createScriptProcessor(4096, 1, 1);
  // Adaptive VAD + pre-roll: quiet PS Eye speech used to fall under
  // the fixed 0.02 RMS gate, and the "hey" onset was clipped.
  // Segments queue while whisper is busy instead of being dropped.
  let chunks = [], speech = false, silentMs = 0, totalMs = 0, speechMs = 0;
  let noiseFloor = 0.004; const preroll = [];
  wakeProc.onaudioprocess = e => {
    if (voiceSession || voiceListening) { chunks = []; speech = false; preroll.length = 0; return; }
    const d = e.inputBuffer.getChannelData(0);
    let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / (d.length / 4));
    const ms = d.length / ctx.sampleRate * 1000;
    if (!speech) noiseFloor = noiseFloor * 0.95 + Math.min(rms, 0.05) * 0.05;
    const thresh = Math.max(0.006, noiseFloor * 2.5);
    if (rms > thresh) {
      if (!speech) { chunks = preroll.splice(0); totalMs = chunks.length * ms; speechMs = 0; }
      speech = true; silentMs = 0; speechMs += ms; chunks.push(new Float32Array(d));
    } else if (speech) { silentMs += ms; chunks.push(new Float32Array(d)); }
    else { preroll.push(new Float32Array(d)); if (preroll.length > 12) preroll.shift(); }
    if (speech) totalMs += ms;
    if (speech && (silentMs > 700 || totalMs > 6000)) {
      const seg = chunks, wasSpeech = speechMs;
      chunks = []; speech = false; silentMs = 0; totalMs = 0; speechMs = 0;
      if (wasSpeech >= 350) { while (wakeQueue.length >= 2) wakeQueue.shift(); wakeQueue.push([seg, ctx.sampleRate]); pumpWakeQueue(); }
    }
  };
  wakeSrc.connect(wakeProc); wakeProc.connect(ctx.destination);
  wakeStats.listening = true; wakeStats.enabled = true; wakeDot();
  log('Hey SYNC wake word listening (local whisper, nothing leaves this PC)');
}
async function wakeSegment(chunks, rate) {
  if (wakeBusy || !chunks.length) return;
  wakeBusy = true; wakeStats.segments++;
  try {
    const flat = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
    let off = 0; for (const c of chunks) { flat.set(c, off); off += c.length; }
    let peak = 0; for (let i = 0; i < flat.length; i += 8) peak = Math.max(peak, Math.abs(flat[i]));
    if (peak > 0.015 && peak < 0.9) { const g = Math.min(0.9 / peak, 24);
      for (let i = 0; i < flat.length; i++) flat[i] *= g; }
    const ratio = rate / 16000, n = Math.floor(flat.length / ratio);
    const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const wstr = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
    wstr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); wstr(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); wstr(36, 'data');
    v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++)
      v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, flat[Math.floor(i * ratio)])) * 32767, true);
    const r = await fetch('/api/asr?mode=wake', { method: 'POST', body: buf,
      headers: { 'Content-Type': 'audio/wav' } });
    if (!r.ok) return;
    const text = ((await r.json()).text || '').trim();
    wakeStats.lastText = text; if (text) noteHeard(text); wakeDot();
    if (text) log('wake segment heard: "' + text + '"');
    if (text && !voiceSession && Date.now() >= wakeCooldownUntil &&
        wakeCheck(text, wakeMusicPlaying())) {
      wakeCooldownUntil = Date.now() + 8000;   // no retrigger on session tail
      wakeStats.triggers++;
      log('Hey SYNC heard: "' + text + '" — starting voice session');
      // One-breath "Hey SYNC, play track X": run the command part
      // directly instead of discarding it and listening again.
      const rest = text.replace(/^\s*(hey|hay)[,\s]+(sync|sink|synch|zinc|zink)[,\s]*/i, '').trim();
      if (rest && rest.length > 2) {
        voiceSession = true; voiceLevel = 'main'; voiceStack = [];
        voiceState.pending = null; voiceState.noMatchCount = 0;
        runVoiceCommand(rest);
      }
      else startVoice();
    }
  } catch (e) { /* ASR hiccup: keep listening */ }
  wakeBusy = false;
}
async function startVoice() {
  if (remoteAudio('startVoice', [])) return;
  audioCtx();   // unlock audio on user gesture
  voiceLog('🎙 voice button pressed');
  voiceLevel = 'main'; voiceStack = []; voiceState.pending = null;
  vrBegin();
  if (!voiceState.fast)
    await playSoundFile('Nuance/VCA/data/common/run/soundfiles/VR_new_Session_1_Fs_22050_mono.pcm').catch(() => {});
  // APDB 99041 driving disclaimer (confirmed by the user): spoken at
  // voice-session start while driving restrictions are active.
  if (state.distract) {
    voiceState.drivingDisclaimerSpoken++;
    await vrSpeak("For your safety, please stay alert to changing road conditions, and use SYNC's voice activated features, while your vehicle is in motion.");
  }
  await vrListenTone();
  vrListen();
}
function voiceFallback() {
  // Secondary only: no mic/ASR backend. Real VUI Listening screen
  // stays up; typed command in debug Voice panel drives same engine.
  voiceLog('no mic/ASR — type a command in the Voice panel (fallback)');
  const tab = document.querySelector('[data-tab="voice"]');
  if (tab && WINMODE !== 'clean') { tab.click(); $('voiceCmd').focus(); }
  releaseVoiceHold('no mic/ASR fallback');      // don't hold music for 60s
  vrEnd(4, 60000);                              // Inactive + Timeout
}
/* ---- shared action helpers ---- */
function vrClimatePublish() {
  const c = voiceState.climate;
  const modeNum = { panel: 1, panelfloor: 2, floor: 3, windshield: 4 }[c.mode] || 1;
  hostEvent('climate', 'set',
    'driverTemp=' + c.temp + '&passTemp=' + c.temp + '&fan=' + c.fan +
    '&ac=' + (c.ac ? 1 : 0) + '&auto=' + (c.auto ? 1 : 0) +
    '&power=' + (c.power ? 1 : 0) + '&mode=' + modeNum +
    '&recirc=' + (c.recirc ? 1 : 0) + '&frontDefrost=' + (c.defrost ? 1 : 0) +
    '&rearDefrost=' + (c.rearDefrost ? 1 : 0) + '&maxAc=' + (c.maxAc ? 1 : 0) +
    '&maxDefrost=' + (c.defrost ? 1 : 0));
  forceState('Climate');
}
function vrPlaceCall(name, number) {
  const p = voiceState.phone;
  p.inCall = true; p.callName = name; p.callNumber = number;
  state.call = { state: 'outgoing', name, number, ringingSince: null,
    startedAt: null, muted: false, hold: false, privacy: false };
  clusterBroadcast();
  p.hold = false; p.muted = false; p.privacy = false; p.handsFree = true; p.joined = false;
  forceState('Phone');
  setTimeout(() => hostEvent('phone', 'voicedial', number), voiceState.fast ? 50 : 300);
  voiceLog('dial ' + name + ' -> ' + number + ' (simulated; no real call)');
}
/* Pending sub-dialogues. Each returns a result object consumed by
   runVoiceCommand's tail: {spoken, ok, keep} keep=stay listening. */
function vrConfirm(question, action, doneSpoken) {  // FS1300_GlobalYN
  voiceState.pending = { kind: 'confirm', action, doneSpoken };
  vrDialogue('FS1300_GlobalYN');
  return { spoken: question, ok: true, keep: true };
}
function vrMaybeConfirm(question, action, doneSpoken) {
  if (voiceState.settings.confirmation) return vrConfirm(question, action, doneSpoken);
  action();
  return { spoken: doneSpoken, ok: true };
}
/* Candidate list: ONLY the native SYNC GenericList picker
   (VUI.swf GenericPopup, DM VCA.Popup.Items.* + VR_Popup_GenericList).
   No HTML overlay . Root cause it
   never showed: finish() sent Prompt+Success, and ACVoice hides the
   VUI popup on Success; keep-results now send Prompt+Pending. */
function vrCloseCandidatePopup() { hostEvent('vr', 'popup', '5'); }
function vrCandidateList(items, intro, dlg) {   // line-number list, 4/page
  voiceState.pending = { kind: 'candidate', items, page: 1 };
  voiceState.page = 1;
  vrDialogue(dlg || 'FS5040_NBest_ConfirmationList');
  hostEvent('dmSet', 'VCA.Popup.Heading', 's:Voice Control');
  hostEvent('dmSet', 'VCA.Popup.Instructions_Results.1', 's:Say a line number.');
  const shown = items.slice(0, 35);    // MAX_ROWCOUNT_VUI_CANDIDATE_LIST
  shown.forEach((it, i) =>
    hostEvent('dmSet', 'VCA.Popup.Items.' + (i + 1), 's:' + it.label));
  hostEvent('dmSet', 'VCA.Popup.Items.' + (shown.length + 1), 'u:'); // terminator: FillSyncListItemArray stops at null
  voiceListCommands = shown.map((it, i) => 'line ' + (i + 1));
  hostEvent('vr', 'popup', '2');                // GenericList candidate popup
  // Screen transition (forceState MediaPlayer just before) completes
  // AFTER this and AppConsole.ActivateApp hides the VUI popup, so
  // re-show the native picker once the transition settles.
  for (const d of [700, 1500]) setTimeout(() => {
    if (voiceState.pending && voiceState.pending.kind === 'candidate')
      hostEvent('vr', 'popup', '2');
  }, d);
  const pageItems = items.slice(0, 4)
    .map((it, i) => 'Line ' + (i + 1) + ', ' + it.label + '.').join(' ');
  // Intro is an exact APDB disambiguation line (FS5030/FS5040/FS6220,
  // supplied by caller); labels are dynamic TTS. No invented tails.
  return { spoken: (intro ? intro + ' ' : '') + pageItems, ok: true, keep: true };
}
function vrCandidatePage(dir) {
  const p = voiceState.pending;
  const pages = Math.ceil(p.items.length / 4);
  p.page = Math.max(1, Math.min(pages, p.page + dir));
  voiceState.page = p.page;
  const start = (p.page - 1) * 4;
  hostEvent('vr', dir > 0 ? 'pagedown' : 'pageup'); // native list scroll
  const pageSlice = p.items.slice(start, start + 4);
  const spoken = pageSlice
    .map((it, i) => 'Line ' + (start + i + 1) + ', ' + it.label + '.').join(' ');
  return { spoken, ok: true, keep: true };
}
const VR_HELP = {  // verbatim APDB help fragments (FAKE-LINES-48 #1-20)
  main: 'Say a device name like phone, climate U S B, or radio.', // FS1000_MainMenu_NoCD_hlp_0002 (non-nav; no exact non-nav+CD variant in APDB)
  phone: 'You can say dial, to enter a phone number, or call, followed by a name, to call a phone book entry; like call john smith. To read messages, say messages; please say a command.', // FS6000_Phone_Help_Msg_0002+0005
  climate: 'You can turn your climate functions such as air conditioning, on and off. You can also set your temperature, in either celsius or fahrenheit, by saying for example, temperature twenty-one or temperature seventy. Or try saying, increase fan speed.', // FS3000_ClimateMenu_hlp_0002+0003+0004
  audio: 'Say an audio device name, like C D, U S B, radio, or sirius. You can also select a radio band, like A M, F M two, or sat one.', // FS2000_AudioMenu_Sirius_hlp_0002+0003
  radio: 'You can tune to an F M or A M frequency, by saying tune to F M one-hundred point three, or tune to A M ten ten. You can also tune to a preset, by saying, F M preset six.', // FS2200_RadioMenu_hlp_0002+0003
  sirius: 'You can tune to a station, by saying the channel name or number. You can also say, show sirius channel guide, to see a full list of sirius channel names, or show classical channels, to see a list of specific category channels.', // FS2400_SiriusMenu_hlp_0002+0003
  usb: 'Say a command like, play song, plus a song title, or play playlist, and the name of the playlist. Say browse.', // FS5000_MediaMenu_hlp_0002+0005
  sd: "Once you're in S D card, some valid commands include play, pause, next or previous track.", // FS1000_MainMenu_Media_hlp_SD_Card_0003
  bt: 'Say a command like, play, pause, next song, or previous song.', // FS5000_MediaMenu_hlp_Bluetooth_Audio_NoBrowse_0002
  cd: 'You can control your C D by saying things like, play, pause, next track, or track ten. You can also turn shuffle and repeat, on and off by saying, shuffle on, or repeat off.', // FS2600_DiscMenu_CD_hlp_0002+0003
  browse: "To browse through your media player, say artist and the name of an artist you'd like to search for. If you don't have anyone in mind, say all artists.", // FS5010_BrowseMedia_hlp_0002+0003
  browsedev: 'You can browse through a device by saying U S B or S D card.', // FS2010_Disam_Browse_hlp_0001
  mediadev: 'You can say a device like S D card, line in, U S B, or bluetooth stereo.', // FS1100_MediaDisambigMenu_hlp_0001
  voiceset: 'To adjust different voice settings, try saying, interaction mode advanced; or, confirmation prompts on or off. You can also say, media candidate lists on, or off, or, phone candidate lists on, or off.', // FS1500_VoiceSettingsMenu_hlp_0001+0002
  instructions: 'I have four voice instructions available. To listen to a specific one, say a line number. Or, to go back to the main menu, say main menu.', // FS9000_VoiceInstructionsMenu_hlp_0001+0002+0003
  messages: 'To listen to a message on screen, say for example, listen to message two. To forward or reply to the highlighted message, say forward message, or reply to message; please say a command.', // FS6400_Messages_hlp_0002+0003
  callname: 'Say a name from your phonebook. Saying the complete name, as entered in your phonebook, works best, like john smith.', // FS6200_CallName_Hlp_0002+0003
  dialnumber: 'You can say numbers from zero to nine, as well as pound, star, and plus. Enter the phone number, like one, three one three.', // FS6100_DialNumber_Hlp_0002+0003
  travellink: 'You can get information about weather, traffic, fuel prices or movie listings. For example, you can say, show traffic, or five day weather forecast.', // FS7000_TravelLinkMenu_hlp_0002+0003
  activecall: 'The active commands are privacy, go to handsfree, hold call, mute call, and join calls.', // FS1600_MainMenuOnActiveCall_hlp
};
/* ---- Climate (28) ---- */
function vrSetTemp(n, label) {
  const c = voiceState.climate;
  c.temp = Math.max(59, Math.min(86, Math.round(n)));   // voice grammar 59-86
  c.power = true;
  vrClimatePublish();
  // FS3020_Setting_Temp_to_{16-32}_0001 "setting temperature to" + number
  return { spoken: label || ('Setting temperature to ' + c.temp + '.'), ok: true };
}
function vrDoClimate(bare) {
  const c = voiceState.climate; let m;
  const done = spoken => { vrClimatePublish(); return { spoken, ok: true }; };
  if (/^(climate )?(set )?temperature$/.test(bare) || bare === 'climate temperature') {
    voiceState.pending = { kind: 'climatetemp' };
    vrDialogue('FS3010_ClimateSetTemp');
    forceState('Climate');
    return { spoken: 'What temperature?', ok: true, keep: true }; // FS3010_ClimateSetTemp_ini1
  }
  if ((m = bare.match(/^(?:climate )?(?:set )?temperature (?:to )?(.+)$/)) ||
      (m = bare.match(/^climate (?:set )?(?:temperature )?(\d{2}|[a-z ]+)$/)) && vrParseNum(m[1]) != null) {
    const t = m[1].trim();
    if (/^(high|max|maximum)$/.test(t)) return vrSetTemp(86, 'Maximum temperature, on.');
    if (/^(low|min|minimum)$/.test(t)) return vrSetTemp(59, 'Minimum temperature, on.');
    if (/^(increase|up|warmer)$/.test(t)) return vrSetTemp(c.temp + 1, 'Increasing temperature.');
    if (/^(decrease|down|colder)$/.test(t)) return vrSetTemp(c.temp - 1, 'Decreasing temperature.');
    const n = vrParseNum(t);
    if (n != null && n >= 59 && n <= 86) return vrSetTemp(n);
    if (n != null) return { spoken: n + ' degrees is not a valid temperature. ' +
      'Please say a temperature between fifty-nine and eighty-six degrees fahrenheit.',
      ok: false, keep: true }; // FS3020_Invalid_TempFAH ini3_0002+0003
    return null;
  }
  if (/^temperature (high|max|maximum)$/.test(bare)) return vrSetTemp(86, 'Maximum temperature, on.');
  if (/^temperature (low|min|minimum)$/.test(bare)) return vrSetTemp(59, 'Minimum temperature, on.');
  if (/^(temperature increase|increase temperature|warmer)$/.test(bare))
    return vrSetTemp(c.temp + 1, 'Increasing temperature.');
  if (/^(temperature decrease|decrease temperature|colder)$/.test(bare))
    return vrSetTemp(c.temp - 1, 'Decreasing temperature.');
  if (/^(climate )?my temp(erature)?$/.test(bare))
    return vrSetTemp(c.myTemp, 'My temperature on.');
  if ((m = bare.match(/^(?:set )?my temp(?:erature)? (?:to )?(.+)$/)) && vrParseNum(m[1]) != null) {
    c.myTemp = Math.max(59, Math.min(86, vrParseNum(m[1])));
    return vrSetTemp(c.myTemp); // FS3020 setting-temperature-to + number
  }
  if (/^(climate )?(automatic|auto) on$/.test(bare)) { c.auto = true; c.power = true;
    return done('Climate. Auto on.'); } // FS1000_MainMenu_Climate_Automatic_0001+0002
  if (/^(climate )?(automatic|auto) off$/.test(bare)) { c.auto = false;
    return done(''); } // no APDB auto-off confirmation: silence
  if (/^climate (on|off)$/.test(bare) || (voiceLevel === 'climate' && /^(on|off)$/.test(bare))) {
    c.power = /on$/.test(bare); return done(c.power ? 'Climate on.' : 'Climate off.');
  }
  if (/^(air conditioning|a c|ac) (on|off)$/.test(bare)) {
    c.ac = /on$/.test(bare); if (c.ac) c.power = true;
    return done(c.ac ? 'A C on.' : 'A C off.');
  }
  if (/^max(imum)? (a c|ac) (on|off)$/.test(bare)) {
    c.maxAc = /on$/.test(bare);
    if (c.maxAc) { c.ac = true; c.power = true; c.fan = 7; c.temp = 59; c.recirc = true; c.mode = 'panel'; }
    else { c.temp = c.myTemp; c.fan = 3; c.recirc = false; }
    return done(c.maxAc ? 'Maximum A C on.' : 'Maximum A C off.');
  }
  if (/^(increase|decrease) fan( speed)?$/.test(bare) || /^fan (up|down)$/.test(bare)) {
    const up = /increase|up/.test(bare);
    c.fan = Math.max(0, Math.min(7, c.fan + (up ? 1 : -1)));
    c.auto = false; c.power = true;
    return done(up ? 'Increasing fan speed.' : 'Decreasing fan speed.');
  }
  if ((m = bare.match(/^fan speed (.+)$/)) && vrParseNum(m[1]) != null) {
    c.fan = Math.max(0, Math.min(7, vrParseNum(m[1]))); c.auto = false; c.power = true;
    // extremes: FS3000_Max/Min_Fan_On; no APDB numeric fan confirmation
    return done(c.fan >= 7 ? 'Maximum fan on.' : c.fan <= 0 ? 'Minimum fan, on.' : '');
  }
  if (/^(front )?defrost (on|off)$/.test(bare)) {
    c.defrost = /on$/.test(bare);
    if (c.defrost) { c.mode = 'windshield'; c.power = true; c.ac = true; if (c.fan < 4) c.fan = 4; }
    return done(c.defrost ? 'Defrost on.' : 'Defrost off.');
  }
  if (/^rear defrost (on|off)$/.test(bare)) {
    c.rearDefrost = /on$/.test(bare);
    return done(c.rearDefrost ? 'Rear defrost on.' : 'Rear defrost off.');
  }
  if (/^(recirc|recirculation) (on|off)$/.test(bare)) {
    c.recirc = /on$/.test(bare); c.power = true;
    return done(c.recirc ? 'Recirc on.' : 'Recirc off.');
  }
  if (/^panel floor( on)?$/.test(bare)) { c.mode = 'panelfloor'; c.power = true; return done('Panel floor, on.'); }
  if (/^panel( on)?$/.test(bare)) { c.mode = 'panel'; c.power = true; return done('Panel on.'); }
  if (/^floor( on)?$/.test(bare)) { c.mode = 'floor'; c.power = true; return done('Floor on.'); }
  if (/^(windshield floor|windshield|screen floor)( on)?$/.test(bare)) {
    c.mode = 'windshield'; c.power = true; return done('Windshield floor on.');
  }
  return null;
}
/* ---- Radio (22) + Sirius (extra) ---- */
function vrStationName(band, freq) {
  const st = (VR_STATIONS[band] || []).find(s => Math.abs(s[0] - freq) < 0.01);
  return st ? st[1] : '';
}
async function vrTuneFreq(band, freq) {
  const a = voiceState.audio;
  await vrGotoBand(band);
  const list = VR_STATIONS[band] || [];
  const presetIdx = list.findIndex(s => Math.abs(s[0] - freq) < 0.01);
  if (presetIdx >= 0 && a.freq !== freq) await vrTapPreset(presetIdx + 1);
  else if (a.freq !== freq)
    await vrDirectTune(band >= 4 ? String(Math.round(freq)) : String(Math.round(freq * 10)));
  a.freq = freq; a.preset = presetIdx >= 0 ? presetIdx + 1 : 0;
  a.bandMem[band] = { freq, preset: a.preset };
  a.power = true;
  // FS2200_Tuning_To_FM_{val_freq} / Tuning_To_AM_{val_freq}; station
  // name is fake lineup data and is not spoken.
  return { spoken: 'Tuning to ' + (band >= 4 ? 'A M ' : 'F M ') + freq + '.', ok: true };
}
async function vrRadioPreset(band, n) {
  const a = voiceState.audio;
  if (n < 1 || n > 6) return { spoken: "Sorry, that preset number isn't available on your radio.", ok: false }; // FS2200_Sorry_Not_Valid_preset_0001
  await vrGotoBand(band);
  await vrTapPreset(n);
  const st = (VR_STATIONS[band] || [])[n - 1];
  if (st) { a.freq = st[0]; a.bandMem[band] = { freq: st[0], preset: n }; }
  a.preset = n; a.power = true;
  // FS2200_Tuning_To_{FM1,FM2,FM_Autostore,AM,AM_Autostore}_preset_{1-10}
  const frame = { 1: 'F M one, preset ', 2: 'F M two, preset ',
    3: 'F M auto set, preset ', 4: 'A M, preset ',
    5: 'A M autoset, preset ', 6: 'F M, preset ' }[band] || 'preset ';
  return { spoken: 'Tuning to ' + frame + n + '.', ok: true };
}
async function vrDoRadio(bare) {
  const a = voiceState.audio; let m;
  const curBand = () => (a.source === 'Radio' ? a.band : a.lastFm);
  if (/^radio (on|off)$/.test(bare) || (voiceLevel === 'radio' && /^(on|off)$/.test(bare))) {
    a.power = /on$/.test(bare);
    if (a.power) { await vrGotoBand(curBand()); }
    else { hostEvent('mediaPlay', 'pause'); forceState('Media.AMFM'); }
    return { spoken: '', ok: true }; // no APDB radio power confirmation
  }
  if (/^(fm|am) (autostore|autoset)$/.test(bare)) {
    const band = bare.startsWith('fm') ? 3 : 5;
    await vrGotoBand(band); a.power = true;
    return { spoken: '', ok: true };
  }
  if ((m = bare.match(/^(fm|am) (?:autostore|autoset) preset (.+)$/))) {
    const n = vrParseNum(m[2]);
    if (n != null) return vrRadioPreset(m[1] === 'fm' ? 3 : 5, n);
  }
  if ((m = bare.match(/^fm ([12]) preset (.+)$/))) {
    const n = vrParseNum(m[2]); if (n != null) return vrRadioPreset(Number(m[1]), n);
  }
  if ((m = bare.match(/^fm preset (.+)$/))) {
    const n = vrParseNum(m[1]); if (n != null) return vrRadioPreset(a.lastFm, n);
  }
  if ((m = bare.match(/^am1? preset (.+)$/))) {
    const n = vrParseNum(m[1]); if (n != null) return vrRadioPreset(4, n);
  }
  if ((m = bare.match(/^preset (.+)$/)) && (voiceLevel === 'radio' || a.source === 'Radio')) {
    const n = vrParseNum(m[1]); if (n != null) return vrRadioPreset(curBand(), n);
  }
  if (/^fm ([12])$/.test(bare)) {
    const band = Number(bare.slice(3));
    await vrGotoBand(band); a.power = true;
    return { spoken: '', ok: true };
  }
  if (/^am1$/.test(bare)) {
    await vrGotoBand(4); a.power = true;
    return { spoken: '', ok: true };
  }
  if ((m = bare.match(/^(?:tune(?: to)? )?(fm|am) (.+)$/))) {
    const n = vrParseNum(m[2]);
    if (n != null) {
      if (m[1] === 'fm' && n >= 87.9 && n <= 107.9)
        return vrTuneFreq(a.source === 'Radio' && a.band <= 3 ? a.band : a.lastFm, Math.round(n * 10) / 10);
      if (m[1] === 'am' && n >= 530 && n <= 1710)
        return vrTuneFreq(a.source === 'Radio' && (a.band === 4 || a.band === 5) ? a.band : 4, Math.round(n / 10) * 10);
      return { spoken: "That's not a valid frequency.", ok: false }; // FS2200_Invalid_freq_0002
    }
  }
  if ((m = bare.match(/^tune(?: to)? (.+)$/))) {
    const n = vrParseNum(m[1]);
    if (n != null && n >= 87.9 && n <= 107.9) return vrTuneFreq(a.lastFm, Math.round(n * 10) / 10);
    if (n != null && n >= 530 && n <= 1710) return vrTuneFreq(4, Math.round(n / 10) * 10);
    if (n != null) return { spoken: "That's not a valid frequency.", ok: false }; // FS2200_Invalid_freq_0002
  }
  if (/^tune$/.test(bare)) {
    voiceState.pending = { kind: 'tune' };
    vrDialogue('FS2210_RadioTuneToFreq');
    forceState('Media.AMFM');
    return { spoken: 'What frequency or preset would you like?', ok: true, keep: true }; // FS2210_RadoTuneToFreq_ini1
  }
  if (/^(fm|am)$/.test(bare)) {
    const band = bare === 'fm' ? a.lastFm : a.lastAm;
    await vrGotoBand(band); a.power = true;
    return { spoken: '', ok: true };
  }
  // bare frequency in radio level (FS2200: "Say a frequency or preset")
  if (voiceLevel === 'radio') {
    const n = vrParseNum(bare);
    if (n != null && n >= 87.9 && n <= 107.9) return vrTuneFreq(a.lastFm, Math.round(n * 10) / 10);
    if (n != null && n >= 530 && n <= 1710) return vrTuneFreq(4, Math.round(n / 10) * 10);
  }
  return null;
}
async function vrTuneSirius(chan, byName) {
  const a = voiceState.audio, s = voiceState.sirius;
  const entry = VR_SIRIUS.find(c => c[0] === chan);
  if (!entry) return { spoken: 'Sorry, that channel could not be found.', ok: false }; // FS2400_Invalid_Channel_msg_0001
  await vrGotoBand(a.source === 'Sirius' ? a.band : a.lastSat);
  const presets = VR_SAT_PRESETS[a.band] || [];
  const pi = presets.indexOf(chan);
  if (s.chan !== chan && pi >= 0) await vrTapPreset(pi + 1);
  else if (s.chan !== chan) await vrDirectTune(String(chan));
  s.chan = chan; s.name = entry[1]; s.preset = pi >= 0 ? pi + 1 : 0;
  a.bandMem[a.band] = { chan, preset: s.preset };
  a.power = true;
  // by name: FS2400_Sirius_Tuning_To_{chan_name}; by number:
  // FS2400_Sirius_Tuning_To_Chan_{0-223} "tuning to channel" + number
  return { spoken: byName ? 'Tuning to ' + entry[1] + '.'
                           : 'Tuning to channel ' + chan + '.', ok: true };
}
async function vrDoSirius(bare) {
  const a = voiceState.audio, s = voiceState.sirius; let m;
  if (/^(show )?(all )?(sirius )?channels$/.test(bare) || /^sirius channel guide$/.test(bare)) {
    await vrGotoBand(a.lastSat);
    forceState('Media.SIRIUSChannelGuide');
    return { spoken: 'Sirius channel guide.', ok: true };
  }
  if ((m = bare.match(/^sat ([123])(?: preset (.+))?$/))) {
    const band = 8 + Number(m[1]);
    if (m[2] != null) {
      const n = vrParseNum(m[2]);
      if (n != null && n >= 1 && n <= 6) {
        await vrGotoBand(band); await vrTapPreset(n);
        const chan = (VR_SAT_PRESETS[band] || [])[n - 1];
        if (chan) { s.chan = chan; s.name = (VR_SIRIUS.find(c => c[0] === chan) || [])[1] || ''; s.preset = n;
          a.bandMem[band] = { chan, preset: n }; }
        // FS2400_Sirius_Tuning_To_SAT{1-3}_preset_{1-10}
        return { spoken: 'Tuning to sat ' + ['one','two','three'][band - 9] +
          ' preset ' + n + '.', ok: true };
      }
      return { spoken: "Sorry, that preset number isn't available on your radio.", ok: false };
    }
    await vrGotoBand(band); a.power = true;
    return { spoken: '', ok: true };
  }
  if ((m = bare.match(/^(?:sirius(?:xm)? )?preset (.+)$/)) &&
      (voiceLevel === 'sirius' || a.source === 'Sirius' || bare.startsWith('sirius'))) {
    const n = vrParseNum(m[1]);
    if (n != null) {
      if (n < 1 || n > 6) return { spoken: "Sorry, that preset number isn't available on your radio.", ok: false };
      await vrGotoBand(a.source === 'Sirius' ? a.band : a.lastSat);
      await vrTapPreset(n);
      const chan = (VR_SAT_PRESETS[a.band] || [])[n - 1];
      if (chan) { s.chan = chan; s.name = (VR_SIRIUS.find(c => c[0] === chan) || [])[1] || ''; s.preset = n;
        a.bandMem[a.band] = { chan, preset: n }; }
      a.power = true;
      // FS2400_Sirius_Tuning_To_SAT{1-3}_preset_{1-10}
      return { spoken: 'Tuning to sat ' + ['one','two','three'][a.band - 9] +
        ' preset ' + n + '.', ok: true };
    }
  }
  if ((m = bare.match(/^(?:sirius(?:xm)?|channel) (.+)$/))) {
    const q = m[1].trim();
    const n = vrParseNum(q);
    if (n != null && Number.isInteger(n)) return vrTuneSirius(n);
    const hit = VR_SIRIUS.find(c => c[1].toLowerCase() === q) ||
      VR_SIRIUS.find(c => c[1].toLowerCase().includes(q));
    if (hit) return vrTuneSirius(hit[0], true);
    if (bare.startsWith('sirius') || bare.startsWith('channel'))
      return { spoken: 'Sorry, that channel could not be found.', ok: false };
  }
  if (voiceLevel === 'sirius') {           // bare channel name/number at Sirius level
    const n = vrParseNum(bare);
    if (n != null && Number.isInteger(n)) return vrTuneSirius(n);
    const hit = VR_SIRIUS.find(c => c[1].toLowerCase() === bare) ||
      VR_SIRIUS.find(c => c[1].toLowerCase().includes(bare));
    if (hit) return vrTuneSirius(hit[0], true);
  }
  return null;
}
/* ---- Phone (23) ---- */
function vrContactScores(q) {
  // Fuzzy name match for ASR garbles ("tong tong sahoor", "jon
  // pork"): token scoring with phonetic fold + Levenshtein, same
  // approach as library search. Strong unique hit -> [hit] (call
  // it); several close hits -> ranked list (candidate picker).
  const norm = x => String(x || '').toLowerCase().replace(/['’]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const fold = w => w.replace(/ph/g, 'f').replace(/ck/g, 'k')
    .replace(/(.)\1+/g, '$1').replace(/e$/, '');
  const lev = (a, b) => { const m = a.length, n = b.length;
    if (!m || !n) return Math.max(m, n);
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const cur = [i];
      for (let j = 1; j <= n; j++)
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur; }
    return prev[n]; };
  const near = (a, b) => { a = fold(a); b = fold(b);
    if (a === b) return true;
    if (Math.min(a.length, b.length) < 3) return false;
    return 1 - lev(a, b) / Math.max(a.length, b.length) >= 0.66; };
  const nq = norm(q), qt = nq.split(' ').filter(Boolean);
  if (!qt.length) return [];
  const scored = VR_CONTACTS.map(c => {
    const nn = norm(c[0]), nt = nn.split(' ');
    let sc = 0;
    if (nn === nq) sc = 100;
    else if (nn.startsWith(nq) || nq.startsWith(nn)) sc = 85;
    else {
      let matched = 0;
      for (const w of qt)
        if (nt.some(t => t === w || near(t, w))) matched++;
      // every spoken token accounted for, most of the name covered
      sc = Math.round(70 * matched / qt.length * (0.5 + 0.5 * matched / nt.length));
      if (matched === qt.length && qt.length >= 2) sc = Math.max(sc, 75);
    }
    return [c, sc];
  }).sort((a, b) => b[1] - a[1]);
  return scored;
}
function vrFindContacts(q) {
  const scored = vrContactScores(q).filter(([, sc]) => sc >= 45);
  if (!scored.length) return [];
  const [top, second] = scored;
  if (top[1] >= 75 && (!second || top[1] - second[1] >= 15))
    return [top[0]];
  return scored.slice(0, 4).map(([c]) => c);
}
/* Call ANY name, even made up / not in phonebook : create a
   transient contact (555-01xx) so the call screen shows the name,
   confirm before dialing. If the heard name is unsure (a close
   phonebook name exists, or repeated-word variant differs), offer
   the native line picker with the variants first. */
function vrTitleName(q) {
  return String(q || '').trim().replace(/\s+/g, ' ')
    .replace(/\b[a-z]/g, c => c.toUpperCase());
}
function vrTransientContact(name) {
  const existing = VR_CONTACTS.find(c => c[0].toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  let h = 0; for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 60;
  let num = '55501' + String(30 + h).padStart(2, '0');
  while (VR_CONTACTS.some(c => Object.values(c[1]).includes(num)))
    num = '55501' + String(30 + ((Number(num.slice(5)) - 29) % 60)).padStart(2, '0');
  const entry = [name, { cell: num }];
  VR_CONTACTS.push(entry);
  CONTACTS[name.toLowerCase()] = num;
  hostEvent('phone', 'addcontact', name + '|' + num);
  return entry;
}
function vrCallUnknown(q, loc) {
  const name = vrTitleName(q);
  if (!name) return { spoken: 'What name?', ok: false, keep: true }; // FS6200_CallName_ini1
  const collapsed = vrTitleName(name.split(' ')
    .filter((w, i, a) => i === 0 || w.toLowerCase() !== a[i - 1].toLowerCase()).join(' '));
  const weak = vrContactScores(q).filter(([, sc]) => sc >= 25 && sc < 75).slice(0, 2);
  const variants = [{ label: name, run: () => {
    const e = vrTransientContact(name); return vrCallContact(e[0], e[1], loc); } }];
  if (collapsed && collapsed !== name)
    variants.push({ label: collapsed, run: () => {
      const e = vrTransientContact(collapsed); return vrCallContact(e[0], e[1], loc); } });
  for (const [c] of weak)
    if (c[0].toLowerCase() !== name.toLowerCase())
      variants.push({ label: c[0], run: () => vrCallContact(c[0], c[1], loc) });
  if (variants.length > 1 && voiceState.settings.phoneCand) {
    vrDialogue('FS6220_NameSelection');
    forceState('Phone');
    return vrCandidateList(variants.slice(0, 4),
      'Multiple possible matches were found. Please choose a line number, like line one.',
      'FS6220_NameSelection');
  }
  const e = vrTransientContact(name);
  return vrCallContact(e[0], e[1], loc);
}
function vrCallContact(name, locs, loc) {
  const places = Object.keys(locs);
  if (loc && locs[loc]) {
    return vrMaybeConfirm('I think you said call ' + name + ', is that right?',
      () => vrPlaceCall(name, locs[loc]), 'Calling ' + name + '.');
  }
  if (loc && !locs[loc])
    // FS6210_Call_{fullname}_{location}_Disambig ini2_0001 "no" +
    // location + ini2_0002 "number was found for" + name
    return { spoken: 'No ' + loc + ' number was found for ' + name + '.', ok: false };
  if (places.length === 1) {
    const only = places[0];
    return vrMaybeConfirm('I think you said call ' + name + ', is that right?',
      () => vrPlaceCall(name, locs[only]), 'Calling ' + name + '.');
  }
  // Multiple locations: FS6210 location selection (candidate list).
  if (!voiceState.settings.phoneCand) {
    const def = locs.cell ? 'cell' : places[0];
    return vrMaybeConfirm('I think you said call ' + name + ', is that right?',
      () => vrPlaceCall(name, locs[def]), 'Calling ' + name + '.');
  }
  voiceState.pending = { kind: 'location', name, locs };
  vrDialogue('FS6210_LocationSel');
  forceState('Phone');
  // FS6210_LocationSel WCIS instruction "Call <fullname>
  // <location_list>?"; ini1 fragment "call" + name + locations
  return { spoken: 'Call ' + name + ' ' + places.join(', ') + '?',
    ok: true, keep: true };
}
function vrCallByName(q, loc) {
  const hits = vrFindContacts(q);
  if (!hits.length) return vrCallUnknown(q, loc);
  if (hits.length === 1) return vrCallContact(hits[0][0], hits[0][1], loc);
  if (!voiceState.settings.phoneCand) return vrCallContact(hits[0][0], hits[0][1], loc);
  vrDialogue('FS6220_NameSelection');
  forceState('Phone');
  const items = hits.map(([n, locs]) => ({
    label: n, run: () => vrCallContact(n, locs, loc) }));
  // Heard name itself as a new contact, in case none of the
  // phonebook matches is who the user meant.
  const heard = vrTitleName(q);
  if (!hits.some(([n]) => n.toLowerCase() === heard.toLowerCase()))
    items.push({ label: heard, run: () => {
      const e = vrTransientContact(heard); return vrCallContact(e[0], e[1], loc); } });
  return vrCandidateList(items.slice(0, 4),
    'Say a line number, or say none of those.', 'FS6220_NameSelection');
}
function vrListenMessage(n) {
  const msg = VR_MESSAGES[n - 1];
  forceState('Phone.TextMessaging');
  if (!msg) return { spoken: '', ok: false };
  voiceState.phone.lastMsg = n;
  if (n <= voiceState.phone.unread) voiceState.phone.unread = Math.max(0, voiceState.phone.unread - 1);
  return { spoken: 'Message ' + n + '. ' + msg.body, ok: true }; // FS6400_Message_{msg_num} fragment + body
}
function vrReplyPage(page) {  // 4/page over the 15 preset messages
  const pages = Math.ceil(VR_REPLIES.length / 4);
  const pg = Math.max(1, Math.min(pages, page));
  const start = (pg - 1) * 4;
  return { page: pg, lines: VR_REPLIES.slice(start, start + 4)
    .map((r, i) => 'Line ' + (start + i + 1) + '. ' + r).join(' ') };
}
function vrReplyFlow() {
  voiceState.pending = { kind: 'reply', page: 1 };
  vrDialogue('FS6480_MsgReply');
  forceState('Phone.TextMessaging');
  // FS6480_MsgReply_ini1 + dynamic reading of the on-screen preset
  // list (Resource.Phone.Console.335-349), as with candidate lists
  return { spoken: 'Say the line number of the message you want to send. ' +
    vrReplyPage(1).lines, ok: true, keep: true };
}
function vrForwardTo(name, number) {
  const msg = VR_MESSAGES[voiceState.phone.lastMsg - 1] || VR_MESSAGES[0];
  return vrMaybeConfirm('Do you want to forward the message to ' + name + '?', () => {
    voiceState.phone.forwardedTo = name + ' ' + number;
    forceState('Phone.TextMessaging');
  }, 'Message forwarded.'); // FS6470_Message_Fowarded
}
function vrDoPhone(bare) {
  const p = voiceState.phone; let m;
  if (/^call voicemail$/.test(bare) || /^voicemail$/.test(bare))
    return vrMaybeConfirm('I think you said call voicemail, is that right?',
      () => vrPlaceCall('Voicemail', '5550100'), 'Calling voicemail.');
  if ((m = bare.match(/^call (.+?)(?: (?:at|on) (home|cell|work|other))?$/))) {
    const q = m[1].trim(), loc = m[2] || null;
    const digits = vrDigits(q);
    if (digits && digits.length >= 3 && /^[\d\s-]+$/.test(q))
      return vrMaybeConfirm('I think you said dial ' + digits.split('').join(' ') + ', is that right?',
        () => vrPlaceCall(digits, digits), 'Dialing ' + digits.split('').join(' ') + '.');
    return vrCallByName(q, loc);
  }
  if ((m = bare.match(/^dial (.+)$/))) {
    const digits = vrDigits(m[1]);
    if (digits && digits.length >= 3)
      return vrMaybeConfirm('I think you said dial ' + digits.split('').join(' ') + ', is that right?',
        () => vrPlaceCall(digits, digits), 'Dialing ' + digits.split('').join(' ') + '.');
    return { spoken: 'Start saying a phone number.', ok: false }; // FS6100_DialNumber_ini1
  }
  if (/^(do not disturb|dnd) (on|off)$/.test(bare)) {
    p.dnd = /on$/.test(bare);
    hostEvent('dmSet', 'PhoneSettings.DoNotDisturb', 'n:' + (p.dnd ? 1 : 0));
    hostEvent('phone', 'dnd', p.dnd ? '1' : '0');
    savePersist({ phone: { ...(persist.phone || {}), dnd: p.dnd } });
    forceState('Phone');
    return { spoken: p.dnd ? 'Do not disturb, on.' : 'Do not disturb, off.', ok: true };
  }
  if (/^hold call( on)?$/.test(bare) || /^hold$/.test(bare)) {
    if (!p.inCall) return { spoken: '', ok: false };
    p.hold = true; forceState('Phone');
    return { spoken: 'Hold call, on.', ok: true };
  }
  if (/^hold call off$/.test(bare) || /^unhold( call)?$/.test(bare)) {
    if (!p.inCall) return { spoken: '', ok: false };
    p.hold = false; forceState('Phone');
    return { spoken: 'Hold call off.', ok: true };
  }
  // Absolute desired state to AS (phone/mute '1'|'0', phone/privacy
  // '1'|'0'), never a bare toggle: a toggle desyncs whenever the
  // touchscreen/cluster changed it first. Gate failures log so a
  // dead command is diagnosable (inCall mirror false).
  if (/^mute call$/.test(bare) || /^mute$/.test(bare)) {
    if (!p.inCall) { log('voice mute ignored: not in call (inCall=false)'); return { spoken: '', ok: false }; }
    p.muted = true; if (state.call) state.call.muted = true;
    hostEvent('phone', 'mute', '1'); forceState('Phone');
    return { spoken: 'Mute call, on.', ok: true };
  }
  if (/^un-?mute call$/.test(bare) || /^un-?mute$/.test(bare)) {
    if (!p.inCall) { log('voice unmute ignored: not in call (inCall=false)'); return { spoken: '', ok: false }; }
    p.muted = false; if (state.call) state.call.muted = false;
    hostEvent('phone', 'mute', '0'); forceState('Phone');
    return { spoken: 'Unmutting.', ok: true }; // APDB spelling
  }
  if (/^privacy( mode)?( on)?$/.test(bare)) {
    if (!p.inCall) { log('voice privacy ignored: not in call (inCall=false)'); return { spoken: '', ok: false }; }
    p.privacy = true; p.handsFree = false;
    if (state.call) state.call.privacy = true;
    hostEvent('phone', 'privacy', '1'); forceState('Phone');
    return { spoken: 'Privacy, on.', ok: true };
  }
  if (/^go to hands ?free$/.test(bare) || /^hands ?free$/.test(bare)) {
    if (!p.inCall) { log('voice hands-free ignored: not in call (inCall=false)'); return { spoken: '', ok: false }; }
    p.privacy = false; p.handsFree = true;
    if (state.call) state.call.privacy = false;
    hostEvent('phone', 'privacy', '0'); forceState('Phone');
    return { spoken: 'Hands free, on.', ok: true };
  }
  if (/^join calls$/.test(bare)) {
    if (!p.inCall) return { spoken: 'Sorry, you can only join calls when there are two calls active.', ok: false }; // FS6000_Command_Not_Active
    if (p.joined) return { spoken: '', ok: false };
    p.joined = true; p.hold = false; forceState('Phone');
    return { spoken: 'Joining calls.', ok: true };
  }
  if (/^(add (a )?phone|pair (a )?phone|connect (a )?phone)$/.test(bare)) {
    forceState('Phone.BluetoothSetup');
    return { spoken: 'To continue this operation, use the screen.', ok: true };
  }
  if (/^text messages$/.test(bare) || /^messages$/.test(bare)) return { level: 'messages' };
  if ((m = bare.match(/^listen to (?:text )?message(?: (.+))?$/))) {
    const n = m[1] ? vrParseNum(m[1]) : 1;
    if (n != null) return vrListenMessage(n);
  }
  if (/^reply to (?:text )?message$/.test(bare) || /^reply$/.test(bare)) return vrReplyFlow();
  if (/^forward (?:text )?message$/.test(bare) || /^forward$/.test(bare)) {
    voiceState.pending = { kind: 'forwardwho' };
    vrDialogue('FS6410_MsgForward');
    forceState('Phone.TextMessaging');
    return { spoken: 'Do you want to forward to a name or to a number?', ok: true, keep: true };
  }
  if (/^(hang ?up|end call)$/.test(bare)) {
    if (!p.inCall) return { spoken: '', ok: false };
    p.inCall = false; p.hold = p.muted = p.privacy = p.joined = false;
    hostEvent('phone', 'hangup'); callEndedFx('voice hangup'); forceState('Phone');
    return { spoken: 'Call ended.', ok: true };
  }
  return null;
}
/* ---- Media (11) / Audio devices / Browse (4) ---- */
/* APDB 99021_0001 "now playing" + title/artist, via tts() (Samantha
   Compact SAPI on the Dell). Shared by the voice command and the
   album-art tap: AS hook needed in bootstrap — album-art tap in the
   Media SWF should call syncHost('whatsPlaying') (handled in the
   AS->JS bridge below); until then __sync2.whatsPlaying() is the
   JS-side entry point. */
function whatsPlayingText() {  // 99021_0001 + title + 99021_0002 + artist
  const a = voiceState.audio;
  // What's Playing is a media dialogue (WCIS FS5000); no sourced
  // radio/Sirius variant, so those stay silent rather than inventing
  // a station frame.
  if (a.source === 'Radio' || a.source === 'Sirius') return '';
  // Bluetooth Audio: real AMS title/artist from the iPhone
  // (bt/bt.js). No AMS metadata yet -> nothing-playing line, never
  // the USB library track. Line In has no metadata source.
  if (a.source === 'BT')
    return state.bt.title
      ? 'Now playing ' + state.bt.title +
        (state.bt.artist ? ' by the artist ' + state.bt.artist : '') + '.'
      : "There's nothing playing at the moment."; // FS1000_No_Media_Playing
  if (a.source === 'LineIn')
    return "There's nothing playing at the moment."; // FS1000_No_Media_Playing
  if (a.source === 'CD') {
    if (!state.cd.present) return 'No disc found.'; // FS2000_No_Disc_Found_0002
    const ct = state.cd.tracks.find(x => x.n === state.cd.current);
    const artist = ct && (ct.artist || state.cd.artist);
    return ct ? 'Now playing ' + ct.title + (artist ? ' by the artist ' + artist : '') + '.'
              : "There's nothing playing at the moment."; // FS1000_No_Media_Playing
  }
  const t = state.tracks[state.currentTrack];
  return t ? 'Now playing ' + t.title + ' by the artist ' + t.artist + '.'
           : "There's nothing playing at the moment."; // FS1000_No_Media_Playing
}
async function whatsPlaying() {
  if (remoteAudio('whatsPlaying', [])) return;
  const text = whatsPlayingText();
  if (!text) return text;                      // silence, no invented line
  voiceState.lastSpoken = text; voiceState.spokenLog.push(text);
  voiceLog('🗣 ' + text);
  if (!voiceState.fast) await tts(text);
  return text;
}
function vrWhatsPlaying() {
  return { spoken: whatsPlayingText(), ok: true };
}
function vrPlayQueue(indices, label) {
  // Library playback is USB: AS switches BT->USB in
  // mediaPlayQueue; mirror it now so cluster never shows the
  // USB song under Bluetooth Audio.
  if (voiceState.audio.source === 'BT') voiceState.audio.source = 'USB';
  forceState('Media.MediaPlayer');
  hostEvent('mediaPlay', 'queue', indices.join(','));
  voiceState.audio.power = true;
  const t = state.tracks[indices[0]];
  return { spoken: label || ('Playing song ' + t.title + '.'), ok: true }; // FS5000_Playing_Song fragment
}
function vrPlayTrackAt(i, label) {
  if (voiceState.audio.source === 'BT') voiceState.audio.source = 'USB';
  forceState('Media.MediaPlayer');
  hostEvent('mediaPlay', 'track', String(i));
  voiceState.audio.power = true;
  const t = state.tracks[i];
  return { spoken: label || ('Playing song ' + t.title + '.'), ok: true }; // FS5000_Playing_Song fragment
}
async function vrPlayQuery(q, kind) {
  if (!state.tracks.length) {
    // Library may exist server-side but not be indexed in this window
    // yet (folder picked in debug / relaunch race): try loading it
    // before giving up, and never fall through to the generic list.
    try { await loadServerLibrary(); } catch (e) { log('voice library load err ' + e); }
  }
  if (!state.tracks.length) {
    log('voice play: no library loaded (host limitation, not spoken)');
    // FS5000_Sorry_No_Songs: the real device-empty line, no debug leak
    return { spoken: 'Sorry, no songs were found on this device.', ok: false, keep: true };
  }
  const field = kind === 'artist' ? 'artist' : kind === 'album' ? 'album'
    : kind === 'genre' ? 'genre' : null;
  const norm = x => String(x || '').toLowerCase()
    .replace(/\b(feat|ft|featuring)\b.*$/, '')        // drop feat. tail
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')          // drop (Remix)/(Explicit) etc
    .replace(/['’]/g, '')                              // dont == don't
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const nq = norm(q), qt = nq.split(' ').filter(Boolean);
  const squash = x => norm(x).replace(/ /g, '');
  const score = t => {
    // Search tags AND filename/folder: ID3 title often differs from
    // the filename the user knows the song by.
    const hay = norm(field ? t[field]
      : t.title + ' ' + t.artist + ' ' + t.album + ' ' + (t.file || '') + ' ' + (t.folder || ''));
    const title = norm(field ? t[field] : t.title);
    if (title === nq || hay === nq) return 100;
    if (squash(title) === squash(nq)) return 95;
    if (title.startsWith(nq) || hay.startsWith(nq)) return 80;
    if (hay.includes(nq) || squash(hay).includes(squash(nq))) return 60;
    const ht = hay.split(' ');
    let matched = 0;
    // Fuzzy post-correction vs library names: whisper garbles names
    // (tailor swift, pound down); full Levenshtein similarity +
    // phonetic fold (ph->f, ck->k, double letters, silent e) rescues
    // tokens the old edit-distance-1 check missed.
    const fold = s => s.replace(/ph/g, 'f').replace(/ck/g, 'k')
      .replace(/(.)\1+/g, '$1').replace(/e$/, '');
    const lev = (a, b) => { const m = a.length, n = b.length;
      if (!m || !n) return Math.max(m, n);
      let prev = Array.from({ length: n + 1 }, (_, j) => j);
      for (let i = 1; i <= m; i++) { const cur = [i];
        for (let j = 1; j <= n; j++)
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
            prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur; }
      return prev[n]; };
    const near = (a, b) => { a = fold(a); b = fold(b);
      if (a === b) return true;
      if (Math.min(a.length, b.length) < 3) return false;
      const sim = 1 - lev(a, b) / Math.max(a.length, b.length);
      return sim >= 0.72; };
    for (const w of qt)
      if (ht.some(h => h === w || (w.length >= 4 && h.length >= 3 && (h.startsWith(w) || w.startsWith(h))) || near(h, w))) matched++;
    if (qt.length && matched === qt.length) return 45;
    return qt.length ? Math.round(40 * matched / qt.length) : 0;
  };
  let hits = state.tracks.map((t, i) => [t, i, score(t)])
    .filter(([, , sc]) => sc >= 13).sort((a, b) => b[2] - a[2]);
  // dedupe same title+artist (duplicate files in library)
  const seen = new Set();
  hits = hits.filter(([t]) => { const k = norm(t.title) + '|' + norm(t.artist);
    if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12);
  log('voice play query "' + q + '" kind=' + (kind || 'any') + ' tracks=' +
      state.tracks.length + ' hits=' + hits.map(([t, , sc]) => t.title + ':' + sc).join(', '));
  if (!hits.length)
    return { spoken: 'I had trouble finding the right pair of song title and artist name.',
             ok: false, keep: true }; // FS5000_MediaMenu_ini8_0001
  if (field) {
    // Play artist/album/genre = play that whole group, NOT a candidate
    // list of every track in it (the Taylor Swift bug: every track
    // scored 80, none 'exact', so it listed tracks and played nothing).
    // Group ALL library tracks by the field value; score the value.
    const groups = new Map();
    state.tracks.forEach((t, i) => {
      const v = t[field] || 'Unknown', k = norm(v);
      if (!groups.has(k)) groups.set(k, { value: v, indices: [], score: score(t) });
      groups.get(k).indices.push(i);
    });
    const gs = [...groups.values()].filter(g => g.score >= 45)
      .sort((a, b) => b.score - a.score || a.value.localeCompare(b.value));
    log('voice play ' + field + ' groups: ' + gs.map(g => g.value + ':' + g.score + '(' + g.indices.length + ')').join(', '));
    if (!gs.length)
      return { spoken: field === 'album' ? 'I had trouble finding the right pair of album and artist name.' : 'I had trouble finding the right pair of song title and artist name.', ok: false, keep: true }; // FS5000 ini7/ini8
    const playGroup = g => {
      const t0 = state.tracks[g.indices[0]];
      const label = field === 'artist' ? 'Playing artist ' + g.value + '.'
        : field === 'album' ? 'Playing album ' + g.value + '.'
        : 'Playing genre ' + g.value + '.'; // FS5000_Playing_* fragments
      return vrPlayQueue(g.indices, label);
    };
    if (gs[0].score >= 95 || gs.length === 1) return playGroup(gs[0]);
    if (voiceState.settings.mediaCand) {
      forceState('Media.MediaPlayer');
      return vrCandidateList(gs.slice(0, 12).map(g => ({
        label: g.value, run: () => playGroup(g) })),
        'Say a line number, play all or none of those.', 'FS5030_Disam_Choice_Name');
    }
    return playGroup(gs[0]);
  }
  const exact = hits.filter(([, , sc]) => sc >= 95);
  if (exact.length === 1) return vrPlayTrackAt(exact[0][1]);
  if (hits.length > 1 && voiceState.settings.mediaCand) {
    forceState('Media.MediaPlayer');
    return vrCandidateList(hits.map(([t, i]) => ({
      label: t.title + ' by ' + t.artist, run: () => vrPlayTrackAt(i) })),
      'Say a line number, play all or none of those.', 'FS5030_Disam_Choice_Name');
  }
  return vrPlayTrackAt(hits[0][1]);
}
async function vrSelectSource(src, spoken) {
  const a = voiceState.audio;
  if (src === 'AV') {                 // no AV device plugged in: correct refusal
    a.source = 'AV'; forceState('Media.AVLineIn');
    return { spoken: 'Sorry, that command is not available for the selected device.', ok: false }; // FS5000_Command_Not_Available_0001
  }
  if (src === 'LineIn') {
    await vrGotoSource('LineIn');
    return { spoken: 'Line in.', ok: true };
  }
  await vrGotoSource(src);            // USB | SD | BT | CD
  a.power = true;
  if (src === 'SD') sendLibrary('SD Card');
  if (src === 'USB') sendLibrary('USB');
  return { spoken, ok: true };
}
function vrBrowseList(kind) {
  voiceState.browse.kind = kind;
  if (voiceState.audio.source === 'BT' || voiceState.browse.device === 'BT')
    return { spoken: 'Sorry, no songs were found on this device.', ok: false }; // FS5000_Sorry_No_Songs; no BT library, never list USB as BT
  if (!state.tracks.length) {
    log('voice: no library loaded (host limitation, not spoken)');
    // FS5000_Sorry_No_{Songs,Artists,Albums,Genres}
    const sorry = { songs: 'Sorry, no songs were found on this device.',
      artists: 'Sorry, no artists were found on this device.',
      albums: 'Sorry, no albums were found on this device.',
      genres: 'Sorry, no genres were found on this device.' }[kind] ||
      'Sorry, no songs were found on this device.';
    return { spoken: sorry, ok: false };
  }
  forceState('Media.Browse');
  if (kind === 'songs') {
    return vrCandidateList(state.tracks.slice(0, 50).map((t, i) => ({
      label: t.title + ' by ' + t.artist, run: () => vrPlayTrackAt(i) })),
      'Say a line number, play all or none of those.', 'FS5030_Disam_Choice_Name');
  }
  const field = kind === 'artists' ? 'artist' : kind === 'albums' ? 'album' : 'genre';
  const values = [...new Set(state.tracks.map(t => t[field] || 'Unknown'))];
  return vrCandidateList(values.map(v => ({
    label: v, run: () => vrPlayQuery(v.toLowerCase(), field) })),
    'Say a line number, play all or none of those.', 'FS5030_Disam_Choice_Name');
}
async function vrDoMedia(bare) {
  const a = voiceState.audio; let m;
  if (/^what'?s playing$/.test(bare) || /^now playing$/.test(bare)) return vrWhatsPlaying();
  if (/^(audio|entertainment) (on|off)$/.test(bare) ||
      (voiceLevel === 'audio' && /^(on|off)$/.test(bare))) {
    a.power = /on$/.test(bare);
    if (a.power) { forceState(vrMediaScreen()); hostEvent('mediaPlay', 'play'); }
    else hostEvent('mediaPlay', 'pause');
    return { spoken: '', ok: true };
  }
  if (/^(shuffle all( songs| tracks| music)?|shuffle everything|play shuffle all|shuffle play all)$/.test(bare)) {
    if (!state.tracks.length) {
      try { await loadServerLibrary(); } catch (e) {}
    }
    if (!state.tracks.length) {
      log('voice: no library loaded (host limitation, not spoken)');
      return { spoken: 'Sorry, no songs were found on this device.', ok: false }; // FS5000_Sorry_No_Songs
    }
    const idx = state.tracks.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    return vrPlayQueue(idx, 'Shuffle all, on.');
  }
  if (/^play all$/.test(bare)) {
    if (!state.tracks.length) {
      log('voice: no library loaded (host limitation, not spoken)');
      return { spoken: 'Sorry, no songs were found on this device.', ok: false }; // FS5000_Sorry_No_Songs
    }
    return vrPlayTrackAt(0, 'Playing all.'); // FS5030_Playing_All
  }
  if ((m = bare.match(/^play (usb|sd card|sd|bluetooth stereo|bluetooth audio|cd|radio|sirius|music)$/))) {
    const dev = m[1];
    if (dev === 'radio') { await vrGotoBand(a.lastFm); a.power = true;
      return { spoken: '', ok: true }; }
    if (dev === 'sirius') { await vrGotoBand(a.lastSat); a.power = true;
      return { spoken: '', ok: true }; }
    const src = dev === 'cd' ? 'CD' : dev.startsWith('sd') ? 'SD'
      : dev.startsWith('bluetooth') ? 'BT' : 'USB';
    const r = await vrSelectSource(src, '');
    // 'Play Bluetooth' selects the BT source; sending mediaPlay
    // play after it resumed the USB element under BT (AS also
    // guards AUXSetOperationMode on BT now).
    if (r.ok !== false && src !== 'BT') hostEvent('mediaPlay', 'play');
    return r;
  }
  if ((m = bare.match(/^play (song|track|title|artist|album|genre|playlist) (.+)$/)))
    return await vrPlayQuery(m[2].trim(), m[1]);
  if ((m = bare.match(/^play (.+)$/)) &&
      !/^(music|usb|radio|fm|am|sirius|cd|sd|bluetooth)/.test(m[1])) {
    // Defense in depth: generic play never library-searches a
    // category/global word (vrNorm already strips these).
    const catLevel = { climate: 'climate', 'climate control': 'climate',
      phone: 'phone', radio: 'radio', audio: 'audio',
      entertainment: 'audio', media: 'mediadev', sirius: 'sirius',
      browse: 'browsedev', 'main menu': 'main' }[m[1].trim()];
    if (catLevel) return { level: catLevel };
    return await vrPlayQuery(m[1].trim(), null);
  }
  if (/^(play|resume)$/.test(bare)) {
    a.power = true; forceState(vrMediaScreen()); hostEvent('mediaPlay', 'play');
    return { spoken: '', ok: true };
  }
  if (/^(pause|stop music)$/.test(bare)) {
    hostEvent('mediaPlay', 'pause');
    return { spoken: '', ok: true };
  }
  if (/^(next|next track|next song|skip)$/.test(bare)) {
    hostEvent('mediaPlay', 'next');
    if (a.source === 'CD') voiceState.cd.track = voiceState.cd.track % VR_CD_TRACKS.length + 1;
    return { spoken: '', ok: true };
  }
  if (/^(previous|previous track|previous song|last track|last song)$/.test(bare)) {
    hostEvent('mediaPlay', 'prev');
    if (a.source === 'CD')
      voiceState.cd.track = (voiceState.cd.track + VR_CD_TRACKS.length - 2) % VR_CD_TRACKS.length + 1;
    return { spoken: '', ok: true };
  }
  if ((m = bare.match(/^track (.+)$/)) && (voiceLevel === 'cd' || a.source === 'CD')) {
    const n = vrParseNum(m[1]);
    if (n != null && n >= 1 && n <= VR_CD_TRACKS.length) {
      await vrGotoSource('CD');
      let steps = n - voiceState.cd.track;
      while (steps > 0) { hostEvent('mediaPlay', 'next'); steps--; }
      while (steps < 0) { hostEvent('mediaPlay', 'prev'); steps++; }
      voiceState.cd.track = n;
      return { spoken: 'Playing track ' + n + '.', ok: true }; // FS2600_Playing_track fragment; no fake track title
    }
    return { spoken: "That's not a valid track number for this disk.", ok: false }; // FS2600_Invalid_track_number_0002
  }
  if (/^repeat (on|off)$/.test(bare)) {
    voiceState.cd.repeat = /on$/.test(bare);
    return { spoken: voiceState.cd.repeat ? 'Repeat on.' : 'Repeat, off.', ok: true }; // FS2600_CD_Repeat_On / Repeat_Off
  }
  if (/^shuffle( tracks)? (on|off)$/.test(bare)) {
    voiceState.cd.shuffle = /on$/.test(bare);
    return { spoken: voiceState.cd.shuffle ? 'Shuffle on.' : 'Shuffle off.', ok: true }; // FS2600_CD_Shuffle_On / CD_All_Shuffle_Off
  }
  return null;
}
async function vrDoBrowse(bare) {
  let m;
  if (/^browse$/.test(bare)) return { level: 'browsedev' };
  if ((m = bare.match(/^browse (.+)$/))) {
    const dev = m[1].trim();
    if (/^(usb|sd card|sd|bluetooth( stereo| audio)?|iphone)$/.test(dev)) {
      voiceState.browse.device = dev.startsWith('sd') ? 'SD'
        : dev === 'usb' ? 'USB' : 'BT';
      return { level: 'browse' };
    }
    if (/^(all )?(songs|artists|albums|genres|playlists)$/.test(dev))
      return vrBrowseList(dev.replace(/^all /, ''));
    if ((m = dev.match(/^(artist|album|genre|playlist) (.+)$/)))
      return await vrPlayQuery(m[2].trim(), m[1]);
    return { spoken: 'Try saying U S B, or S D card.', ok: false, keep: true }; // FS2010_Disam_Browse_nm1
  }
  if (voiceLevel === 'browse' || voiceLevel === 'browsedev') {
    if (/^(all )?(songs|artists|albums|genres|playlists)$/.test(bare))
      return vrBrowseList(bare.replace(/^all /, ''));
    if ((m = bare.match(/^(artist|album|genre|playlist) (.+)$/)))
      return await vrPlayQuery(m[2].trim(), m[1]);
    if (/^(genre|artist|album|playlist)$/.test(bare))
      return vrBrowseList(bare + 's');
  }
  return null;
}
/* ---- Volume (wheel/debug/voice share setVolume) ---- */
function vrDoVolume(bare) {
  let m;
  const level = () => Math.round(state.volume * 30);
  if (/^(volume up|louder|increase volume|turn (it )?up)$/.test(bare)) {
    setVolume(state.volume + 1 / 30);
    return { spoken: '', ok: true };
  }
  if (/^(volume down|quieter|decrease volume|turn (it )?down)$/.test(bare)) {
    setVolume(state.volume - 1 / 30);
    return { spoken: '', ok: true };
  }
  if ((m = bare.match(/^(?:set )?volume (?:to )?(.+)$/))) {
    const n = vrParseNum(m[1]);
    if (n != null && n >= 0 && n <= 30) { setVolume(n / 30);
      return { spoken: '', ok: true }; }
    if (n != null && n > 30 && n <= 100) { setVolume(n / 100);
      return { spoken: '', ok: true }; }
    return { spoken: '', ok: false };
  }
  if (/^mute$/.test(bare) && !voiceState.phone.inCall) {
    if (state.volume > 0) state._volBeforeMute = state.volume;
    setVolume(0);
    return { spoken: '', ok: true };
  }
  if (/^un-?mute$/.test(bare) && !voiceState.phone.inCall) {
    setVolume(state._volBeforeMute || 0.8);
    return { spoken: '', ok: true };
  }
  return null;
}
/* ---- Voice Settings (8) / Other Commands (6) ---- */
function vrDoSettings(bare) {
  const s = voiceState.settings; let m;
  const apply = spoken => {
    vrSaveSettings(); forceState('Menu.Settings.VoiceControl');
    return { spoken, ok: true };
  };
  if ((m = bare.match(/^confirmation prompts? (on|off)$/))) {
    s.confirmation = m[1] === 'on';
    return apply(s.confirmation ? 'Confirmation prompts on.'
      : 'Confirmation prompts off.'); // FS1000_Confirmation_Prompts_On/Off
  }
  if ((m = bare.match(/^interaction mode (advanced|novice|standard)$/))) {
    s.interaction = m[1] === 'advanced' ? 'advanced' : 'novice';
    return apply(s.interaction === 'advanced' ? 'Interaction mode advanced.'
      : 'Interaction mode novice.'); // FS1000_Interaction_Mode_Advanced/Novice
  }
  if ((m = bare.match(/^media candidate lists? (on|off)$/))) {
    s.mediaCand = m[1] === 'on';
    return apply(s.mediaCand ? 'Media candidate lists on.'
      : 'Media candidate lists off.'); // FS1000_Media_Candidate_Lists_On/Off
  }
  if ((m = bare.match(/^phone candidate lists? (on|off)$/))) {
    s.phoneCand = m[1] === 'on';
    return apply(s.phoneCand ? 'Phone candidate lists on.'
      : 'Phone candidate lists off.'); // FS1000_Phone_Candidate_Lists_On/Off
  }
  if (/^display settings$/.test(bare)) {
    forceState('Menu.Display');
    return { spoken: 'Display settings.', ok: true }; // FS1000_Display_Settings_0001
  }
  if (/^voice settings$/.test(bare)) return { level: 'voiceset' };
  return null;
}
/* ---- pending sub-dialogue answers ---- */
async function vrDoPending(bare) {
  const p = voiceState.pending; if (!p) return null;
  let m;
  if (/^(next page|next)$/.test(bare) && (p.kind === 'candidate' || p.kind === 'reply')) {
    if (p.kind === 'candidate') return vrCandidatePage(1);
    const r = vrReplyPage((p.page || 1) + 1);
    p.page = r.page; voiceState.page = r.page;
    return { spoken: r.lines, ok: true, keep: true };
  }
  if (/^(previous page|previous|back page)$/.test(bare) && (p.kind === 'candidate' || p.kind === 'reply')) {
    if (p.kind === 'candidate') return vrCandidatePage(-1);
    const r = vrReplyPage((p.page || 1) - 1);
    p.page = r.page; voiceState.page = r.page;
    return { spoken: r.lines, ok: true, keep: true };
  }
  if (p.kind === 'confirm') {
    if (/^(yes|yeah|yep|correct|right)$/.test(bare)) {
      voiceState.pending = null;
      const r = p.action();
      return r && r.spoken ? r : { spoken: p.doneSpoken || '', ok: true };
    }
    if (/^(no|nope|incorrect|wrong)$/.test(bare)) {
      voiceState.pending = null;
      return { spoken: '', ok: true };
    }
    return null;                        // fall through: new command replaces confirm
  }
  if (p.kind === 'candidate') {
    if (/^none of those$/.test(bare)) {
      // Real SYNC: negative beep, please try again, listen again
      // (session stays open for a fresh command, picker closes).
      voiceState.pending = null; vrCloseCandidatePopup();
      if (!voiceState.fast)
        await playSoundFile('Nuance/VCA/data/common/run/soundfiles/VR_Neg_Recog1_Fs_22050_.pcm').catch(() => {});
      voiceState.noMatchCount = 0;
      return { spoken: 'Please try again.', ok: false, keep: true };
    }
    if (/^play all$/.test(bare)) {
      voiceState.pending = null;
      return vrPlayTrackAt(0, 'Playing all.'); // FS5030_Playing_All
    }
    if ((m = bare.match(/^(?:line )?(.+)$/))) {
      const n = vrParseNum(m[1]);
      if (n != null && p.items[n - 1]) {
        voiceState.pending = null; vrCloseCandidatePopup();
        return p.items[n - 1].run();
      }
      if (n != null) return { spoken: 'Please say a line number.',
        ok: false, keep: true };
    }
    return null;
  }
  if (p.kind === 'location') {
    const locs = p.locs, places = Object.keys(locs);
    let loc = null;
    if (/^(home|cell|work|other)$/.test(bare)) loc = bare;
    else { const n = vrParseNum(bare.replace(/^line /, ''));
      if (n != null && places[n - 1]) loc = places[n - 1]; }
    if (loc) { voiceState.pending = null; return vrCallContact(p.name, locs, loc); }
    if (/^yes$/.test(bare)) { voiceState.pending = null;
      return vrCallContact(p.name, locs, locs.cell ? 'cell' : places[0]); }
    if (/^no$/.test(bare)) { voiceState.pending = null; return { spoken: '', ok: true }; }
    return null;
  }
  if (p.kind === 'dialdigits') {
    if (/^dial$/.test(bare) || /^send$/.test(bare)) {
      const digits = p.digits; voiceState.pending = null;
      if (digits.length < 3) return { spoken: 'Start saying a phone number.', ok: false };
      return vrMaybeConfirm('I think you said dial ' + digits.split('').join(' ') + ', is that right?',
        () => vrPlaceCall(digits, digits), 'Dialing ' + digits.split('').join(' ') + '.');
    }
    if (/^delete$/.test(bare)) {
      p.digits = p.digits.slice(0, -1);
      return { spoken: p.digits ? p.digits.split('').join(' ') +
        '. Say dial, delete, or continue speaking the digits.'
        : 'Start saying a phone number.', ok: true, keep: true }; // FS6110 ini1_0002
    }
    if (/^clear$/.test(bare)) {
      p.digits = '';
      return { spoken: 'Start saying a phone number.', ok: true, keep: true };
    }
    const d = vrDigits(bare);
    if (d) {
      p.digits += d;
      vrDialogue('FS6110_DialConfirm');
      // digits + FS6110_Dial_{number_block_1}_Confirm_ini1_0002
      return { spoken: p.digits.split('').join(' ') +
        '. Say dial, delete, or continue speaking the digits.',
        ok: true, keep: true };
    }
    return null;
  }
  if (p.kind === 'climatetemp') {
    if (/^(high|max|maximum|max temperature)$/.test(bare)) { voiceState.pending = null;
      return vrSetTemp(86, 'Setting temperature, to hi.'); } // FS3010_Setting_Temp_To_Max
    if (/^(low|min|minimum|min temperature)$/.test(bare)) { voiceState.pending = null;
      return vrSetTemp(59, 'Setting temperature, to lo.'); } // FS3010_Setting_Temp_To_Min
    const n = vrParseNum(bare);
    if (n != null && n >= 59 && n <= 86) { voiceState.pending = null; return vrSetTemp(n); }
    if (n != null) return { spoken: n + ' degrees is not a valid temperature. ' +
      'Please say a temperature between fifty-nine and eighty-six degrees fahrenheit.',
      ok: false, keep: true }; // FS3020_Invalid_TempFAH ini3_0002+0003
    return null;
  }
  if (p.kind === 'tune') {
    voiceState.pending = null;
    const n = vrParseNum(bare);
    let r = null;
    if (n != null && n >= 87.9 && n <= 107.9)
      r = await vrTuneFreq(voiceState.audio.lastFm, Math.round(n * 10) / 10);
    else if (n != null && n >= 530 && n <= 1710)
      r = await vrTuneFreq(4, Math.round(n / 10) * 10);
    else r = await vrDoRadio(bare) || await vrDoSirius(bare);
    if (r) return r;
    voiceState.pending = p;
    return { spoken: 'Please say a valid frequency, or a preset number.', ok: false, keep: true }; // FS2210_RadioTuneToFreq_ni3
  }
  if (p.kind === 'reply') {
    const n = vrParseNum(bare.replace(/^line /, ''));
    if (n != null && VR_REPLIES[n - 1]) {
      voiceState.pending = null;
      const text = VR_REPLIES[n - 1];
      const to = (VR_MESSAGES[voiceState.phone.lastMsg - 1] || {}).from || 'Emma Collins';
      vrDialogue('FS6490_MsgReplyConf');
      return vrMaybeConfirm('Do you want to send message ' + n + ' to ' + to + '?', () => {
        voiceState.phone.replySent = text + ' ' + smsSignature(state.brand) + ' -> ' + to;
        forceState('Phone.TextMessaging');
      }, 'Message sent.'); // FS6490_Message_Sent
    }
    if (n != null) return { spoken: 'Please say a line number.',
      ok: false, keep: true };
    return null;
  }
  if (p.kind === 'forwardwho') {
    if (/^name$/.test(bare)) {
      voiceState.pending = { kind: 'forwardname' };
      vrDialogue('FS6420_FwdName');
      return { spoken: 'Forward to what name?', ok: true, keep: true };
    }
    if (/^number$/.test(bare)) {
      voiceState.pending = { kind: 'forwardnumber', digits: '' };
      vrDialogue('FS6430_FwdNumber');
      return { spoken: 'Start saying a phone number.', ok: true, keep: true };
    }
    const hits = vrFindContacts(bare);
    if (hits.length === 1) { voiceState.pending = null;
      return vrForwardTo(hits[0][0], Object.values(hits[0][1])[0]); }
    return null;
  }
  if (p.kind === 'forwardname') {
    const m2 = bare.match(/^(.+?)(?: (?:at|on) (home|cell|work|other))?$/);
    const hits = vrFindContacts(m2[1].trim());
    if (hits.length === 1) {
      voiceState.pending = null;
      const locs = hits[0][1];
      const num = (m2[2] && locs[m2[2]]) || locs.cell || Object.values(locs)[0];
      return vrForwardTo(hits[0][0], num);
    }
    if (hits.length > 1 && voiceState.settings.phoneCand) {
      voiceState.pending = null;
      return vrCandidateList(hits.map(([n, locs]) => ({
        label: n, run: () => vrForwardTo(n, Object.values(locs)[0]) })),
        'Say a line number, or say none of those.', 'FS6450_FwdNameSelection');
    }
    // FS6420_FwdName_nm1
    return { spoken: 'Saying the complete name, as entered in your phone book works best.',
      ok: false, keep: true };
  }
  if (p.kind === 'forwardnumber') {
    if (/^(send|dial)$/.test(bare)) {
      const digits = p.digits; voiceState.pending = null;
      if (digits.length < 3) return { spoken: 'Start saying a phone number.', ok: false };
      return vrForwardTo(digits, digits);
    }
    if (/^delete$/.test(bare)) { p.digits = p.digits.slice(0, -1);
      return { spoken: p.digits ? p.digits.split('').join(' ') +
        '. Continue with the number, or say send, or delete.'
        : 'Start saying a phone number.', ok: true, keep: true }; } // FS6440_FwdNumberConfirm_ni1
    if (/^clear$/.test(bare)) { p.digits = '';
      return { spoken: 'Start saying a phone number.', ok: true, keep: true }; }
    const d = vrDigits(bare);
    if (d) { p.digits += d; vrDialogue('FS6440_FwdNumberConfirm');
      return { spoken: p.digits.split('').join(' ') +
        '. Continue with the number, or say send, or delete.', ok: true, keep: true }; }
    return null;
  }
  return null;
}
/* ---- main dispatch: all 141 + sub-dialogues ---- */
async function runVoiceCommand(raw) {
  if (remoteAudio('runVoiceCommand', [raw])) return true;
  const bare = vrNorm(raw);
  if (!bare) return false;
  voiceLog('👂 "' + raw + '" @ ' + voiceLevel); noteHeard(raw);
  voiceState.lastCommand = bare;
  vrBegin();                                    // typed command w/o PTT still gets a session
  voiceListCommands = null;
  vrState(4, 0);                                // Processing (VCO thinking anim)
  if (!voiceState.fast)
    await playSoundFile('Nuance/VCA/data/common/run/soundfiles/VR_Pos_Recog1_Fs_22050_.pcm').catch(() => {});
  let m, result = null;
  const finish = async r => {
    if (r && r.level) {
      voiceState.lastOk = true;
      voiceState.history.push({ cmd: bare, level: r.level, ok: true });
      await vrReprompt(r.level, r.say);
      return true;
    }
    const ok = !r || r.ok !== false;
    if (ok) voiceState.noMatchCount = 0;
    voiceState.lastOk = ok;
    voiceState.history.push({ cmd: bare, spoken: r && r.spoken, ok, level: voiceLevel });
    vrState(1, r && r.promptCmd != null ? r.promptCmd : (r && r.keep ? 0 : ok ? 2 : 3));
    if (r && r.spoken) await vrSpeak(r.spoken);
    if (r && r.keep && voiceSession) { await vrListenTone(); vrListen(); }
    else vrEnd(r && r.promptCmd === 5 ? 5 : 6, r && r.keepMs != null ? r.keepMs : 2600);
    return ok;
  };
  /* Global Commands (7): cancel / go back / help / list / main menu /
     next-previous page / what can I say — valid at every level,
     including inside pending sub-dialogues. */
  if (/^(cancel( that| it)?|exit|never ?mind|stop( talking)?)$/.test(bare)) {
    voiceState.pending = null; voiceLevel = 'main'; voiceStack = [];
    stopTts();                                  // she stops talking
    hostEvent('vr', 'popup', '5');              // VR_Popup_Close
    return finish({ spoken: '', ok: true, promptCmd: 5, keepMs: 300 });
  }
  if (/^(call|dial) (911|nine one one|emergency( services)?)$/.test(bare) ||
      /^emergency services$/.test(bare)) {
    voiceState.pending = null;
    hostEvent('vr', 'popup', '5');              // VR_Popup_Close
    voiceState.lastOk = true;
    voiceState.history.push({ cmd: bare, spoken: '911 Assist', ok: true, level: voiceLevel });
    dropVoiceHold();                            // never resume music into 911
    vrEnd(5, 0);                                // voice session ends
    simulateCrash('normal');                    // 911 Assist call flow
    return true;
  }
  if (/^go back$/.test(bare)) {
    voiceState.pending = null;
    const prev = voiceStack.pop() || 'main';
    vrSetLevel(prev, false);
    if (VR_LEVELS[prev].screen) forceState(VR_LEVELS[prev].screen);
    vrState(1, 0);
    await vrSpeak(vrLevelSay(prev)); // main = silence + tone, no invented reprompt
    voiceState.lastOk = true;
    if (voiceSession) { await vrListenTone(); vrListen(); }
    return true;
  }
  if (/^main menu$/.test(bare)) {
    voiceState.pending = null; voiceStack = [];
    vrSetLevel('main', false);
    forceState('Home');
    vrState(1, 0);
    voiceState.lastOk = true;
    if (voiceSession) { await vrListenTone(); vrListen(); }
    return true;
  }
  if (/^(next|previous) page$/.test(bare) &&
      !(voiceState.pending && ['candidate', 'reply'].includes(voiceState.pending.kind))) {
    voiceState.page = Math.max(1, voiceState.page + (bare.startsWith('next') ? 1 : -1));
    hostEvent('vr', 'popup', '3');              // WCIS list, next page
    return finish({ spoken: '', ok: true, keep: true });
  }
  if (/^voice instructions$/.test(bare)) return finish({ level: 'instructions' });
  if ((m = bare.match(/^(?:voice instructions )?line (one|two|three|four|[1-4])$/)) &&
      !(voiceState.pending && ['candidate', 'reply', 'location'].includes(voiceState.pending.kind))) {
    const n = { one: 1, two: 2, three: 3, four: 4 }[m[1]] || Number(m[1]);
    vrSetLevel('instructions', voiceLevel !== 'instructions');
    vrState(1, 0);                              // same FS9000 WCIS screen
    await vrSpeak(VR_INSTRUCTION_LINES[n]);
    voiceState.lastOk = true;
    voiceState.history.push({ cmd: bare, spoken: 'Voice instruction line ' + n, ok: true });
    if (voiceSession) {
      await vrSpeak('Say a line number, or say main menu.');
      await vrListenTone(); vrListen();
    }
    return true;
  }
  const helpCat = { audio: 'audio', climate: 'climate', phone: 'phone',
    radio: 'radio', sirius: 'sirius', usb: 'usb', 'sd card': 'sd', sd: 'sd',
    'bluetooth stereo': 'bt', 'bluetooth audio': 'bt', cd: 'cd', browse: 'browse',
    'voice settings': 'voiceset', 'voice instructions': 'instructions',
    media: 'usb' };
  if ((m = bare.match(/^(.+?) (help|list of commands)$/)) && helpCat[m[1]]) {
    const cat = helpCat[m[1]];
    vrSetLevel(cat);
    hostEvent('vr', 'popup', '3');              // VR_Popup_WhatCanISay
    return finish({ spoken: VR_HELP[cat], ok: true, keep: true });
  }
  if (/^(help|list of commands|what can i say)$/.test(bare)) {
    hostEvent('vr', 'popup', '3');
    const say = voiceState.settings.interaction === 'advanced'
      ? '' : (VR_HELP[voiceLevel] || ''); // advanced speaks less: silence, no invented line
    return finish({ spoken: say, ok: true, keep: true });
  }
  /* Pending sub-dialogue answers (yes/no, line numbers, digits...).
     Category/global commands escape ANY pending dialogue first:
     "climate" during a candidate list / forward-name / confirm is
     the climate category, never a pending answer or a library/
     phonebook search. */
  const isCategoryCmd = /^(phone|climate( control)?|audio|entertainment|media|radio|sirius( ?x ?m)?|browse|travel link|text messages|messages|call|dial|voice settings|voice instructions)$/.test(bare);
  if (!isCategoryCmd) {
    result = await vrDoPending(bare);
    if (result) return finish(result);
  }
  voiceState.pending = null;                    // new command supersedes pending
  /* Non-nav unit: correct spoken refusal, never the Nav screen. */
  if (/^(navigation|navigate|destination|find destination|show map|directions.*|find (a )?(p ?o ?i|point of interest)|find an address|destination p ?o ?i)$/.test(bare) ||
      /^(navigation|navigate|destination|directions)( to)? .+$/.test(bare))
    return finish({ spoken: 'That command is not available at this time.', ok: false }); // FS1000_Sorry_command_not_valid_0002
  /* Voice Settings / Other toggles work from any level. */
  result = vrDoSettings(bare);
  if (result) return finish(result);
  /* Category / device selection -> next dialogue level (reprompt). */
  if (/^phone$/.test(bare))
    return finish({ level: voiceState.phone.inCall ? 'activecall' : 'phone' });
  if (/^climate( control)?$/.test(bare)) return finish({ level: 'climate' });
  if (/^(audio|entertainment)$/.test(bare)) return finish({ level: 'audio' });
  if (/^media$/.test(bare)) return finish({ level: 'mediadev' });
  if (/^radio$/.test(bare)) return finish({ level: 'radio' });
  if (/^sirius( ?x ?m)?$/.test(bare)) return finish({ level: 'sirius' });
  if (/^call$/.test(bare) && voiceLevel === 'messages') {
    const from = (VR_MESSAGES[voiceState.phone.lastMsg - 1] || {}).from;
    if (from) return finish(vrCallByName(from, null));
  }
  if (/^call$/.test(bare)) return finish({ level: 'callname' });
  if (/^dial$/.test(bare)) {
    voiceState.pending = { kind: 'dialdigits', digits: '' };
    return finish({ level: 'dialnumber' });
  }
  if (/^(text messages|messages)$/.test(bare)) return finish({ level: 'messages' });
  if (/^travel link$/.test(bare)) return finish({ level: 'travellink' });
  if (/^browse$/.test(bare)) return finish({ level: 'browsedev' });
  /* Device names (Audio/Media <device name>): select + device level. */
  const deviceSel = async (src, level, spoken) => {
    const r = await vrSelectSource(src, spoken);
    if (r.ok === false) return r;
    return { level, say: spoken + ' Say a command.' };
  };
  if (/^(usb|usb music)$/.test(bare) && voiceLevel !== 'browsedev')
    return finish(await deviceSel('USB', 'usb', 'U S B.'));
  if (/^(sd card|sd)$/.test(bare) && voiceLevel !== 'browsedev')
    return finish(await deviceSel('SD', 'sd', 'S D card.'));
  if (/^(bluetooth stereo|bluetooth audio|iphone)$/.test(bare) &&
      voiceLevel !== 'browsedev')
    return finish(await deviceSel('BT', 'bt', 'Bluetooth stereo.'));
  if (/^cd$/.test(bare)) return finish(await deviceSel('CD', 'cd', 'C D.'));
  if (/^(av in|a v in|audio video in)$/.test(bare))
    return finish(await vrSelectSource('AV'));
  if (/^line in$/.test(bare)) return finish(await vrSelectSource('LineIn'));
  if (voiceLevel === 'browsedev' && /^(usb|sd card|sd|bluetooth( stereo| audio)?)$/.test(bare)) {
    voiceState.browse.device = bare.startsWith('sd') ? 'SD' : bare === 'usb' ? 'USB' : 'BT';
    return finish({ level: 'browse' });
  }
  if (voiceLevel === 'mediadev' && /^(usb|sd card|sd|bluetooth( stereo| audio)?)$/.test(bare)) {
    const src = bare.startsWith('sd') ? 'SD' : bare === 'usb' ? 'USB' : 'BT';
    const lvl = src === 'SD' ? 'sd' : src === 'USB' ? 'usb' : 'bt';
    return finish(await deviceSel(src, lvl, VR_LEVELS[lvl].say.split('.')[0] + '.'));
  }
  /* Domain handlers, most specific first. */
  result = vrDoClimate(bare); if (result) return finish(result);
  result = await vrDoSirius(bare); if (result) return finish(result);
  result = await vrDoRadio(bare); if (result) return finish(result);
  result = vrDoVolume(bare); if (result) return finish(result);
  result = vrDoPhone(bare); if (result) return finish(result);
  result = await vrDoBrowse(bare); if (result) return finish(result);
  result = await vrDoMedia(bare); if (result) return finish(result);
  /* Level-local bare answers. */
  if (voiceLevel === 'callname') {
    const m2 = bare.match(/^(.+?)(?: (?:at|on) (home|cell|work|other))?$/);
    return finish(vrCallByName(m2[1].trim(), m2[2] || null));
  }
  if (voiceLevel === 'dialnumber') {
    voiceState.pending = { kind: 'dialdigits', digits: '' };
    result = await vrDoPending(bare);
    if (result) return finish(result);
    voiceState.pending = null;
  }
  if (/^(weather|traffic|fuel prices|movie listings|sports scores|sports schedules|sports headlines|5 day weather forecast|show weather map)$/.test(bare) ||
      /^show (weather|traffic|fuel prices|movie listings)$/.test(bare)) {
    forceState('Info');
    // FS7000 result lines (screen is the decorative Travel Link page)
    const tl = { weather: 'Showing current weather.', // FS7000_CurrentWeather
      'show weather': 'Showing current weather.',
      traffic: 'Traffic report.', 'show traffic': 'Traffic report.', // FS7000_Traffic_Report_0001
      'fuel prices': 'Fuel prices.', 'show fuel prices': 'Fuel prices.', // FS7000_FuelPrices_0001
      'movie listings': 'Movie listings.', 'show movie listings': 'Movie listings.', // FS7000_Movie_Listings_0001
      'sports scores': 'Sports scores.', // FS7000_SportsScores_SelecTeam_0001
      'sports schedules': 'Sports schedule.', // FS7000_Sports_Sched_SelecTeam_0001
      'sports headlines': 'Sports headlines.', // FS7000_Sports_Headln_SelecTeam_0001
      '5 day weather forecast': 'Showing five day weather forecast.', // FS7000_Weather_Forecast
      'show weather map': 'Showing weather map.' }[bare] || ''; // FS7000_WeatherMap
    return finish({ spoken: tl, ok: true });
  }
  if (/^where am i$/.test(bare)) {
    forceState('Info');
    // Non-nav, no road data: the sourced failure line
    return finish({ spoken: 'The current road name is not available at this time.',
      ok: false }); // FS1000_Where_Am_I_Not_Available
  }
  if (/^(home|go home)$/.test(bare)) { forceState('Home'); return finish({ spoken: '', ok: true }); }
  if (/^(menu|settings)$/.test(bare)) { forceState('Menu'); return finish({ spoken: '', ok: true }); }
  if (/^(information|info)$/.test(bare)) { forceState('Info'); return finish({ spoken: '', ok: true }); }
  if (/^(on|off)$/.test(bare)) {               // bare On/Off outside a level = audio power
    voiceState.audio.power = bare === 'on';
    hostEvent('mediaPlay', bare === 'on' ? 'play' : 'pause');
    return finish({ spoken: '', ok: true });
  }
  /* Play intent must NEVER land on the generic command list. */
  if ((/^play (track|song|title|artist|album|genre)\b/.test(bare) ||
       (/^play\b/.test(bare) && ['audio','media','usb','bt','sd','cd','browsedev','browse','mediadev'].includes(voiceLevel)))) {
    if (!state.tracks.length) log('voice play: no library loaded (host limitation, not spoken)');
    return finish({ spoken: state.tracks.length
      ? 'I had trouble finding the right pair of song title and artist name.' // FS5000 ini8
      : 'Sorry, no songs were found on this device.', ok: false, keep: true }); // FS5000_Sorry_No_Songs
  }
  /* Truly no understanding: real SYNC ni/nm escalation — sorry line
     (verbatim APDB FS1000_MainMenu_ni1, then FS3000 nm2), negative
     beep, listen again. NO generic command-list dump. (Unsure but
     with candidates -> candidate line list, handled in vrPlayQuery
     and other disambiguation paths.) */
  voiceState.noMatchCount = (voiceState.noMatchCount || 0) + 1;
  // Category-appropriate retry lines, verbatim APDB (FS dialogue
  // ni/nm prompts): phone/climate/media/audio/etc. Main menu keeps
  // the user's sorry line. Second strike repeat/help, third list hint.
  const VR_NOMATCH = {
    phone: 'Say for example, call John Smith, or say dial, or messages.', // FS6000_PhoneMenu_ni1
    activecall: 'During a call, you can say commands like mute on, or hold call.', // FS1000_MainMenu_Phone_hlp_0005
    callname: 'You can also say a name with a number type, like John Smith at work.', // FS6200_CallName_nm2
    dialnumber: 'Sorry, you can only say numbers from zero to nine, as well as pound, star, and plus.', // FS6100_DialNumber_nm2
    messages: 'Say listen to message to hear the first message, or, for example, listen to message three.', // FS6400_Messages_nm1
    climate: 'Try saying, set temperature, increase fan speed, or air conditioning off.', // FS3000_ClimateMainMenu_nm1
    audio: 'Say an audio device name or a radio band like A M or F M.', // FS2000_AudioMenu_nm2
    mediadev: 'To control a specific device, say S D card, line in, U S B, or bluetooth stereo.', // FS1100_MediaDisambigMenu_nm2
    radio: "Once you're in radio, you can say things like tune to ninety-six point three F M, or A M one, preset two, or even, show station list.", // FS1000_MainMenu_Radio_hlp_0003
    sirius: "Once you're in Sirius, you can tune to a channel, by saying the channel name or number.", // FS1000_MainMenu_Sirius_hlp_0003
    usb: "Try saying a command like, play song, and the song title, or play artist, and the artist's name.", // FS5000_MediaMenu_nm1
    sd: "Try saying a command like, play song, and the song title, or play artist, and the artist's name.",
    bt: "Try saying a command like, play song, and the song title, or play artist, and the artist's name.",
    cd: "Once you're in C D, valid commands include things like play, pause, next track, or even play track ten.", // FS1000_MainMenu_Disc_CD_hlp_0003
    browse: 'You can browse your audio sources by saying browse U S B or browse S D card.', // FS1000_MainMenu_Browse_hlp_0002
    browsedev: 'You can browse your audio sources by saying browse U S B or browse S D card.',
    travellink: 'From here, I can help you get specific Travel Link information such as weather, traffic, fuel prices or movie listings.', // FS7000_TravelLinkMenu_nm2_0001
    instructions: 'Say line one for example, or say main menu.', // FS9000_VoiceInstructionsMenu_nm1
    voiceset: 'You can say things like confirmation prompts on or off, or media candidate lists on or off.', // FS1500_VoiceSettingsMenu_nm1_0001
  };
  const say = voiceState.noMatchCount === 1
    ? (VR_NOMATCH[voiceLevel] || 'Sorry, please say a command.')
    : voiceState.noMatchCount === 2
      ? 'Sorry, please repeat the command, or say help.'
      : "If you'd like to see a full list of all commands for a specific device, say the device name, like radio, and then list of commands.";
  voiceState.lastOk = false;
  voiceState.history.push({ cmd: bare, spoken: say, ok: false });
  await vrNoMatch(say);
  return false;
}
/* On-screen Cancel Voice / list tap in the real VUI SWF reaches the
   host as AppConsolePlugin VR_CancelSession / VR_ListItemSelected. */
function onVrCancel() {
  vrCloseCandidatePopup();
  voiceLog('voice session cancelled on screen');
  if (voiceRec) { try { voiceRec.stop(); } catch (e) {} voiceRec = null; }
  if (voiceEndTimer) { clearTimeout(voiceEndTimer); voiceEndTimer = null; }
  voiceSession = false; voiceListCommands = null;
  voiceState.session = false; voiceState.pending = null;
  vrState(0, 5);                                // Inactive + Cancelled (hides VCO)
  releaseVoiceHold('cancelled on screen');
}
function onVrListSelect(i) {
  log('VR list select ' + i);
  if (i < 0) return;                            // cancel button; vrCancel follows
  const cmd = voiceListCommands && voiceListCommands[i];
  if (cmd) runVoiceCommand(cmd);
}
function setSplash(v) { $('splashSel').value = v; const s2 = $('splashSel2'); if (s2) s2.value = v;
  savePersist({ splash: v }, true); }
function setBrand(brand, splash) {
  const oldSplash = $('splashSel').value; // departure anim of CURRENT system
  state.brand = brand;
  localStorage.setItem('sync2-brand', brand); // persist brand choice
  savePersist({ brand }, true);
  $('brandSel').value = brand;
  const b2 = $('brandSel2'); if (b2) b2.value = brand;
  setSplash(splash || splashForBrand(brand));
  // Debug companion reboots into the same theme (deduped there if
  // the change started in the debug window itself).
  if (WINMODE !== 'debug' && bc)
    bc.postMessage({ t: 'brandTheme', brand, splash: $('splashSel').value });
  log('brand switched to ' + brand + ' — departure of old system, then ' + brand + ' boot');
  restartSync(departKindForSplash(oldSplash));
}
/* test hooks (Playwright / console) */
async function restartSync(departKind) {
  if (WINMODE === 'debug') {
    if (bc) bc.postMessage({ t: 'cmd', fn: 'restartSync', args: [] });
    restartDebugCompanion();
    return;
  }
  if (bc) bc.postMessage({ t: 'restartDebug' }); // companion reboots too
  // Cluster shuts down with SYNC's departure and glows back on at
  // DM8 open (clusterKeyOn in playBootOrder) -- the user.
  if (bc) bc.postMessage({ t: 'clusterKeyOff', durationMs: 734, ts: Date.now() });
  log('RESTART SYNC');
  state._poweringDown = false;
  const seq = beginBootSequence(); // restart = new boot: chime + 99041 again
  const a = mediaAudio();
  // After shutdown the element is paused but persist says was playing:
  // preserve that, or power-on re-saves playing:false and resume gates off.
  const wasPlaying = (!a.paused && !!a.src) ||
    !!(persist.lastTrack && persist.lastTrack.playing && state.currentTrack >= 0);
  const posBefore = a.currentTime || 0;
  try { a.pause(); } catch (e) {} state.cd.playing = false;
  // Cue current song for the new boot: shown during safety line,
  // fresh shuffle queue, plain play() after (no first-second repeat).
  if (state.currentTrack >= 0 && state._elemOwner !== 'cd' &&
      state.tracks[state.currentTrack]) {
    state._cuedTrack = { idx: state.currentTrack, pos: posBefore };
    state._bootCuePending = true;
    const t = state.tracks[state.currentTrack];
    savePersist({ lastTrack: {
      rel: t.rel || '', file: t.file || '', folder: t.folder || '',
      title: t.title || '', artist: t.artist || '', album: t.album || '',
      index: state.currentTrack, position: Math.floor(posBefore),
      duration: Math.floor(a.duration || t.duration || 0),
      playing: wasPlaying, source: 'USB', savedAt: Date.now() } }, true);
  }
  const dk = departKind ||
    departKindForSplash($('splashSel').value);
  // Theme/brand switch lands here: BT pauses+closes before the
  // departure anim, stays silent through boot, resumes after.
  await btSuspendForReboot(departKind ? 'theme/brand reboot' : 'restart');
  bootEvent(seq, 'departure', { kind: dk });
  await playSplash(dk);
  // Boot order: Raptor DM8 open -> maintenance -> welcome splash.
  await playBootOrder($('splashSel').value, seq);
  log('restart done — Home should be up');
}
async function shutdownSync() {
  if (WINMODE === 'debug') {
    // Forward to clean AND shut the debug companion down locally
    // (restart already had this special case; shutdown did not,
    // so debug + cluster stayed alive -- the user).
    if (bc) bc.postMessage({ t: 'cmd', fn: 'shutdownSync', args: [] });
    shutdownDebugCompanion();
    return;
  }
  bootSeq = null; // pending boot line must not speak after shutdown
  if (bc) bc.postMessage({ t: 'shutdownCompanions' }); // debug departs too
  if (bc) bc.postMessage({ t: 'clusterKeyOff', durationMs: 734, ts: Date.now() });
  log('SHUTDOWN SYNC (departure animation)');
  saveLastTrack(true); // capture playing+position BEFORE pausing
  state._poweringDown = true;
  try { mediaAudio().pause(); } catch (e) {} state.cd.playing = false;
  await btSuspendForReboot('shutdown');
  await playSplash(departKindForSplash($('splashSel').value));
  $('powerOff').classList.add('on');
}
let wheelMuted = false, wheelVolBeforeMute = 0.8;
function wheelAction(a) {
  if (WINMODE === 'debug' && bc) { bc.postMessage({ t: 'cmd', fn: 'wheelAction', args: [a] }); return; }
  log('steering wheel: ' + a);
  beep();
  if (a === 'voice') startVoice();
  else if (a === 'phone') {
    if (state.callActive) { hostEvent('phone', 'hangup'); callEndedFx('wheel hangup'); }
    else forceState('Phone');
  } else if (a === 'seek+') hostEvent('mediaPlay', 'next');
  else if (a === 'seek-') hostEvent('mediaPlay', 'prev');
  else if (a === 'vol+' || a === 'vol-') {
    setVolume((state.volume ?? 0.8) + (a === 'vol+' ? 1 / 30 : -1 / 30));
  } else if (a === 'mute') {
    wheelMuted = !wheelMuted;
    if (wheelMuted) { wheelVolBeforeMute = state.volume ?? 0.8; setVolume(0); }
    else setVolume(wheelVolBeforeMute);
  } else if (a === 'source') forceState('Media');
  else if (['up', 'down', 'left', 'right', 'ok'].includes(a)) {
    // cluster-style 5-way: drive cluster recreation if shown, else
    // seek/menu shortcuts like the right-hand pad on SYNC screens
    const cl = $('cluster');
    if (cl && !cl.hidden && window.__clusterPad) window.__clusterPad(a);
    else if (a === 'right') hostEvent('mediaPlay', 'next');
    else if (a === 'left') hostEvent('mediaPlay', 'prev');
    else if (a === 'ok') forceState('Home');
  }
}
/* Native AS2 debug rows (DebugShim.as) -> actions in clean window. */
function debugAction(a) {
  log('debugAction ' + a);
  const click = id => $(id)?.click();
  const setVal = (id, v) => { const el = $(id); if (el) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } };
  if (a.startsWith('set:')) {
    const [k, raw] = a.slice(4).split(/=(.*)/s); const v = decodeURIComponent(raw || '');
    const map = { lat: 'crashLat', lon: 'crashLon', deltaV: 'crashDeltaV', impact: 'crashImpact',
      phoneName: 'phoneNameInput', voiceCmd: 'voiceCmd', promptId: 'promptId',
      notifyName: 'notifyName', notifyVal: 'notifyVal', dmKey: 'dmKey', dmVal: 'dmVal',
      audioSearch: 'audioSearch', swfSearch: 'swfSearch' };
    if (k === 'airbag') $('crashAirbag').checked = v === '1';
    else if (k === 'seatbelt') $('crashSeatbelt').checked = v === '1';
    else if (k === 'outsideTemp') { setVal('outsideTemp', v); click('outsideTempBtn'); }
    else if (k === 'heading') setVal('heading', v);
    else if (k === 'dayNight') { setVal('dayNight', v); click('dayNightBtn'); }
    else if (k === 'wake') setWakeWord(v === '1');
    else if (k === 'bootChime') setBootChime(v === '1');
    else if (k === 'btArt' || k === 'btCluster') setBtToggle(k, v === '1');
    else if (k === 'brand') setBrand(v, splashForBrand(v)); // Mercury -> mercury, not ford 
    else if (k === 'splash') setSplash(v);
    else if (k === 'warnId') { if ([...$('warnSel').options].some(o => o.value === v)) $('warnSel').value = v; }
    else if (k === 'stateName') window._dbgStateName = v;
    else if (map[k]) setVal(map[k], v);
    // persist crash cfg like DOM edits do
    if (['lat','lon','deltaV','impact','airbag','seatbelt'].includes(k) && $('crashLat'))
      savePersist({ crash: { airbag: $('crashAirbag').checked, seatbelt: $('crashSeatbelt').checked,
        impact: $('crashImpact').value, deltaV: Number($('crashDeltaV').value) || 35,
        lat: $('crashLat').value, lon: $('crashLon').value } });
    return;
  }
  if (a === 'crash') simulateCrash('normal');
  else if (a === 'crashCancel') cancelCrash('debug cancel');
  else if (a === 'crashOff') simulateCrash('off');
  else if (a === 'crashNoPhone') simulateCrash('nophone');
  else if (a === 'restart') restartSync();
  else if (a === 'shutdown') shutdownSync();
  else if (a === 'depart') click('departBtn');
  else if (a === 'ptt') startVoice();
  else if (a.startsWith('wheel:')) wheelAction(a.slice(6));
  else if (a.startsWith('transport:')) hostEvent('mediaPlay', a.slice(10));
  else if (a.startsWith('cd:')) cdTransport(a.slice(3));
  else if (a === 'cdEject') cdTransport('eject');
  else if (a === 'cdStatus') pollCd();
  // Native dialogs: forwarded hidden-input clicks have no user
  // activation in the clean window and never open (see
  // pickMusicFilesNative). Folder had the same latent bug.
  else if (a === 'pickFolder') {
    if (window.sync2Window?.pickMusicFolder)
      window.sync2Window.pickMusicFolder().then(dir => { if (dir) pickMusicFolderPath(dir); }).catch(() => {});
    else click('folderInput');
  }
  else if (a === 'pickFiles') pickMusicFilesNative();
  else if (a === 'serverLib') startMediaIndexing(); // debug "index music": popup + spoken line + fresh rescan
  else if (a === 'phoneConnect') hostEvent('phone', 'connect');
  else if (a === 'phoneDisconnect') hostEvent('phone', 'disconnect');
  else if (a === 'incoming') click('phoneIncomingBtn');
  else if (a === 'caller1') click('caller1CallBtn');
  else if (a === 'caller2') click('caller2CallBtn');
  else if (a === 'hangup') click('phoneHangupBtn');
  else if (a === 'phoneNameApply') click('phoneNameBtn');
  else if (a.startsWith('climate:')) document.querySelector(`[data-climate="${a.slice(8)}"]`)?.click();
  else if (a === 'door') click('doorBtn');
  else if (a === 'reverse') click('reverseBtn');
  else if (a === 'distract') click('distractBtn');
  else if (a === 'valet') click('valetBtn');
  else if (a === 'warnOn') click('warnOnBtn');
  else if (a === 'warnOff') click('warnOffBtn');
  else if (a === 'map') click('mapBtn');
  else if (a === 'drive') click('driveBtn');
  else if (a === 'sayCmd') click('voiceCmdBtn');
  else if (a === 'playPrompt') click('promptBtn');
  else if (a === 'ttsTest') click('ttsBtn');
  else if (a === 'notify') click('notifyBtn');
  else if (a === 'dmSet') click('dmSetBtn');
  else if (a === 'clearLog') click('clearLogBtn');
  else if (a === 'hideRaw') click('hideRawBtn');
  else if (a === 'forceInput') forceState(window._dbgStateName || 'Home');
  else if (a === 'audioPlayMatch') {
    renderAudioList();
    const b = $('audioList')?.querySelector('[data-audio]');
    if (b) b.click(); else log('audioPlayMatch: no match');
  }
  else if (a.startsWith('force:')) forceState(a.slice(6));
  else if (a.startsWith('forceState:')) forceState(a.slice(11));
  else if (a.startsWith('rawSwf:')) hostEvent('forceSwf', a.slice(7));
  else if (a.startsWith('playPromptId:')) playPrompt(a.slice(13));
  else if (a === 'brandToggle') { const nb = state.brand === 'Ford' ? 'Lincoln' : state.brand === 'Lincoln' ? 'Mercury' : 'Ford';
    setBrand(nb, splashForBrand(nb)); }
  else if (a === 'splashCycle') { const o = ['ford','raptor','lincoln','mercury','none'];
    setSplash(o[(o.indexOf($('splashSel').value) + 1) % o.length]); }
  else if (a === 'windowCycle') { const o = [[800,480],[1200,720],[1500,900],[1800,1080]];
    const cur = o.findIndex(([w]) => String(w) === (localStorage.getItem('sync2-winsize') || '800x480').split('x')[0]);
    const [w, h] = o[(cur + 1) % o.length]; setWindowSize(w, h); }
  else if (a === 'fullscreen') toggleFullscreen();
  else if (a === 'bootChime') setBootChime(!bootChimeEnabled());
}
window.__sync2 = { restartSync, shutdownSync, wheelAction, setBrand, setSplash, setWindowSize, toggleFullscreen, exitFullscreen, setEq, eqState, state, get persist() { return persist; }, hostEvent, notify, forceState, playPrompt, playSplash,
                   simulateCrash, cancelCrash, runVoiceCommand, startVoice, voiceState, whatsPlaying, setWakeWord, wakeCheck, wakeStats, loadServerLibrary, triggerWarning, tts, ensureTtsSapi, beep, chime, setBootChime, bootChimeEnabled, BOOT_99041, playSoundFile, renderAudioList, showMap, sendVehicle, loadFiles, setVolume,
                   playTrackIndex, resumeMedia, eqInfo, eqAnalyserRms, pickMusicFolderPath, pickMusicFilesNative, playPickedFiles, savePersist, loadPersist, maybeResumeLastSong,
                   cdTransport, cdPlayTrack, pollCd, debugAction, restartDebugCompanion, shutdownDebugCompanion,
                   engageVoiceHold, releaseVoiceHold, startMediaIndexing, cueTrackElement,
                   findLastTrackIndex, get voiceHold() { return voiceHold; } };
/* Media sub-screen back arrow + What's Playing button.
   MPOptions back arrow is dead in the SWF/shim and MPSongInfo back
   lands on a literal "Back" state; intercept the arrow rect on
   those screens and return to the media player. What's Playing
   button (Song Information, top-right) is the ONLY tap that
   announces — album art no longer does. */
document.addEventListener('pointerdown', e => {
  if (WINMODE === 'debug') return;
  const stage = $('stage'); if (!stage) return;
  const r = stage.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 800;
  const y = (e.clientY - r.top) / r.height * 480;
  const scr = state.screen || '';
  if ((scr === 'Media.MediaPlayer.MPOptions' || scr === 'Media.MediaPlayer.MPSongInfo') &&
      x >= 0 && x < 75 && y >= 45 && y < 110) {
    log('back arrow intercept on ' + scr + ' -> Media.MediaPlayer');
    setTimeout(() => forceState('Media.MediaPlayer'), 50);
  } else if (scr === 'Phone.Phonebook.ContactInfo' && x >= 0 && x < 75 && y >= 45 && y < 110) {
    log('back arrow intercept ContactInfo -> Phone.Phonebook');
    setTimeout(() => forceState('Phone.Phonebook'), 450); // after native Back -> Dialer
  } else if (scr === 'Phone.PhoneSettings.PhoneRinger' && x >= 0 && x < 75 && y >= 45 && y < 110) {
    log('back arrow intercept PhoneRinger -> Phone.PhoneSettings');
    setTimeout(() => forceState('Phone.PhoneSettings'), 450); // mirror ContactInfo: re-assert after native Back
  } else if (scr === 'Media.MediaPlayer.MPSongInfo' &&
      x >= 590 && x < 750 && y >= 55 && y < 120) {
    log("What's Playing button tapped");
    whatsPlaying();
  }
}, true);
document.addEventListener('DOMContentLoaded', boot);
document.addEventListener('pointerdown', () => { try { audioCtx(); } catch (e) {} }, true);
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); restartSync(); }
});

/* ---------------- fake nav map (native map not in SWFs) ----------------
   Stylized offline map: no tiles, no network. Roads/route/arrow drawn on
   canvas in SYNC-era colors; heading from fake vehicle state; turn prompt
   + street bar like the real Map screen. */
function showMap(on) {
  const el = $('mapOverlay'); if (!el) return;
  el.hidden = !on;
  if (on) { drawMap(); log('fake map shown, dest=' + (state.navDest || '(none)')); }
}
function drawMap() {
  const cv = $('mapCanvas'); if (!cv || $('mapOverlay').hidden) return;
  const g = cv.getContext('2d'), W = 800, H = 480;
  g.fillStyle = '#141a20'; g.fillRect(0, 0, W, H);
  // park / water blocks
  g.fillStyle = '#1b2b1e'; g.fillRect(40, 90, 210, 150); g.fillRect(560, 300, 200, 140);
  g.fillStyle = '#16324a'; g.fillRect(620, 70, 180, 110);
  // minor roads grid (rotated by heading, heading-up)
  g.save(); g.translate(W/2, H/2 + 30); g.rotate(-state.heading * Math.PI / 180);
  g.strokeStyle = '#3a4552'; g.lineWidth = 10;
  for (let i = -6; i <= 6; i++) {
    g.beginPath(); g.moveTo(i * 110, -520); g.lineTo(i * 110, 520); g.stroke();
    g.beginPath(); g.moveTo(-620, i * 110); g.lineTo(620, i * 110); g.stroke();
  }
  // major roads
  g.strokeStyle = '#8a6d3b'; g.lineWidth = 20;
  g.beginPath(); g.moveTo(-620, 110); g.lineTo(620, 110); g.stroke();
  g.strokeStyle = '#a8842c';
  g.beginPath(); g.moveTo(0, 520); g.lineTo(0, -520); g.stroke();
  // route
  g.strokeStyle = '#2e9be6'; g.lineWidth = 14; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(0, 300); g.lineTo(0, -110); g.lineTo(220, -110); g.lineTo(220, -330); g.stroke();
  g.restore();
  // destination flag
  g.fillStyle = '#e33'; g.beginPath(); g.arc(585, 105, 12, 0, 7); g.fill();
  g.fillStyle = '#fff'; g.font = 'bold 15px system-ui'; g.textAlign = 'center';
  g.fillText('⚑', 585, 111);
  // vehicle arrow (heading-up: always pointing up)
  g.save(); g.translate(W/2, H/2 + 30);
  g.fillStyle = '#2e9be6'; g.strokeStyle = '#fff'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, -26); g.lineTo(17, 20); g.lineTo(0, 9); g.lineTo(-17, 20); g.closePath();
  g.fill(); g.stroke(); g.restore();
  // labels
  g.fillStyle = '#c8d4e0'; g.font = '17px system-ui';
  g.fillText('South College St', 400, 205); g.fillText('8 Mile Rd', 180, 390);
  g.fillText('Main St', 610, 300);
  $('mapCompass').textContent = dirName(state.heading);
  $('mapStreet').textContent = state.navDest ? 'South College St → ' + state.navDest : 'South College St';
  $('mapTurnText').textContent = state.navDest || 'South College St';
}
function simulateDrive() {
  if (state.driveTimer) { clearInterval(state.driveTimer); state.driveTimer = null; log('drive sim stopped'); return; }
  showMap(true); log('drive sim: heading slowly turning');
  state.driveTimer = setInterval(() => {
    state.heading = (state.heading + 3) % 360;
    $('heading').value = state.heading;
    $('headingVal').textContent = state.heading + '° ' + dirName(state.heading);
    sendVehicle(); drawMap();
  }, 700);
}

/* ---- 2016 Ford Fusion dual-LCD cluster: RIGHT screen only (recreation) ----
   GS7T-10849-KB/KC uplevel. Mirrors Entertainment / Phone / Navigation from
   the same fake-backend state. 5-way pad: arrows + Enter, or on-screen pad.
   Research report pending (cluster-right-screen-research.md) — layout is a
   look/feel recreation from the manual-era UI, not firmware emulation. */
const cluster = { screen: 'main', sel: 0,
  main: ['Entertainment', 'Phone', 'Navigation'],
  navDest: '', heading: 'N' };
function renderCluster() {
  const body = $('clBody'); if (!body) return;
  $('clClock').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const t = state.tracks[state.currentTrack];
  if (cluster.screen === 'main') {
    $('clTitle').textContent = 'Main Menu';
    body.innerHTML = cluster.main.map((m, i) =>
      `<div class="cl-item ${i === cluster.sel ? 'sel' : ''}">${['♪','☎','➤'][i]}&nbsp; ${m}</div>`).join('');
  } else if (cluster.screen === 'Entertainment') {
    $('clTitle').textContent = 'Entertainment';
    body.innerHTML = `<div class="cl-sub">USB</div>
      <div class="cl-big">${esc(t ? t.title : 'No media')}</div>
      <div>${esc(t ? t.artist : '')}</div><div class="cl-sub">${esc(t ? t.album : 'Pick a music folder in the Media panel')}</div>
      <div class="cl-sub">${mediaAudio().paused ? '❚❚ Paused' : '▶ Playing'}</div>`;
  } else if (cluster.screen === 'Phone') {
    $('clTitle').textContent = 'Phone';
    body.innerHTML = `<div class="cl-big">My iPhone</div>
      <div class="cl-sub">Connected · signal ▂▄▆█</div>
      <div class="cl-item ${cluster.sel === 0 ? 'sel' : ''}">Call history</div>
      <div class="cl-item ${cluster.sel === 1 ? 'sel' : ''}">Phonebook</div>
      <div class="cl-item ${cluster.sel === 2 ? 'sel' : ''}">Do not disturb</div>`;
  } else if (cluster.screen === 'Navigation') {
    $('clTitle').textContent = 'Navigation';
    body.innerHTML = `<div class="cl-compass">${cluster.heading}</div>
      <div style="text-align:center" class="cl-sub">${cluster.navDest ?
        'Destination: ' + esc(cluster.navDest) + '<br>Guidance simulated' :
        'No active route<br>Compass'}</div>`;
  }
}
function clusterPad(dir) {
  const items = cluster.screen === 'main' ? cluster.main.length : 3;
  if (dir === 'up') cluster.sel = (cluster.sel + items - 1) % items;
  else if (dir === 'down') cluster.sel = (cluster.sel + 1) % items;
  else if (dir === 'left') { cluster.screen = 'main'; cluster.sel = 0; }
  else if (dir === 'right' || dir === 'ok') {
    if (cluster.screen === 'main') {
      cluster.screen = cluster.main[cluster.sel]; cluster.sel = 0;
      if (cluster.screen === 'Entertainment') forceState('Media');
      if (cluster.screen === 'Phone') forceState('Phone');
      if (cluster.screen === 'Navigation') forceState('Nav');
    } else if (cluster.screen === 'Entertainment') {
      hostEvent('mediaPlay', mediaAudio().paused ? 'play' : 'pause');
    }
  }
  beep(); renderCluster();
}
document.addEventListener('DOMContentLoaded', () => {
  const el = $('cluster');
  $('clusterToggle').onclick = () => { el.hidden = !el.hidden; renderCluster(); if (!el.hidden) el.focus(); };
  if (params.get('cluster') === '1') { el.hidden = false; }
  el.addEventListener('keydown', e => {
    const map = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok' };
    if (map[e.key]) { e.preventDefault(); clusterPad(map[e.key]); }
  });
  document.querySelectorAll('[data-pad]').forEach(b => b.onclick = () => clusterPad(b.dataset.pad));
  setInterval(renderCluster, 2000);
  renderCluster();
});
window.__clusterSetDest = d => { cluster.navDest = d; renderCluster(); };
window.__sync2.clusterPad = clusterPad;
window.__sync2.renderCluster = renderCluster;

/* ---- live gauge-cluster companion bridge (both ways, no demo data) ----
   Envelope/channel unchanged: BroadcastChannel 'sync2-debug',
   {t:'clusterState',s:{...}} out, {t:'clusterCmd',cmd,value} in.
   Old fields kept (song.title/artist/track/time/playing, source,
   bandLabel, phoneName, climate.temp/auto/power, heading,
   outsideTempF, call.active/name/number/incoming); new fields are
   additive: sourceId/sourceLabel/preset, song.positionSec/
   durationSec/channel (exact SYNC station/channel name on
   FM/AM/Sirius, song.title/artist = SYNC's rotating song),
   climate.passTemp/fan/dual/mode/state, full call
   object, ts (broadcast time, for position extrapolation). */
function clusterCallClear() {
  const wasCall = !!(state.call && state.call.state !== 'idle');
  let wasVoice = false;
  try {
    wasVoice = !!voiceState.phone.inCall;
    voiceState.phone.inCall = false;
    voiceState.phone.muted = voiceState.phone.hold =
      voiceState.phone.privacy = false;
    voiceState.phone.handsFree = true;
  } catch (e) { /* voiceState TDZ during early boot */ }
  state.call = { state: 'idle', name: '', number: '',
    ringingSince: null, startedAt: null,
    muted: false, hold: false, privacy: false };
  state.callActive = false;
  // Idle broadcast is what returns the cluster to its pre-call
  // screen (restoreAfterCall); send it if anything was cleared.
  if (wasCall || wasVoice) clusterBroadcast();
}
function clusterContactName(number) {
  try {
    const digits = String(number || '').replace(/\D/g, '');
    const hit = VR_CONTACTS.find(c => Object.values(c[1])
      .some(n => n.replace(/\D/g, '') === digits));
    return hit ? hit[0] : '';
  } catch (e) { return ''; } // VR_CONTACTS not yet initialized
}
/* Mirror phone/climate hostEvents into cluster state. Called from
   hostEvent() for every window; broadcast itself is clean-only.
   Accept/answer deliberately does NOT set active here: AS answers
   (Bootstrap phone/answer -> PhoneAnswer) and only its phoneState
   call>0 may declare active. */
function clusterHostEventIntercept(kind, a, b) {
  try {
    if (kind === 'phone' && a === 'incoming') {
      const number = String(b || '');
      state.call = { state: 'ringing',
        name: clusterContactName(number), number,
        ringingSince: Date.now(), startedAt: null,
        muted: false, hold: false, privacy: false };
      clusterBroadcast();
    } else if (kind === 'phone' && a === 'voicedial') {
      if (!state.call || state.call.state === 'idle')
        state.call = { state: 'outgoing',
          name: voiceState.phone.callName || '', number: String(b || ''),
          ringingSince: null, startedAt: null,
          muted: false, hold: false, privacy: false };
      clusterBroadcast();
    } else if (kind === 'phone' && (a === 'mute' || a === 'privacy') &&
               (b === '1' || b === '0')) {
      // Absolute desired state: keep both mirrors at the desired
      // value whoever sent it (cluster/voice/touchscreen bridge).
      const desired = b === '1';
      if (a === 'mute') {
        voiceState.phone.muted = desired;
        if (state.call) state.call.muted = desired;
      } else {
        voiceState.phone.privacy = desired;
        voiceState.phone.handsFree = !desired;
        if (state.call) state.call.privacy = desired;
      }
      clusterBroadcast();
    } else if (kind === 'phone' && (a === 'hangup' || a === 'disconnect')) {
      // Disconnect/hangup clears ringing/outgoing/active + voice
      // mirror; idle broadcast restores the cluster's last screen.
      clusterCallClear();
    } else if (kind === 'phone' && a === 'answer') {
      log('cluster accept sent (phone/answer); AS PhoneAnswer ' +
          'declares active via phoneState');
    } else if (kind === 'climate' && a === 'set' && b) {
      // hostEvent climate/set format is proven in-code (vrClimatePublish,
      // restoreAsState): k=v&k=v with driverTemp/passTemp/fan/power/...
      const o = {};
      for (const pair of String(b).split('&')) {
        const i = pair.indexOf('=');
        if (i > 0) o[pair.slice(0, i)] = pair.slice(i + 1);
      }
      const clim = { ...(persist.climate || {}) };
      for (const k of ['driverTemp', 'passTemp', 'fan', 'mode'])
        if (o[k] != null) clim[k] = Number(o[k]);
      for (const k of ['power', 'auto', 'dual', 'ac', 'recirc',
                       'frontDefrost', 'rearDefrost', 'maxAc', 'maxDefrost'])
        if (o[k] != null) clim[k] = o[k] === '1' || o[k] === 1;
      if (WINMODE !== 'debug') savePersist({ climate: clim });
      if (clim.driverTemp != null) voiceState.climate.temp = clim.driverTemp;
      if (clim.fan != null) voiceState.climate.fan = clim.fan;
      if (clim.power != null) voiceState.climate.power = clim.power;
      if (clim.auto != null) voiceState.climate.auto = clim.auto;
      clusterBroadcast();
    }
  } catch (e) { /* voiceState/VR_CONTACTS TDZ during early boot */ }
}
/* Direct cluster source switch .
   Previously vrGotoBand/vrGotoSource forceState'd the Media screen
   and dispatched synthetic pointer taps on the source rows. Now:
   hostEvent('source', id) -> AS shim MediaShim.directSource ->
   the exact MediaCommands the touchscreen ultimately calls
   (decompiled Media Control.MediaControl.SendCommands ->
   pluginCommands.SelectAMFMBand/SAT/CD/USB/BTStereo/SD/LineIn).
   No screen navigation, no taps: SYNC stays on its current screen
   and the ResourceUpdate announce updates console/corner in
   place, like a cluster switch in a real car. JS voice mirror is
   updated here using remembered bands, matching
   SelectAMFMBand/SAT last-band behavior in the shim. */
function clusterDirectSource(id) {
  const a = voiceState.audio;
  const bands = { 1: 'FM1', 2: 'FM2', 3: 'FM AST', 4: 'AM', 5: 'AM AST',
                  9: 'SAT1', 10: 'SAT2', 11: 'SAT3' };
  const setBand = band => {
    a.band = band; a.bandLabel = bands[band] || a.bandLabel;
    const mem = (a.bandMem || {})[band] || {};
    if (mem.freq) { a.freq = mem.freq; a.preset = mem.preset; }
    if (mem.chan) {
      a.preset = mem.preset;
      if (typeof VR_SIRIUS !== 'undefined') {
        const c = VR_SIRIUS.find(x => x[0] === mem.chan);
        voiceState.sirius.chan = mem.chan;
        voiceState.sirius.preset = mem.preset;
        voiceState.sirius.name = c ? c[1] : '';
      }
    }
  };
  hostEvent('source', id);
  // CD with no disc: AS CD() hosts cdNoDisc and does not switch;
  // don't lie in the mirror (cluster optimistic label reverts).
  if (id === 'cd' && state.cd && state.cd.present === false) return;
  // BT with no connected phone: AS directSource refuses the
  // switch (Media.as No-BT gate); mirror stays on the real source.
  if (id === 'bt' && persist.phone && persist.phone.connected === false) return;
  if (id === 'am') { a.source = 'Radio'; setBand(a.lastAm || 4); }
  else if (id === 'fm') { a.source = 'Radio'; setBand(a.lastFm || 1); }
  else if (id === 'sirius') { a.source = 'Sirius'; setBand(a.lastSat || 9); }
  else if (id === 'cd') a.source = 'CD';
  else if (id === 'usb') a.source = 'USB';
  else if (id === 'bt') a.source = 'BT';
  else if (id === 'sd') a.source = 'SD';
  else if (id === 'linein') a.source = 'LineIn';
  else return;
  a.power = true;
  voiceState._keypad = false;
  log('cluster source direct -> ' + id);
}
/* Touchscreen/voice/cluster source switch -> mirror + cluster
   . AS MediaUtil.setResource is the single
   funnel for all source switches (touchscreen MediaCommands,
   voice, cluster directSource) and now reports
   syncHost('sourceState', resource, band, 'auxSrcId|DeviceType').
   Resource: 0 AMFM (band 1/2/3/6 FM, 4/5 AM), 1 CD, 2 Sirius
   (band 9/10/11), 8 AUX (auxSrcId 1 USB, 2 SD, 3 BTStereo,
   4 LineIn, 5 AVLineIn -- MediaShim USB/SD/BTStereo/LineIn).
   Updates voiceState.audio (the clusterBroadcast source) with
   remembered band freq/chan, then broadcasts immediately; the
   500ms heartbeat would catch it anyway. No fake taps. */
function clusterSourceState(resource, band, aux) {
  try {
    const a = voiceState.audio;
    const bands = { 1: 'FM1', 2: 'FM2', 3: 'FM AST', 4: 'AM', 5: 'AM AST',
                    6: 'FM', 9: 'SAT1', 10: 'SAT2', 11: 'SAT3' };
    const applyBand = () => {
      if (!bands[band]) return;
      a.band = band; a.bandLabel = bands[band];
      if (band === 4 || band === 5) a.lastAm = band;
      else if (band >= 9) a.lastSat = band;
      else a.lastFm = band;
      const mem = (a.bandMem || {})[band] || {};
      if (mem.freq) { a.freq = mem.freq; a.preset = mem.preset; }
      if (mem.chan) {
        a.preset = mem.preset;
        if (typeof VR_SIRIUS !== 'undefined') {
          const ch = VR_SIRIUS.find(x => x[0] === mem.chan);
          voiceState.sirius.chan = mem.chan;
          voiceState.sirius.preset = mem.preset;
          voiceState.sirius.name = ch ? ch[1] : '';
        }
      }
    };
    if (resource === 0) { a.source = 'Radio'; applyBand(); }
    else if (resource === 1) a.source = 'CD';
    else if (resource === 2) { a.source = 'Sirius'; applyBand(); }
    else if (resource === 8) {
      const auxId = Number(String(aux).split('|')[0]);
      a.source = { 1: 'USB', 2: 'SD', 3: 'BT', 4: 'LineIn', 5: 'LineIn' }[auxId] || 'USB';
    } else return;
    log('sourceState resource=' + resource + ' band=' + band +
        ' aux=' + aux + ' -> mirror ' + a.source);
    if (WINMODE !== 'debug' && persist.lastSource !== a.source)
      savePersist({ lastSource: a.source });
    btSourceChanged(a.source === 'BT'); // OpenAsync / close real BT
    clusterBroadcast();
  } catch (e) { log('sourceState err: ' + e); }
}
/* FM/AM/Sirius metadata must match SYNC exactly .
   SYNC's fake lineup + rotating songs live in the AS shim
   (MediaData.as songs, MediaUtil.pickSong: 3-minute bucket of
   getTimer(), seed = round(freq*10) radio / chan+songSkip Sirius).
   JS mirrors that one lineup (VR_STATIONS/VR_SIRIUS songs verbatim)
   and replicates pickSong, anchored at AS 'ready' (state._swfReadyAt,
   set in syncHost) so rotation flips with SYNC's. Current
   station/channel comes from AS itself: PersistShim's asState
   snapshot (300ms after every announceTuner) carries
   media.band/freq/siriusChan/tuner.* -- clusterTunerState applies
   it to the mirror, so touchscreen tuning moves the cluster too.
   Known JS-only gap: AS sat.songSkip (touchscreen Sirius song
   skip) is in neither asState nor any host call, so a skip can
   offset the cluster song until the next channel change; closing
   it needs an AS tunerState host call at next repack. */
function clusterPickSong(songs, seed) {
  if (!songs || !songs.length) return ['', ''];
  const elapsed = state._swfReadyAt ? Date.now() - state._swfReadyAt : 0;
  const bucket = Math.max(0, Math.floor(elapsed / 180000));
  let idx = (bucket + seed) % songs.length;
  if (idx < 0) idx += songs.length;
  return songs[idx];
}
function clusterLookupStation(band, freq) {
  // MediaUtil.lookupStation order: current band, then FM 1/2/3/6
  // or AM 4/5, freq match within 0.01. Null = off-lineup freq
  // (AS ps='', songs=[]; SYNC shows freq only).
  const order = (band === 4 || band === 5) ? [band, 4, 5]
                                             : [band, 1, 2, 3, 6];
  for (const b of order)
    for (const st of (VR_STATIONS[b] || []))
      if (Math.abs(st[0] - freq) < 0.01) return st;
  return null;
}
function clusterTunerState(flat) {
  try {
    if (!flat || flat['media.band'] == null) return;
    const a = voiceState.audio;
    a.bandMem = a.bandMem || {};
    for (const band of [1, 2, 3, 6, 4, 5, 9, 10, 11]) {
      const f = flat['media.tuner.' + band + '.freq'],
            ch = flat['media.tuner.' + band + '.chan'],
            pr = flat['media.tuner.' + band + '.preset'];
      if (f == null && ch == null && pr == null) continue;
      const mem = { ...(a.bandMem[band] || {}) };
      if (f != null) mem.freq = Number(f);
      if (ch != null) mem.chan = Number(ch);
      if (pr != null) mem.preset = Number(pr); // AS 31 = no preset
      a.bandMem[band] = mem;
    }
    if (flat['media.lastFmBand'] != null)
      a.lastFm = Number(flat['media.lastFmBand']);
    if (flat['media.lastAmBand'] != null)
      a.lastAm = Number(flat['media.lastAmBand']);
    if (flat['media.lastSatBand'] != null)
      a.lastSat = Number(flat['media.lastSatBand']);
    const band = Number(flat['media.band']);
    const bands = { 1: 'FM1', 2: 'FM2', 3: 'FM AST', 4: 'AM',
                    5: 'AM AST', 6: 'FM3', 9: 'SAT1', 10: 'SAT2',
                    11: 'SAT3' };
    if (bands[band]) { a.band = band; a.bandLabel = bands[band]; }
    const mem = a.bandMem[band] || {};
    if (mem.preset != null) a.preset = mem.preset;
    if (flat['media.freq'] != null) a.freq = Number(flat['media.freq']);
    else if (mem.freq != null) a.freq = mem.freq;
    // Sirius channel: AS curChannel reads tuner[band if SAT else
    // lastSatBand].chan; media.siriusChan is the same value.
    const satMem = a.bandMem[band >= 9 ? band : (a.lastSat || 9)] || {};
    const chan = flat['media.siriusChan'] != null
      ? Number(flat['media.siriusChan']) : satMem.chan;
    if (chan != null) {
      voiceState.sirius.chan = chan;
      if (satMem.preset != null) voiceState.sirius.preset = satMem.preset;
      if (typeof VR_SIRIUS !== 'undefined') {
        const c = VR_SIRIUS.find(x => x[0] === chan);
        voiceState.sirius.name = c ? c[1] : '';
      }
    }
  } catch (e) { log('tunerState err: ' + e); }
}
function clusterBroadcast() {
  if (!bc || WINMODE === 'debug') return;
  try {
    const aSrc = voiceState.audio, raw = aSrc.source;
    const phoneName = persist.phoneName || "My iPhone";
    let sourceId, sourceLabel;
    if (raw === 'Radio') {
      sourceId = (aSrc.band === 4 || aSrc.band === 5) ? 'am' : 'fm';
      sourceLabel = sourceId.toUpperCase();
    } else if (raw === 'Sirius') { sourceId = 'sirius'; sourceLabel = 'SIRIUS'; }
    else if (raw === 'BT') { sourceId = 'bt'; sourceLabel = 'Bluetooth Audio'; }
    else if (raw === 'CD') { sourceId = 'cd'; sourceLabel = 'CD'; }
    else if (raw === 'SD') { sourceId = 'sd'; sourceLabel = 'SD'; }
    else if (raw === 'LineIn') { sourceId = 'linein'; sourceLabel = 'Line In'; }
    else { sourceId = 'usb'; sourceLabel = phoneName; }
    const el = mediaAudio();
    const fmt = s => Math.floor(s / 60) + ':' +
      String(Math.floor(s % 60)).padStart(2, '0');
    const song = { title: '', artist: '', track: '', channel: '',
      time: '', playing: false, positionSec: 0, durationSec: 0 };
    if (sourceId === 'usb' || sourceId === 'sd') {
      const t = state.tracks[state.currentTrack];
      if (t) {
        song.title = t.title || ''; song.artist = t.artist || '';
        song.track = state.tracks.length
          ? (state.currentTrack + 1) + ' / ' + state.tracks.length : '';
        song.durationSec = Number(t.duration) || 0;
      }
      if (state._elemOwner !== 'cd' && el && el.src) {
        song.positionSec = el.currentTime || 0;
        if (el.duration) song.durationSec = el.duration;
        song.playing = !el.paused;
      }
    } else if (sourceId === 'cd') {
      const cd = state.cd, t = cd.tracks.find(x => x.n === cd.current);
      if (t) {
        song.title = t.title || '';
        song.artist = t.artist || cd.artist || '';
        song.track = cd.tracks.length ? cd.current + ' / ' + cd.tracks.length : '';
        song.durationSec = Number(t.durationSec) || 0;
      }
      song.positionSec = state._elemOwner === 'cd' && el
        ? (el.currentTime || cd.position || 0) : (cd.position || 0);
      song.playing = !!cd.playing;
    } else if (sourceId === 'am' || sourceId === 'fm') {
      // Exact SYNC metadata: PS name + rotating artist/title
      // (MediaUtil.stationSong seed round(freq*10)). Off-lineup
      // freq: AS ps/songs empty, SYNC shows freq only (fmtFreq).
      const st = clusterLookupStation(aSrc.band, aSrc.freq);
      if (st) {
        const pair = clusterPickSong(st[2], Math.round(st[0] * 10));
        song.artist = pair[0]; song.title = pair[1];
        song.channel = st[1];
      } else {
        song.channel = sourceId === 'am'
          ? String(Math.round(aSrc.freq))
          : (Math.round(aSrc.freq * 10) / 10).toFixed(1);
      }
      song.playing = !!aSrc.power;
    } else if (sourceId === 'sirius') {
      // Exact SYNC metadata: channel name + rotating artist/title
      // (MediaUtil.channelSong seed chan+songSkip; songSkip gap
      // noted at clusterPickSong). Unknown chan falls back to
      // ch 2, mirroring MediaUtil.curChannel.
      const chans = typeof VR_SIRIUS !== 'undefined' ? VR_SIRIUS : [];
      const ch = chans.find(c => c[0] === voiceState.sirius.chan) ||
                 chans.find(c => c[0] === 2);
      if (ch) {
        const pair = clusterPickSong(ch[2], ch[0]);
        song.artist = pair[0]; song.title = pair[1];
        song.channel = ch[1];
      } else song.channel = voiceState.sirius.name || '';
      song.playing = !!aSrc.power;
    }
    // bt/linein: title/artist stay blank on cluster by default
    // (authentic cluster BT screen, the user). Debug More toggle
    // btClusterMeta ON: title/artist like USB, device name on top.
    // Debug entertainment label always gets the real BT title.
    if (sourceId === 'bt' && btClusterEnabled()) {
      song.title = state.bt.title || ''; song.artist = state.bt.artist || '';
      song.channel = state.bt.device || 'Bluetooth Audio';
      song.durationSec = Number(state.bt.duration) || 0;
      song.positionSec = Number(state.bt.elapsed) || 0;
      song.playing = !!state.bt.playing;
    }
    const debugTitle = sourceId === 'bt' ? (state.bt.title || '') : song.title;
    if (song.durationSec > 0 || song.positionSec > 0)
      song.time = fmt(song.positionSec);
    const pc = persist.climate || {}, vc = voiceState.climate;
    const climPower = pc.power ?? vc.power;
    const climAuto = pc.auto ?? vc.auto;
    const climate = {
      temp: pc.driverTemp ?? vc.temp,
      passTemp: pc.passTemp ?? pc.driverTemp ?? vc.temp,
      fan: pc.fan ?? vc.fan, power: climPower, auto: climAuto,
      dual: !!pc.dual, mode: pc.mode ?? vc.mode,
      state: !climPower ? 'off' : climAuto ? 'auto' : 'manual' };
    const call = { ...(state.call || { state: 'idle' }) };
    // Voice toggles own mute/hold/privacy in this backend; AS
    // phoneState writes both mirrors, so prefer voice while in call.
    if (voiceState.phone.inCall) {
      call.muted = !!voiceState.phone.muted;
      call.hold = !!voiceState.phone.hold;
      call.privacy = !!voiceState.phone.privacy;
      if (!call.name) call.name = voiceState.phone.callName || '';
      if (!call.number) call.number = voiceState.phone.callNumber || '';
    }
    call.active = call.state === 'active';
    call.incoming = state.lastIncomingAnnouncement || '';
    if (state.valet) song.playing = false;
    bc.postMessage({ t: 'clusterState', s: {
      song, debugTitle, source: raw, sourceId, sourceLabel,
      btClusterMeta: btClusterEnabled(),
      valet: !!state.valet, entOff: !!state.valet,
      bandLabel: aSrc.bandLabel, preset: aSrc.preset,
      phoneName, climate,
      heading: state.heading, outsideTempF: state.outsideTempF,
      call, ts: Date.now(),
    }});
  } catch (e) { log('cluster broadcast err: ' + e); }
}
if (bc && WINMODE !== 'debug') {
  setInterval(clusterBroadcast, 500); // heartbeat; cluster dirty-checks
  bc.addEventListener('message', e => {
    const m = e.data || {}; if (m.t !== 'clusterCmd') return;
    if (m.cmd === 'temp') {
      const t = Math.max(60, Math.min(90, Math.round(Number(m.value) || 0)));
      const dual = !!(persist.climate && persist.climate.dual);
      voiceState.climate.temp = t;
      savePersist({ climate: { ...(persist.climate || {}), driverTemp: t,
        ...(dual ? {} : { passTemp: t }) } });
      // Direct climate/set (proven format) instead of vrClimatePublish:
      // no forceState('Climate') screen yank, no passTemp clobber in dual.
      hostEvent('climate', 'set',
        'driverTemp=' + t + (dual ? '' : '&passTemp=' + t));
    } else if (m.cmd === 'fan') {
      // Fan via proven climate/set format (fan= in restoreAsState /
      // vrClimatePublish / ClimateShim press 11/12). Manual fan
      // leaves AUTO, matching ClimateShim code 11/12 behavior.
      const f = Math.max(0, Math.min(7, Math.round(Number(m.value) || 0)));
      voiceState.climate.fan = f; voiceState.climate.auto = false;
      savePersist({ climate: { ...(persist.climate || {}), fan: f, auto: false } });
      hostEvent('climate', 'set', 'fan=' + f + '&auto=0');
    } else if (m.cmd === 'source') {
      // Direct switch, no fake taps / no Media-screen yank .
      const v = String(m.value || '').toLowerCase();
      const phoneName = (persist.phoneName || "My iPhone").toLowerCase();
      const id = v === 'bluetooth audio' ? 'bt'
        : v === phoneName ? 'usb'
        : v === 'line in' ? 'linein' : v;
      if (['am', 'fm', 'sirius', 'cd', 'usb', 'bt', 'sd', 'linein']
          .includes(id)) clusterDirectSource(id);
    } else if (m.cmd === 'hangup') {
      hostEvent('phone', 'hangup'); callEndedFx('cluster hangup');
    } else if (m.cmd === 'accept') {
      // AS Bootstrap phone/answer -> PhoneAnswer (native plugin
      // call); active arrives via phoneState, never faked here.
      hostEvent('phone', 'answer');
    } else if (m.cmd === 'reject') {
      hostEvent('phone', 'hangup'); callEndedFx('cluster reject');
    } else if (m.cmd === 'mute' || m.cmd === 'privacy') {
      // Cluster->SYNC : mirrors alone never reached AS, so the SYNC
      // dialer button/LED never changed. The cluster sends the
      // DESIRED state (value 1/0, from its broadcast call object)
      // and we forward it absolute -- phone/mute '1'|'0',
      // phone/privacy '1'|'0' -- never a bare toggle, which
      // desyncs if touchscreen/voice changed it first. AS
      // fireCallState reports phoneState back and overwrites
      // these optimistic mirrors. No value (old cluster) falls
      // back to toggling the current mirror.
      if (!voiceState.phone.inCall) {
        log('cluster ' + m.cmd + ' ignored: not in call (inCall=false)');
      } else {
        const cur = m.cmd === 'mute' ? voiceState.phone.muted
                                     : voiceState.phone.privacy;
        const desired = m.value == null ? !cur
          : (m.value === 1 || m.value === '1' || m.value === true);
        if (m.cmd === 'mute') {
          voiceState.phone.muted = desired;
          if (state.call) state.call.muted = desired;
          hostEvent('phone', 'mute', desired ? '1' : '0');
        } else {
          voiceState.phone.privacy = desired;
          voiceState.phone.handsFree = !desired;
          if (state.call) state.call.privacy = desired;
          hostEvent('phone', 'privacy', desired ? '1' : '0');
        }
      }
    } else if (m.cmd === 'hold') {
      if (!voiceState.phone.inCall) {
        log('cluster hold ignored: not in call (inCall=false)');
      } else {
        voiceState.phone.hold = !voiceState.phone.hold;
        if (state.call) state.call.hold = voiceState.phone.hold;
        hostEvent('phone', 'hold');
      }
    }
    clusterBroadcast();
  });
}
window.__sync2.clusterBroadcast = clusterBroadcast;
