// First-run firmware installer: drag in whatever you have — the extracted
// folder, a .zip of it, the Ford update .zip, or the raw
// EA5T-14D544-BA.sec image — and this finds/extracts the exFAT app tree
// (the folder containing 8inchSkins/) into userData/firmware.
// Pure Node, no dependencies: ZIP (store/deflate) and exFAT readers below.
//
// STREAMING, on purpose: the EA5T-14D544-BA.sec inside the update zip
// expands to just over 2 GB. Nothing in this file may load the zip, the
// .sec, a de-chunked copy of it, or a whole extracted file into memory.
// Unzip streams to disk, the .sec is read through a file handle with
// small random-access reads (de-chunked offsets are translated to
// physical offsets on the fly), and exFAT files are streamed out cluster
// by cluster. Peak memory stays in the tens of MB regardless of image
// size.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');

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

/* ---- small random-access reads over a file handle ---- */
function readAt(fd, offset, length) {
  const buf = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const n = fs.readSync(fd, buf, got, length - got, offset + got);
    if (n <= 0) break;
    got += n;
  }
  return got === length ? buf : buf.subarray(0, got);
}

/* ---- minimal ZIP reader (store + deflate, incl. zip64 sizes) ----
   Central directory is parsed with small reads; each entry's data is
   streamed from the zip file through inflate (or copied raw for stored
   entries) straight to disk. The uncompressed .sec never exists in RAM. */
async function unzipTo(zipPath, dst, progress) {
  const fd = fs.openSync(zipPath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557 + 22);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--)
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('not a zip file');
    let count = tail.readUInt16LE(eocd + 10);
    let cdOff = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOff === 0xffffffff) { // zip64 locator + record
      const loc = eocd - 20;
      if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new Error('bad zip64');
      const rec = Number(tail.readBigUInt64LE(loc + 8));
      const recBuf = readAt(fd, rec, 56);
      count = Number(recBuf.readBigUInt64LE(32));
      cdOff = Number(recBuf.readBigUInt64LE(48));
    }
    const dstRoot = path.resolve(dst);
    fs.mkdirSync(dstRoot, { recursive: true });
    let p = cdOff, done = 0;
    for (let i = 0; i < count; i++) {
      const hdr = readAt(fd, p, 46);
      if (hdr.length < 46 || hdr.readUInt32LE(0) !== 0x02014b50)
        throw new Error('bad zip directory');
      const method = hdr.readUInt16LE(10);
      let compSize = hdr.readUInt32LE(20);
      let uncompSize = hdr.readUInt32LE(24);
      const nameLen = hdr.readUInt16LE(28), extraLen = hdr.readUInt16LE(30),
            commentLen = hdr.readUInt16LE(32);
      let localOff = hdr.readUInt32LE(42);
      const rest = readAt(fd, p + 46, nameLen + extraLen + commentLen);
      const name = rest.toString('utf8', 0, nameLen);
      // zip64 extra field for sizes/offset when 0xffffffff
      let ep = nameLen; const eEnd = nameLen + extraLen;
      while (ep + 4 <= eEnd) {
        const tag = rest.readUInt16LE(ep), len = rest.readUInt16LE(ep + 2);
        if (tag === 0x0001) {
          let q = ep + 4;
          if (uncompSize === 0xffffffff) { uncompSize = Number(rest.readBigUInt64LE(q)); q += 8; }
          if (compSize === 0xffffffff) { compSize = Number(rest.readBigUInt64LE(q)); q += 8; }
          if (localOff === 0xffffffff) localOff = Number(rest.readBigUInt64LE(q));
        }
        ep += 4 + len;
      }
      p += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith('/')) continue;
      const safe = path.resolve(dstRoot, name);
      if (safe !== dstRoot && !safe.startsWith(dstRoot + path.sep)) continue; // zip-slip guard
      const lhdr = readAt(fd, localOff, 30);
      if (lhdr.length < 30 || lhdr.readUInt32LE(0) !== 0x04034b50)
        throw new Error('bad zip local header for ' + name);
      const dataOff = localOff + 30 + lhdr.readUInt16LE(26) + lhdr.readUInt16LE(28);
      fs.mkdirSync(path.dirname(safe), { recursive: true });
      if (compSize === 0) {
        fs.writeFileSync(safe, '');
      } else {
        const src = fs.createReadStream(zipPath, { start: dataOff, end: dataOff + compSize - 1 });
        const out = fs.createWriteStream(safe);
        if (method === 0) await pipeline(src, out);
        else if (method === 8) await pipeline(src, zlib.createInflateRaw(), out);
        else throw new Error('unsupported zip compression method ' + method);
      }
      if (progress) progress(++done);
    }
    return done;
  } finally {
    fs.closeSync(fd);
  }
}

