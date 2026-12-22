// First-run firmware installer: drag in whatever you have — the extracted
// folder, a .zip of it, the Ford update .zip, or the raw
// EA5T-14D544-BA.sec image — and this finds/extracts the exFAT app tree
// (the folder containing 8inchSkins/) into userData/firmware.
// Pure Node, no dependencies: ZIP (store/deflate) and exFAT readers below.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const fsValid = p => !!p && fs.existsSync(path.join(p, '8inchSkins'));

function findTree(base, depth = 0) {
  if (!base || depth > 6) return null;
  if (fsValid(base)) return base;
  let ents = [];
  try { ents = fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return null; }
  for (const e of ents) {
    if (!e.isDirectory()) continue;
    const hit = findTree(path.join(base, e.name), depth + 1);
    if (hit) return hit;
  }
  return null;
}
function findFile(base, re, depth = 0) {
  if (!base || depth > 6) return null;
  let ents = [];
  try { ents = fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return null; }
  for (const e of ents) {
    const full = path.join(base, e.name);
    if (e.isFile() && re.test(e.name)) return full;
    if (e.isDirectory()) { const hit = findFile(full, re, depth + 1); if (hit) return hit; }
  }
  return null;
}
function countSwfs(tree) {
  let n = 0;
  const walk = d => { let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) { if (e.isDirectory()) walk(path.join(d, e.name));
      else if (/\.swf$/i.test(e.name)) n++; } };
  walk(path.join(tree, '8inchSkins'));
  return n;
}
async function copyTree(src, dst, progress) {
  let done = 0;
  const walk = async (s, d) => {
    fs.mkdirSync(d, { recursive: true });
    for (const e of fs.readdirSync(s, { withFileTypes: true })) {
      const sf = path.join(s, e.name), df = path.join(d, e.name);
      if (e.isDirectory()) await walk(sf, df);
      else if (e.isFile()) { fs.copyFileSync(sf, df); if (++done % 250 === 0 && progress) progress(done); }
    }
  };
  await walk(src, dst);
  return done;
}

/* ---- minimal ZIP reader (store + deflate, incl. zip64 sizes) ---- */
function unzipTo(zipPath, dst, progress) {
  const buf = fs.readFileSync(zipPath);
  // End of central directory (scan last 64K for signature)
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file');
  let count = buf.readUInt16LE(eocd + 10);
  let cdOff = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff) { // zip64 locator + record
    const loc = eocd - 20;
    if (loc < 0 || buf.readUInt32LE(loc) !== 0x07064b50) throw new Error('bad zip64');
    const rec = Number(buf.readBigUInt64LE(loc + 8));
    count = Number(buf.readBigUInt64LE(rec + 32));
    cdOff = Number(buf.readBigUInt64LE(rec + 48));
  }
  let p = cdOff, done = 0;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10);
    let compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30),
          commentLen = buf.readUInt16LE(p + 32);
    let localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    // zip64 extra field for sizes/offset when 0xffffffff
    let ep = p + 46 + nameLen; const eEnd = ep + extraLen;
    while (ep + 4 <= eEnd) {
      const tag = buf.readUInt16LE(ep), len = buf.readUInt16LE(ep + 2);
      if (tag === 0x0001) {
        let q = ep + 4;
        if (buf.readUInt32LE(p + 24) === 0xffffffff) q += 8; // uncompressed first
        if (compSize === 0xffffffff) { compSize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (localOff === 0xffffffff) localOff = Number(buf.readBigUInt64LE(q));
      }
      ep += 4 + len;
    }
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const safe = path.normalize(path.join(dst, name));
    if (!safe.startsWith(path.normalize(dst))) continue; // zip-slip guard
    const lNameLen = buf.readUInt16LE(localOff + 26), lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataOff = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(dataOff, dataOff + compSize);
    fs.mkdirSync(path.dirname(safe), { recursive: true });
    if (method === 0) fs.writeFileSync(safe, comp);
    else if (method === 8) fs.writeFileSync(safe, zlib.inflateRawSync(comp));
    else throw new Error('unsupported zip compression method ' + method);
    if (++done % 250 === 0 && progress) progress(done);
  }
  return done;
}

