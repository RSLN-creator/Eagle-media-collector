#!/usr/bin/env python3
"""Create a repeatable, unsigned preview ZIP. Does not install or contact Eagle."""
import argparse
import hashlib
import json
import pathlib
import subprocess
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "native-extension"
DIST = SRC / "dist"
FILES = sorted((
    "ATTRIBUTION.txt", "LICENSE", "PARITY.md", "README.md", "PRIVACY.md", "SOURCE-BUILD.md", "adapter.js",
    "archive-lock.js", "background.js", "collector.js", "manifest.json",
    "migration.js", "observer.js", "options.html", "options.js", "policy.js", "private.html",
))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=pathlib.Path, help="new .zip output path (must not exist)")
    parser.add_argument("--personal", action="store_true", help="personal-only build: required all-sites browser capture permission at installation")
    parser.add_argument("--edge", action="store_true", help="build the independent Chromium/Edge MV3 package")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("refusing to overwrite an existing package")
    subprocess.run(["node", str(SRC / "build.cjs")]+(["--edge"] if args.edge else [])+(["--personal"] if args.personal else []), cwd=ROOT, check=True)
    dist=SRC/("dist-edge" if args.edge else "dist")
    files=sorted(FILES+["edge-platform.js","edge-capture.js","edge-worker.js","edge-session.js"]) if args.edge else FILES
    # Use fixed metadata and uncompressed file members so platform-specific
    # zip compressor versions and local filesystem timestamps cannot vary the
    # result. All generated text is LF-normalized by the build script.
    with zipfile.ZipFile(args.output, "x", compression=zipfile.ZIP_STORED) as archive:
        for name in files:
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            data = (dist / name).read_bytes()
            if args.personal and name == "manifest.json":
                manifest = json.loads(data)
                assert manifest.get("optional_host_permissions") == ["<all_urls>"]
                assert "<all_urls>" not in manifest["host_permissions"]
                manifest["name"] = "Eagle X Collector — Personal Preview"
                manifest["description"] = "Personal direct-capture preview: browser-wide capture permission at install, code limited to allowed X origins."
                manifest["host_permissions"].append("<all_urls>")
                manifest.pop("optional_host_permissions")
                data = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
            archive.writestr(info, data)
    print(hashlib.sha256(args.output.read_bytes()).hexdigest(), args.output)

if __name__ == "__main__":
    main()
