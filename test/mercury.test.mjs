import assert from 'node:assert';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = join(dirname(fileURLToPath(import.meta.url)), '..') + '/';
const app=fs.readFileSync(base+'public/app.js','utf8');
const idx=fs.readFileSync(base+'public/index.html','utf8');
const B=base+'src/bootstrap/';
const boot=fs.readFileSync(B+'Bootstrap.as','utf8');
const set=fs.readFileSync(B+'SettingsShim.as','utf8');
const per=fs.readFileSync(B+'PersistShim.as','utf8');
const drop=fs.readFileSync(B+'DebugDrop.as','utf8');
// brand/splash/skin
assert.match(app,/splashForBrand = b => b === 'Lincoln' \? 'lincoln' : b === 'Mercury' \? 'mercury' : 'ford'/);
assert.match(app,/skinForBrand = b => b === 'Lincoln' \? 'Lincoln' : 'Ford'/,'Mercury Ford theme');
assert.match(app,/vehicleBrandCode = b => b === 'Mercury' \? 1/);
assert.match(app,/mercury: \{ video: '\/fs\/Animations\/Mercury\/DM8\/Mercury_DM8_Wel_Anim\.mp4', webm: 'splash\/mercury-welcome\.webm', img: 'splash\/mercury-welcome\.png', holdMs: 4534 \}/);
assert.match(app,/vid\.src = s\.webm \|\| s\.video/,'webm direct, no mp4 race');
assert.match(app,/Mercury_ENU\.adpcm/,'Samantha Mercury 911 slot');
assert.match(app,/smsSignature\(state\.brand\)/,'SMS signature brand');
assert.match(idx,/<option>Mercury<\/option>/);
assert.match(idx,/value="mercury">Mercury welcome/);
assert.ok(fs.statSync(base+'public/splash/mercury-welcome.webm').size>50000,'webm present');
// AS blank wallpaper
assert.match(boot,/vehicleBrand!=undefined\?Number\(_root\.vehicleBrand\)/);
assert.match(boot,/VehicleBrand"\]==1\)Bootstrap\.S\.dm\["Wallpaper\.CurrentWallpaper"\]="Default\.png"/);
assert.match(per,/VehicleBrand"\] == 1[\s\S]{0,80}Default\.png/,'restore blank');
assert.match(set,/VehicleBrand"\] == 1\) name = "Default\.png"/,'save blank only');
assert.match(set,/fbFiles\[i\] == "Logo\.JPG"\) gone = true/,'editor no Logo');
// debug dropdown auto splash
assert.match(drop,/val == "Mercury" \? "mercury"/);
console.log('mercury tests passed');
// splash hold: error/click cannot finish welcome early (Dell 1ms bug)
assert.match(app,/mercury: \{[^}]*holdMs: 4534/,'mercury holdMs');
assert.match(app,/elapsed < s\.holdMs - 250/,'early finish held');
assert.match(app,/splash retry:/,'error retry cache-bust');
assert.match(app,/\/api\/splash-log/,'splash log to disk');
assert.ok(fs.statSync(base+'public/splash/mercury-welcome.png').size>10000,'poster present');
const srv=fs.readFileSync(base+'server.js','utf8');
assert.match(srv,/api\/splash-log/,'server splash-log endpoint');
console.log('mercury splash-hold tests passed');
assert.match(app,/departMercury: \{[^}]*mercury-departure\.webm[^}]*holdMs: 4534/,'Mercury departure reversed welcome hold');
assert.ok(fs.statSync(base+'public/splash/mercury-departure.webm').size>50000,'mercury departure webm present');
console.log('mercury departure tests passed');
