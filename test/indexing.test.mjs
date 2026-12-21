// Regression: indexing popup/beep/new-music .
// Samantha said indexing + downloading, new music loaded, but:
//  - no indexing box with beep showed: AUXDeviceIndexing only
//    reaches Device (Browse) and the "Indexing device..."
//    transient was swallowed by the volume-only
//    DisplayTransientMessage stub in Bootstrap.as;
//  - new music did not surface: browseStack snapshots of the old
//    library survived the re-index;
//  - old song kept playing: now playing must refresh and a new
//    song start from the updated library after indexing.
// Run: node test/indexing.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
// Normalise CRLF: Windows checkout line endings must not break the
// source-shape assertions below (.gitattributes also pins LF).
const readLf = p => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const app = readLf(join(here, '..', 'public', 'app.js'));
const asDir = join(here, '..', 'src', 'bootstrap');
const bootstrap = readLf(join(asDir, 'Bootstrap.as'));
const mediaUtil = readLf(join(asDir, 'MediaUtil.as'));

// Transient arbitration forwards ALL content (indexing device /
// complete), not just volume, and expires finite durations.
const dtm = mediaUtil.slice(mediaUtil.indexOf('function displayTransient'));
assert.match(bootstrap, /MediaUtil\.displayTransient/, 'plugin delegates to MediaUtil');
assert.match(dtm.slice(0, 2500), /__transientCurId = id;/,
  'transient arbitration tracks current message');
assert.doesNotMatch(dtm.slice(0, 2500), /DisplayTransientMessage stub/,
  'non-volume transients no longer stubbed/swallowed');
assert.match(dtm.slice(0, 2500), /dur < 60000000/,
  'finite transient durations expire, infinite stays');
assert.match(mediaUtil, /function cancelTransient[\s\S]{0,600}DisplayMessageImmediate\(""\)/,
  'CancelTransientMessage clears current transient');

// A2 box shown by shim when Browse/Device is not up, official
// SyncDialog A2 + DM strings, hidden on done, beep host event.
assert.match(mediaUtil, /function showIndexingDialog\(\)/,
  'showIndexingDialog exists');
assert.match(mediaUtil, /new SD\(parent, "A2"\)/,
  'official SyncDialog A2');
assert.match(mediaUtil, /Resource\.Media\.Browse\.57/,
  'indexing string from firmware DM');
assert.match(mediaUtil, /Media\.Device/,
  'Browse screen is Media.Device, not just *Browse*');
assert.match(mediaUtil, /hideIndexingDialog\(\);\n        MediaUtil\.hideNativeIndexDialog\(\);\n        m\.indexState = 1;/,
  'shim + native A2 hidden when indexing completes');
// Round 4 root cause: A2 timeout=0 -> SyncDialogBase
// DEFAULT_DLG_TIMEOUT 3000ms auto-hide mid-index. Shim dialog
// must carry a long timeout, native dialog intervals cleared,
// watchdog must check actual visibility (cached _indexDialog
// stayed non-null after auto-hide, so it never re-showed).
assert.match(mediaUtil, /dlg\.timeout = 600000;/,
  'shim A2 timeout past index duration, not 0 (=3s auto-hide)');
assert.doesNotMatch(mediaUtil.slice(mediaUtil.indexOf('function showIndexingDialog'), mediaUtil.indexOf('function hideIndexingDialog')), /dlg\.timeout = 0;/,
  'shim A2 never timeout=0');
assert.match(mediaUtil, /function holdNativeIndexDialog[\s\S]{0,900}clearInterval\(dlg\.dialogIntervalID4\)/,
  'native Device A2 3s timeout intervals cleared');
assert.match(mediaUtil, /mm\._indexDialog\.visible === false/,
  'watchdog checks shim dialog actual visibility, not cached object');
assert.match(mediaUtil, /_indexWatchTicks % 5 == 0/,
  'unreachable native dialog re-fired every 2s inside its 3s window');
assert.match(bootstrap, /setBrowse delivery dropped: indexing active/,
  'queued browse delivery re-checked at fire time');
assert.doesNotMatch(mediaUtil.slice(mediaUtil.indexOf('function showIndexingDialog'), mediaUtil.indexOf('function hideIndexingDialog')), /media\.Device\._visible/,
  'A2 parent by current screen, not stale Device._visible (Select Media glitch)');
assert.match(mediaUtil, /_indexWatch = setInterval/,
  'watchdog re-asserts A2 while indexing (Device.receive disposes it)');
assert.match(bootstrap, /setBrowse deferred: indexing active/,
  'browse list delivery deferred while indexing');
const server = readFileSync(join(here, '..', 'server.js'), 'utf8');
assert.match(app, /if \(!data\.picked\) await saveLibraryCache\(data\.dir\)/,
  'index cache always saved after load');
assert.doesNotMatch(app.slice(app.indexOf('async function saveLibraryCache'), app.indexOf('function bytesToDataUrl')), /262144/,
  'embedded data-URL art not cached (blew body limit, index never saved)');
