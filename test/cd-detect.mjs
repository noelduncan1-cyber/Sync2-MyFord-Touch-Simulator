// CD detection regression tests (mock cd-helper.ps1 output).
// Run: node test/cd-detect.mjs   (no Windows / no disc needed)
// Covers the "disc in drive, SYNC says no disc" failure modes:
//  - detection line survives a hung TOC/C# compile stage (timeout)
//  - helper failure/timeout must not clear a known disc
//  - enhanced/mixed-mode disc: no .cda stubs, tracks from TOC only
//  - data-only TOC / confirmed empty drive still mean no disc
import { createRequire } from 'module';
import assert from 'assert';
import fs from 'fs';
process.env.SYNC_CD_NO_MB = '1';
process.env.SYNC_CD_CACHE = '/tmp/sync2-cd-detect-test';
const require = createRequire(import.meta.url);
const { createCd, parseHelperStatus, tracksFromToc, tracksFromTocDiag,
        embeddedHelperSource, materializeHelper,
        HELPER_SOURCE_SHA256 } = require('../cd.js');
import crypto from 'crypto';
import os from 'os';
import path from 'path';

let n = 0;
const ok = (cond, msg) => { assert(cond, msg); console.log('ok', ++n, '-', msg); };

// MSF addr[4] as the helper decodes TRACK_DATA: [reserved, M, S, F]
const msf = frames => [0, Math.floor(frames / 4500),
  Math.floor(frames / 75) % 60, frames % 75];
const entry = (track, control, frames) =>
  ({ control, adr: 1, track, addr: msf(frames) });
// 3 audio tracks: starts 150 / 15150 / 30150, lead-out 45150
const audioToc = { first: 1, last: 3, entries: [
  entry(1, 0, 150), entry(2, 0, 15150), entry(3, 0, 30150),
  entry(0xAA, 0, 45150)] };
const cdaTracks = [
  { n: 1, startFrame: 150, frames: 15000, serial: 0 },
  { n: 2, startFrame: 15150, frames: 15000, serial: 0 },
  { n: 3, startFrame: 30150, frames: 15000, serial: 0 }];
const drive = (tracks, extra = {}) => Object.assign(
  { letter: 'E:', ready: true, label: 'Audio CD', format: 'CDFS',
    tracks, error: '' }, extra);

/* parseHelperStatus */
ok(parseHelperStatus('') === null, 'empty output -> null (check failed)');
ok(parseHelperStatus('powershell warning\nnot json') === null,
   'noise only -> null');
const line1 = JSON.stringify({ drives: [drive(cdaTracks)],
  discDrive: 'E:', tocDrive: null, toc: null, tocPending: true, error: '' });
const line2 = JSON.stringify({ drives: [drive(cdaTracks)],
  discDrive: 'E:', tocDrive: 'E:', toc: audioToc, tocPending: false, error: '' });
ok(parseHelperStatus(line1).tocPending === true,
   'detection line alone parses (TOC stage killed by timeout)');
ok(parseHelperStatus(line1 + '\n' + line2).toc.entries.length === 4,
   'last valid line wins (TOC line)');
ok(parseHelperStatus('\uFEFF' + line2).discDrive === 'E:', 'BOM tolerated');
ok(parseHelperStatus('#< CLIXML\n' + line2 + '\ntrailing noise').discDrive === 'E:',
   'CLIXML/noise lines ignored');

/* tracksFromToc */
assert.deepStrictEqual(tracksFromToc(audioToc).map(t =>
  [t.n, t.startFrame, t.frames]),
  [[1, 150, 15000], [2, 15150, 15000], [3, 30150, 15000]]);
ok(true, 'audio TOC -> tracks with frames from next start/lead-out');
// Enhanced: 2 audio + data track after 11400-frame gap
const enhToc = { first: 1, last: 3, entries: [
  entry(1, 0, 150), entry(2, 0, 15150),
  entry(3, 4, 30150 + 11400), entry(0xAA, 0, 30150 + 11400 + 20000)] };
assert.deepStrictEqual(tracksFromToc(enhToc).map(t => [t.n, t.frames]),
  [[1, 15000], [2, 15000]]);
