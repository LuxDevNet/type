#!/usr/bin/env python3
"""
install-fonts.py
Identify every installable ("compatible") font file in the Ludvig type
repository and install it for the current user on this device.

A font file is compatible when:
  1. Its extension is a desktop-installable format for this OS (.ttf, .otf,
     .ttc, .otc). Web-only formats (.woff, .woff2, .eot, .svg) are skipped.
  2. Its binary header validates as an sfnt font (TTF / OTF / TTC), i.e. it is
     not a truncated file, an HTML error page or a renamed non-font.

Installation is per-user, no administrator rights required:
  Windows -> %LOCALAPPDATA%\\Microsoft\\Windows\\Fonts + HKCU registry entry
  macOS   -> ~/Library/Fonts
  Linux   -> ~/.local/share/fonts/ludvig + fc-cache -f

Usage:
  python scripts/install-fonts.py                 # install
  python scripts/install-fonts.py --check         # dry run, classify only
  python scripts/install-fonts.py --report        # format breakdown only
  python scripts/install-fonts.py --force         # reinstall existing files
  python scripts/install-fonts.py --all           # scan whole repository
  python scripts/install-fonts.py --source unzipped-fonts --source kmi-font-suite
"""

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

DESKTOP_EXTENSIONS = {".ttf", ".otf", ".ttc", ".otc"}
WEB_EXTENSIONS = {".woff", ".woff2", ".eot", ".svg"}
FONT_EXTENSIONS = DESKTOP_EXTENSIONS | WEB_EXTENSIONS
SFNT_MAGICS = {b"\x00\x01\x00\x00", b"OTTO", b"true", b"typ1", b"ttcf"}
DEFAULT_SOURCES = ("unzipped-fonts", "kmi-font-suite")
SKIP_DIRS = {".git", "node_modules", "target", "__pycache__"}


def find_repo_root() -> Path:
    """Walks up from the script location to the repository root."""
    curr = Path(__file__).resolve().parent
    for _ in range(6):
        if (curr / "unzipped-fonts").exists() or (curr / "zipped-fonts").exists():
            return curr
        curr = curr.parent
    return Path(__file__).resolve().parents[1]


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_structure(path: Path) -> tuple[bool, str]:
    """Checks the sfnt binary header of a desktop font file."""
    try:
        with path.open("rb") as fh:
            magic = fh.read(4)
    except OSError as exc:
        return False, f"unreadable: {exc}"
    if len(magic) < 4:
        return False, "truncated header"
    if magic not in SFNT_MAGICS:
        return False, "invalid sfnt header"
    if magic == b"ttcf":
        try:
            with path.open("rb") as fh:
                fh.seek(8)
                count = int.from_bytes(fh.read(4), "big")
        except OSError as exc:
            return False, f"unreadable: {exc}"
        if count < 1:
            return False, "empty font collection"
    return True, ""


def read_font_family(path: Path) -> str:
    """Reads the family name from the sfnt `name` table; falls back to stem."""
    fallback = path.stem
    try:
        with path.open("rb") as fh:
            header = fh.read(12)
            if len(header) < 12:
                return fallback
            if header[:4] == b"ttcf":
                fh.seek(12)
                first = fh.read(4)
                offset = int.from_bytes(first, "big")
                fh.seek(offset)
                header = fh.read(12)
                if len(header) < 12:
                    return fallback
            num_tables = int.from_bytes(header[4:6], "big")
            table_dir = fh.read(num_tables * 16)
            name_offset = name_length = None
            for i in range(num_tables):
                record = table_dir[i * 16 : (i + 1) * 16]
                if len(record) < 16:
                    break
                if record[:4] == b"name":
                    name_offset = int.from_bytes(record[8:12], "big")
                    name_length = int.from_bytes(record[12:16], "big")
                    break
            if name_offset is None or name_length is None:
                return fallback
            fh.seek(name_offset)
            table = fh.read(min(name_length, 1 << 20))
        if len(table) < 6:
            return fallback
        count = int.from_bytes(table[2:4], "big")
        string_offset = int.from_bytes(table[4:6], "big")
        best: dict[int, str] = {}
        for i in range(count):
            base = 6 + i * 12
            record = table[base : base + 12]
            if len(record) < 12:
                break
            platform = int.from_bytes(record[0:2], "big")
            encoding = int.from_bytes(record[2:4], "big")
            name_id = int.from_bytes(record[6:8], "big")
            length = int.from_bytes(record[8:10], "big")
            offset = int.from_bytes(record[10:12], "big")
            if name_id not in (1, 4):
                continue
            raw = table[string_offset + offset : string_offset + offset + length]
            if platform == 3 and encoding in (1, 10):
                text = raw.decode("utf-16-be", errors="ignore")
                rank = 0
            elif platform == 1:
                text = raw.decode("mac_roman", errors="ignore")
                rank = 1
            else:
                continue
            text = text.strip("\x00 \t\r\n")
            if text and (name_id not in best or rank < best.get(name_id + 100, 99)):
                best[name_id] = text
                best[name_id + 100] = rank
        return best.get(1) or best.get(4) or fallback
    except Exception:
        return fallback


