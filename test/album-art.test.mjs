// Regression: USB album art showed on CD .
// Real SYNC CD/tuner/BT/LineIn show NO album art; art belongs
// only to the USB/SD library source. Source-contract test
// (AS2 shim cannot run under node).
// Run: node test/album-art.test.mjs
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const asRoot = [join(here, '..', '..', 'src', 'bootstrap'),
                join(here, '..', 'src', 'bootstrap'),
                join(here, '..', 'src', 'bootstrap')]
  .find(p => existsSync(join(p, 'MediaUtil.as')));
assert.ok(asRoot, 'AS bootstrap src not found');
const read = p => readFileSync(p, 'utf8');
const mediaUtil = read(join(asRoot, 'MediaUtil.as'));
const bootstrap = read(join(asRoot, 'Bootstrap.as'));
const mediaShim = read(join(asRoot, 'MediaShim.as'));

// currentArt: USB/SD library art; BT only lookup art the host
// sends when the debug toggle is on (empty = stock, default).
assert.match(mediaUtil, /static function currentArt\(\) \{[\s\S]*?m\.resource != 8[\s\S]*?DeviceSrcId == 3\) return m\.btArt \? m\.btArt : "";/);

// CD announce clears through fireAlbumArt (removes stacked
// albArt clips + resets _artFired), never a raw event.
assert.match(mediaUtil, /announceCD\(\) \{[\s\S]*?MediaUtil\.fireAlbumArt\(""\);/);
assert.doesNotMatch(mediaUtil, /fire\("GetAlbumArt"/);

// Tuner announce clears art too (Sirius channel art separate).
assert.match(mediaUtil, /announceTuner\(\) \{[\s\S]*?MediaUtil\.fireAlbumArt\(""\);\s*\n    \}/);

// Dedupe must not skip clearing when a stale clip exists.
assert.match(mediaUtil, /if \(m\._artFired == url &&/);

// AUX announce + getter serve only currentArt (USB/SD), so
// StartEvents/library/index announces on CD/tuner clear art
// instead of re-firing the USB track's, and LineIn/BT get none.
assert.match(bootstrap, /MediaUtil\.fireAlbumArt\(MediaUtil\.currentArt\(\)\);/);
assert.match(mediaShim, /GetAlbumArt: function\(\) \{ return MediaUtil\.currentArt\(\); \}/);

console.log('album-art: all assertions passed');
// Opaque art :
// alpha guard forces mcAlbumArt/albArt/MPSongInfo to 100,
// tick-wired, and dedupe heals instead of skipping.
assert.match(mediaUtil, /static function fixAlbumArtAlpha\(\)/);
assert.match(mediaUtil, /c\._alpha < 100[\s\S]*?c\._alpha = 100/);
assert.match(mediaUtil, /if \(url\) MediaUtil\.fixAlbumArtAlpha\(\);/);
assert.match(bootstrap, /MediaUtil\.fixAlbumArtAlpha\(\);/);
console.log('album-art opaque: passed');
// Source away/back : recreated player clip has a
// fresh empty albArt placeholder; dedupe must be clip-identity
// aware or BT art never re-fires until the toggle is cycled.
assert.match(mediaUtil, /m\._artClip == artMc &&\s*\n\s*m\._artChild == artChild/);
assert.match(mediaUtil, /m\._artClip = artMc;\s*\n\s*m\._artChild = artMc \? artMc\.albArt : null;/);
const appJs = read(join(here, '..', 'public', 'app.js'));
assert.match(appJs, /btForceMetaRefresh\('bt-reselect'\); pollBt\(\);/);
console.log('album-art reselect: passed');
// Waves over art : authored depths
// mcAlbumArt 104 < mcBTStereo 125, so BT waves gradient drew
// over lookup art. fixAlbumArtAlpha swaps art above waves.
assert.match(mediaUtil, /mp\.mcAlbumArt\.getDepth\(\) < mp\.mcBTStereo\.getDepth\(\)/);
assert.match(mediaUtil, /mp\.mcAlbumArt\.swapDepths\(mp\.mcBTStereo\)/);
console.log('album-art waves-depth: passed');
