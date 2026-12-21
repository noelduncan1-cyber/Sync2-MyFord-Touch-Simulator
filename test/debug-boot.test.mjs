import assert from 'node:assert';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = join(dirname(fileURLToPath(import.meta.url)), '..') + '/';
const app = fs.readFileSync(base + 'public/app.js', 'utf8');
const css = fs.readFileSync(base + 'public/style.css', 'utf8');

// Debug boot stability 
assert.match(css, /body\.debugbooting #ruffleContainer\{opacity:0/,
  'ruffle stage covered while debug boots (splash sibling still shows)');
assert.match(app, /if \(WINMODE === 'debug'\)\s*\n\s*document\.body\.classList\.add\('debugbooting'\);/,
  'debugbooting covers splash=none boots too');
assert.match(app, /function debugSceneReady\(\) \{[\s\S]{0,900}sceneHostEvent\('debugScene', '1'\);\s*\n\s*setTimeout/,
  'DebugShim enabled immediately on ready (valet-exempt before PIN force)');
assert.match(app, /if \(!_debugBounceTimer\) _debugBounceTimer = setTimeout/,
  'Home/PIN bounce coalesced to one timer');
assert.match(app, /EnableValetMode\/\.test\(debugSceneScreen \|\| ''\)\)\s*\n\s*sceneHostEvent\('forceState', 'Menu\.Settings'/,
  'bounce rechecked at fire time, no stale yank');
assert.match(app, /a !== _debugMenuApplied/,
  'Menu debug rows/lists reapplied only on screen change');
assert.match(app, /WINMODE === 'debug' &&[\s\S]{0,80}screenReadout'\)\.textContent === 'Menu\.Settings'/,
  'maintenance breaks on settled debug Settings, no 30s stall');

// Debug corner Entertainment Off in valet, debug stays usable
assert.match(app, /function debugEntLabel\(\) \{\s*\n\s*sceneHostEvent\(state\._debugValet \? 'entOff' : 'entOn'/,
  'debug corner label follows valet');
assert.match(app, /const valetNow = !!\(m\.s && \(m\.s\.valet \|\| m\.s\.entOff\)\);[\s\S]{0,300}debugEntLabel\(\)/,
  'clusterState heartbeat drives debug corner');
assert.match(app, /if \(!state\._debugValet && key !== state\._debugNowPlaying/,
  'song title suppressed in debug corner while valet');
assert.doesNotMatch(app, /sceneHostEvent\('entOn', ''\);[^\n]*Entertainment label/,
  'no unconditional entOn clobbering valet corner');
console.log('debug-boot tests passed');