def collect_sources(root: Path, sources: list[str] | None, scan_all: bool) -> list[Path]:
    candidates: list[Path] = []
    if scan_all:
        candidates.append(root)
    elif sources:
        for item in sources:
            p = Path(item)
            if not p.is_absolute():
                p = root / item
            candidates.append(p)
    else:
        for name in DEFAULT_SOURCES:
            p = root / name
            if p.exists():
                candidates.append(p)
        if not candidates:
            candidates.append(root)

    resolved: list[Path] = []
    for base in candidates:
        if base.is_file():
            resolved.append(base)
        elif base.is_dir():
            for dirpath, dirnames, filenames in os.walk(base):
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not d.startswith(".git")]
                for fname in sorted(filenames):
                    path = Path(dirpath) / fname
                    if path.suffix.lower() in FONT_EXTENSIONS:
                        resolved.append(path)
    return sorted(set(resolved))


def scan(root: Path, sources: list[str] | None, scan_all: bool) -> dict:
    fonts: dict[str, dict] = {}
    web_only: list[Path] = []
    invalid: list[tuple[Path, str]] = []

    for path in collect_sources(root, sources, scan_all):
        ext = path.suffix.lower()
        if ext in WEB_EXTENSIONS:
            web_only.append(path)
            continue
        if ext not in DESKTOP_EXTENSIONS:
            continue
        ok, reason = validate_structure(path)
        if not ok:
            invalid.append((path, reason))
            continue
        fonts[str(path)] = {
            "path": path,
            "ext": ext,
            "family": read_font_family(path),
            "sha256": file_sha256(path),
        }
    return {"fonts": fonts, "web_only": web_only, "invalid": invalid}


def target_dir_for_os() -> Path:
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(local) / "Microsoft" / "Windows" / "Fonts"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Fonts"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / "fonts" / "ludvig"


def register_windows_font(path: Path, family: str, ext: str) -> str:
    """Registers a per-user font in HKCU and returns the registry value name."""
    import winreg

    key_path = r"Software\Microsoft\Windows NT\CurrentVersion\Fonts"
    suffix = "(OpenType)" if ext in {".otf", ".otc"} else "(TrueType)"
    base = f"{family} {suffix}".strip()
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as key:
        candidate = base
        index = 2
        while True:
            try:
                existing, _ = winreg.QueryValueEx(key, candidate)
            except FileNotFoundError:
                winreg.SetValueEx(key, candidate, 0, winreg.REG_SZ, str(path))
                return candidate
            if Path(str(existing)).name.lower() == path.name.lower():
                winreg.SetValueEx(key, candidate, 0, winreg.REG_SZ, str(path))
                return candidate
            candidate = f"{family} ({index}) {suffix}"
            index += 1


def broadcast_font_change() -> None:
    if sys.platform != "win32":
        return
    try:
        import ctypes

        result = ctypes.c_long()
        ctypes.windll.user32.SendMessageTimeoutW(
            0xFFFF, 0x001D, 0, 0, 0x0002, 1000, ctypes.byref(result)
        )
    except Exception:
        pass


def refresh_linux_cache() -> None:
    if sys.platform == "win32" or sys.platform == "darwin":
        return
    if shutil.which("fc-cache"):
        try:
            subprocess.run(["fc-cache", "-f"], check=False, capture_output=True)
        except Exception:
            pass


def print_report(info: dict) -> None:
    fonts = info["fonts"]
    by_ext: dict[str, int] = {}
    for record in fonts.values():
        by_ext[record["ext"]] = by_ext.get(record["ext"], 0) + 1

    print("=" * 60)
    print("FONT COMPATIBILITY REPORT")
    print("=" * 60)
    print(f"Compatible desktop fonts: {len(fonts)}")
    for ext in sorted(by_ext):
        print(f"  {ext:<6} {by_ext[ext]:>5}")
    print(f"Web-only formats skipped: {len(info['web_only'])}")
    print(f"Invalid / corrupt files:  {len(info['invalid'])}")
    for path, reason in info["invalid"][:10]:
        print(f"  ! {path}: {reason}")
    if len(info["invalid"]) > 10:
        print(f"  ... and {len(info['invalid']) - 10} more")
    print("=" * 60)


