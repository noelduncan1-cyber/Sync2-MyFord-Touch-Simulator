// SYNC 2 fake-backend host server. Serves our UI + the user's extracted SYNC
// tree (read-only) + update-package assets + a local music folder.
// Env: SYNC_FS (extracted-fs path), SYNC_MUSIC_DIR, PORT.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const APP = __dirname;
// extracted-fs location: env override, else first existing candidate.
// Dev: host-app/../extracted-fs. Packaged (APP=.../win-unpacked/resources/app.asar):
// resources/extracted-fs, win-unpacked/extracted-fs, host-app/extracted-fs,
// or SYNC2-work/extracted-fs beside host-app (the documented layout).
const SYNC_FS = process.env.SYNC_FS || [
  process.env.PORTABLE_EXECUTABLE_DIR &&
    path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'extracted-fs'),
  path.join(process.cwd(), 'extracted-fs'),
  path.join(APP, 'extracted-fs'),
  path.join(APP, '..', 'extracted-fs'),
  path.join(APP, '..', '..', 'extracted-fs'),
  path.join(APP, '..', '..', '..', 'extracted-fs'),
  path.join(APP, '..', '..', '..', '..', 'extracted-fs'),
].filter(Boolean).find(p => fs.existsSync(path.join(p, '8inchSkins'))) || path.join(APP, '..', 'extracted-fs');
const MUSIC_DIR = process.env.SYNC_MUSIC_DIR || path.join(os.homedir(), 'Music');
/* Durable state (settings + library cache). Electron main passes
   SYNC_STATE_FILE in userData; dev/headless default beside homedir.
   This exists because Electron picks a random localhost port each
   launch, so renderer localStorage (per-origin) does NOT survive
   exit/relaunch. State file is the source of truth. */
// Lazy: Electron main sets SYNC_STATE_FILE after requiring this module.
const stateFile = () => process.env.SYNC_STATE_FILE ||
  path.join(os.homedir(), '.sync2-host-state.json');
/* Persistent diagnostics beside sync2-state.json (Electron userData):
   launch.log is the file the maintainer can inspect after a Dell run.
   Evaluated per write because Electron sets SYNC_STATE_FILE after
   requiring this module. Logging must never break the server. */
function appendLaunchLog(kind, msg) {
  try {
    const file = path.join(path.dirname(stateFile()), 'launch.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Cap must stay well above a full BT state line: at 1200 the
    // tail (lastEvent/errors, the drop-attribution evidence) was
    // truncated off exactly when duck/volume detail was long.
    fs.appendFileSync(file, new Date().toISOString() + ' ' + kind + ' ' +
      String(msg == null ? '' : msg).replace(/[\r\n]+/g, ' ').slice(0, 8000) + '\n');
  } catch (e) { /* diagnostics only */ }
}
let stateCache = null;
function readState() {
  if (stateCache) return stateCache;
  try { stateCache = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); }
  catch (e) { stateCache = {}; }
  if (!stateCache || typeof stateCache !== 'object') stateCache = {};
  return stateCache;
}
function writeState() {
  try {
    const f = stateFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(stateCache));
    fs.renameSync(tmp, f);
  } catch (e) { console.log('[state] write err', e.message); }
}
function mergeState(patch) {
  const st = readState();
  // Deep-merge small settings bags so a stale nested copy from one
  // window can't clobber fields the other window just saved.
  const DEEP = new Set(['phone', 'climate', 'display', 'dm']);
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === null) delete st[k];
    else if (DEEP.has(k) && v && typeof v === 'object' && !Array.isArray(v) &&
             st[k] && typeof st[k] === 'object')
      st[k] = { ...st[k], ...v };
    else st[k] = v;
  }
  writeState(); return st;
}
function readBody(req, cb, limit) {
  const chunks = []; let size = 0, over = false;
  req.on('data', c => { size += c.length;
    if (size < (limit || 32*1024*1024)) chunks.push(c); else over = true; });
  req.on('end', () => { if (over) return cb(null);
    try { cb(JSON.parse(Buffer.concat(chunks).toString() || '{}')); }
    catch (e) { cb(null); } });
}
const json = (res, code, obj) => { res.writeHead(code, {'Content-Type':'application/json'});
  res.end(JSON.stringify(obj)); };