ok(true, 'enhanced TOC -> audio tracks only, session gap excluded');
// Mixed-mode: data track 1, audio after
const mixToc = { first: 1, last: 3, entries: [
  entry(1, 4, 150), entry(2, 0, 20150), entry(3, 0, 35150),
  entry(0xAA, 0, 50150)] };
assert.deepStrictEqual(tracksFromToc(mixToc).map(t => t.n), [2, 3]);
ok(true, 'mixed-mode TOC -> audio tracks 2..3');
ok(tracksFromToc({ entries: [entry(1, 4, 150), entry(0xAA, 4, 40000)] })
     .length === 0, 'data-only TOC -> no audio tracks');
ok(tracksFromToc(null).length === 0 && tracksFromToc({}).length === 0,
   'missing TOC -> no tracks');
ok(tracksFromToc({ entries: [entry(1, 0, 0), entry(0xAA, 0, 1000)] })
     .length === 0, 'implausible TOC (start <150) rejected');

/* adoptDisc via mock helper output */
const cd = createCd({ appDir: '/tmp', log: () => {} });
cd._adoptDisc(JSON.parse(line2));
ok(cd.snapshot().present && cd.snapshot().trackCount === 3 &&
   cd.snapshot().discSource === 'cda', '.cda disc adopted');
const key1 = cd.snapshot().discKey;

// Helper failure must NOT clear the disc (was: flip to no-disc)
cd._adoptDisc({ drives: [], discDrive: null, toc: null,
                error: 'cd-helper failed: timed out after 20s' });
ok(cd.snapshot().present && cd.snapshot().discKey === key1 &&
   /timed out/.test(cd.snapshot().error),
   'helper error keeps last known disc + surfaces error');
// TOC-pending detection line with no tracks: unknown, keep disc
cd._adoptDisc({ drives: [drive([])], discDrive: null, tocDrive: null,
                toc: null, tocPending: true, error: '' });
ok(cd.snapshot().present, 'tocPending/no-tracks keeps last known disc');
// Confirmed removal: successful status, ready drive, no tracks, no TOC audio
cd._adoptDisc({ drives: [drive([], { label: 'DATA', format: 'UDF' })],
  discDrive: null, tocDrive: 'E:',
  toc: { first: 1, last: 1, entries: [entry(1, 4, 150), entry(0xAA, 4, 40000)] },
  tocPending: false, error: '' });
ok(!cd.snapshot().present, 'data disc -> no audio disc (confirmed)');
// Enhanced disc: ready, zero .cda, audio in TOC
cd._adoptDisc({ drives: [drive([], { label: 'ENHANCED', format: 'UDF' })],
  discDrive: null, tocDrive: 'E:', toc: enhToc,
  tocPending: false, error: '' });
ok(cd.snapshot().present && cd.snapshot().trackCount === 2 &&
   cd.snapshot().discSource === 'toc',
   'enhanced disc adopted from TOC despite zero .cda');
// Empty drive confirmed
cd._adoptDisc({ drives: [drive([], { ready: false, label: '', format: '' })],
  discDrive: null, tocDrive: null, toc: null, tocPending: false, error: '' });
ok(!cd.snapshot().present, 'empty drive -> no disc');
// Snapshot diagnostics
const snap = cd.snapshot();
ok('helper' in snap && 'helperExists' in snap && 'pinnedDrive' in snap &&
   snap.drives[0].letter === 'E:' && 'format' in snap.drives[0] &&
   'error' in snap.drives[0], 'snapshot carries helper/drives diagnostics');

// Let Go-like enhanced: 13 audio (control 2 = copy-permitted) +
// data track 14 (control 6) after session gap, zero .cda, data mounted
const letGoEntries = [];
let pos = 150;
for (let i = 1; i <= 13; i++) { letGoEntries.push(entry(i, 2, pos)); pos += 12000; }
letGoEntries.push(entry(14, 6, pos + 11400));
letGoEntries.push(entry(0xAA, 0, pos + 11400 + 30000));
const letGoToc = { first: 1, last: 14, entries: letGoEntries };
ok(tracksFromToc(letGoToc).length === 13 &&
   tracksFromToc(letGoToc)[12].frames === 12000,
   'enhanced 13-audio+data TOC (control 2/6) -> 13 tracks, gap excluded');
