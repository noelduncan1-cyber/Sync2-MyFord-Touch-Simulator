import assert from 'node:assert';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = join(dirname(fileURLToPath(import.meta.url)), '..') + '/';
const ui = fs.readFileSync(base + 'src/bootstrap/UiFixShim.as', 'utf8');
const boot = fs.readFileSync(base + 'src/bootstrap/Bootstrap.as', 'utf8');

// Home climate corner temp wrap 
assert.match(ui, /static function fixClimateTemps\(\)/, 'fixClimateTemps exists');
assert.match(ui, /home\.ClimateSmartCorner/, 'targets Home ClimateSmartCorner');
for (const name of ['txtLeftTemp', 'txtRightTemp', 'txtLeftTempCentered',
  'txtRightTempCentered', 'txtDriverDynamicTemp', 'txtPassengerDynamicTemp'])
  assert.match(ui, new RegExp(name), 'guards ' + name);
assert.match(ui, /f\.wordWrap = false;\s+f\.multiline = false;\s+f\.autoSize = "none";/,
  'wrap/multiline/autosize forced off');
assert.match(ui, /if \(f\._width < authored \* 0\.9\) f\._width = authored;/,
  'authored width restored');
assert.match(ui, /\[sc && sc\.txtLeftTempCentered, 150/, 'centered authored 150px');
assert.match(ui, /\[sc && sc\.txtLeftTemp, 125/, 'plain authored 125px');
assert.match(ui, /f\.htmlText = "";\s+f\.htmlText = ht;/, 'htmlText reassign relayout');
assert.match(boot, /UiFixShim\.fixClimateTemps\(\);/, 'tick wired');
console.log('climate-corner ok');