def install(info: dict, dest_dir: Path, force: bool, verbose: bool) -> int:
    fonts = info["fonts"]
    dest_dir.mkdir(parents=True, exist_ok=True)

    installed_by_hash: dict[str, Path] = {}
    for existing in dest_dir.iterdir():
        if existing.is_file() and existing.suffix.lower() in DESKTOP_EXTENSIONS:
            try:
                installed_by_hash[file_sha256(existing)] = existing
            except OSError:
                continue

    seen_hashes: set[str] = set()
    installed = skipped_existing = duplicates = failed = 0
    registry_names: list[str] = []
    failures: list[tuple[Path, str]] = []

    for record in sorted(fonts.values(), key=lambda r: (r["family"].lower(), str(r["path"]))):
        src: Path = record["path"]
        digest = record["sha256"]

        if digest in seen_hashes:
            duplicates += 1
            continue
        seen_hashes.add(digest)

        existing = installed_by_hash.get(digest)
        if existing is not None and not force:
            skipped_existing += 1
            if sys.platform == "win32":
                try:
                    registry_names.append(
                        register_windows_font(existing, record["family"], record["ext"])
                    )
                except Exception:
                    pass
            if verbose:
                print(f"[SKIP] {src.name} (already installed as {existing.name})")
            continue

        dest = dest_dir / src.name
        if dest.exists() and file_sha256(dest) != digest:
            dest = dest_dir / f"{src.stem}-{digest[:8]}{record['ext']}"
        try:
            if force or not dest.exists():
                shutil.copy2(src, dest)
            if sys.platform == "win32":
                registry_names.append(
                    register_windows_font(dest, record["family"], record["ext"])
                )
            installed_by_hash[digest] = dest
            installed += 1
            if verbose:
                print(f"[INSTALL] {record['family']} <- {src.name} -> {dest}")
        except Exception as exc:
            failed += 1
            failures.append((src, str(exc)))

    if sys.platform == "win32":
        broadcast_font_change()
    else:
        refresh_linux_cache()

    print("=" * 60)
    print("FONT INSTALL SUMMARY")
    print("=" * 60)
    print(f"Device platform:        {sys.platform}")
    print(f"Install directory:      {dest_dir}")
    print(f"Compatible fonts found: {len(fonts)}")
    print(f"Installed:              {installed}")
    print(f"Already installed:      {skipped_existing}")
    print(f"Duplicate files merged: {duplicates}")
    print(f"Web-only skipped:       {len(info['web_only'])}")
    print(f"Invalid skipped:        {len(info['invalid'])}")
    print(f"Failed:                 {failed}")
    if registry_names:
        print(f"Registered in registry: {len(registry_names)}")
    for src, reason in failures:
        print(f"  ! {src}: {reason}")
    print("=" * 60)
    return 0 if failed == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Identify compatible font files and install them for the current user."
    )
    parser.add_argument("--root", type=str, default=None, help="Repository root path")
    parser.add_argument(
        "--source",
        action="append",
        default=None,
        help="Path to scan (repeatable, relative to repo root). Defaults to unzipped-fonts and kmi-font-suite.",
    )
    parser.add_argument("--all", action="store_true", help="Scan the entire repository")
    parser.add_argument("--check", action="store_true", help="Dry run: classify fonts, install nothing")
    parser.add_argument("--report", action="store_true", help="Show compatibility report only")
    parser.add_argument("--force", action="store_true", help="Reinstall fonts even if already present")
    parser.add_argument("--verbose", "-v", action="store_true", help="Print every per-file action")
    parser.add_argument("--json", action="store_true", help="Emit a JSON report instead of text")
    args = parser.parse_args()

    root = Path(args.root).resolve() if args.root else find_repo_root()
    if not root.exists():
        print(f"Error: root does not exist: {root}", file=sys.stderr)
        return 1

    info = scan(root, args.source, args.all)

    if args.json:
        import json

        payload = {
            "root": str(root),
            "platform": sys.platform,
            "dest_dir": str(target_dir_for_os()),
            "compatible": [
                {
                    "path": str(r["path"]),
                    "family": r["family"],
                    "ext": r["ext"],
                    "sha256": r["sha256"],
                }
                for r in info["fonts"].values()
            ],
            "web_only": [str(p) for p in info["web_only"]],
            "invalid": [{"path": str(p), "reason": reason} for p, reason in info["invalid"]],
        }
        print(json.dumps(payload, indent=2))
        return 0

    if args.report or args.check:
        print_report(info)
        if args.check:
            dest = target_dir_for_os()
            installed = 0
            if dest.exists():
                hashes = {
                    file_sha256(p)
                    for p in dest.iterdir()
                    if p.is_file() and p.suffix.lower() in DESKTOP_EXTENSIONS
                }
                installed = len({r["sha256"] for r in info["fonts"].values()} & hashes)
            print(f"Would install to: {dest}")
            print(f"Already installed: {installed}")
        return 0

    print(f"Scanning: {root}")
    print(f"Timestamp: {datetime.now().isoformat(timespec='seconds')}")
    return install(info, target_dir_for_os(), args.force, args.verbose)


if __name__ == "__main__":
    sys.exit(main())
