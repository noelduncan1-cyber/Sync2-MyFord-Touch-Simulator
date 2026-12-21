import assert from 'node:assert';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = join(dirname(fileURLToPath(import.meta.url)), '..') + '/';
const app = fs.readFileSync(base + 'public/app.js', 'utf8');
const grey = fs.readFileSync(base + 'src/bootstrap/GreyShim.as', 'utf8');
const nav = fs.readFileSync(base + 'src/bootstrap/NavShim.as', 'utf8');
const ui = fs.readFileSync(base + 'src/bootstrap/UiFixShim.as', 'utf8');

// Install Applications grey 
assert.match(grey, /greyInstallAppsRow\(scr\) \{[\s\S]{0,200}scr != "Menu\.Settings\.SystemApp"\) return;/,
  'install grey scoped to SystemApp');
assert.match(grey, /compInstAppl/, 'targets compInstAppl row');
assert.match(grey, /callbackInstall = function\(\) \{[\s\S]{0,120}host\("installAppsGreyTap"\)/,
  'callbackInstall blocked');
assert.match(grey, /host\("installAppsRow", key\)/, 'bounds reported');
assert.match(ui, /GreyShim\.greyInstallAppsRow\(scr\)/, 'tick wired');
assert.match(nav, /if \(cur911 == "Menu\.Settings\.SystemApp" &&[\s\S]{0,200}InstallApps[\s\S]{0,300}return 0;/,
  'NavShim rejects install navigation from SystemApp');
assert.match(app, /case 'installAppsRow':[\s\S]{0,300}_installAppsBounds/, 'JS bounds stored');
assert.match(app, /async function installAppsGreyTap\(\) \{[\s\S]{0,500}playSoundFile\(NEGATIVE_JINGLE\)[\s\S]{0,300}tts\('Sorry, install applications is not available from '/,
  'jingle + Samantha redirect');
assert.match(app, /select information, and then apps/, 'redirect wording');
assert.match(app, /state\.screen !== 'Menu\.Settings\.SystemApp'[\s\S]{0,600}installAppsGreyTap\(\)/,
  'pointer intercept');

// Valet lock 
assert.match(grey, /valetActive\(\) \{[\s\S]{0,600}ValetMode\.ValetPin\"\]\) > 0[\s\S]{0,200}valetLockTick[\s\S]{0,900}EnableValetMode\.ValetModeEnabled/,
  'valet active is PIN-derived (real flow), tick forces PIN screen');
assert.match(nav, /GreyShim\.valetActive\(\)[\s\S]{0,300}reject valet-locked[\s\S]{0,100}return 0;/,
  'NavShim rejects non-valet grants while locked');
const settings = fs.readFileSync(base + 'src/bootstrap/SettingsShim.as', 'utf8');
assert.match(settings, /SetValetModePin[\s\S]{0,400}ActivateValetMode\(\)/,
  'SetValetModePin activates (only real-flow call)');
assert.match(app, /forceState blocked valet-locked/, 'JS forceState valet guard');
assert.match(app, /kind === 'entOn' && state\.valet[\s\S]{0,80}kind = 'entOff'/,
  'entOn cannot undo valet');
assert.match(app, /valet: !!state\.valet, entOff: !!state\.valet/,
  'cluster broadcast carries valet/entOff');
const cluster = fs.readFileSync(base + 'public/cluster.html', 'utf8');
assert.match(cluster, /fillText\('Audio off',288,136\)/, 'cluster Audio off centered');
assert.doesNotMatch(cluster, /'Entertainment Off'/, 'no Entertainment Off title');
assert.match(grey, /if \(DebugShim\.enabled\) return false;/, 'debug scene exempt from valet lock');
assert.match(app, /WINMODE === 'debug'\) break; \/\/ debug scene exempt/, 'debug JS ignores valet');
assert.match(app, /case 'valet': \{[\s\S]{0,600}mediaAudio\(\)\.pause\(\)[\s\S]{0,300}hostEvent\('entOff'/,
  'valet on pauses + entertainment off');
assert.match(app, /hostEvent\('entOn', ''\);[\s\S]{0,200}forceState\('Home'\)/,
  'valet off entertainment on + Home');
console.log('grey-valet tests passed');
