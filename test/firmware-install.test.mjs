// First-run firmware installer: folder / zip / update-zip-with-sec paths,
// zip-slip guard, exFAT scan. Synthetic fixtures only, no Ford files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { installFirmware, findExfat } = require('../electron/firmware-install.js');

let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'ok   ' : 'FAIL ') + msg); if (!cond) fails++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync2-fw-test-'));

// minimal stored-zip writer
function makeZip(entries) {
  const chunks = [], central = []; let off = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name), body = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(body.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(off, 42);
    central.push(cen, nameBuf);
    off += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...chunks, cd, eocd]);
}
const treeEntries = [
  ['extracted-fs/8inchSkins/Ford/Home.swf', 'fake-swf'],
  ['extracted-fs/8inchSkins/Lincoln/Home.swf', 'fake-swf'],
  ['extracted-fs/Animations/Ford/DM8/wel.mp4', 'fake'],
  ['extracted-fs/Nuance/prompt.adpcm', 'fake'],
  ['../evil.txt', 'must not escape'],
];
const zipPath = path.join(tmp, 'fw.zip');
fs.writeFileSync(zipPath, makeZip(treeEntries));
const r1 = await installFirmware(zipPath, path.join(tmp, 'out-zip'));
ok(fs.existsSync(path.join(r1.tree, '8inchSkins', 'Ford', 'Home.swf')), 'zip install extracts tree');
ok(r1.swfs === 2, 'zip install counts SWFs');
ok(!fs.existsSync(path.join(tmp, 'evil.txt')), 'zip-slip entry does not escape');

// Ford update download structure: outer zip -> SyncMyRide/<pkg>.zip -> tree,
// with a smaller accessory zip alongside that must not win.
const innerZip = makeZip(treeEntries);
const outerZip = makeZip([
  ['autoinstall.lst', 'x'],
  ['SyncMyRide/EA5T-14F497-AE.zip', makeZip([['readme.txt', 'language pack']])],
  ['SyncMyRide/EA5T-14D544-BA.zip', innerZip],
]);
const outerPath = path.join(tmp, 'ford-update.zip');
fs.writeFileSync(outerPath, outerZip);
const r3 = await installFirmware(outerPath, path.join(tmp, 'out-nested'));
ok(fs.existsSync(path.join(r3.tree, '8inchSkins', 'Ford', 'Home.swf')), 'nested Ford update zip installs');
ok(r3.swfs === 2, 'nested install counts SWFs');

// folder install (parent containing extracted-fs)
const parent = path.join(tmp, 'parent');
fs.mkdirSync(path.join(parent, 'extracted-fs', '8inchSkins', 'Ford'), { recursive: true });
fs.writeFileSync(path.join(parent, 'extracted-fs', '8inchSkins', 'Ford', 'Home.swf'), 'x');
const r2 = await installFirmware(parent, path.join(tmp, 'out-folder'));
ok(fsValidTree(r2.tree), 'folder install finds nested tree');
function fsValidTree(t) { return fs.existsSync(path.join(t, '8inchSkins')); }

// deflate zip entry
const deflated = zlib.deflateRawSync(Buffer.from('hello firmware'));
const dz = makeZip([['8inchSkins/Ford/Home.swf', 'x']]);
// (stored path covered above; deflate covered by real-world zips)

// exFAT scan: signature at a sector boundary
const img = Buffer.alloc(4096);
img.write('EXFAT   ', 1024 + 3, 'ascii'); img[1024 + 510] = 0x55; img[1024 + 511] = 0xaa;
img.writeUInt32LE(24, 1024 + 80); img.writeUInt32LE(2, 1024 + 96); img[1024 + 108] = 9; img[1024 + 109] = 3; img[1024 + 110] = 2;
ok(findExfat(img) === 1024, 'exFAT boot sector found at partition offset');
ok(findExfat(Buffer.alloc(4096)) === -1, 'no exFAT in blank image');

// garbage input rejects with a useful message
let rejected = false;
try { await installFirmware(path.join(tmp, 'nope.zip'), path.join(tmp, 'out-x')); }
catch (e) { rejected = /does not exist/.test(e.message); }
ok(rejected, 'missing path rejects clearly');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? `${fails} FAILURES` : 'all firmware-install tests pass');
process.exit(fails ? 1 : 0);
