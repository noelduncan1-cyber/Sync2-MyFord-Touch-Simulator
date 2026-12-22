// Optional-dependency auto setup for first run.
// - Samantha Compact: detection only. The voice itself is a commercial
//   Nuance product; there is no legal free auto-download, so setup links
//   to where it comes from and re-checks. Recorded prompts work without it.
// - Voice pack (whisper.cpp + ggml model): open-source (MIT), downloaded
//   from the official GitHub release + Hugging Face model repo on request.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execFile } = require('child_process');
const { unzipTo } = require('./firmware-install');

// Filled from official sources; see docs/INSTALL.md.
const WHISPER_ZIP_URL = process.env.SYNC_WHISPER_URL ||
  'https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-bin-x64.zip';
const WHISPER_MODEL_URL = process.env.SYNC_WHISPER_MODEL_URL ||
  'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin';
const SAMANTHA_INFO_URL = 'https://github.com/levi-gobin/classicvoices/releases';
const VCREDIST_URL = 'https://aka.ms/vc14/vc_redist.x64.exe';

function samanthaStatus(appDir) {
  return new Promise(resolve => {
    if (process.platform !== 'win32')
      return resolve({ available: false, selected: null, reason: 'Windows only' });
    const helper = [path.join(appDir, 'tts', 'sapi-tts.ps1'),
                    path.join(appDir, '..', 'tts', 'sapi-tts.ps1')]
      .find(p => fs.existsSync(p));
    if (!helper) return resolve({ available: false, selected: null, reason: 'helper missing' });
    execFile('powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helper, '-Mode', 'voices'],
      { timeout: 30000, windowsHide: true }, (err, stdout) => {
        try {
          const j = JSON.parse(String(stdout || '').trim().split('\n').pop());
          const voices = (j.voices || []).map(v => v.name || v);
          const selected = voices.find(n => /samantha/i.test(n)) || null;
          resolve({ available: !!selected, selected, voices });
        } catch (e) {
          resolve({ available: false, selected: null, reason: err ? String(err.message || err) : 'parse failed' });
        }
      });
  });
}

function download(url, dst, progress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error('too many redirects'));
    https.get(url, { headers: { 'User-Agent': 'sync2-myford-touch-simulator' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        return resolve(download(res.headers.location, dst, progress, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' for ' + url)); }
      const total = Number(res.headers['content-length'] || 0);
      let done = 0;
      const out = fs.createWriteStream(dst);
      res.on('data', c => { done += c.length; if (progress) progress(done, total); });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve(done)));
      out.on('error', reject);
    }).on('error', reject);
  });
}

function voicePackStatus(asrDir) {
  const exe = path.join(asrDir, 'win64', 'Release', 'whisper-cli.exe');
  const model = ['ggml-base.en-q5_1.bin', 'ggml-tiny.en.bin', 'ggml-small.en-q5_1.bin']
    .find(m => fs.existsSync(path.join(asrDir, m)));
  return { available: fs.existsSync(exe) && !!model, exe: fs.existsSync(exe), model: model || null };
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  } catch (e) { /* leftover temp is harmless; next run cleans it */ }
}

async function installVoicePack(asrDir, progress = () => {}) {
  fs.mkdirSync(asrDir, { recursive: true });
  const tmp = path.join(asrDir, '.download');
  // A previous attempt can leave .download behind (on Windows, deleting
  // freshly extracted exe/DLL files often fails while antivirus is still
  // scanning them). Clean it first, and never let temp cleanup fail an
  // install that otherwise worked.
  removeDir(tmp);
  fs.mkdirSync(tmp, { recursive: true });
  try {
    progress('downloading whisper.cpp', 0, 0);
    const zip = path.join(tmp, 'whisper.zip');
    await download(WHISPER_ZIP_URL, zip, (d, t) => progress('downloading whisper.cpp', d, t));
    progress('unzipping whisper.cpp', 0, 0);
    const stage = path.join(tmp, 'stage');
    await unzipTo(zip, stage);
    // Normalize to asr/win64/Release/whisper-cli.exe (+ its DLLs beside it)
    let exeSrc = null;
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/^whisper-cli\.exe$/i.test(e.name)) exeSrc = f; } };
    walk(stage);
    if (!exeSrc) throw new Error('whisper-cli.exe not found in download');
    const relDir = path.join(asrDir, 'win64', 'Release');
    fs.mkdirSync(relDir, { recursive: true });
    for (const e of fs.readdirSync(path.dirname(exeSrc), { withFileTypes: true }))
      if (e.isFile())
        fs.copyFileSync(path.join(path.dirname(exeSrc), e.name), path.join(relDir, e.name));
    progress('downloading voice model', 0, 0);
    await download(WHISPER_MODEL_URL, path.join(asrDir, 'ggml-base.en-q5_1.bin'),
      (d, t) => progress('downloading voice model', d, t));
    return voicePackStatus(asrDir);
  } finally {
    removeDir(tmp);
  }
}

function vcRedistStatus() {
  if (process.platform !== 'win32') return Promise.resolve({ available: true, reason: 'not Windows' });
  return new Promise(resolve => {
    execFile('reg.exe', ['query', 'HKLM\\SOFTWARE\\Wow6432Node\\Microsoft\\VisualStudio\\14.0\\VC\\Runtimes\\x64', '/v', 'Installed'],
      { timeout: 15000, windowsHide: true }, (err, stdout) =>
        resolve({ available: !err && /0x1/.test(String(stdout || '')), url: VCREDIST_URL }));
  });
}
module.exports = { samanthaStatus, voicePackStatus, installVoicePack, vcRedistStatus, SAMANTHA_INFO_URL, VCREDIST_URL, _removeDir: removeDir };