const MIME = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.json':'application/json',
  '.wasm':'application/wasm', '.swf':'application/x-shockwave-flash', '.mp4':'video/mp4',
  '.mp3':'audio/mpeg', '.m4a':'audio/mp4', '.flac':'audio/flac', '.wav':'audio/wav', '.ogg':'audio/ogg',
  '.bmp':'image/bmp', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.xml':'text/xml',
  '.txt':'text/plain', '.opus':'audio/ogg', '.aac':'audio/aac', '.wma':'audio/x-ms-wma', '.aiff':'audio/aiff', '.aif':'audio/aiff', '.ttf':'font/ttf', '.webm':'video/webm', '.adpcm':'application/octet-stream', '.pcm':'application/octet-stream' };
function resolveCase(file) {
  // WinCE filesystem is case-insensitive; AS2 asks for Apps/VUI/... but
  // the tree has Apps/Vui/... Resolve each segment case-insensitively.
  if (fs.existsSync(file)) return file;
  const parts = file.split(path.sep); let cur = parts[0] === '' ? '/' : parts[0];
  for (let i = 1; i < parts.length; i++) {
    if (!parts[i]) continue;
    let ents = []; try { ents = fs.readdirSync(cur); } catch (e) { return file; }
    const hit = ents.find(e => e.toLowerCase() === parts[i].toLowerCase());
    if (!hit) return file;
    cur = path.join(cur, hit);
  }
  return cur;
}
function sendFile(req, res, file) {
  file = resolveCase(file);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('not found: ' + file); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m[1] ? parseInt(m[1]) : 0, end = Math.min(m[2] ? parseInt(m[2]) : st.size - 1, st.size - 1);
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else if (/gzip/.test(req.headers['accept-encoding'] || '') &&
               /\.(json|js|css|html|wasm|swf|xml|txt)$/.test(file) && st.size > 4096) {
      res.writeHead(200, { 'Content-Type': type, 'Content-Encoding': 'gzip',
        'Cache-Control': /(bootstrap\.swf|app\.js|index\.html|style\.css)$/.test(file) ? 'no-cache' : 'public, max-age=86400' });
      fs.createReadStream(file).pipe(zlib.createGzip()).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes',
        'Cache-Control': /(bootstrap\.swf|app\.js|index\.html|style\.css)$/.test(file) ? 'no-cache' : 'public, max-age=86400' }); // boot speed: SWFs/wasm/data cacheable
      fs.createReadStream(file).pipe(res);
    }
  });
}
function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(path.normalize(base)) ? p : null;
}
const AUDIO = ['.mp3', '.m4a', '.mp4', '.flac', '.wav', '.ogg', '.opus', '.aac', '.wma', '.aiff', '.aif'];
function scanMusic(dir, base, out, depth) {
  if (depth > 8 || out.length > 20000) return;
  let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  const coverEnt = ents.find(e => e.isFile() && /^(cover|folder|front|album)\.(jpe?g|png)$/i.test(e.name));
  const cover = coverEnt ? '/library-file/' + encodeURIComponent(path.relative(base, path.join(dir, coverEnt.name))) : '';
  for (const e of ents) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) scanMusic(full, base, out, depth + 1);
    else if (AUDIO.includes(path.extname(e.name).toLowerCase())) {
      let mtime = 0, size = 0;
      try { const st = fs.statSync(full); mtime = Math.round(st.mtimeMs); size = st.size; } catch (err) {}
      out.push({ file: e.name, folder: path.relative(base, dir) || 'Music',
                 rel: path.relative(base, full).split(path.sep).join('/'),
                 url: '/library-file/' + encodeURIComponent(path.relative(base, full)),
                 mtime, size, cover });
    }
  }
}
/* Local ASR (voice button + Hey SYNC wake): Electron Web Speech has
   no Google backend; whisper.cpp runs offline. Command model
   base.en-q5_1 (benchmark: small.en-q5_1 is ~4.5x base encode cost
   for no gain on clean speech — too slow per command on the Dell;
   base is ~2.4x tiny with much better names), wake model tiny.en
   (fast, segments frequent, prompt+fuzzy matcher); fallback chain so a
   partial deploy still works. asr/ extraResources -> resources/asr. */
