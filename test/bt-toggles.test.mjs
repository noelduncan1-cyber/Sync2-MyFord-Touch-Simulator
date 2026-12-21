// Entertainment debug More toggles : BT album
// art lookup + BT cluster title/artist, both default OFF (stock).
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..');
const read = p => readFileSync(join(root, p), 'utf8');
const app = read('public/app.js'), server = read('server.js'),
      cluster = read('public/cluster.html');
const asRoot = join(root, 'src', 'bootstrap');
const debugData = readFileSync(join(asRoot, 'DebugData.as'), 'utf8');
const debugShim = readFileSync(join(asRoot, 'DebugShim.as'), 'utf8');
const mediaUtil = readFileSync(join(asRoot, 'MediaUtil.as'), 'utf8');
const bootstrap = readFileSync(join(asRoot, 'Bootstrap.as'), 'utf8');
// Debug Entertainment (media) More page + toggles, default 0.
assert.match(debugData, /media2\|BT album art \(lookup\)\|toggle\|btArt/);
assert.match(debugData, /media2\|BT cluster title\/artist\|toggle\|btCluster/);
assert.match(debugData, /media:"media2"/);
assert.match(debugData, /media2:"media"/);
assert.match(debugShim, /btArt: "0", btCluster: "0"/);
// Persist default off, debug set handler, vals sync to debug scene.
assert.match(app, /const btArtEnabled = \(\) => !!persist\.btAlbumArt;/);
assert.match(app, /const btClusterEnabled = \(\) => !!persist\.btClusterMeta;/);
assert.match(app, /k === 'btArt' \|\| k === 'btCluster'\) setBtToggle/);
assert.match(app, /btArt: btArtEnabled\(\) \? 1 : 0, btCluster: btClusterEnabled\(\) \? 1 : 0/);
// Art: lookup only when enabled, strict server match + cache.
assert.match(app, /if \(!btArtEnabled\(\) \|\| !s\.title/);
assert.match(app, /fetch\('\/api\/bt-art'/);
assert.match(server, /itunes\.apple\.com\/search/);
assert.match(server, /bestScore < 8/);
assert.match(server, /bt-art.*index\.json|index\.json/);
assert.match(server, /miss-cached/);
// Art rides btMeta bp[4]; AS serves it only on BT (host sends
// empty when toggle off -> stock art-free BT).
assert.ok(app.includes("const art = await btArtFor(s);"));
assert.match(bootstrap, /mm\.btArt = bp\[4\] \|\| "";/);
assert.match(mediaUtil, /DeviceSrcId == 3\) return m\.btArt \? m\.btArt : "";/);
// Cluster: metadata broadcast + drawn only when toggle on;
// stock BT screen remains the default branch.
assert.match(app, /sourceId === 'bt' && btClusterEnabled\(\)/);
assert.match(app, /song\.channel = state\.bt\.device/);
assert.match(app, /btClusterMeta: btClusterEnabled\(\)/);
assert.match(cluster, /S\.btClusterMeta&&S\.song/);
assert.match(cluster, /text\('bt2','Stream Detected'\)/);
// No track time top-right in BT cluster toggle view ; USB/other now-playing keeps elapsed.
const btBranch = cluster.slice(cluster.indexOf('S.btClusterMeta&&S.song'),
  cluster.indexOf("effSourceId()==='bt'){", cluster.indexOf('S.btClusterMeta&&S.song')));
assert.ok(!btBranch.includes("text('elapsed'"), 'BT cluster toggle must not draw elapsed time');
assert.match(cluster, /text\('tracks',trunc19\(song\.track\|\|song\.channel\|\|''\)\);\s+if\(\(Number\(song\.durationSec\)\|\|0\)>0\|\|songPos\(\)>0\)text\('elapsed',fmtT\(songPos\(\)\)\);/);
console.log('bt-toggles: all assertions passed');
// Separate toggles : cluster toggle must not
// force btMeta resend (that killed album art); art toggle must
// not broadcast cluster.
const setBt = app.slice(app.indexOf('function setBtToggle'),
  app.indexOf('let _btArtUrl'));
const artBranch = setBt.slice(0, setBt.indexOf('} else {'));
const clusterBranch = setBt.slice(setBt.indexOf('} else {'));
assert.ok(artBranch.includes('btForceMetaRefresh') && !artBranch.includes('clusterBroadcast'),
  'btArt toggle: meta refresh only, no cluster broadcast');
assert.ok(clusterBranch.includes('clusterBroadcast') &&
  !clusterBranch.includes('btForceMetaRefresh') && !clusterBranch.includes('pollBt'),
  'btCluster toggle: cluster only, no btMeta resend/art kill');
console.log('bt-toggles separate: passed');
