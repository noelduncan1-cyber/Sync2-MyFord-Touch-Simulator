// Friendly environment check: `npm run setup`
const fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
console.log('SYNC 2 MyFord Touch Simulator — setup check\n');
console.log('Node', process.version, Number(process.versions.node.split('.')[0]) >= 18 ? '✓' : '✗ (need 18+)');
for (const d of ['extracted-fs', 'packages', 'asr', 'public/splash', 'public/assets', 'public/cluster', 'public/fonts'])
  fs.mkdirSync(path.join(root, d), { recursive: true });
const candidates = [process.env.SYNC_FS, path.join(root, 'extracted-fs'),
  path.join(root, '..', 'extracted-fs'),
  path.join(os.homedir(), 'Documents', 'SYNC2', 'extracted-fs')].filter(Boolean);
const found = candidates.find(p => fs.existsSync(path.join(p, '8inchSkins')));
console.log(found ? `Firmware: ✓ ${found}`
  : 'Firmware: ✗ not found yet — put your extracted firmware in ./extracted-fs\n' +
    '          (the folder containing 8inchSkins), or pick it in the first-run\n' +
    '          setup window. See docs/FIRMWARE.md.');
console.log(fs.existsSync(path.join(root, 'node_modules', 'electron'))
  ? 'Dependencies: ✓ installed' : 'Dependencies: run `npm install`');
console.log('\nStart with:  npm start        (or double-click "Start SYNC2.bat")');
console.log('Portable exe: npm run dist:win');
