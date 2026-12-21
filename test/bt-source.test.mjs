// Regression: Bluetooth Audio must be a real BT source state,
// never USB playback/metadata under a BT label .
// Source-contract test (AS2 shim cannot run under node): asserts
// the official-contract points the fix relies on --
// MediaPlayer AUXMediaObject AVRCP_SUPP_BT=12 (MPConst.as),
// Media.as BT availability gate, and the JS voice/cluster paths.
// Run: node test/bt-source.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
// AS source lives in src/bootstrap
const asRoot = [join(here, '..', '..', 'src', 'bootstrap'),
                join(here, '..', 'src', 'bootstrap'),
                join(here, '..', 'src', 'bootstrap')]
  .find(p => existsSync(join(p, 'MediaUtil.as')));
assert.ok(asRoot, 'AS bootstrap src not found');
const read = p => readFileSync(p, 'utf8');
const mediaUtil = read(join(asRoot, 'MediaUtil.as'));
const bootstrap = read(join(asRoot, 'Bootstrap.as'));
const mediaShim = read(join(asRoot, 'MediaShim.as'));
const app = read(join(here, '..', 'public', 'app.js'));
const cluster = read(join(here, '..', 'public', 'cluster.html'));

// AS: BT is auxSrc 3 with its own opMode; return to USB resumes.
assert.match(mediaUtil, /isBtAux\(\)[\s\S]*?DeviceSrcId == 3/);
assert.match(mediaUtil, /prevId >= 3[\s\S]*?host\("media", "resume"\)/);
assert.match(mediaUtil, /srcId >= 3\) Bootstrap\.host\("media", "pause"\)/);

// AS announce: BT object 12, blank USB metadata, BT opMode.
assert.match(bootstrap, /AUXMediaObject", bt \? 12/);
assert.match(bootstrap, /var title = bt \? \(m\.btTitle \|\| ""\)/); // real AMS, never USB
assert.match(bootstrap, /AUXOperationMode", MediaUtil\.auxOpMode\(\)/);
// Explicit library play switches BT->USB; next/ended never play USB on BT.
assert.match(bootstrap, /mediaPlayQueue[\s\S]*?isBtAux\(\)\)\s*\n\s*MediaUtil\.setAux\(1, "USB1"/);
assert.match(bootstrap, /mediaNext[\s\S]*?if \(MediaUtil\.isBtAux\(\)\) return;/);

// AS getters/commands: BT availability is the phone, not USB tracks;
// BT transport/browse never touch the USB element/library.
assert.match(mediaShim, /AUXDeviceMediaAvailable[\s\S]*?BTStereo[\s\S]*?phone\.connected/);
assert.match(mediaShim, /AUXMediaObject: function\(\) \{ return MediaUtil\.isBtAux\(\) \? 12/);
assert.match(mediaShim, /AUXSetOperationMode[\s\S]*?if \(MediaUtil\.isBtAux\(\)\) \{[\s\S]*?btOpMode = mode;[\s\S]*?return;/);
assert.match(mediaShim, /AUXSkipTrack[\s\S]*?isBtAux\(\)[\s\S]*?Bootstrap\.host\("bt", dir == 2 \? "prev" : "next"\)/);
assert.match(mediaShim, /GetCategories[\s\S]*?isBtAux\(\)[\s\S]*?setBrowse\(\[\]/);
// Direct (cluster) BT switch re-applies Media.as connected gate.
assert.match(mediaShim, /directSource[\s\S]*?!Bootstrap\.S\.phone\.connected[\s\S]*?not switching/);

// JS: voice BT is a direct source switch, 'play bluetooth' sends
// no USB play, What's Playing/resume/voice-hold never use USB on BT.
assert.match(app, /vrGotoSource[\s\S]*?src === 'BT'[\s\S]*?hostEvent\('source', 'bt'\)/);
assert.match(app, /src !== 'BT'\) hostEvent\('mediaPlay', 'play'\)/);
assert.match(app, /whatsPlayingText[\s\S]*?a\.source === 'BT'/);
assert.match(app, /function resumeMedia\(\) \{[\s\S]*?\['BT', 'LineIn'\]/);
assert.match(app, /releaseVoiceHold[\s\S]*?\['BT', 'LineIn'\]/);
// Cluster: BT now-playing screen exists, broadcast song stays blank.
assert.match(cluster, /effSourceId\(\)==='bt'[\s\S]*?'Bluetooth Audio'/);
assert.match(app, /bt\/linein: title\/artist stay blank/);

console.log('bt-source: all assertions passed');
