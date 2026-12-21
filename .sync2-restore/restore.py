#!/usr/bin/env python3
"""Restore binary assets from base64 parts in .sync2-restore/ and verify hashes."""
import base64, hashlib, io, json, os, sys, tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RESTORE_DIR = os.path.join(ROOT, ".sync2-restore")

def fail(msg):
    print(f"ERROR: {msg}", file=sys.stderr)
    sys.exit(1)

with open(os.path.join(RESTORE_DIR, "manifest.json")) as fh:
    manifest = json.load(fh)

chunks = []
for name in manifest["parts"]:
    with open(os.path.join(RESTORE_DIR, "parts", name)) as fh:
        chunks.append("".join(fh.read().split()))
try:
    archive = base64.b64decode("".join(chunks), validate=True)
except Exception as exc:
    fail(f"base64 decode failed: {exc}")

if len(archive) != manifest["archive_size"]:
    fail(f"archive size {len(archive)} != manifest {manifest['archive_size']}")
digest = hashlib.sha256(archive).hexdigest()
if digest != manifest["archive_sha256"]:
    fail(f"archive sha256 {digest} != manifest {manifest['archive_sha256']}")
print(f"Archive verified: {len(archive)} bytes, sha256 {digest}")

expected = {entry["path"]: entry for entry in manifest["files"]}
if len(expected) != manifest["file_count"]:
    fail("manifest file_count mismatch")

with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
    members = [m for m in tar.getmembers() if m.isfile()]
    names = [m.name for m in members]
    if sorted(names) != sorted(expected):
        fail("archive file list does not match manifest")
    for member in members:
        dest = os.path.normpath(os.path.join(ROOT, member.name))
        if not dest.startswith(ROOT + os.sep):
            fail(f"unsafe path in archive: {member.name}")
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        data = tar.extractfile(member).read()
        with open(dest, "wb") as out:
            out.write(data)

total = 0
for path, entry in expected.items():
    dest = os.path.join(ROOT, path)
    if not os.path.isfile(dest):
        fail(f"missing after extract: {path}")
    data = open(dest, "rb").read()
    if len(data) != entry["size"]:
        fail(f"size mismatch: {path}")
    if hashlib.sha256(data).hexdigest() != entry["sha256"]:
        fail(f"sha256 mismatch: {path}")
    total += len(data)
if total != manifest["total_bytes"]:
    fail(f"total bytes {total} != manifest {manifest['total_bytes']}")
print(f"Verified {len(expected)} files, {total} bytes. All hashes match.")
