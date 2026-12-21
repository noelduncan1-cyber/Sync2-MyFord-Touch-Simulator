import assert from 'node:assert';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const base = join(dirname(fileURLToPath(import.meta.url)), '..') + '/';
const app=fs.readFileSync(base+'public/app.js','utf8');
// departure holdMs all brands + Lincoln webm
for (const k of ['departFord','departLincoln','departRaptor'])
  assert.match(app,new RegExp(k+': \\{[^}]*holdMs: 6966 \\}'),k+' hold');
assert.match(app,/departLincoln: \{[^}]*webm: 'splash\/lincoln-departure\.webm'/);
// door per brand, official only
assert.match(app,/doorFord: \{ video: '\/fs\/Animations\/Ford\/DM8\/Ford_door_open_anim\.mp4', webm: 'splash\/ford-door\.webm', holdMs: 734 \}/);
assert.match(app,/doorLincoln: \{ video: '\/fs\/Animations\/Lincoln\/DM8\/Linc_door_open_anim\.mp4', webm: 'splash\/lincoln-door\.webm', holdMs: 2966 \}/);
assert.match(app,/openRaptor: \{[^}]*Raptor_DM8_Open_Anim\.mp4[^}]*holdMs: 734 \}/);
assert.ok(!/doorMercury|Mercury_door|Mercury_DM8_Dep/.test(app),'no invented Mercury door/firmware departure');
// Mercury departure = official welcome reversed 
assert.match(app,/departMercury: \{ webm: 'splash\/mercury-departure\.webm', img: 'splash\/mercury-welcome\.png', holdMs: 4534 \}/);
assert.match(app,/departKindForSplash = splash => \(\{ raptor: 'departRaptor',\s+lincoln: 'departLincoln', mercury: 'departMercury' \}\[splash\] \|\| 'departFord'\)/);
assert.ok((app.match(/departKindForSplash\(/g)||[]).length>=7,'all departure paths brand-aware');
assert.ok(!/\{ raptor: 'departRaptor', lincoln: 'departLincoln' \}/.test(app),'no stale depart maps');
assert.match(app,/doorKindForSplash = splash => \(\{ lincoln: 'doorLincoln',\s+raptor: 'openRaptor' \}\[splash\] \|\| 'doorFord'\)/);
assert.match(app,/no Mercury door anim exists, Ford fallback/);
assert.match(app,/if \(state\.doorOpen\) \{ const sp = \$\('splashSel'\)/,'door button plays anim on open');
for (const f of ['lincoln-door.webm','lincoln-departure.webm','ford-door.webm','raptor-open.webm','mercury-departure.webm'])
  assert.ok(fs.statSync(base+'public/splash/'+f).size>10000,f+' present');
console.log('door-anim tests passed');
