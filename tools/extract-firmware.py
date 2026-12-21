#!/usr/bin/env python3
"""Install your own extracted SYNC 2 firmware into ./extracted-fs.

Usage:
  python tools/extract-firmware.py <path-to-extracted-folder-or-zip>

Required Ford update package: EA5T-14D544-BA (SYNC Gen2 V3.10, CCPU 16180).
You must obtain that package yourself (e.g. from Ford for your vehicle);
this project does not distribute Ford firmware.

This helper accepts a folder (or .zip) that already contains the extracted
filesystem tree -- the folder holding 8inchSkins/, Animations/ and Nuance/ --
validates it, and copies it to ./extracted-fs next to the app. If you only
have the raw EA5T-14D544-BA.sec image, extract its exFAT app partition first
(see docs/FIRMWARE.md), then point this script at the result.
"""
import pathlib, shutil, sys, zipfile, tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
DST = ROOT / "extracted-fs"
REQUIRED = ["8inchSkins/Ford", "8inchSkins/Lincoln", "Animations", "Nuance"]

def find_tree(base: pathlib.Path):
    if (base / "8inchSkins").is_dir():
        return base
    for child in base.rglob("8inchSkins"):
        return child.parent
    return None

def validate(tree: pathlib.Path):
    missing = [r for r in REQUIRED if not (tree / r).exists()]
    swfs = len(list((tree / "8inchSkins").rglob("*.swf"))) if (tree / "8inchSkins").exists() else 0
    return missing, swfs

def main():
    if len(sys.argv) != 2:
        print(__doc__); return 2
    src = pathlib.Path(sys.argv[1]).expanduser()
    if not src.exists():
        print(f"Not found: {src}"); return 1
    if src.suffix.lower() == ".sec":
        print("That's the raw EA5T-14D544-BA.sec image. Just drag it into")
        print("the app's first-run setup window -- it extracts the exFAT")
        print("app tree automatically. (This script handles folders/zips.)")
        return 1
    tmp = None
    if src.suffix.lower() == ".zip":
        tmp = tempfile.mkdtemp(prefix="sync2-fw-")
        print(f"Unzipping {src.name} ...")
        with zipfile.ZipFile(src) as z:
            z.extractall(tmp)
        src = pathlib.Path(tmp)
    tree = find_tree(src)
    if not tree:
        print("No 8inchSkins folder found in there. Expected the extracted")
        print("EA5T-14D544-BA filesystem tree. See docs/FIRMWARE.md.")
        return 1
    missing, swfs = validate(tree)
    print(f"Found firmware tree: {tree}  ({swfs} skin SWFs)")
    if missing:
        print("Missing expected folders:", ", ".join(missing))
        print("Continuing anyway -- some screens/prompts may not load.")
    if DST.resolve() == tree.resolve():
        print("Already in place at ./extracted-fs. Done.")
        return 0
    if (DST / "8inchSkins").exists():
        print("./extracted-fs already has firmware; leaving it untouched.")
        print("Delete it first if you want to replace it.")
        return 1
    print(f"Copying to {DST} ...")
    shutil.copytree(tree, DST, dirs_exist_ok=True)
    print("Done. Start the app -- first-run setup will find it automatically.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
