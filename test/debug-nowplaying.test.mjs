// Regression: debug Entertainment tab stuck on "Entertainment Off"
// while a song plays .
// Round 1: the 500ms cluster heartbeat reached the debug window
// before its AS player existed; the handler cached the dedupe key,
// hostEvent dropped the send, and every later identical heartbeat
// was suppressed until a source change.
// Round 2 (deeper): UiFixShim.setEntOff wrote "Entertainment Off"
// into txtSourceSecondaryInfo even on entOn (off=false) -- fired on
// every debug Menu viewSet -- clobbering the song title DebugShim
// had written, while DebugShim's __npText cache still matched the
// title, so its tick never rewrote the field.
// Run: node test/debug-nowplaying.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '..', 'public', 'app.js'), 'utf8');
const asDir = join(here, '..', 'src', 'bootstrap');
const debugShim = readFileSync(join(asDir, 'DebugShim.as'), 'utf8');
const uiFix = readFileSync(join(asDir, 'UiFixShim.as'), 'utf8');

// Scene-ready must invalidate the dedupe cache so the next heartbeat
// resends title/icon to the now-ready debug scene.
const ready = app.slice(app.indexOf('function debugSceneReady()'));
assert.match(ready.slice(0, 2000), /state\._debugNowPlaying = null;/,
  'debugSceneReady resets _debugNowPlaying cache');
// Handler must not cache a key it could not deliver (no player yet).
assert.match(app, /if \(!state\._debugValet && key !== state\._debugNowPlaying && state\.player\) \{/,
  'debugNowPlaying only cached when player exists');
// Menu viewSet (possible scene reload wiping AS vals) also resends.
const viewSet = app.slice(app.indexOf("else if (kind === 'viewSet')"));
assert.match(viewSet.slice(0, 3000), /state\._debugNowPlaying = null;/,
  'debug Menu viewSet resets _debugNowPlaying cache');
// DebugShim tick must compare the field's actual text, so any
// external writer (setEntOff/native) self-heals next tick.
assert.match(debugShim, /etf\.text != wantEnt/,
  'DebugShim tick checks actual field text, not cache only');
// setEntOff must not write the Off label on entOn, and must
// invalidate the debug cache when it touches the field.
const setEntOff = uiFix.slice(uiFix.indexOf('function setEntOff'));
assert.match(setEntOff.slice(0, 3000),
  /if \(off\) et\.text = .*Entertainment Off/,
  'setEntOff writes Off label only when off');
assert.doesNotMatch(setEntOff.slice(0, 3000),
  /et\.text = \(Bootstrap\.S\.currentScreen == "Home"\) \? "Entertainment" : "Entertainment Off"; \}/,
  'setEntOff no longer unconditionally writes Off label');
assert.match(setEntOff.slice(0, 3000), /et\.__npText = null;/,
  'setEntOff invalidates debug now-playing cache');
console.log('all 7 debug-nowplaying tests passed');

// Round 3 : debug valet corner flickered
// "null" / "Entertainment Off" -- native MediaConsoleObject in
// the debug scene writes literal "null" between 700ms ticks.
// Frame guard re-pins corner text; literal null titles sanitized.
assert.match(debugShim, /createEmptyMovieClip\("dbgEntGuard", 20001\)\.onEnterFrame/,
  'frame guard installed for debug corner');
assert.match(debugShim, /if \(t\.text != DebugShim\.entCornerText\(\)\)/,
  'guard re-pins corner text every frame');
assert.match(debugShim, /np != "null" && np != "undefined"/,
  'AS treats literal null title as no title');
assert.match(app, /if \(label === 'null' \|\| label === 'undefined'\) label = '';/,
  'JS never sends literal null label to debug corner');
console.log('debug corner null-flicker tests passed');