/* ---- minimal exFAT reader ----
   Finds the exFAT boot sector inside a raw image (partition scan at
   512-byte boundaries), then walks the directory tree via FAT chains
   and extracts every file. Read-only; no timestamps/attrs needed. */
function findExfat(buf) {
  // TexFAT (Windows CE) boot sectors may not carry the 0x55AA signature
  // or standard field values, so scan for the OEM name anywhere and
  // validate loosely.
  let idx = 0;
  while ((idx = buf.indexOf('EXFAT   ', idx)) >= 0) {
    const off = idx - 3;
    if (off >= 0 && off + 512 <= buf.length) {
      const bps = buf[off + 108], spc = buf[off + 109], fats = buf[off + 110];
      if (bps >= 9 && bps <= 12 && spc <= 25 && (fats === 1 || fats === 2) &&
          buf.readUInt32LE(off + 80) >= 1 && buf.readUInt32LE(off + 96) >= 2)
        return off;
    }
    idx += 8;
  }
  return -1;
}
function extractExfat(imgPath, dst, progress) {
  let buf = fs.readFileSync(imgPath);
  let base = findExfat(buf);
  if (base < 0) {
    // Ford .sec is a chunk-mapped NAND image, not a raw disk: 8 MiB data
    // chunks at stride 8388672 (64-byte gap), first payload at 61012.
    // Dechunk and scan again.
    const DATA = 8388608, STRIDE = 8388672, FIRST = 61012;
    if (buf.length > FIRST + DATA) {
      const parts = [];
      for (let off = FIRST; off < buf.length; off += STRIDE)
        parts.push(buf.subarray(off, Math.min(off + DATA, buf.length)));
      buf = Buffer.concat(parts);
      base = findExfat(buf);
    }
  }
  if (base < 0) throw new Error('no exFAT partition found in that image');
  const u32 = o => buf.readUInt32LE(base + o);
  const bytesPerSector = 1 << buf[base + 108];
  const sectorsPerCluster = 1 << buf[base + 109];
  // TexFAT (Windows CE): two FATs, VolumeFlags bit0 = active FAT.
  const activeFat = buf[base + 110] === 2 ? (buf.readUInt16LE(base + 106) & 1) : 0;
  const fatOffset = (u32(80) + activeFat * u32(84)) * bytesPerSector;
  const clusterHeapOffset = u32(88) * bytesPerSector;
  const rootCluster = u32(96);
  const clusterSize = bytesPerSector * sectorsPerCluster;
  const clusterOff = c => base + clusterHeapOffset + (c - 2) * clusterSize;
  const fatNext = c => buf.readUInt32LE(base + fatOffset + c * 4);
  function readChain(first, size, noFatChain) {
    if (noFatChain && first >= 2) // contiguous allocation, ignore FAT
      return buf.subarray(clusterOff(first),
        clusterOff(first) + (size != null ? size : clusterSize));
    const chunks = []; let c = first, guard = 0;
    while (c >= 2 && c < 0xfffffff8 && guard++ < 1000000) {
      chunks.push(buf.subarray(clusterOff(c), clusterOff(c) + clusterSize));
      c = fatNext(c);
    }
    const all = Buffer.concat(chunks);
    return size != null ? all.subarray(0, size) : all;
  }
  let done = 0;
  function walkDir(firstCluster, outDir) {
    const data = readChain(firstCluster, null, walkDir._noFat);
    fs.mkdirSync(outDir, { recursive: true });
    for (let i = 0; i + 32 <= data.length;) {
      const type = data[i];
      if (type === 0x00) break;
      if (type !== 0x85) { i += 32; continue; } // file entry set only
      const secondaryCount = data[i + 1];
      const attrs = data.readUInt16LE(i + 4);
      const stream = i + 32, nameEntry = i + 64;
      if (data[stream] !== 0xc0 || data[nameEntry] !== 0xc1) { i += 32 * (1 + secondaryCount); continue; }
      const nameLen = data[stream + 3];
      const firstCluster = data.readUInt32LE(stream + 20);
      const dataLen = Number(data.readBigUInt64LE(stream + 24));
      let name = '';
      for (let k = 0; k < nameLen; k++) {
        const entryIdx = Math.floor(k / 15), charIdx = k % 15;
        name += String.fromCharCode(data.readUInt16LE(nameEntry + entryIdx * 32 + 2 + charIdx * 2));
      }
      const safe = path.normalize(path.join(outDir, name));
      if (safe.startsWith(path.normalize(dst))) {
        if (attrs & 0x10) { walkDir._noFat = !!(data[stream + 1] & 2); walkDir(firstCluster, safe); }
        else {
          fs.mkdirSync(path.dirname(safe), { recursive: true });
          fs.writeFileSync(safe, readChain(firstCluster, dataLen, !!(data[stream + 1] & 2)));
          if (++done % 250 === 0 && progress) progress(done);
        }
      }
      i += 32 * (1 + secondaryCount);
    }
  }
  walkDir(rootCluster, dst);
  return done;
}