const { spawn } = require('child_process');
// Command = small.en-q5_1 .
const ASR_MODELS = { command: ['ggml-small.en-q5_1.bin', 'ggml-base.en-q5_1.bin', 'ggml-tiny.en.bin'],
                     wake: ['ggml-small.en-q5_1.bin', 'ggml-base.en-q5_1.bin', 'ggml-tiny.en.bin'] };
const ASR_DIR = [process.env.SYNC_ASR_DIR, path.join(APP, 'asr'), path.join(APP, '..', 'asr'),
  path.join(APP, '..', '..', 'asr')].filter(Boolean).find(p =>
    ASR_MODELS.command.some(m => fs.existsSync(path.join(p, m)))) || path.join(APP, 'asr');
function asrAvailable(mode) {
  const exe = process.platform === 'win32'
    ? path.join(ASR_DIR, 'win64', 'Release', 'whisper-cli.exe')
    : path.join(ASR_DIR, 'whisper-cli');
  const modelName = (ASR_MODELS[mode] || ASR_MODELS.command)
    .find(m => fs.existsSync(path.join(ASR_DIR, m)));
  return { exe, model: modelName ? path.join(ASR_DIR, modelName) : '', modelName: modelName || '',
           ok: fs.existsSync(exe) && !!modelName };
}
/* Dynamic prompt bias: regenerated from the library index on every
   ASR request (libraryCache in state, updated on every rescan) plus
   the vocab the client posts from sendLibrary() after each scan/
   cache load. New tracks/artists are included automatically; no
   hardcoded library names. Whisper prompt cap ~224 tokens, so
   artists first, then albums, then titles, ~850 chars total. */
let asrVocab = [];
function asrPrompt(mode) {
  const names = [], seen = new Set();
  const add = v => { v = String(v || '').trim();
    if (v && v.length > 1 && !/^(unknown|various)/i.test(v) && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase()); names.push(v); } };
  asrVocab.forEach(add);
  const cache = readState().libraryCache;
  const tracks = (cache && Array.isArray(cache.tracks)) ? cache.tracks : [];
  tracks.forEach(t => add(t.artist));
  tracks.forEach(t => add(t.album));
  tracks.forEach(t => add(t.title));
  // Command-style prompt examples bias far better than a bare name
  // list: whisper expects natural sentences, so show it the exact
  // sentence shapes with real library names inside them.
  if (mode === 'wake') {
    // Short wake-focused prompt: long library prompt dilutes the
    // wake phrase. A couple of real names for one-breath commands.
    let wp = 'Hey SYNC. Hey SYNC, climate. Hey SYNC, phone. Hey SYNC, main menu. ' +
      'Hey SYNC, play artist' + (names[0] ? ' ' + names[0] : '') +
      '. Hey SYNC, play track' + (names[1] ? ' ' + names[1] : '') +
      '. Hey SYNC, shuffle all. Hey SYNC, what\'s playing?';
    return wp;
  }
  // Library examples FIRST, category/global commands LAST: whisper
  // continues the prompt, so ending on dozens of "Play ..." examples
  // made a bare "climate" arrive as "play climate" -> library
  // search. Ending on categories keeps bare category words bare.
  const tail = ' Hey SYNC. Main menu. Cancel. Help. Climate. Set temperature to 72 degrees. ' +
    'Fan speed 3. AC on. Phone. Call Mom. Radio. FM 101.1. Sirius. Channel 8. ' +
    'Browse. Voice settings. Shuffle all. What\'s playing? Line one. Line two. None of those. ' +
    'Call Alex Rivera. Call Brooke Lane.';
  let prompt = 'Play artist. Play album. Play track.';
  const kinds = ['Play artist ', 'Play album ', 'Play track '];
  names.forEach((n, i) => {
    const ex = ' ' + kinds[i % 3] + n + '.';
    if (prompt.length + ex.length + tail.length <= 850) prompt += ex;
  });
  return prompt + tail;
}
/* Resident whisper-server (same small.en-q5_1 model + prompt as the
   spawn-per-utterance CLI): model stays loaded, so wake segments and
   commands skip the ~190MB model load every time. Benchmark
   2026-12-17: parakeet/sensevoice/moonshine/vosk/turbo/medium none
   beat small.en+prompt on the user's names/far commands; turbo-q5 was
   >25s/clip on the VM. Windows dictation: WinRT predefined dictation
   is a Microsoft online service and needs MSIX package identity
   (this app is unpackaged); SAPI System.Speech is offline but
   lower-accuracy legacy dictation with no name biasing. So: keep
   small.en, make it resident. CLI spawn remains the fallback. */