/* ---- image readers: raw file, or Ford .sec de-chunked view ----
   A .sec is a chunk-mapped NAND image: 8 MiB data chunks at stride
   8388672 (64-byte gap), first payload at 61012. Instead of building a
   de-chunked copy, translate each logical read to physical reads. */
const SEC_MAGIC = 0x400d400d;
const SEC_DATA = 8388608, SEC_STRIDE = 8388672, SEC_FIRST = 61012;

class RawReader {
  constructor(fd, size) { this.fd = fd; this.size = size; }
  read(offset, length) {
    if (offset >= this.size) return Buffer.alloc(0);
    return readAt(this.fd, offset, Math.min(length, this.size - offset));
  }
}
class SecReader {
  constructor(fd, size) {
    this.fd = fd;
    this.physSize = size;
    const chunks = Math.max(0, Math.ceil((size - SEC_FIRST) / SEC_STRIDE));
    const lastPhys = SEC_FIRST + (chunks - 1) * SEC_STRIDE;
    const lastData = chunks ? Math.min(SEC_DATA, size - lastPhys) : 0;
    this.size = chunks ? (chunks - 1) * SEC_DATA + lastData : 0;
  }
  read(offset, length) {
    if (offset >= this.size) return Buffer.alloc(0);
    length = Math.min(length, this.size - offset);
    const parts = [];
    let pos = offset, remaining = length;
    while (remaining > 0) {
      const chunk = Math.floor(pos / SEC_DATA);
      const inChunk = pos - chunk * SEC_DATA;
      const take = Math.min(remaining, SEC_DATA - inChunk);
      parts.push(readAt(this.fd, SEC_FIRST + chunk * SEC_STRIDE + inChunk, take));
      pos += take; remaining -= take;
    }
    return parts.length === 1 ? parts[0] : Buffer.concat(parts, length);
  }
}
function openImage(imgPath) {
  const fd = fs.openSync(imgPath, 'r');
  const size = fs.fstatSync(fd).size;
  const magic = size >= 4 ? readAt(fd, 0, 4).readUInt32LE(0) : 0;
  const reader = magic === SEC_MAGIC ? new SecReader(fd, size) : new RawReader(fd, size);
  return { fd, reader, isSec: magic === SEC_MAGIC };
}

/* ---- minimal exFAT reader ----
   Finds the exFAT boot sector inside the (possibly de-chunked) image by
   scanning in blocks, then walks the directory tree via FAT chains and
   streams every file out. Read-only; no timestamps/attrs needed. */
function validExfatBoot(buf, off) {
  if (off < 0 || off + 512 > buf.length) return false;
  if (buf.toString('latin1', off + 3, off + 11) !== 'EXFAT   ') return false;
  const bps = buf[off + 108], spc = buf[off + 109], fats = buf[off + 110];
  return bps >= 9 && bps <= 12 && spc <= 25 && (fats === 1 || fats === 2) &&
    buf.readUInt32LE(off + 80) >= 1 && buf.readUInt32LE(off + 96) >= 2;
}
function findExfat(buf) {
  let idx = 0;
  while ((idx = buf.indexOf('EXFAT   ', idx)) >= 0) {
    if (validExfatBoot(buf, idx - 3)) return idx - 3;
    idx += 8;
  }
  return -1;
}
function findExfatInReader(reader) {
  const BLOCK = 4 * 1024 * 1024, OVERLAP = 512;
  for (let start = 0; start < reader.size; start += BLOCK) {
    const buf = reader.read(start, Math.min(BLOCK + OVERLAP, reader.size - start));
    const hit = findExfat(buf);
    if (hit >= 0) return start + hit;
    if (buf.length < BLOCK) break;
  }
  return -1;
}