/* Install from whatever the user dropped/picked. Returns {tree, swfs, files}.
   destRoot is the final firmware folder (userData/firmware). */
async function installFirmware(src, destRoot, progress = () => {}) {
  if (!src || !fs.existsSync(src)) throw new Error('that path does not exist');
  const tmpRoot = destRoot + '.installing';
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
  const stage = path.join(tmpRoot, 'stage');
  try {
    let tree = null;
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
      tree = findTree(src);
      if (!tree) { // maybe a folder holding the update zip / .sec
        const inner = findFile(src, /\.(zip|sec)$/i);
        if (inner) return installFirmware(inner, destRoot, progress);
        throw new Error('no 8inchSkins folder in there — drop the extracted firmware folder, its .zip, or EA5T-14D544-BA.sec');
      }
      progress('copying', 0);
      await copyTree(tree, path.join(tmpRoot, 'firmware'), n => progress('copying', n));
      tree = path.join(tmpRoot, 'firmware');
    } else if (/\.zip$/i.test(src)) {
      // Ford's update download nests zips: outer zip -> SyncMyRide/
      // EA5T-14D544-BA.zip -> EA5T-14D544-BA.sec. Keep unwrapping until
      // a firmware tree or a .sec shows up (bounded, largest zip first
      // so the main package wins over language/accessory zips).
      let zipSrc = src;
      for (let depth = 0; depth < 4 && !tree; depth++) {
        const stageN = path.join(tmpRoot, 'stage' + depth);
        progress('unzipping', 0);
        unzipTo(zipSrc, stageN, n => progress('unzipping', n));
        tree = findTree(stageN);
        if (tree) break;
        const sec = findFile(stageN, /\.sec$/i);
        if (sec) {
          progress('extracting', 0);
          extractExfat(sec, path.join(tmpRoot, 'firmware'), n => progress('extracting', n));
          tree = path.join(tmpRoot, 'firmware');
          break;
        }
        const nested = [];
        (function collect(d, dep) {
          if (dep > 6) return;
          let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
          for (const e of ents) {
            const full = path.join(d, e.name);
            if (e.isDirectory()) collect(full, dep + 1);
            else if (/\.zip$/i.test(e.name)) nested.push(full);
          }
        })(stageN, 0);
        if (!nested.length) break;
        nested.sort((a, b) => {
          const score = p => (/14D544/i.test(path.basename(p)) ? 1e15 : 0) + fs.statSync(p).size;
          return score(b) - score(a);
        });
        zipSrc = nested[0];
      }
      if (!tree) throw new Error('no firmware tree or .sec image inside that zip');
      if (tree !== path.join(tmpRoot, 'firmware')) {
        await copyTree(tree, path.join(tmpRoot, 'firmware'), n => progress('copying', n));
        tree = path.join(tmpRoot, 'firmware');
      }
    } else if (/\.sec$/i.test(src) || stat.isFile()) {
      progress('extracting', 0);
      extractExfat(src, path.join(tmpRoot, 'firmware'), n => progress('extracting', n));
      tree = path.join(tmpRoot, 'firmware');
    }
    if (!fsValid(tree)) throw new Error('extracted, but no 8inchSkins folder — is this EA5T-14D544-BA?');
    const swfs = countSwfs(tree);
    fs.rmSync(stage, { recursive: true, force: true });
    fs.rmSync(destRoot, { recursive: true, force: true });
    fs.renameSync(tree, destRoot);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    return { tree: destRoot, swfs };
  } catch (e) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    throw e;
  }
}

module.exports = { installFirmware, findTree, fsValid, countSwfs, unzipTo, extractExfat, findExfat };
