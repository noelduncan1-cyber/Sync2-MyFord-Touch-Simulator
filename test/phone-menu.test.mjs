// Regression: cluster mute/privacy didn't change SYNC , plus phone
// ringer / Settings / 911 Assist via Phone menu still broken.
// Run: node test/phone-menu.test.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert';

const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(join(here, '..', 'public', 'app.js'), 'utf8');
const asDir = join(here, '..', 'src', 'bootstrap');
const boot = readFileSync(join(asDir, 'Bootstrap.as'), 'utf8');
const uiFix = readFileSync(join(asDir, 'UiFixShim.as'), 'utf8');
const phoneShim = readFileSync(join(asDir, 'PhoneShim.as'), 'utf8');
const navShim = readFileSync(join(asDir, 'NavShim.as'), 'utf8');
const debugShim = readFileSync(join(asDir, 'DebugShim.as'), 'utf8');

// Cluster commands must reach AS, not just flip JS mirrors.
// Mute/privacy are ABSOLUTE desired state (cluster sends value
// 1/0; app forwards phone/mute '1'|'0'), never a bare toggle --
// a toggle desyncs if touchscreen/voice changed it first.
assert.match(app, /hostEvent\('phone', 'mute', desired \? '1' : '0'\)/,
  'cluster mute sends absolute desired state');
assert.match(app, /hostEvent\('phone', 'privacy', desired \? '1' : '0'\)/,
  'cluster privacy sends absolute desired state');
assert.match(app, /hostEvent\('phone', 'hold'\)/,
  'cluster hold sends hostEvent phone/hold');
assert.doesNotMatch(app, /hostEvent\('phone', '(mute|privacy)'\)/,
  'no bare-toggle phone/mute or phone/privacy anywhere');
// Voice mute/unmute/privacy/hands-free are absolute too.
for (const [cmd, val] of [['mute', '1'], ['mute', '0'],
                          ['privacy', '1'], ['privacy', '0']])
  assert.match(app, new RegExp(`hostEvent\\('phone', '${cmd}', '${val}'\\)`),
    `voice sends phone/${cmd} '${val}'`);
// Gate failures log instead of silently doing nothing.
assert.match(app, /cluster ' \+ m\.cmd \+ ' ignored: not in call \(inCall=false\)/,
  'cluster mute/privacy gate failure logs');
assert.match(app, /voice mute ignored: not in call \(inCall=false\)/,
  'voice mute gate failure logs');
assert.match(app, /voice hands-free ignored: not in call \(inCall=false\)/,
  'voice hands-free gate failure logs');
// AS dispatch delegates to PhoneShim.hostPhoneCmd (Bootstrap 32K
// class limit), which calls the native plugin methods
// (PluginShortcuts: PHONE_MuteCall -> PhoneMuteAudio(!muted),
// PHONE_Privacy -> PhoneTogglePrivacyMode(), PHONE_HoldCall ->
// PhoneSwitchCall()). Mute/privacy are absolute desired state
// when b is "1"/"0"; no b is the legacy toggle. Gate failure
// fires call state to revert the cluster mirror; disconnect
// fires call state too.
assert.match(boot, /a == "mute" \|\| a == "privacy" \|\| a == "hold"[\s\S]{0,120}PhoneShim\.hostPhoneCmd\(a, b\)/,
  'Bootstrap phone mute/privacy/hold -> hostPhoneCmd');
assert.match(phoneShim, /a == "mute"[\s\S]{0,500}PhoneMuteAudio\(b == "1"\)/,
  'mute absolute b=1/0 -> PhoneMuteAudio(b==1)');
assert.match(phoneShim, /PhoneMuteAudio\(!p\.mute\)/,
  'mute no-b legacy toggle');
assert.match(phoneShim, /a == "privacy"[\s\S]{0,500}p\.privacy != \(b == "1"\)[\s\S]{0,200}PhoneTogglePrivacyMode\(\)/,
  'privacy absolute toggles only if differs');
assert.match(phoneShim, /a == "hold"[\s\S]{0,300}PhoneSwitchCall\(\)/,
  'hold -> PhoneSwitchCall()');