assert.match(server, /over = true/, 'oversize body flagged, not truncated');
assert.doesNotMatch(mediaUtil.slice(mediaUtil.indexOf('function showIndexingDialog'), mediaUtil.indexOf('function hideIndexingDialog')), /swapDepths/,
  'no swapDepths hack native code never did');
assert.match(mediaUtil, /Bootstrap\.host\("indexingChime"\)/,
  'beep fired with indexing box');
assert.match(app, /case 'indexingChime':[\s\S]{0,500}NEGATIVE_JINGLE/,
  'JS plays negative jingle for indexing box');

// Stale browse snapshots never survive re-index; Browse up ->
// rebuild categories, Browse not up -> clear stack for fresh entry.
assert.match(mediaUtil, /m\.browseStack = \[\];\n            m\.browseItems = \[\];/,
  'stale browse stack cleared when Browse not up');
assert.match(mediaUtil, /refreshing browse list/,
  'browse categories rebuilt when Browse is up');

// After indexing: start a new song (first newly indexed track if
// any), box held until Samantha finishes. Indexing FORCES USB
// now playing from any screen : source switch + forceState MediaPlayer before
// mediaIndexStart, so the box sits over USB now playing, and
// the new song always starts (no CD/FM/BT guard swallowing it).
const idx = app.slice(app.indexOf('async function runMediaIndexing('));
assert.match(idx.slice(0, 4000), /relsBefore/,
  'library identity snapshotted before rescan');
assert.match(idx.slice(0, 2500),
  /hostEvent\('source', 'usb'\);[\s\S]{0,200}forceState\('Media\.MediaPlayer'\);[\s\S]{0,800}hostEvent\('mediaIndexStart'\)/,
  'index forces USB source + now playing, then box');
assert.match(idx.slice(0, 6000), /await speakP;/,
  'Samantha line awaited in full, no race cap');
assert.doesNotMatch(idx.slice(0, 6000), /Promise\.race\(\[speakP/,
  'no 8s race cutting indexing completion short');
assert.match(idx.slice(0, 6000), /await state\._asrVocabP/,
  'box held through ASR vocab/grammar regeneration');
// Folder switch = indexing a different stick .
// pickMusicFolderPath and picked-folder loadFiles must go
// through runMediaIndexing, server scan inside the flow.
const pickFn = app.slice(app.indexOf('async function pickMusicFolderPath('));
assert.match(pickFn.slice(0, 1600), /runMediaIndexing\(async \(\) => \{[\s\S]{0,600}\/api\/library-dir[\s\S]{0,600}loadServerLibrary\(data\)/,
  'folder switch indexes: server scan + load inside indexing flow');
assert.match(pickFn.slice(0, 1600), /wait: true, pick: \(\) => 0/,
  'folder switch queues behind running index, starts track 1');
assert.doesNotMatch(pickFn.slice(0, 1600), /hostEvent\('mediaPlay', 'track', '0'\)/,
  'no bare mediaPlay behind Select Media on folder switch');
const loadFn = app.slice(app.indexOf('async function loadFiles('));
assert.match(loadFn.slice(0, 700), /runMediaIndexing\(\(\) => loadFilesInner/,
  'picked folder scan also indexes + forces now playing');
assert.match(app, /async function startMediaIndexing\(\) \{\n  return runMediaIndexing/,
  'Update Media Index uses shared indexing flow');
// Browse rebuild at done even with empty stack (dead Select
// Media after folder switch).
assert.doesNotMatch(mediaUtil, /m\.browseStack && m\.browseStack\.length\) \{\n            var cmds/,
  'browse rebuild not gated on stale stack length');
assert.match(app, /await saveLibraryCache\(data\.dir\)/,
  'cache save awaited before indexing completes');
assert.match(idx.slice(0, 8000),
  /hostEvent\('mediaPlay', 'track', String\(pick\)\);[\s\S]{0,300}hostEvent\('mediaIndexDone'\)/,
  'new song starts before box hides');
assert.match(mediaUtil, /!mm\._indexingActive\) mm\.indexState = 4/,
  'libraryLoaded never signals ready mid-index');
assert.match(mediaUtil, /m\._indexingActive = true;/,
  'index start marks active');
assert.match(mediaUtil, /m\._indexingActive = false;[\s\S]{0,160}hideIndexingDialog/,
  'active cleared only at done, then box hides');
assert.match(idx.slice(0, 4000),
  /SYNC is downloading audio information from your device\./,
  'exact APDB FS1000_Indexing_Please_Wait_0001 wording');
assert.match(idx.slice(0, 8000), /hostEvent\('mediaPlay', 'track', String\(pick\)\)/,
  'new song started after indexing');
assert.doesNotMatch(idx.slice(0, 8000), /src !== 'USB' && src !== 'SD'/,
  'no source guard: index forces USB, new song always starts');
console.log('all indexing tests passed');
