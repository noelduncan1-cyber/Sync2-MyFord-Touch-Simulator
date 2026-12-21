'use strict';
/* Real Bluetooth Audio backend : bundled embedded Python + pywinrt in bt/bt-bundle.zip,
 * materialised to the temp cache and spawned by server.js -- the user
 * installs nothing, Phone Link is never touched (A2DP/AMS are
 * separate profiles from Phone Link's HFP/MAP/PBAP).
 * Lifecycle: spawn+StartAsync on SYNC open (backend does Start for
 * paired A2DP sources), OpenAsync on Bluetooth Audio source select,
 * close on source-away, dispose/quit on app exit.
 * Env: SYNC_BT=0 disable; SYNC_BT_FAKE=1 synthetic state (headless
 * proof only, never on the Dell); SYNC_BT_DIR override cache dir.
 * Diagnostics: every action and diagnostic state transition goes
 * through the injected log callback; server.js persists those lines
 * to userData/launch.log. Errors are separate by channel
 * (backend/a2dp/open/amsAdvertise/ams/control) so one subsystem
 * succeeding cannot erase another subsystem's failure. */
const fs = require('fs'), path = require('path'), os = require('os'),
      crypto = require('crypto'), zlib = require('zlib');
const { spawn } = require('child_process');

/* Minimal zip extractor (store + deflate) for our own bundle --
 * no dependency, no PowerShell. Central-directory driven. */
function extractZip(zipPath, destDir) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('bt bundle: no zip EOCD');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('bt bundle: bad central dir');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    off += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const target = path.normalize(path.join(destDir, name));
    if (!target.startsWith(path.normalize(destDir))) continue; // zip-slip guard
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 0 ? comp
      : method === 8 ? zlib.inflateRawSync(comp)
      : (() => { throw new Error('bt bundle: zip method ' + method); })();
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  }
}

const BT_ERROR_CHANNELS = ['backend', 'a2dp', 'open', 'amsAdvertise',
  'ams', 'control', 'duck', 'volume'];
function btErrorSummary(errors) {
  return BT_ERROR_CHANNELS.filter(c => errors && errors[c])
    .map(c => c + ': ' + errors[c]).join('; ');
}

