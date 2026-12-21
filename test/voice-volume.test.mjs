// Regression: Voice Control Volume said softer/louder (99100/99101)
// but Samantha's actual volume never changed -- promptGainNode read
// promptVolume only, voiceVolume was state-only. Also settings were
// parsed before async persist load and never re-applied, resetting
// volume every boot .
// Run: node test/voice-volume.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '..', 'public', 'app.js'), 'utf8');

// Gain cascades BOTH sliders; promptGainNode applies it live.
assert.match(app, /state\._promptGain\.gain\.value = samanthaGain\(\) \* SAMANTHA_BASE_BOOST \* samanthaBtBoost\(\);/,
  'promptGainNode applies samanthaGain');
const fn = app.match(/function samanthaGain\(\) \{[\s\S]*?\n\}/);
assert.ok(fn, 'samanthaGain exists');
const state = { settings: { promptVolume: 20, voiceVolume: 20 } };
const samanthaGain = new Function('state', fn[0] + '; return samanthaGain;')(state);
assert.equal(samanthaGain(), 1, 'defaults unity');
state.settings.voiceVolume = 10;
assert.equal(samanthaGain(), 0.5, 'voice slider down = softer');
state.settings.voiceVolume = 40;
assert.equal(samanthaGain(), 2, 'voice slider up = louder');
state.settings.voiceVolume = 0;
assert.equal(samanthaGain(), 0, 'voice slider zero = silent');
state.settings.voiceVolume = 20; state.settings.promptVolume = 10;
assert.equal(samanthaGain(), 0.5, 'prompt slider still works');
state.settings.promptVolume = 40; state.settings.voiceVolume = 40;
assert.equal(samanthaGain(), 2, 'cascaded gain capped at 2');

// Setting change updates gain before the softer/louder sample plays.
const handler = app.slice(app.indexOf("if (a === 'VoiceVolume'"));
assert.ok(handler.indexOf('promptGainNode()') < handler.indexOf("playPrompt(up ? '99100' : '99101')"),
  'gain updated before sample prompt');
// Recorded prompts + SAPI TTS both route through promptGainNode.
assert.match(app, /src\.connect\(promptGainNode\(\)\);/, 'recorded prompts through gain');
assert.match(app, /g\.connect\(promptGainNode\(\)\)/, 'SAPI TTS through gain');

// Persist: saved on change, re-applied after async load.
assert.match(app, /savePersist\(\{ settings: \{ \.\.\.state\.settings \} \}\);/,
  'settings persisted on change');
assert.match(app, /if \(persist\.settings && state\.settings\) Object\.assign\(state\.settings, persist\.settings\);/,
  'settings re-applied after persist load');

console.log('voice-volume: all pass');

// BT context : BT music
// bypasses state.volume + media-element ducking, so duckMedia turns
// the BT WASAPI session volume down/restores it (never AMS pause)
// and prompt gain gets base + BT boost through a limiter.
assert.match(app, /const SAMANTHA_BASE_BOOST = 1\.5;/, 'base boost defined');
assert.match(app, /const SAMANTHA_BT_BOOST = 1\.35;/, 'BT boost defined');
assert.match(app, /SAMANTHA_BASE_BOOST \* samanthaBtBoost\(\);/,
  'prompt gain applies base + BT boost');
assert.match(app, /createDynamicsCompressor\(\)[\s\S]{0,300}comp\.threshold\.value = -14[\s\S]{0,200}comp\.ratio\.value = 12/,
  'limiter compressor in prompt chain');
assert.match(app, /_btSourceOpen && state\.bt && state\.bt\.opened\) \{\s*\n\s*_btDucked = true; btPost\('duck', \{ level: 0\.25 \}\);/,
  'duck turns BT volume down');
assert.match(app, /duckCount === 0 &&\s*\n\s*_btDucked\) \{[\s\S]{0,200}btPost\('unduck'\);/,
  'unduck restores BT volume');
assert.doesNotMatch(app, /_btDuckPaused|cancelBtDuckResume/,
  'no pause-under-Samantha machinery remains');
assert.match(app, /btWasPlaying[\s\S]{0,400}btPost\('pause'\);\s*\n\s*log\('voice: BT song paused for voice command'\)/,
  'voice button pauses BT song (distinct from Samantha duck)');
assert.match(app, /h\.btWasPlaying && !h\.cancelled && _btSourceOpen[\s\S]{0,120}btPost\('play'\)/,
  'BT song resumes after voice session');
assert.doesNotMatch(app, /duckMedia\(true\); \/\/ BT: turn volume down for listening/,
  'voice hold itself does not duck BT');
assert.match(app, /src\.connect\(viaPrompt \? promptGainNode\(\) : masterGain\(\)\)/,
  'playAsset viaPrompt routing');
assert.match(app, /function heldDuck\(name, on\)/, 'held duck for call/crash');
assert.match(app, /heldDuck\('call', true\); \/\/ ringing\/outgoing/, 'call ringing volume down');
assert.match(app, /heldDuck\('call', false\);\s*\n\s*clusterCallClear/, 'call end restores volume');
assert.match(app, /heldDuck\('crash', true\); \/\/ countdown: volume down \(USB\+BT\)/, 'crash countdown volume down');
assert.match(app, /btWasPlaying: !!\(_btSourceOpen && state\.bt && state\.bt\.opened && state\.bt\.playing\)[\s\S]{0,500}btPost\('pause'\);\s*\n\s*log\('crash: pausing BT song for 911 call'\)/, 'BT pauses after 10s countdown for 911');
assert.match(app, /cm\.btWasPlaying && _btSourceOpen[\s\S]{0,120}btPost\('play'\);[\s\S]{0,80}resuming BT song after 911/, 'BT resumes after 911 over');
assert.match(app, /a === 'pause' && state\._crashMusic\) state\._crashMusic\.btWasPlaying = false/, 'explicit BT pause cancels crash resume');
assert.match(app, /heldDuck\('crash', false\);\s*\n\s*state\.crashActive = false/, 'crash exit restores volume');
assert.match(app, /if \(heldDucks\.size\)/, 'held ducks exempt from safety unduck');
console.log('voice-volume BT volume-duck/boost: all pass');

// Wheel tie interplay: setVolume syncs BT session level; duck
// factor multiplies wheel in backend (session_volume_target),
// so unduck lands on the current wheel level.
assert.match(app, /btSyncVolume\(\); \/\/ Bluetooth Audio follows the wheel too/,
  'wheel moves BT session volume');
assert.match(app, /function btSyncVolume\(immediate\)[\s\S]{0,600}btPost\('volume', \{ level: state\.volume \}\)/,
  'btSyncVolume posts wheel level');
console.log('voice-volume BT wheel tie: all pass');