cd._adoptDisc({ drives: [drive([], { label: 'LETGO', format: 'CDFS',
    rootFiles: 5, cdaFiles: 0, mediaLoaded: true })],
  discDrive: null, tocDrive: 'E:', toc: letGoToc, tocMethod: 'READ_TOC_EX',
  tocPending: false, tocError: '', error: '' });
ok(cd.snapshot().present && cd.snapshot().trackCount === 13 &&
   /READ_TOC_EX/.test(cd.snapshot().diagText),
   'enhanced disc adopted, diagText shows toc method');
// TOC probe failure must surface, not vanish into "no disc"
cd._adoptDisc({ drives: [drive([], { label: 'LETGO', format: 'CDFS' })],
  discDrive: null, tocDrive: 'E:', toc: null, tocPending: false,
  tocError: 'READ_TOC_EX failed Win32 1; READ_TOC failed Win32 1', error: '' });
ok(/tocError=READ_TOC_EX failed/.test(cd.snapshot().diagText) &&
   cd.snapshot().tocError.includes('Win32'),
   'tocError surfaced in snapshot diagText');
// Rejected TOC reason lists entries
const rej = tracksFromTocDiag({ first: 14, last: 14, entries: [
  entry(14, 6, 200000), entry(0xAA, 0, 230000)] });
ok(rej.tracks.length === 0 && /audio=0 data=1/.test(rej.reason),
   'data-session-only TOC rejected with reason: ' + rej.reason);
// Not-ready drive diag
cd._adoptDisc({ drives: [drive([], { ready: false, label: '', format: '',
    mediaLoaded: true })],
  discDrive: null, tocDrive: null, toc: null, tocPending: false, error: '' });
ok(/NOT-ready mediaLoaded/.test(cd.snapshot().diagText),
   'not-ready+mediaLoaded shown in diagText');

// Helper param collision regression :
// param [string]$Out and a status variable named $out are the SAME
// variable in PowerShell (case-insensitive); assigning the status
// object to it coerced it to a '@{...}' string, ConvertTo-Json then
// emitted a quoted string and cd.js discarded every status line.
const helperSrc = fs.readFileSync(new URL('../cd/cd-helper.ps1', import.meta.url), 'utf8');
ok(!/^\s*\$out\s*=/im.test(helperSrc),
   'helper never assigns $out (collides with [string]$Out param)');
ok((helperSrc.match(/\$statusOut\s*=/g) || []).length === 2,
   'both status lines use $statusOut');
ok(parseHelperStatus('"@{drives=System.Object[]; tocDrive=G:}"') === null,
   'legacy quoted-hashtable line is not mistaken for JSON');

// Embedded helper :
// cd.js carries the exact helper source and materialises it to the
// temp cache, so CD fixes deploy with the asar alone.
const embedded = embeddedHelperSource();
ok(crypto.createHash('sha256').update(embedded).digest('hex') ===
   HELPER_SOURCE_SHA256, 'embedded helper hashes to HELPER_SOURCE_SHA256');
// Compare modulo line endings: a Windows CRLF checkout must not fail
// this even though .gitattributes pins the file to LF.
const helperFileLf = Buffer.from(
  fs.readFileSync(new URL('../cd/cd-helper.ps1', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n'), 'utf8');
ok(embedded.equals(helperFileLf),
   'embedded helper identical to cd/cd-helper.ps1 in repo (LF-normalised)');
const mdir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync2-cd-embed-'));
const mpath = materializeHelper(mdir);
ok(path.basename(mpath) ===
   'cd-helper-' + HELPER_SOURCE_SHA256.slice(0, 12) + '.ps1',
   'materialised helper is hash-named: ' + path.basename(mpath));
ok(fs.readFileSync(mpath).equals(embedded),
   'materialised helper content exact');
fs.writeFileSync(mpath, 'stale garbage');
materializeHelper(mdir);
ok(fs.readFileSync(mpath).equals(embedded),
   'stale/corrupt cached helper is repaired on materialise');
fs.rmSync(mdir, { recursive: true, force: true });

console.log('\nall', n, 'cd-detect tests passed');