assert.match(phoneShim, /mute gate fail[\s\S]{0,200}fireCallState\(\)/,
  'mute gate failure reverts mirror');
assert.match(phoneShim, /privacy gate fail[\s\S]{0,200}fireCallState\(\)/,
  'privacy gate failure reverts mirror');
assert.match(phoneShim, /a == "disconnect"[\s\S]{0,600}OnPhoneDisconnected[\s\S]{0,120}fireCallState\(\)/,
  'disconnect fires call state');
// Gated on an actual call so stray cluster keys can't fabricate state.
assert.match(phoneShim, /a == "mute"[\s\S]{0,400}callState >= 1/,
  'mute gated on callState >= 1');
// E911 plugin setter mirrors PhoneShim.Set911Assist.
assert.match(boot, /SetE911AssistMode: function\(v\) \{[\s\S]{0,300}e911\.mode = v \? 1 : 0[\s\S]{0,200}host\("e911Mode"/,
  'E911 SetE911AssistMode sets mode + host');
console.log('phone-menu tests passed');
// Ringer: native child preferred, never hidden; fallback load verified.
assert.match(uiFix, /hk == toneName\) continue;/,
  'hide-all excludes native tone child');
assert.match(uiFix, /useNative[\s\S]{0,400}unparkClip\(nativeTone\)/,
  'native tone child fully unparked');
assert.match(uiFix, /MovieClipLoader[\s\S]{0,200}onLoadError/,
  'fallback tone load has error handling');
assert.match(uiFix, /__toneLoaded = toneName;\s*\n\s*Bootstrap\.log\("official tone child loaded/,
  '__toneLoaded set only on load success');
// Settings list restore: explicit true, not parked snapshot.
assert.match(uiFix, /if \(ps\.scSettings\) ps\.scSettings\._visible = true;/,
  'scSettings restored explicit true');
// Left rail split: tone screens hide mcLeftMenu every tick and
// never raise it; exact PhoneSettings shows + raises; exit restores.
assert.match(uiFix, /rail && toneName[\s\S]{0,200}rail\._visible = false/,
  'tone screens hide left rail');
assert.match(uiFix, /scr == "Phone\.PhoneSettings"[\s\S]{0,300}rail\.swapDepths/,
  'exact PhoneSettings shows + raises left rail');
assert.match(uiFix, /__railHiddenByTone[\s\S]{0,200}rail\._visible = true/,
  'left rail restored on tone exit');
// Generalized childAppArray repair incl. Menu.Help, grant hook.
assert.match(uiFix, /t\["Menu\.Help"\] = \["EmergencyAssistSettings"/,
  'Menu.Help childAppArray repair table');
assert.match(navShim, /repairChildApps\(granted\)/,
  'childApp repair on screen grant');
assert.match(uiFix, /repairChildApps\(scr\);\s*\n\s*\/\/ Tick backstop|Tick backstop[\s\S]{0,200}repairChildApps\(scr\)/,
  'childApp repair tick backstop');
// Tone exit restores full props and parks both tone children.
assert.match(uiFix, /parkClip\(ps\.PhoneRinger\);[\s\S]{0,120}parkClip\(ps\.TextNotifications\)/,
  'tone exit parks PhoneRinger + TextNotifications');
assert.match(uiFix, /__tonePs != ps[\s\S]{0,400}__toneLoaded = ""/,
  'tone state cleared on ps instance change');
// Debug rows re-pin on drift; pullDataFromPlugin stubbed.
assert.match(debugShim, /drow\._x != 85 \|\| drow\._y != 86 \+ di \* 54[\s\S]{0,300}showPage\(DebugShim\.page\)/,
  'debug tick re-pins drifted rows');
assert.match(debugShim, /pullDataFromPlugin = function\(\) \{\}/,
  'debug pullDataFromPlugin stubbed');
assert.match(app, /await playPrompt\('89500'\)/, 'callers keep Ringtone1');
console.log('phone-menu ringer tests passed');

// phoneState call semantics: call>=2 active, call=1 ringing/
// outgoing (preserved, never active/inCall), call=0 clears every
// call state; end fx only if it had been active. Idle broadcast
// (clusterCallClear/clusterBroadcast) returns cluster to last screen.
assert.match(app, /callN != null && callN >= 2/,
  'only call>=2 declares active');
assert.match(app, /callN === 1[\s\S]{0,700}state\.call\.state === 'ringing'/,
  'call=1 preserves ringing/outgoing');
assert.doesNotMatch(app, /Number\(o\.call\) > 0/,
  'call=1 no longer treated as active');
assert.match(app, /callN === 0[\s\S]{0,600}clusterCallClear\(\);\s*\n\s*if \(wasActive\) callEndedFx\('remote hangup'\)/,
  'call=0 clears all, callEndedFx only wasActive');
// Disconnect/hangup intercept clears via clusterCallClear, which
// also clears the voice inCall mirror and broadcasts idle.
assert.match(app, /a === 'hangup' \|\| a === 'disconnect'[\s\S]{0,300}clusterCallClear\(\)/,
  'disconnect clears call');
assert.match(app, /function clusterCallClear\(\)[\s\S]{0,900}voiceState\.phone\.inCall = false[\s\S]{0,900}clusterBroadcast\(\)/,
  'clusterCallClear clears voice mirror + idle broadcast');

// Ringer back arrow: same title-bar rect as ContactInfo
// (x 0-75, y 45-110 on 800x480), back to PhoneSettings.
assert.match(app,
  /scr === 'Phone\.PhoneSettings\.PhoneRinger' && x >= 0 && x < 75 && y >= 45 && y < 110[\s\S]{0,200}forceState\('Phone\.PhoneSettings'\)/,
  'PhoneRinger back intercept -> Phone.PhoneSettings');

// Persistence: e911Mode + ringtone saved; E911Enable dmSet
// whitelisted for persist.dm restore, but NOT all E911Assist.*
// (EmergencyAssistInProcess/Latitude are transient crash state).
assert.match(app, /case 'e911Mode':[\s\S]{0,200}savePersist\(\{ e911Mode: a \}\)/,
  'e911Mode persisted');
assert.match(app, /case 'ringtone':[\s\S]{0,250}savePersist\(\{ ringtone: state\.ringtone \}\)/,
  'ringtone persisted');
assert.match(app, /a === 'E911Assist\.E911Enable'/,
  'E911Assist.E911Enable dmSet whitelisted');
assert.doesNotMatch(app, /\(ApplicationSettings\|PhoneSettings\|E911Assist\)/,
  'dmSet whitelist does not blanket-allow E911Assist.*');
assert.match(app, /if \(persist\.e911Mode != null\) state\.e911Mode = persist\.e911Mode/,
  'e911Mode restored');
assert.match(app, /if \(persist\.ringtone != null\) state\.ringtone = Number\(persist\.ringtone\)/,
  'ringtone restored');
console.log('phone-menu call-clear/back/persist tests passed');

// Voice-dial a made-up name is a NORMAL call, not SYNC Services
// .
// The dial guard must not key off __svcConnecting (a services
// attempt in flight blocked/boxed normal dials), 911 is exempt
// (EmergencyAssist dials PhoneDial("E911Services","911")), the
// services error never shows over a call, and the Connect button
// is only wired/handled on the SyncServices screen itself.
assert.doesNotMatch(phoneShim, /__svcConnecting \|\|/,
  'normal dial not blocked by __svcConnecting');
assert.match(phoneShim, /isE911[\s\S]{0,200}digitsOnly\(num\) == "911"[\s\S]{0,120}lname == "e911services"/,
  '911 / E911Services exempt from services dial guard');
assert.match(phoneShim, /if \(!isE911 &&[\s\S]{0,160}indexOf\("service"\)/,
  'only explicit services/TDI dials guarded');
assert.match(uiFix, /connect suppressed: call active/,
  'services connect suppressed during call');
assert.match(uiFix, /error suppressed: call active/,
  'delayed services error suppressed during call');
assert.match(uiFix, /watchSyncServices\(scr\) \{[\s\S]{0,600}scr != "Info\.SyncServices"\) return;/,
  'Connect button only wired on SyncServices screen');
assert.match(uiFix, /currentScreen != "Info\.SyncServices"/,
  'Connect release re-checks screen');
console.log('phone-menu voice-dial-not-services tests passed');

// the user 2026-12-21 (revised): 911 row removal didn't take, so
// GREY it in Phone Settings (Ford greys disabled buttons:
// SyncButton.enabled=false -> animateEnabled darkens label/
// icon + disabled outline). Tap beeps (negative jingle) and
// Samantha redirects to Settings>Help; no navigation.
// Ringtone stays, Settings>Help>911 stays untouched.
assert.match(uiFix, /greyPhone911Row\(scr\) \{[\s\S]{0,200}scr != "Phone\.PhoneSettings"\) return;/,
  '911 row greying scoped to exact Phone.PhoneSettings');
assert.match(uiFix, /animateEnabled\(false\)[\s\S]{0,200}hitBtnMC\.enabled = true/,
  'native SyncButton grey, hit area kept for tap');
assert.match(uiFix, /rowClip\._alpha > 45[\s\S]{0,80}rowClip\._alpha = 45/,
  'whole-row dim belt');
assert.match(uiFix, /find911RowClip\(ps, 0, \[\]\)/,
  'clip-tree search fallback for the row');
assert.doesNotMatch(uiFix, /removePhone911Row|arr\.splice\(rj, 1\)/,
  '911 row no longer spliced/removed');
assert.match(uiFix, /host\("phone911Row", key\)/,
  'AS reports greyed row bounds to JS');
assert.match(uiFix, /eventName == "selected" &&[\s\S]{0,120}rowIs911\(this\)[\s\S]{0,300}host\("phone911GreyTap"\)/,
  'row selected blocked in AS, tap forwarded');
assert.match(uiFix, /try \{ UiFixShim\.greyPhone911Row\(scr\); \}/,
  '911 row greying tick-wired, guarded');
assert.match(app, /case 'phone911Row':[\s\S]{0,400}_phone911Bounds/,
  'JS stores greyed row bounds');
assert.match(app, /state\.screen !== 'Phone\.PhoneSettings'[\s\S]{0,600}stopPropagation\(\); e\.preventDefault\(\);[\s\S]{0,80}phone911GreyTap\(\)/,
  'tap in bounds intercepted, navigation blocked');
assert.match(app, /async function phone911GreyTap\(\) \{[\s\S]{0,500}playSoundFile\(NEGATIVE_JINGLE\)[\s\S]{0,300}tts\('Sorry, nine one one assist is not available from '/,
  'tap: negative jingle then Samantha line');
assert.match(app, /Please select settings, and then help, /,
  'Samantha redirects to Settings then Help');
// Round 2 : not greyed, line played, navigation
// still happened. Visible clip always greyed, sane bounds,
// all pointer phases blocked, NavShim rejects the grant.
assert.match(uiFix, /var visClip = rowClip \|\|[\s\S]{0,120}find911RowClip\(ps, 0, \[\]\);[\s\S]{0,300}grey911Clip\(visClip/,
  'visible clip-tree row always greyed');
assert.match(uiFix, /bounds911Sane\(visClip\)[\s\S]{0,120}rowClip = visClip/,
  'sane visible bounds preferred over template row_mc');
assert.match(app, /'pointerdown', 'pointerup', 'click'[\s\S]{0,700}stopImmediatePropagation/,
  'all pointer phases blocked in bounds');
assert.match(navShim, /cur911 == "Phone\.PhoneSettings"[\s\S]{0,300}EmergencyAssist[\s\S]{0,200}return 0;/,
  'NavShim rejects EmergencyAssist grant from PhoneSettings');
assert.match(uiFix, /mcSettingsTable[\s\S]{0,400}txtSettingName\.text[\s\S]{0,600}__ps911Blocked[\s\S]{0,300}onRelease = function/,
  'real table row found, compRow onRelease blocked');
console.log('phone-menu 911-grey tests passed');

assert.doesNotMatch(uiFix, /fixHelp911Screen|__helpHidden/,
  'Settings>Help>911 screen not touched');
console.log('phone-menu settings-911-untouched tests passed');
