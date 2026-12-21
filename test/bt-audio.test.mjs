// Real Bluetooth Audio backend : bundled embedded
// Python A2DP sink (Start on SYNC open, Open on BT source, dispose
// on close) + AMS title/artist/controls. Phone Link untouched,
// debug window never polls/posts. Run: node test/bt-audio.test.mjs
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = p => readFileSync(join(root, p), 'utf8');
const app = read('public/app.js');
const server = read('server.js');
const btjs = read('bt/bt.js');
const py = read('bt/bt_backend.py');
const asRoot = [join(root, 'src', 'bootstrap')]
  .find(p => existsSync(join(p, 'Bootstrap.as')));
assert.ok(asRoot, 'AS bootstrap src not found');
const bootstrap = readFileSync(join(asRoot, 'Bootstrap.as'), 'utf8');
const mediaShim = readFileSync(join(asRoot, 'MediaShim.as'), 'utf8');

// Backend: A2DP Start/Open/dispose + AMS solicitation/central/remote.
assert.match(py, /AudioPlaybackConnection\.try_create_from_id/);
// pywinrt: AQS-string selector overload is find_all_async_aqs_filter
// (plain find_all_async is no-arg/DeviceClass) -- both A2DP + AMS.
assert.equal((py.match(/find_all_async_aqs_filter\(selector\)/g) || []).length, 2);
assert.doesNotMatch(py, /\.find_all_async\(selector\)/);
assert.match(py, /await conn\.start_async\(\)/);          // Start on open
assert.match(py, /await conn\.open_async\(\)/);           // Open on BT source
assert.match(py, /conn\.close\(\)/);                      // dispose
assert.match(py, /89D3502B-0F36-433A-8EF4-C502AD55F8DC/); // AMS service
assert.match(py, /0x15/);                                 // solicitation section
assert.match(py, /get_gatt_services_for_uuid_async/);
assert.match(py, /REMOTE = \{"play": 0, "pause": 1, "toggle": 2, "next": 3, "prev": 4/);
assert.match(py, /parse_entity_update/);
assert.doesNotMatch(py, /PhoneLine|phone_link|Phone Link.*unlink/i);
// Diagnostics: explicit no-source + separate error channels. A
// success in one subsystem must not clear another's failure.
assert.match(py, /"a2dpStatus": "unknown"/);
assert.match(py, /no A2DP source found/);
assert.match(py, /selector.*returned 0 paired sources/s);
assert.match(py, /no usable A2DP source/);
assert.match(py, /noA2dpSource=\(status == "no-source"\)/);
assert.match(py, /open requested but no A2DP source is/);
assert.match(py, /ERROR_CHANNELS = \("backend", "a2dp", "open", "amsAdvertise", "ams",\s*\n\s*"control", "duck", "volume"\)/);
assert.match(py, /errors=\{"ams": ""\}/);       // AMS success clears AMS only
assert.match(py, /errors=\{"a2dp": a2dp_error\}/);
assert.match(py, /no AMS service found on paired BLE devices/);
assert.match(py, /AMS remote unavailable; cannot send/);
assert.doesNotMatch(py, /set_state\([^)]*\berror=/s); // no shared error writes
execFileSync('python3', [join(root, 'bt', 'bt_backend.py'), '--selftest'],
             { stdio: 'pipe' });

// Node manager: materialise bundle, spawn, fake only via env, dispose.
assert.match(btjs, /bt-bundle\.zip/);
assert.match(btjs, /extractZip/);
assert.match(btjs, /SYNC_BT_FAKE/);
assert.match(btjs, /process\.on\('exit', dispose\)/);
assert.match(server, /require\('\.\/bt\/bt'\)\.createBt/);
assert.match(server, /\/api\/bt/);
// Persistent diagnostics: BT log callback appends to launch.log
// beside the state file; BT starts lazily after Electron has set
// SYNC_STATE_FILE to userData.
assert.match(server, /function appendLaunchLog\(kind, msg\)/);
assert.match(server, /appendLaunchLog\('bt', msg\)/);
assert.match(server, /function getBt\(\)/);
assert.match(server, /getBt\(\); \/\/ after Electron sets SYNC_STATE_FILE/);
assert.match(btjs, /noA2dpSource=/);
assert.match(btjs, /errors=' \+ JSON\.stringify\(state\.errors/);
assert.match(btjs, /command NOT sent/);
assert.match(app, /state\.bt\._diagSig/);
assert.match(app, /noA2dpSource=' \+ s\.noA2dpSource/);

// App: poll clean-only, open/close on source, whatsPlaying AMS,
// transport intercept, cluster metadata stays blank (authentic).
assert.match(app, /function btPost\(action, extra\) \{\s*\n\s*if \(WINMODE === 'debug'\)/);
assert.match(app, /btSourceChanged\(a\.source === 'BT'\)/);
// Theme/brand reboot: BT pauses+closes before departure, hold blocks
// restored-source reopen mid-boot, boot resume reopens + forces a
// btMeta resend to the fresh AS scene (intermittent Unknown UI fix).
assert.match(app, /async function btSuspendForReboot\(reason\)[\s\S]*?_btSourceOpen = false;[\s\S]*?_btRebootHold = true;[\s\S]*?await btPost\('pause'\);\s*\n\s*await btPost\('close'\);/);
assert.match(app, /await btSuspendForReboot\(departKind \? 'theme\/brand reboot' : 'restart'\);/);
assert.match(app, /await btSuspendForReboot\('shutdown'\);/);
assert.match(app, /if \(persist\.lastSource === 'BT'\) _btRebootHold = true;/);
assert.match(app, /isBt && _btRebootHold && bootSeq && !bootSeq\.resumeDone/);
assert.match(app, /_btRebootHold = false; \/\/ boot over: reopen \+ autoplay now\s*\n\s*btForceMetaRefresh\('boot-resume'\);[\s\S]*?btSourceChanged\(true\);[^\n]*\n\s*pollBt\(\);/);
assert.match(app, /btForceMetaRefresh\('bootstrap-ready'\); pollBt\(\);/);
assert.match(app, /function btForceMetaRefresh\(why\) \{\s*\n\s*if \(!state\.bt\) state\.bt = \{\};\s*\n\s*state\.bt\._sig = '';/);
assert.match(app, /hostEvent\('btMeta', s\.title/);
assert.match(app, /state\.bt\.title[\s\S]*?by the artist ' \+ state\.bt\.artist/);
assert.match(app, /case 'bt':[\s\S]*?btPost\(a\)/);
assert.match(app, /bt\/linein: title\/artist stay blank/); // cluster

// AS: btMeta store, getters serve AMS on BT, touchscreen transport.
assert.match(bootstrap, /kind == "btMeta"/);
assert.match(bootstrap, /mm\.btTitle = \(a && a != "null"/);
assert.match(mediaShim, /AUXTitleName[\s\S]*?isBtAux\(\) \? \(m\.btTitle/);
assert.match(mediaShim, /Bootstrap\.host\("bt", "play"\)/);
assert.match(mediaShim, /Bootstrap\.host\("bt", dir == 2 \? "prev" : "next"\)/);

// Fake backend API behaviour (headless proof path).
process.env.SYNC_BT_FAKE = '1';
const require = createRequire(import.meta.url);
const { createBt } = require(join(root, 'bt', 'bt.js'));
const btLogs = [];
const bt = createBt({ appDir: root, log: m => btLogs.push(m) });
assert.equal(bt.getState().started, true);
assert.equal(bt.getState().a2dpStatus, 'source-found');
assert.equal(bt.getState().a2dpSources, 1);
assert.equal(bt.getState().noA2dpSource, false);
assert.deepEqual(Object.keys(bt.getState().errors),
  ['backend', 'a2dp', 'open', 'amsAdvertise', 'ams', 'control', 'duck', 'volume']);
bt.open();
assert.equal(bt.getState().opened, true);
assert.equal(bt.getState().title, 'Fake Test Song');
bt.control('pause'); assert.equal(bt.getState().playing, false);
bt.control('next'); assert.equal(bt.getState().title, 'Fake Test Song 2');
bt.control('play'); bt.duck(0.25);
assert.equal(bt.getState().ducked, true);
assert.equal(bt.getState().duckLevel, 0.25);
assert.equal(bt.getState().playing, true, 'duck never pauses');
bt.unduck();
assert.equal(bt.getState().ducked, false);
assert.equal(bt.getState().duckLevel, 1);
// Volume wheel tie: level retained in state (0 = mute survives).
bt.volume(0.4);
assert.equal(bt.getState().volume, 0.4);
bt.volume(0);
assert.equal(bt.getState().volume, 0, 'wheel mute reaches BT');
bt.close(); assert.equal(bt.getState().opened, false);
bt.dispose();
assert.ok(btLogs.some(m => m.includes('state fake-start') &&
  m.includes('a2dpStatus=source-found') &&
  m.includes('noA2dpSource=false') && m.includes('errors={')));
assert.ok(btLogs.some(m => m.includes('action requested open')));
assert.ok(btLogs.some(m => m.includes('state fake-open') &&
  m.includes('opened=true')));

// Server-level persistence proof: fake BT actions/state land in
// launch.log beside SYNC_STATE_FILE (the Dell userData layout).
const diagDir = mkdtempSync(join(tmpdir(), 'sync2-bt-diag-'));
try {
  const script = `const s=require(${JSON.stringify(join(root, 'server.js'))});` +
    `s.createServer(); const bt=s.bt; bt.open(); bt.control('next');` +
    `bt.close(); bt.dispose(); setTimeout(()=>process.exit(0),50);`;
  execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, SYNC_BT_FAKE: '1',
           SYNC_STATE_FILE: join(diagDir, 'sync2-state.json') },
    stdio: 'pipe', timeout: 15000 });
  const launch = readFileSync(join(diagDir, 'launch.log'), 'utf8');
  assert.match(launch, / bt state fake-start .*a2dpStatus=source-found/);
  assert.match(launch, / bt action requested open/);
  assert.match(launch, / bt state fake-open .*opened=true/);
  assert.match(launch, / bt action requested next/);
  assert.match(launch, / bt dispose requested/);
} finally { rmSync(diagDir, { recursive: true, force: true }); }

// OEM BT screen flags (ShowAVRCPSuppBT): info + transport on,
// position/browse off. Auto-play on BT switch, resume BT if last
// source, debug label gets BT title while cluster stays blank.
assert.match(mediaShim, /ShowInfoField: true, NextPrevious: true, PlayPause: true/);
assert.doesNotMatch(mediaShim, /BTConfigStatus[^;]*GetPosition: true/);
assert.match(py, /autoplay_pending/);
assert.match(py, /_maybe_autoplay/);
assert.match(py, /request_access_async/);
assert.match(py, /open_async\(\s*GattSharingMode\.SHARED_READ_AND_WRITE\)/);
assert.match(py, /get_characteristics_for_uuid_async/);
assert.match(app, /savePersist\(\{ lastSource: a\.source \}\)/);
assert.match(app, /persist\.lastSource === 'BT'/);
assert.match(app, /resume: last source Bluetooth Audio/);
assert.match(app, /const debugTitle = sourceId === 'bt' \? \(state\.bt\.title/);
assert.match(app, /m\.s\.debugTitle/);
assert.match(app, /metaSig !== state\.bt\._sig \|\|/);

// Silent-stream + AMS decode/control fixes (Dell live
// 2026-12-21: opened=true silent, unknown title, dead buttons).
assert.match(py, /_open_with_silent_fix/);
assert.match(py, /asyncio\.sleep\(1\.2\)/);
assert.match(py, /silent-fix reopen/);
assert.match(py, /def buffer_bytes/);
assert.doesNotMatch(py, /read_bytes\(reader\.unconsumed_buffer_length\)/);
assert.match(py, /parse_entity_attribute/);
assert.match(py, /AMS_ENTITY_ATTR/);
assert.match(py, /WRITE_WITHOUT_RESPONSE/);
assert.match(py, /lastControl/);
assert.match(btjs, /lastControl=/);
// Samantha duck = WASAPI session volume down/restore, never pause.
assert.match(py, /def _wasapi_sessions/);
assert.match(py, /"A2DP SNK" in name/, 'duck matches A2DP SNK session by name (audio-engine owned, not backend pid)');
assert.match(py, /device_name\s+in name/, 'duck scoped to connected device name');
assert.match(py, /pid\.value != os\.getpid\(\)\s*\n\s*and not is_a2dp_snk/);
assert.match(py, /_duck_saved\[key\] = \("session", cur\.value\)/);
// Session-only duck . All endpoints both
// flows (A2DP session lives on the sink's own capture
// endpoint, not the default PS Eye capture), own PID only,
// endpoint volume NEVER touched.
assert.doesNotMatch(py, /endpoint duck fallback/);
assert.doesNotMatch(py, /IID_ENDPOINT|allow_endpoint_fallback/);
assert.match(py, /EnumAudioEndpoints/);
assert.match(py, /STATE_MASK = 0x1 \| 0x8/);
assert.match(py, /session-only duck/);
assert.match(py, /duckDetail/);
assert.match(btjs, /duckDetail=/);
assert.match(py, /await backend\.duck\(cmd\.get\("level", 0\.25\)\)/);
assert.match(py, /detail = self\._duck_restore\(\)/, 'close restores session original');
assert.match(btjs, /action === 'duck'/);
assert.match(app, /btPost\('duck', \{ level: 0\.25 \}\)/);
assert.match(app, /btPost\('unduck'\)/);
// BT source name: real paired device, stock name when none,
// never fake phone name in media source paths.
const mediaUtil = readFileSync(join(asRoot, 'MediaUtil.as'), 'utf8');
const greyShim = readFileSync(join(asRoot, 'GreyShim.as'), 'utf8');
const navShim = readFileSync(join(asRoot, 'NavShim.as'), 'utf8');
assert.match(mediaUtil, /btSourceName\(\)[\s\S]*?"BT Stereo"/);
assert.doesNotMatch(mediaUtil, /btDeviceName \? m\.btDeviceName : "Bluetooth Audio"/,
  'stock BT name is OEM BT Stereo (LED hidden), not trimmed Bluetooth');
assert.match(app, /_sentDevice/, 'device-name change forces btMeta resend');
assert.match(mediaShim, /DeviceName: MediaUtil\.btSourceName\(\)/);
assert.doesNotMatch(mediaShim, /BTStereo[\s\S]{0,80}phone\.deviceName/);
assert.match(app, /String\(s\.device \|\| ''\)/);
assert.match(bootstrap, /mm\.btDeviceName = bdn/);
// BT Options greyed rows: beep only, no TTS.
assert.match(greyShim, /greyBtOptionsRows/);
assert.match(greyShim, /"Media Player Settings"/);
assert.match(greyShim, /"Device Information"/);
assert.match(navShim, /reject greyed BT option/);
assert.match(app, /btOptionsGreyTap/);
assert.match(app, /greyed BT option tap \(negative jingle only, no TTS\)/);
assert.doesNotMatch(app, /btOptionsGreyTap[\s\S]{0,300}await tts/);
// Round 2 (live fail 2026-12-21): direct decompiled shape,
// not label tree search; exact nav targets; diag persisted.
assert.match(greyShim, /mcListContainer/);
assert.match(greyShim, /compMPSettings/);
assert.match(greyShim, /compDeviceInfo/);
assert.match(greyShim, /btnMPSettings/);
assert.match(greyShim, /btnDeviceInfo/);
assert.match(greyShim, /__btOptOrig/, 'USB restore of original onRelease');
assert.match(greyShim, /btOptionsDiag/);
assert.match(navShim, /Menu\.Settings\.MediaPlayerApp/,
  'real ShowMPSettings target rejected');
assert.match(navShim, /MPDeviceInfo/);
assert.match(app, /case 'btOptionsDiag'/);
assert.match(app, /voiceState\.audio\.source === 'BT'/,
  'intercept works while A2DP dropped but BT is source');
// Dropout recovery: spontaneous close reopened while wanted,
// publisher abort restarted, no bare-d comprehensions.
assert.match(py, /dropout recovery/);
assert.match(py, /_recovery_next/);
assert.match(py, /_publisher_restart_at/);
assert.doesNotMatch(py, /for d in self\./);

console.log('bt-audio: all assertions passed');

// Drop-flap fixes .
assert.match(py, /_silent_fixed/, 'silent-fix once per device per backend lifetime');
assert.match(py, /if device_id in self\._silent_fixed:[\s\S]{0,400}return await self\._open_one/,
  'repeat opens are plain, no deliberate close/reopen flap');
assert.match(py, /dropout recovery dispose\/recreate\/[\s\S]{0,40}Start\/Open attempt/,
  'dropout recovery dispose/recreate/Start/Open, not plain open on dead conn');
assert.match(py, /async def _recover_one\(self, device_id\):[\s\S]*?self\._dispose\(device_id\)[\s\S]*?try_create_from_id\(device_id\)[\s\S]*?await conn\.start_async\(\)[\s\S]*?await self\._open_one\(device_id\)/,
  'recovery sequence: dispose -> recreate -> Start -> Open');
assert.doesNotMatch(py, /dropout recovery: \{detail\}"\)\s*\n\s*ok, detail = await self\._open_with_silent_fix/,
  'dropout recovery must not silent-fix');
assert.match(py, /def recovery_delay\(attempt\):[\s\S]*?min\(60\.0, 5\.0 \* \(2 \*\* max\(0, int\(attempt\)\)\)\)/,
  'recovery backoff 5/10/20/40 capped 60');
assert.match(py, /delay = recovery_delay\(attempt\)[\s\S]*?self\._recovery_next\[dev_id\] =/,
  'failed recovery schedules next attempt with backoff');
assert.match(py, /time\.monotonic\(\) - since >= 60[\s\S]*?_recovery_attempts\.pop/,
  'backoff resets only after >=60s stable stream');
assert.match(py, /async def open\(self\):\s*\n\s*self\.open_wanted = True[\s\S]{0,300}_recovery_next\.clear\(\)/,
  'manual source select clears backoff');
// Log truncation: launch.log cap above a full BT state line and
// attribution fields before the verbose tail.
assert.match(server, /slice\(0, 8000\)/, 'launch.log cap no longer truncates BT state tail');
assert.doesNotMatch(server, /slice\(0, 1200\)/);
assert.ok(btjs.indexOf("' lastEvent='") < btjs.indexOf("' duckDetail='"),
  'lastEvent logged before verbose duck/volume tail');
assert.ok(btjs.indexOf("' errors='") < btjs.indexOf("' duckDetail='"),
  'errors logged before verbose duck/volume tail');
assert.match(py, /_gone_misses/, 'enumeration-miss debounce');
assert.match(py, /misses >= 3/, 'dispose only after 3 consecutive enumeration misses');
assert.match(py, /enumeration miss x\{misses\}/);
assert.match(py, /lastEvent/, 'event markers distinguish app close vs stack drop');
assert.match(py, /_publisher_wanted = self\.ams_remote is None/,
  'stop BLE solicitation advertising once AMS connected');
assert.match(btjs, /lastEvent=/, 'launch.log carries lastEvent');

// Volume wheel tie :
// session scalar = wheel x duck factor, enforced only while BT
// is the selected source, originals restored on close/quit.
assert.match(py, /def session_volume_target\(wheel, duck_wanted, duck_level, original\)/);
assert.match(py, /base = original if wheel is None else wheel/);
assert.match(py, /self\.volume_wanted = None/);
assert.match(py, /async def volume\(self, level\):/);
assert.match(py, /await backend\.volume\(cmd\.get\("level"\)\)/);
assert.match(py, /if not self\.open_wanted:\s*\n\s*return False, "BT source not selected; wheel level retained"/,
  'wheel enforced only while BT selected (USB wheel moves stay out of BT mixer session)');
assert.match(py, /Wheel level\s*\n\s*# itself is retained and re-applied on return\.\s*\n\s*detail = self\._duck_restore\(\)/,
  'close restores original mixer level, retains wheel');
assert.match(btjs, /action === 'volume'/);
assert.match(btjs, /volumeWanted = Math\.max\(0, Math\.min\(1, level\)\)/,
  'bt.js retains wheel level across backend restart');
assert.match(app, /function btSyncVolume\(immediate\)/);
assert.match(app, /btPost\('volume', \{ level: state\.volume \}\)/);
assert.match(app, /btSyncVolume\(\); \/\/ Bluetooth Audio follows the wheel too/,
  'setVolume syncs BT');
assert.match(app, /if \(isBt\) btSyncVolume\(true\); \/\/ wheel level lands before\/with open/,
  'BT select sends wheel before open');
assert.match(app, /btSyncVolume\(true\); \/\/ backend retains wheel level for BT resume/,
  'boot sends restored wheel level');
console.log('bt-audio volume wheel tie: all pass');