const ASR_SERVER_PORT = 18123;
let asrServer = null, asrServerReady = null, asrChain = Promise.resolve();
function asrServerExe() {
  return process.platform === 'win32'
    ? path.join(ASR_DIR, 'win64', 'Release', 'whisper-server.exe')
    : path.join(ASR_DIR, 'whisper-server');
}
function ensureAsrServer() {
  if (process.env.SYNC_ASR_NO_SERVER === '1') return Promise.resolve(false);
  if (asrServerReady) return asrServerReady;
  const exe = asrServerExe();
  const { model } = asrAvailable('command');
  if (!fs.existsSync(exe) || !model) return Promise.resolve(false);
  asrServerReady = (async () => {
    try {
      asrServer = spawn(exe, ['-m', model, '--host', '127.0.0.1',
        '--port', String(ASR_SERVER_PORT), '-t', '4', '-ac', '512'],
        { cwd: path.dirname(exe), stdio: ['ignore', 'pipe', 'pipe'] });
      asrServer.on('exit', code => { console.log('[asr] whisper-server exited', code);
        asrServer = null; asrServerReady = null; });
      asrServer.stderr.on('data', d => {
        if (/listening|error/i.test(String(d))) console.log('[asr-server]', String(d).trim().slice(0, 200)); });
      const t0 = Date.now();
      while (Date.now() - t0 < 30000) {
        if (!asrServer) return false;
        try {
          const r = await fetch('http://127.0.0.1:' + ASR_SERVER_PORT + '/',
            { signal: AbortSignal.timeout(1000) });
          if (r.ok || r.status === 404) {
            console.log('[asr] whisper-server resident ready in', Date.now() - t0, 'ms');
            return true;
          }
        } catch (e) { /* not up yet */ }
        await new Promise(r => setTimeout(r, 250));
      }
      return false;
    } catch (e) { console.log('[asr] whisper-server start failed', e); return false; }
  })();
  return asrServerReady;
}
process.on('exit', () => { try { if (asrServer) asrServer.kill(); } catch (e) {} });
async function asrViaServer(wavBuf, mode) {
  if (!(await ensureAsrServer())) return null;
  const run = async () => {
    const fd = new FormData();
    fd.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'cmd.wav');
    fd.append('prompt', asrPrompt(mode));
    fd.append('response_format', 'json');
    fd.append('beam_size', '5');
    fd.append('language', 'en');
    fd.append('temperature', '0.0');
    const r = await fetch('http://127.0.0.1:' + ASR_SERVER_PORT + '/inference',
      { method: 'POST', body: fd, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('whisper-server ' + r.status);
    const j = await r.json();
    return String(j.text || '').replace(/\s+/g, ' ').trim();
  };
  const p = asrChain.then(run, run);
  asrChain = p.catch(() => {});
  return p;
}
function handleAsr(req, res, mode) {
  const chunks = []; let size = 0;
  req.on('data', c => { size += c.length; if (size < 8 * 1024 * 1024) chunks.push(c); });
  req.on('end', () => {
    const { exe, model, modelName, ok } = asrAvailable(mode);
    if (!ok) { res.writeHead(501, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'local ASR not bundled', asrDir: ASR_DIR })); }
    const wavBuf = Buffer.concat(chunks);
    const t0 = Date.now();
    asrViaServer(wavBuf, mode).then(text => {
      if (text == null) throw new Error('no resident server');
      console.log('[asr]', mode || 'command', modelName, (Date.now() - t0) + 'ms',
        'resident', JSON.stringify(text));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text, code: 0, model: modelName,
        ms: Date.now() - t0, engine: 'whisper-server-resident' }));
    }).catch(e => {
      console.log('[asr] resident unavailable, CLI fallback:', e.message);
      handleAsrCli(res, mode, exe, model, modelName, wavBuf, t0);
    });
  });
}
function handleAsrCli(res, mode, exe, model, modelName, wavBuf, t0) {
    const wav = path.join(os.tmpdir(), 'sync2-asr-' + Date.now() + '-' +
      Math.floor(Math.random() * 1e6) + '.wav');
    fs.writeFileSync(wav, wavBuf);
    // -ac 512: short commands don't need 768 audio ctx; bench showed
    // same transcripts ~25% faster. Wake: beam 1 (speed, fuzzy match).
    const args = ['-m', model, '-f', wav, '-nt', '-np', '-l', 'en', '-t', '4',
      '-bs', '5', '-ac', '512', '--prompt', asrPrompt(mode)];
    const p = spawn(exe, args, { cwd: path.dirname(exe) });
    let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
    const killer = setTimeout(() => { try { p.kill(); } catch (e) {} }, 30000);
    p.on('error', e => { clearTimeout(killer); try { fs.unlinkSync(wav); } catch (_) {}
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: String(e) })); });
    p.on('close', code => { clearTimeout(killer); try { fs.unlinkSync(wav); } catch (_) {}
      const text = out.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
      console.log('[asr]', mode || 'command', modelName, (Date.now() - t0) + 'ms', JSON.stringify(text));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ text, code, model: modelName, ms: Date.now() - t0,
        err: err.slice(-300), engine: 'whisper-cli-spawn' })); });
}
/* Real audio CD (Dell optical drive): detection + raw-sector rip streamed
   as WAV to the media element. See cd.js / cd/README.md.
   GET /api/cd/status, GET /api/cd/track/<n>.wav,
   POST /api/cd/transport {action:play|pause|stop|next|prev|track|prerip},
   POST /api/cd/eject. No disc / non-Windows -> status present:false and
   the SYNC CD source keeps its fake ABBA disc. */