async function extractExfat(imgPath, dst, progress) {
  const { fd, reader } = openImage(imgPath);
  try {
    const base = findExfatInReader(reader);
    if (base < 0) throw new Error('no exFAT partition found in that image');
    const boot = reader.read(base, 512);
    const u32 = o => boot.readUInt32LE(o);
    const bytesPerSector = 1 << boot[108];
    const sectorsPerCluster = 1 << boot[109];
    // TexFAT (Windows CE): two FATs, VolumeFlags bit0 = active FAT.
    const activeFat = boot[110] === 2 ? (boot.readUInt16LE(106) & 1) : 0;
    const fatOffset = (u32(80) + activeFat * u32(84)) * bytesPerSector;
    const clusterHeapOffset = u32(88) * bytesPerSector;
    const rootCluster = u32(96);
    const clusterSize = bytesPerSector * sectorsPerCluster;
    const clusterOff = c => clusterHeapOffset + (c - 2) * clusterSize;

    /* TexFAT/FAL sector stride: in the Ford NAND image every 4096-byte
       sector is followed by an 8-byte spare area (stride 4104), so
       partition-logical offsets do NOT map linearly onto image offsets.
       Reading sectors back-to-back lands in erased/zero space a few
       sectors in — one of the reasons the old setup could never finish.
       Detect the stride from the FAT signature (first two entries are
       0xFFFFFFFF) so plain raw exFAT images still work too. */
    let sectorStride = bytesPerSector;
    for (const stride of [bytesPerSector + 8, bytesPerSector]) {
      const fatHead = reader.read(base + (fatOffset / bytesPerSector) * stride, 8);
      if (fatHead.length === 8 && fatHead.readUInt32LE(0) === 0xffffffff &&
          fatHead.readUInt32LE(4) === 0xffffffff) { sectorStride = stride; break; }
    }
    // Read partition-logical bytes, skipping spare gaps between sectors.
    function pread(offset, length) {
      const parts = [];
      let pos = offset, remaining = length;
      while (remaining > 0) {
        const sector = Math.floor(pos / bytesPerSector);
        const inSector = pos - sector * bytesPerSector;
        const take = Math.min(remaining, bytesPerSector - inSector);
        parts.push(reader.read(base + sector * sectorStride + inSector, take));
        pos += take; remaining -= take;
      }
      return parts.length === 1 ? parts[0] : Buffer.concat(parts, length);
    }

    // FAT entries are read through a small block cache, never whole-FAT.
    const fatCache = new Map();
    const fatNext = c => {
      const off = fatOffset + c * 4;
      const blockNo = Math.floor(off / 65536);
      let block = fatCache.get(blockNo);
      if (!block) {
        block = pread(blockNo * 65536, 65536);
        if (fatCache.size > 64) fatCache.clear();
        fatCache.set(blockNo, block);
      }
      return block.readUInt32LE(off - blockNo * 65536);
    };
    function chainClusters(first, noFatChain, size) {
      if (noFatChain && first >= 2) {
        const n = Math.max(1, Math.ceil((size != null ? size : clusterSize) / clusterSize));
        return Array.from({ length: n }, (_, i) => first + i);
      }
      const clusters = [];
      let c = first, guard = 0;
      while (c >= 2 && c < 0xfffffff8 && guard++ < 1000000) {
        clusters.push(c);
        c = fatNext(c);
      }
      return clusters;
    }
    // Directory data only: bounded, read whole. Files are streamed below.
    function readChainBuffer(first, noFatChain) {
      const parts = chainClusters(first, noFatChain, null)
        .map(c => pread(clusterOff(c), clusterSize));
      return Buffer.concat(parts);
    }
    async function writeChainFile(first, size, noFatChain, outPath) {
      const out = fs.createWriteStream(outPath);
      try {
        let remaining = size;
        for (const c of chainClusters(first, noFatChain, size)) {
          if (remaining <= 0) break;
          let off = clusterOff(c);
          let left = Math.min(clusterSize, remaining);
          while (left > 0) {
            const piece = pread(off, Math.min(left, 1024 * 1024));
            if (!piece.length) throw new Error('short read in firmware image');
            if (!out.write(piece)) await new Promise(r => out.once('drain', r));
            off += piece.length; left -= piece.length; remaining -= piece.length;
          }
        }
      } finally {
        await new Promise((resolve, reject) => {
          out.once('error', reject);
          out.end(resolve);
        });
      }
    }

    const dstRoot = path.resolve(dst);
    let done = 0;
    async function walkDir(firstCluster, outDir, noFatChain) {
      const data = readChainBuffer(firstCluster, noFatChain);
      fs.mkdirSync(outDir, { recursive: true });
      for (let i = 0; i + 32 <= data.length;) {
        const type = data[i];
        if (type === 0x00) break;
        if (type !== 0x85) { i += 32; continue; } // file entry set only
        const secondaryCount = data[i + 1];
        const attrs = data.readUInt16LE(i + 4);
        const stream = i + 32, nameEntry = i + 64;
        if (stream + 32 > data.length || nameEntry + 32 > data.length ||
            data[stream] !== 0xc0 || data[nameEntry] !== 0xc1) {
          i += 32 * (1 + secondaryCount); continue;
        }
        const nameLen = data[stream + 3];
        const first = data.readUInt32LE(stream + 20);
        const dataLen = Number(data.readBigUInt64LE(stream + 24));
        const noFat = !!(data[stream + 1] & 2);
        let name = '';
        for (let k = 0; k < nameLen; k++) {
          const entryIdx = Math.floor(k / 15), charIdx = k % 15;
          const at = nameEntry + entryIdx * 32 + 2 + charIdx * 2;
          if (at + 2 > data.length) break;
          name += String.fromCharCode(data.readUInt16LE(at));
        }
        const safe = path.resolve(outDir, name);
        if (name && safe !== dstRoot && safe.startsWith(dstRoot + path.sep)) {
          if (attrs & 0x10) {
            if (first >= 2) await walkDir(first, safe, noFat);
            else fs.mkdirSync(safe, { recursive: true });
          } else {
            fs.mkdirSync(path.dirname(safe), { recursive: true });
            if (dataLen === 0 || first < 2) fs.writeFileSync(safe, '');
            else await writeChainFile(first, dataLen, noFat, safe);
            if (progress && ++done % 250 === 0) progress(done);
          }
        }
        i += 32 * (1 + secondaryCount);
      }
    }
    await walkDir(rootCluster, dstRoot, false);
    if (progress) progress(done);
    return done;
  } finally {
    fs.closeSync(fd);
  }
}