function createBt({ appDir, log }) {
  const fake = process.env.SYNC_BT_FAKE === '1';
  const enabled = process.env.SYNC_BT !== '0' &&
    (process.platform === 'win32' || fake);
  const initialErrors = Object.fromEntries(
    BT_ERROR_CHANNELS.map(c => [c, '']));
  if (!enabled)
    initialErrors.backend = 'disabled (non-Windows or SYNC_BT=0)';
  let state = { available: false, started: false, opened: false,
    device: '', devices: [], a2dpStatus: 'unknown', a2dpSources: 0,
    a2dpStartedSources: 0, noA2dpSource: false,
    title: '', artist: '', album: '', playing: false, duration: 0,
    elapsed: 0, ams: false, lastControl: '', ducked: false,
    duckLevel: 1, duckDetail: '', volume: null, volumeDetail: '',
    lastEvent: '', errors: initialErrors,
    error: btErrorSummary(initialErrors), fake };
  let proc = null, restarts = 0, disposed = false, openWanted = false;
  let volumeWanted = null; // SYNC wheel level, retained across backend restart
  let lastDiagSig = '';

  function diagnosticSig(s) {
    return JSON.stringify([s.available, s.started, s.opened, s.device,
      s.devices, s.a2dpStatus, s.a2dpSources, s.a2dpStartedSources,
      s.noA2dpSource, s.ams, s.errors, s.title, s.artist, s.playing,
      s.lastControl, s.ducked, s.duckLevel, s.duckDetail, s.volume,
      s.volumeDetail, s.lastEvent]);
  }
  function logState(reason) {
    const sig = diagnosticSig(state);
    if (sig === lastDiagSig) return;
    lastDiagSig = sig;
    log('state ' + reason +
      ' available=' + state.available +
      ' started=' + state.started +
      ' opened=' + state.opened +
      ' a2dpStatus=' + state.a2dpStatus +
      ' a2dpSources=' + state.a2dpSources +
      ' a2dpStartedSources=' + state.a2dpStartedSources +
      ' noA2dpSource=' + state.noA2dpSource +
      ' device=' + JSON.stringify(state.device || '') +
      // Attribution fields early: lastEvent/errors must survive
      // even if a downstream log cap truncates the verbose tail
      // (duck/volume session inventories) -- they were at the
      // end and got sliced off launch.log at 1200 chars.
      ' lastEvent=' + JSON.stringify(state.lastEvent || '') +
      ' errors=' + JSON.stringify(state.errors || {}) +
      ' devices=' + JSON.stringify(state.devices || []) +
      ' ams=' + state.ams +
      ' title=' + JSON.stringify(state.title || '') +
      ' artist=' + JSON.stringify(state.artist || '') +
      ' playing=' + state.playing +
      ' lastControl=' + JSON.stringify(state.lastControl || '') +
      ' ducked=' + state.ducked + ' duckLevel=' + state.duckLevel +
      ' duckDetail=' + JSON.stringify(state.duckDetail || '') +
      ' volume=' + state.volume +
      ' volumeDetail=' + JSON.stringify(state.volumeDetail || ''));
  }
  function updateState(patch, reason) {
    const errors = { ...state.errors, ...((patch && patch.errors) || {}) };
    state = { ...state, ...patch, errors,
              error: btErrorSummary(errors) };
    logState(reason || 'update');
    return state;
  }

  function materialise() {
    const zip = path.join(appDir, 'bt', 'bt-bundle.zip');
    const script = path.join(appDir, 'bt', 'bt_backend.py');
    if (!fs.existsSync(zip)) throw new Error('bt bundle missing: ' + zip);
    const hash = crypto.createHash('sha256')
      .update(fs.readFileSync(zip)).update(fs.readFileSync(script))
      .digest('hex').slice(0, 12);
    const dir = process.env.SYNC_BT_DIR ||
      path.join(os.tmpdir(), 'sync2-bt-' + hash);
    const marker = path.join(dir, '.sync2-bt-ready');
    if (!fs.existsSync(marker)) {
      fs.mkdirSync(dir, { recursive: true });
      extractZip(zip, dir);
      fs.copyFileSync(script, path.join(dir, 'bt_backend.py'));
      fs.writeFileSync(marker, hash);
    }
    return dir;
  }

  function send(obj) {
    if (fake) {
      log('command ' + obj.cmd + (obj.action ? ' ' + obj.action : '') +
          ' (fake backend)');
      fakeCmd(obj);
      return true;
    }
    if (proc && proc.stdin.writable) {
      proc.stdin.write(JSON.stringify(obj) + '\n');
      log('command sent ' + obj.cmd +
          (obj.action ? ' ' + obj.action : ''));
      return true;
    }
    log('command NOT sent ' + obj.cmd +
        (obj.action ? ' ' + obj.action : '') +
        ': backend process unavailable' +
        (openWanted ? ' (open intent retained for restart)' : ''));
    return false;
  }
  function fakeCmd(obj) {
    // Headless proof state only (SYNC_BT_FAKE=1); real Dell path is
    // the Python backend. Title/artist here are test fixtures.
    if (obj.cmd === 'open') updateState({ available: true,
      started: true, opened: true, ams: true, device: "My iPhone",
      devices: ["My iPhone"], a2dpStatus: 'source-found',
      a2dpSources: 1, a2dpStartedSources: 1, noA2dpSource: false,
      title: 'Fake Test Song', artist: 'Fake Test Artist',
      album: 'Fake Album', playing: true, duration: 200, elapsed: 42,
      errors: { a2dp: '', open: '', ams: '', control: '' } }, 'fake-open');
    else if (obj.cmd === 'close') updateState(
      { opened: false, playing: false, ducked: false, duckLevel: 1,
        errors: { open: '', duck: '' } }, 'fake-close');
    else if (obj.cmd === 'duck') updateState(
      { ducked: true, duckLevel: obj.level ?? 0.25,
        duckDetail: 'fake session-only duck',
        errors: { duck: '' } }, 'fake-duck');
    else if (obj.cmd === 'unduck') updateState(
      { ducked: false, duckLevel: 1, duckDetail: 'fake restored',
        errors: { duck: '' } }, 'fake-unduck');
    else if (obj.cmd === 'volume') updateState(
      { volume: obj.level, volumeDetail: 'fake session-only volume',
        errors: { volume: '' } }, 'fake-volume');
    else if (obj.cmd === 'control') {
      const patch = { errors: { control: '' } };
      if (obj.action === 'pause') patch.playing = false;
      else if (obj.action === 'play' || obj.action === 'toggle')
        patch.playing = obj.action === 'play' ? true : !state.playing;
      else if (obj.action === 'next') patch.title = 'Fake Test Song 2';
      else if (obj.action === 'prev') patch.title = 'Fake Test Song';
      updateState(patch, 'fake-control');
    }
  }

  function start() {
    if (disposed) return;
    if (!enabled) { logState('disabled'); return; }
    if (fake) { updateState({ available: true, started: true,
      device: "My iPhone", devices: ["My iPhone"],
      a2dpStatus: 'source-found', a2dpSources: 1,
      a2dpStartedSources: 1, noA2dpSource: false }, 'fake-start'); return; }
    try {
      const dir = materialise();
      const exe = path.join(dir, 'python.exe');
      proc = spawn(exe, ['-u', path.join(dir, 'bt_backend.py')],
        { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      log('backend spawned pid=' + proc.pid + ' dir=' + dir);
      updateState({ errors: { backend: '' } }, 'backend-spawned');
      proc.on('error', e => {
        const detail = String(e && e.message || e);
        updateState({ started: false, opened: false, ams: false,
          a2dpStatus: 'error', noA2dpSource: false,
          errors: { backend: 'backend process error: ' + detail } },
          'backend-process-error');
        log('backend process error: ' + detail);
      });
      if (proc.stdin) proc.stdin.on('error', e =>
        log('backend stdin error: ' + String(e && e.message || e)));
      let buf = '';
      proc.stdout.on('data', d => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          try {
            const msg = JSON.parse(line);
            if (msg.event === 'state') {
              const { event, ...rest } = msg;
              updateState(rest, 'backend');
            } else log('backend event: ' + line.slice(0, 1000));
          } catch (e) { log('backend line: ' + line.slice(0, 1000)); }
        }
      });
      proc.stderr.on('data', d =>
        log('backend stderr: ' + String(d).trim().slice(0, 2000)));
      proc.on('exit', code => {
        proc = null;
        updateState({ started: false, opened: false, ams: false,
          a2dpStatus: 'unknown', a2dpStartedSources: 0,
          noA2dpSource: false,
          errors: { backend: 'backend exited with code ' + code } },
          'backend-exit');
        log('backend exited ' + code +
            (disposed ? ' (dispose)' :
             restarts < 3 ? ' (restart ' + (restarts + 1) + '/3 in 2s)' :
             ' (restart limit reached)'));
        if (!disposed && restarts < 3) {
          restarts++;
          setTimeout(() => { start();
            if (volumeWanted != null) send({ cmd: 'volume', level: volumeWanted });
            if (openWanted) send({ cmd: 'open' }); }, 2000);
        }
      });
      if (volumeWanted != null) send({ cmd: 'volume', level: volumeWanted });
      if (openWanted) send({ cmd: 'open' });
    } catch (e) {
      const detail = String(e && e.message || e);
      updateState({ available: false, started: false, opened: false,
        ams: false, a2dpStatus: 'error', noA2dpSource: false,
        errors: { backend: 'backend start failed: ' + detail } },
        'backend-start-failed');
      log('backend start failed: ' + detail);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    log('dispose requested');
    try { send({ cmd: 'quit' }); } catch (e) {}
    if (proc) { const p = proc; proc = null;
      setTimeout(() => { try { p.kill(); } catch (e) {} }, 1500); }
    updateState({ started: false, opened: false, ams: false,
      a2dpStartedSources: 0 }, 'dispose');
  }
  process.on('exit', dispose);

  function handle(req, res, url) {
    const json = (code, obj) => { res.writeHead(code,
      { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'GET') return json(200, state);
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
      catch (e) { return json(400, { error: 'bad json' }); }
      const action = String(body.action || '');
      log('action requested ' + (action || '(empty)'));
      if (action === 'open') { openWanted = true; send({ cmd: 'open' }); }
      else if (action === 'close') { openWanted = false; send({ cmd: 'close' }); }
      else if (action === 'duck')
        send({ cmd: 'duck', level: Number(body.level) || 0.25 });
      else if (action === 'unduck') send({ cmd: 'unduck' });
      else if (action === 'volume') {
        const level = Number(body.level);
        if (!Number.isFinite(level))
          return json(400, { error: 'volume level required' });
        volumeWanted = Math.max(0, Math.min(1, level));
        send({ cmd: 'volume', level: volumeWanted });
      }
      else if (['play', 'pause', 'toggle', 'next', 'prev'].includes(action))
        send({ cmd: 'control', action });
      else {
        log('action rejected: unknown action ' + action);
        return json(400, { error: 'unknown action ' + action });
      }
      json(200, { ok: true, state });
    });
  }

  start(); // SYNC open = advertise sink (backend StartAsync)
  return { handle, dispose, getState: () => state,
           open: () => { log('action requested open');
                         openWanted = true; send({ cmd: 'open' }); },
           close: () => { log('action requested close');
                          openWanted = false; send({ cmd: 'close' }); },
           control: a => { log('action requested ' + a);
                           send({ cmd: 'control', action: a }); },
           duck: level => { log('action requested duck');
                            send({ cmd: 'duck', level: level ?? 0.25 }); },
           unduck: () => { log('action requested unduck');
                           send({ cmd: 'unduck' }); },
           volume: level => { log('action requested volume');
             volumeWanted = Math.max(0, Math.min(1, Number(level) || 0));
             send({ cmd: 'volume', level: volumeWanted }); } };
}

module.exports = { createBt, extractZip, btErrorSummary, BT_ERROR_CHANNELS };