const cd = require('./cd').createCd({ appDir: APP,
  log: (...a) => console.log('[cd]', ...a) });
/* Samantha SAPI TTS (Classic Voices Samantha Compact on the Dell):
   POST /api/tts {text} -> WAV, GET /api/tts/status. Non-Windows / no
   Samantha -> 501 {fallback:'speechSynthesis'} for app.js OS voice.
   See tts/tts.js + tts/sapi-tts.ps1 (extraResources -> resources/tts). */
const tts = require('./tts/tts').createTts({ appDir: APP,
  log: (...a) => console.log('[tts]', ...a) });
/* Real Bluetooth Audio (A2DP sink + AMS title/artist/controls):
   bundled embedded-Python backend spawned at server start (= SYNC
   open, StartAsync advertises sink to paired iPhone), OpenAsync on
   Bluetooth Audio source, dispose on exit. Phone Link untouched.
   GET /api/bt/status, POST /api/bt {action:open|close|duck|unduck|volume|play|pause|
   toggle|next|prev}. See bt/bt.js + bt/bt_backend.py. */
let bt = null;
function getBt() {
  if (!bt) bt = require('./bt/bt').createBt({ appDir: APP,
    log: (...a) => {
      const msg = a.map(x => typeof x === 'string' ? x :
        JSON.stringify(x)).join(' ');
      console.log('[bt]', msg);
      appendLaunchLog('bt', msg);
    } });
  return bt;
}

