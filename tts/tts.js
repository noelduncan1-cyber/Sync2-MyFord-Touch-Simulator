'use strict';
/* Samantha SAPI TTS for the SYNC 2 fake-backend host.
 *
 * Dynamic lines (pairing tail, confirmations, ...) should sound like the
 * recorded Nuance Samantha prompts, not Chromium's speechSynthesis voice.
 * On the Dell, Classic Voices "Samantha Compact" is installed as a SAPI
 * voice (37 SAPI voices total); a PowerShell helper (tts/sapi-tts.ps1,
 * System.Speech, Windows built-ins only, no admin) renders text to a
 * 22050 Hz mono WAV, selecting Samantha Compact first, then any other
 * voice matching /Samantha/. Renders are cached by hash in the OS temp
 * dir, so repeated lines ("A new device has been found: My iPhone")
 * play instantly after the first render.
 *
 * Endpoints (wired in server.js):
 *   GET  /api/tts/status -> {available, voices:[{name,culture,...}],
 *                            selected, platform, fake, error}
 *   POST /api/tts {text, rate?} -> audio/wav
 *                            (X-TTS-Voice, X-TTS-Cache: hit|miss)
 *        Non-Windows / no Samantha / helper missing ->
 *        501 {error, available:false, fallback:'speechSynthesis', ...}
 *        so app.js can fall through to its existing OS-voice path.
 *
 * Env: SYNC_TTS_CACHE=dir   cache location (default os.tmpdir()/sync2-tts)
 *      SYNC_TTS_RATE=-10..10 SAPI rate (default -1, the user: tiny bit faster than -2; Compact still slower than stock 0)
 *      SYNC_TTS_VOICE=regex  voice-name pattern (default 'Samantha';
 *                            Compact still preferred within matches)
 *      SYNC_TTS_FAKE=1       synthetic tone WAVs (Linux dev/test only;
 *                            status reports fake:true, voice 'Fake Samantha')
 */
const fs = require('fs'), path = require('path'), os = require('os'),
      crypto = require('crypto');
const { spawn } = require('child_process');

const MAX_TEXT = 1000;