/* Rough temp-space guard: unzipped .sec (~2.1 GB) + extracted tree
   (~1.3 GB) for a zip source; extracted tree only for a raw .sec. */
function checkFreeSpace(destRoot, src) {
  try {
    let dir = path.resolve(path.dirname(destRoot));
    while (!fs.existsSync(dir)) {
      const parent = path.dirname(dir);
      if (parent === dir) return;
      dir = parent;
    }
    const st = fs.statfsSync(dir);
    const free = Number(st.bavail) * Number(st.bsize);
    // Scale with the source: the real 333 MB update zip needs ~3.6 GB of
    // temp room (unzipped .sec + extracted tree); a small zip must not be
    // blocked by a firmware-sized requirement.
    let srcSize = 0;
    try { srcSize = fs.statSync(src).size; } catch (e) {}
    const need = /\.zip$/i.test(src)
      ? Math.min(3.6e9, Math.max(128e6, srcSize * 12))
      : Math.min(1.6e9, Math.max(128e6, srcSize * 0.75));
    if (free > 0 && free < need)
      throw new Error('not enough free disk space for firmware setup: need about ' +
        (need / 1e9).toFixed(1) + ' GB free, have ' + (free / 1e9).toFixed(1) + ' GB');
  } catch (e) {
    if (/not enough free disk space/.test(e.message)) throw e;
    // statfs unavailable: do not block setup on the check itself.
  }
}

/* Install from whatever the user dropped/picked. Returns {tree, swfs}.
   destRoot is the final firmware folder (userData/firmware). */
async function installFirmware(src, destRoot, progress = () => {}) {
  if (!src || !fs.existsSync(src)) throw new Error('that path does not exist');
  const tmpRoot = destRoot + '.installing';
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.mkdirSync(tmpRoot, { recursive: true });
  try {
    let tree = null;
    const stat = fs.statSync(src);
    if (!stat.isDirectory()) checkFreeSpace(destRoot, src);
    if (stat.isDirectory()) {
      tree = findTree(src);
      if (!tree) { // maybe a folder holding the update zip / .sec
        const inner = findFile(src, /\.(zip|sec)$/i);
        if (inner) {
          fs.rmSync(tmpRoot, { recursive: true, force: true });
          return installFirmware(inner, destRoot, progress);
        }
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
        await unzipTo(zipSrc, stageN, n => progress('unzipping', n));
        tree = findTree(stageN);
        if (tree) break;
        const sec = findFile(stageN, /\.sec$/i);
        if (sec) {
          progress('extracting', 0);
          await extractExfat(sec, path.join(tmpRoot, 'firmware'), n => progress('extracting', n));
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
      await extractExfat(src, path.join(tmpRoot, 'firmware'), n => progress('extracting', n));
      tree = path.join(tmpRoot, 'firmware');
    }
    if (!fsValid(tree)) throw new Error('extracted, but no 8inchSkins folder — is this EA5T-14D544-BA?');
    const swfs = countSwfs(tree);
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