/* BT album art lookup (debug toggle, default off in app.js):
   AMS carries no artwork, so Gracenote-style: iTunes Search API
   by title/artist/album, strict normalized match, download 600px
   cover, cache on disk beside the state file (userData) so repeat
   songs/offline still show. No confident match -> art:'' (stock
   no-art screen, never a guessed cover). */
const crypto = require('crypto');
const btArtDir = () => path.join(path.dirname(stateFile()), 'bt-art');
const normMeta = v => String(v || '').toLowerCase()
  .replace(/\((feat|featuring|with)[^)]*\)/g, ' ')
  .replace(/\b(feat|featuring|remaster(ed)?|single version|album version)\b.*$/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const leadArtist = v => normMeta(String(v || '').split(/\s*(?:&|,| x | feat\.?| featuring )\s*/i)[0]);
let btArtIndex = null;
function btArtLoadIndex() {
  if (btArtIndex) return btArtIndex;
  try { btArtIndex = JSON.parse(fs.readFileSync(
    path.join(btArtDir(), 'index.json'), 'utf8')); }
  catch (e) { btArtIndex = {}; }
  return btArtIndex;
}
function btArtSaveIndex() {
  try { fs.mkdirSync(btArtDir(), { recursive: true });
    fs.writeFileSync(path.join(btArtDir(), 'index.json'),
      JSON.stringify(btArtIndex)); } catch (e) {}
}
async function btArtLookup(title, artist, album) {
  const key = [leadArtist(artist), normMeta(album), normMeta(title)].join('|');
  if (!normMeta(title) || !leadArtist(artist)) return { art: '', why: 'no-meta' };
  const idx = btArtLoadIndex();
  const hit = idx[key];
  if (hit && hit.file && fs.existsSync(path.join(btArtDir(), hit.file)))
    return { art: '/bt-art/' + hit.file, cached: true, matched: hit.matched };
  if (hit && hit.miss && Date.now() - hit.miss < 7 * 864e5)
    return { art: '', cached: true, why: 'miss-cached' };
  const term = encodeURIComponent((artist + ' ' + title).trim());
  const url = 'https://itunes.apple.com/search?term=' + term +
    '&entity=song&limit=25';
  const r = await fetch(url, { signal: AbortSignal.timeout(8000),
    headers: { 'User-Agent': 'SYNC2-PC/1.0' } });
  if (!r.ok) throw new Error('itunes ' + r.status);
  const j = await r.json();
  let best = null, bestScore = -1;
  for (const it of (j.results || [])) {
    if (!it.artworkUrl100) continue;
    let score = 0;
    if (normMeta(it.trackName) === normMeta(title)) score += 4;
    else if (normMeta(it.trackName).includes(normMeta(title)) ||
             normMeta(title).includes(normMeta(it.trackName))) score += 1;
    else continue;
    if (leadArtist(it.artistName) === leadArtist(artist)) score += 4;
    else if (normMeta(it.artistName).includes(leadArtist(artist))) score += 2;
    else continue;
    if (album && normMeta(it.collectionName) === normMeta(album)) score += 3;
    else if (album && normMeta(it.collectionName).includes(normMeta(album))) score += 1;
    if (score > bestScore) { bestScore = score; best = it; }
  }
  if (!best || bestScore < 8) {
    idx[key] = { miss: Date.now() }; btArtSaveIndex();
    appendLaunchLog('bt-art', 'miss ' + JSON.stringify({ title, artist, album, bestScore }));
    return { art: '', why: 'no-confident-match', bestScore };
  }
  const artUrl = best.artworkUrl100.replace(/100x100bb/, '600x600bb');
  const ar = await fetch(artUrl, { signal: AbortSignal.timeout(8000) });
  if (!ar.ok) throw new Error('art download ' + ar.status);
  const buf = Buffer.from(await ar.arrayBuffer());
  if (buf.length < 1024) throw new Error('art too small');
  const file = crypto.createHash('sha1').update(key).digest('hex') + '.jpg';
  fs.mkdirSync(btArtDir(), { recursive: true });
  fs.writeFileSync(path.join(btArtDir(), file), buf);
  idx[key] = { file, matched: best.artistName + ' - ' + best.trackName +
    ' (' + best.collectionName + ')', at: Date.now() };
  btArtSaveIndex();
  appendLaunchLog('bt-art', 'hit ' + idx[key].matched + ' score=' + bestScore);
  return { art: '/bt-art/' + file, cached: false, matched: idx[key].matched };
}

let pickedFiles = [];   // /api/library-files registry (see handler)
function createServer() {
  getBt(); // after Electron sets SYNC_STATE_FILE: BT logs land in userData
  return http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/api/cd' || url.startsWith('/api/cd/'))
      return cd.handle(req, res, url,
        new URLSearchParams(req.url.split('?')[1] || ''));
    if (url === '/api/tts' || url.startsWith('/api/tts/'))
      return tts.handle(req, res, url,
        new URLSearchParams(req.url.split('?')[1] || ''));
    if (url === '/api/bt' || url.startsWith('/api/bt/'))
      return getBt().handle(req, res, url);

    if (url === '/api/bt-art' && req.method === 'POST')
      return readBody(req, body => {
        btArtLookup(body && body.title, body && body.artist,
                    body && body.album)
          .then(out => json(res, 200, { ok: true, ...out }))
          .catch(e => { appendLaunchLog('bt-art', 'err ' + e.message);
            json(res, 200, { ok: false, art: '', why: e.message }); });
      });
    if (url.startsWith('/bt-art/')) {
      const f = safeJoin(btArtDir(), url.slice(8));
      if (!f) { res.writeHead(403); return res.end('forbidden'); }
      return sendFile(req, res, f);
    }
    if (url === '/api/asr' && req.method === 'GET') {
      const a = asrAvailable('command'), w = asrAvailable('wake');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ available: a.ok, asrDir: ASR_DIR,
        commandModel: a.modelName, wakeModel: w.modelName,
        vocabNames: asrVocab.length, promptChars: asrPrompt().length }));
    }
    if (url === '/api/asr' && req.method === 'POST')
      return handleAsr(req, res,
        new URLSearchParams(req.url.split('?')[1] || '').get('mode') === 'wake' ? 'wake' : 'command');
    if (url === '/api/asr-vocab' && req.method === 'POST')
      return readBody(req, body => {
        asrVocab = Array.isArray(body && body.names)
          ? body.names.map(String).slice(0, 2000) : [];
        console.log('[asr] vocab updated:', asrVocab.length, 'names from library index');
        json(res, 200, { ok: true, names: asrVocab.length });
      });
    if (url === '/api/splash-log' && req.method === 'POST')
      return readBody(req, body => {
        // Renderer splash diagnostics to disk (launch.log beside the
        // state file): Mercury splash died in ~1ms on the Dell while
        // headless played full length, and renderer log() never
        // reached a file .
        appendLaunchLog('splash',
          String((body && body.msg) || '').slice(0, 300));
        json(res, 200, { ok: true });
      });
    if (url === '/api/state' && req.method === 'GET')
      return json(res, 200, readState());
    if (url === '/api/state' && req.method === 'POST')
      return readBody(req, body => {
        if (!body) return json(res, 400, { error: 'bad json' });
        json(res, 200, { ok: true, state: mergeState(body) });
      });
    if (url === '/api/library-dir' && req.method === 'POST')
      return readBody(req, body => {
        const dir = body && body.dir;
        if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
          return json(res, 400, { error: 'not a directory: ' + dir });
        mergeState({ musicDir: dir });
        const out = []; scanMusic(dir, dir, out, 0);
        out.sort((a,b)=>a.rel.localeCompare(b.rel, undefined, {numeric:true}));
        json(res, 200, { dir, tracks: out, cache: readState().libraryCache || null });
      });
    /* "Play song from file" (debug Pick music files): Electron native
       dialog returns real paths; register them here and serve by index.
       A hidden <input type=file> click forwarded debug->clean over
       BroadcastChannel has no user activation in the clean window, so
       Chromium silently never opens the picker .
       Picked files do NOT replace the persisted music folder/cache. */
    if (url === '/api/library-files' && req.method === 'POST')
      return readBody(req, body => {
        const files = (Array.isArray(body && body.files) ? body.files : [])
          .map(String).filter(f => AUDIO.includes(path.extname(f).toLowerCase()) &&
            fs.existsSync(f) && fs.statSync(f).isFile());
        if (!files.length)
          return json(res, 400, { error: 'no playable audio files picked' });
        pickedFiles = files;
        const tracks = files.map((f, i) => {
          let mtime = 0, size = 0;
          try { const st = fs.statSync(f);
            mtime = Math.round(st.mtimeMs); size = st.size; } catch (e) {}
          return { file: path.basename(f), folder: 'USB',
            rel: path.basename(f), url: '/picked-file/' + i,
            mtime, size, cover: '' };
        });
        json(res, 200, { dir: '', picked: true, tracks, cache: null });
      });
    if (url.startsWith('/picked-file/')) {
      const f = pickedFiles[Number(url.slice(13))];
      if (!f) { res.writeHead(404); return res.end('no picked file'); }
      return sendFile(req, res, f);
    }
    if (url === '/api/library-cache' && req.method === 'POST')
      return readBody(req, body => {
        if (!body || !Array.isArray(body.tracks)) return json(res, 400, { error: 'tracks[] required' });
        mergeState({ libraryCache: { dir: body.dir || readState().musicDir || '',
          savedAt: Date.now(), tracks: body.tracks } });
        json(res, 200, { ok: true, cached: body.tracks.length });
      }, 64*1024*1024);
    if (url === '/api/library') {
      const dir = readState().musicDir || MUSIC_DIR;
      const out = []; scanMusic(dir, dir, out, 0);
      out.sort((a,b)=>a.rel.localeCompare(b.rel, undefined, {numeric:true}));
      return json(res, 200, { dir, tracks: out,
        cache: readState().libraryCache || null,
        persisted: !!readState().musicDir });
    }
    if (url === '/api/info') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ syncFs: SYNC_FS, musicDir: MUSIC_DIR,
        fsExists: fs.existsSync(SYNC_FS) }));
    }
    let file = null;
    if (url === '/') file = path.join(APP, 'public', 'index.html');
    else if (url.startsWith('/fs/')) file = safeJoin(SYNC_FS, url.slice(4));
    else if (url.startsWith('/packages/')) file = safeJoin(path.join(APP, 'packages'), url.slice(10));
    else if (url.startsWith('/music/')) file = safeJoin(MUSIC_DIR, url.slice(7));
    else if (url.startsWith('/library-file/'))
      file = safeJoin(readState().musicDir || MUSIC_DIR, url.slice(14));
    else file = safeJoin(path.join(APP, 'public'), url.slice(1));
    if (!file) { res.writeHead(403); return res.end('forbidden'); }
    sendFile(req, res, file);
  });
}
if (require.main === module) {
  const port = process.env.PORT || 8077;
  createServer().listen(port, '127.0.0.1', () =>
    console.log(`SYNC2 host http://127.0.0.1:${port}/  fs=${SYNC_FS} music=${MUSIC_DIR}`));
}
module.exports = { createServer, cd, tts, getBt, btArtLookup, normMeta,
  get bt() { return getBt(); } };