function createTts(opts) {
  opts = opts || {};
  const log = opts.log || (() => {});
  const FAKE = process.env.SYNC_TTS_FAKE === '1';
  const CACHE = process.env.SYNC_TTS_CACHE ||
                path.join(os.tmpdir(), 'sync2-tts');
  const PATTERN = process.env.SYNC_TTS_VOICE || 'Samantha';
  const DEFAULT_RATE = clampRate(
    process.env.SYNC_TTS_RATE !== undefined
      ? Number(process.env.SYNC_TTS_RATE) : -1);
  const TTS_DIR = [path.join(opts.appDir || __dirname, 'tts'),
                   path.join(opts.appDir || __dirname, '..', 'tts'),
                   path.join(opts.appDir || __dirname, '..', '..', 'tts'),
                   __dirname]
    .find(p => fs.existsSync(path.join(p, 'sapi-tts.ps1'))) ||
    path.join(opts.appDir || __dirname, 'tts');
  const HELPER = path.join(TTS_DIR, 'sapi-tts.ps1');

  let probe = null;        // {available, voices, selected, error, at}
  let probing = null;
  const inflight = new Map();  // cacheKey -> Promise<file>

  function clampRate(r) {
    r = Number(r);
    if (!Number.isFinite(r)) return 0;
    return Math.max(-10, Math.min(10, Math.round(r)));
  }
  function powershellExe() {
    const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32',
                        'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return fs.existsSync(p) ? p : 'powershell.exe';
  }
  function runHelper(args, timeoutMs) {
    return new Promise((resolve, reject) => {
      const p = spawn(powershellExe(),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
         '-File', HELPER].concat(args),
        { windowsHide: true });
      let out = '', err = '';
      const killer = setTimeout(() => { try { p.kill(); } catch (e) {} },
                                timeoutMs || 20000);
      p.stdout.on('data', d => out += d);
      p.stderr.on('data', d => err += d);
      p.on('error', e => { clearTimeout(killer); reject(e); });
      p.on('close', code => { clearTimeout(killer);
        resolve({ code, out: out.trim(), err: err.trim() }); });
    });
  }
  const lastJsonLine = s => {
    const lines = String(s || '').split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return JSON.parse(lines[i]); } catch (e) {}
    }
    return null;
  };

  /* ----- voice probe (cached; success forever, failure retried) ----- */

  async function status(force) {
    const ttl = probe && probe.available ? Infinity : 30000;
    if (!force && probe && Date.now() - probe.at < ttl) return snapshot();
    if (probing) return probing;
    probing = (async () => {
      try { probe = Object.assign(await probeVoices(), { at: Date.now() }); }
      catch (e) {
        probe = { available: false, voices: [], selected: null,
                  error: String(e && e.message || e), at: Date.now() };
      } finally { probing = null; }
      return snapshot();
    })();
    return probing;
  }
  async function probeVoices() {
    if (FAKE) return { available: true, selected: 'Fake Samantha Compact',
      voices: [{ name: 'Fake Samantha Compact', culture: 'en-US',
                 gender: 'Female', age: 'Adult',
                 description: 'SYNC_TTS_FAKE test voice', enabled: true }],
      error: '' };
    if (process.platform !== 'win32')
      return { available: false, voices: [], selected: null,
        error: 'SAPI TTS needs Windows (server is ' + process.platform + ')' };
    if (!fs.existsSync(HELPER))
      return { available: false, voices: [], selected: null,
        error: 'tts helper not found at ' + HELPER +
               ' (extraResources tts/ missing from the build?)' };
    const r = await runHelper(['-Mode', 'voices',
                               '-VoicePattern', PATTERN], 20000);
    const j = lastJsonLine(r.out);
    if (!j || !Array.isArray(j.voices))
      return { available: false, voices: [], selected: null,
        error: 'sapi-tts voices failed (exit ' + r.code + '): ' +
               (r.err || r.out).slice(0, 300) };
    const selected = j.selected || null;
    if (selected)
      log('SAPI TTS voice: ' + selected + ' (' + j.voices.length +
          ' voices installed)');
    else
      log('SAPI TTS: no voice matching /' + PATTERN + '/ among ' +
          j.voices.length + ' installed; app.js falls back to OS voice');
    return { available: !!selected, voices: j.voices, selected,
             error: selected ? '' :
               'no enabled SAPI voice matching /' + PATTERN + '/' };
  }
  function snapshot() {
    return { ok: true, available: !!(probe && probe.available),
      voices: probe ? probe.voices : [],
      selected: probe ? probe.selected : null,
      platform: process.platform, fake: FAKE,
      fallback: 'speechSynthesis',
      error: probe ? probe.error : 'not probed yet' };
  }

  /* ----- synthesis + hash cache ----- */

  function cacheFile(text, rate, voice) {
    const key = crypto.createHash('sha256')
      .update(voice + '|' + rate + '|' + text, 'utf8').digest('hex');
    return { key, file: path.join(CACHE, key + '.wav') };
  }
  function validWav(file) {
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size <= 44) return false;
      const fd = fs.openSync(file, 'r');
      const head = Buffer.alloc(12);
      fs.readSync(fd, head, 0, 12, 0); fs.closeSync(fd);
      return head.toString('ascii', 0, 4) === 'RIFF' &&
             head.toString('ascii', 8, 12) === 'WAVE';
    } catch (e) { return false; }
  }

  // Resolves {file, voice, cached}; rejects {code, message} where code
  // 501 = unavailable (fall back), 500 = synth attempted and failed.
  async function synthesize(text, rate) {
    const st = await status(false);
    if (!st.available) {
      const e = new Error(st.error || 'SAPI TTS unavailable');
      e.code = 501; e.status = st; throw e;
    }
    const voice = st.selected;
    const { key, file } = cacheFile(text, rate, voice);
    if (validWav(file)) return { file, voice, cached: true };
    if (inflight.has(key)) {
      const done = await inflight.get(key);
      return { file: done.file, voice, cached: true };
    }
    const job = (async () => {
      fs.mkdirSync(CACHE, { recursive: true });
      const tmp = file + '.' + process.pid + '.' + Date.now() + '.part';
      try {
        if (FAKE) fs.writeFileSync(tmp, fakeWav(text));
        else {
          const txt = tmp + '.txt';
          fs.writeFileSync(txt, text, 'utf8');
          try {
            const r = await runHelper(['-Mode', 'synth', '-TextFile', txt,
              '-Out', tmp, '-Rate', String(rate),
              '-VoicePattern', PATTERN], 30000);
            if (r.code !== 0) {
              const e = new Error('sapi-tts synth exit ' + r.code + ': ' +
                                  (r.err || r.out).slice(0, 300));
              e.code = r.code === 3 ? 501 : 500;
              if (r.code === 3) probe = null;  // voice vanished; re-probe
              throw e;
            }
          } finally { try { fs.unlinkSync(txt); } catch (_) {} }
        }
        if (!validWav(tmp)) {
          const e = new Error('sapi-tts produced no valid WAV');
          e.code = 500; throw e;
        }
        try { fs.renameSync(tmp, file); }
        catch (e) { if (!validWav(file)) throw e; }  // lost a cache race
        log('TTS rendered (' + voice + ', ' + text.length + ' chars): ' +
            text.slice(0, 80));
        return { file };
      } finally {
        try { fs.unlinkSync(tmp); } catch (_) {}
        inflight.delete(key);
      }
    })();
    inflight.set(key, job);
    const done = await job;
    return { file: done.file, voice, cached: false };
  }

  function fakeWav(text) {
    // Linux dev/test only: short sine blip, length grows with the text
    // so duration-based sequencing code still behaves roughly.
    const secs = Math.min(4, 0.3 + text.length * 0.045);
    const samples = Math.floor(22050 * secs);
    const buf = Buffer.alloc(44 + samples * 2);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples * 2, 4);
    buf.write('WAVE', 8); buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22); buf.writeUInt32LE(22050, 24);
    buf.writeUInt32LE(44100, 28); buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34); buf.write('data', 36);
    buf.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++)
      buf.writeInt16LE(Math.round(6000 *
        Math.sin(2 * Math.PI * 660 * i / 22050)), 44 + i * 2);
    return buf;
  }

  /* ----- HTTP ----- */

  function sendJson(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json',
                          'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  async function handle(req, res, url, query) {
    try {
      if (url === '/api/tts/status' && req.method === 'GET')
        return sendJson(res, 200,
          await status(query && query.get('refresh') === '1'));
      if (url === '/api/tts' && req.method === 'POST') {
        const chunks = []; let size = 0;
        req.on('data', c => { size += c.length;
                              if (size < 16384) chunks.push(c); });
        req.on('end', async () => {
          let body = {};
          try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
          catch (e) {}
          const text = String(body.text || '').replace(/\s+/g, ' ').trim();
          if (!text)
            return sendJson(res, 400, { error: 'POST /api/tts needs {text}',
                                        fallback: 'speechSynthesis' });
          if (text.length > MAX_TEXT)
            return sendJson(res, 400,
              { error: 'text too long (' + text.length + ' > ' +
                       MAX_TEXT + ' chars)', fallback: 'speechSynthesis' });
          const rate = body.rate !== undefined
            ? clampRate(body.rate) : DEFAULT_RATE;
          try {
            const { file, voice, cached } = await synthesize(text, rate);
            const st = fs.statSync(file);
            res.writeHead(200, { 'Content-Type': 'audio/wav',
              'Content-Length': st.size, 'Cache-Control': 'no-store',
              'X-TTS-Voice': voice,
              'X-TTS-Cache': cached ? 'hit' : 'miss' });
            fs.createReadStream(file).pipe(res);
          } catch (e) {
            const code = e.code === 501 ? 501 : 500;
            sendJson(res, code, { error: String(e.message || e),
              available: false, fallback: 'speechSynthesis',
              selected: e.status ? e.status.selected : null,
              voices: e.status ? e.status.voices : undefined });
          }
        });
        return;
      }
      return sendJson(res, 404, { error: 'unknown TTS endpoint ' + url +
        ' (GET /api/tts/status, POST /api/tts {text})',
        fallback: 'speechSynthesis' });
    } catch (e) {
      log('TTS endpoint error: ' + (e && e.stack || e));
      if (!res.headersSent)
        sendJson(res, 500, { error: String(e.message || e),
                             fallback: 'speechSynthesis' });
      else try { res.end(); } catch (_) {}
    }
  }

  return { handle, status, synthesize, _helper: HELPER, _cache: CACHE };
}

module.exports = { createTts };
