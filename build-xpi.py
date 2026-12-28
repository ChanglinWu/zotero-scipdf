"""Bundle the source and assemble the Sci-PDF XPI. The same source gives the same file.

Usage (from this directory, after npm ci --ignore-scripts): python build-xpi.py
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, "addon")
OUT = os.path.join(ROOT, ".scaffold", "build", "addon")
BUNDLE = os.path.join(ROOT, ".scaffold", "scipdf.bundle.js")
pkg = json.load(open(os.path.join(ROOT, "package.json"), encoding="utf-8"))
DEST = os.path.join(ROOT, "builds", f"sci-pdf-{pkg['version']}-patched.xpi")
cfg = pkg["config"]
values = {
    "__addonName__": cfg["addonName"],
    "__buildVersion__": pkg["version"],
    "__description__": pkg["description"],
    "__homepage__": pkg["homepage"],
    "__author__": pkg["author"],
    "__addonID__": cfg["addonID"],
    "__addonRef__": cfg["addonRef"],
    "__addonInstance__": cfg["addonInstance"],
    "__updateURL__": "https://raw.githubusercontent.com/ChanglinWu/zotero-scipdf/main/update.json",
}

subprocess.run(
    [
        os.path.join(ROOT, "node_modules", ".bin", "esbuild"),
        "src/index.ts",
        "--bundle",
        "--target=firefox115",
        "--format=iife",
        "--platform=browser",
        '--define:__env__="production"',
        "--outfile=" + BUNDLE,
        "--log-level=warning",
    ],
    cwd=ROOT,
    check=True,
)
if os.path.exists(OUT):
    shutil.rmtree(OUT)
os.makedirs(os.path.join(OUT, "content", "scripts"), exist_ok=True)
shutil.copy2(BUNDLE, os.path.join(OUT, "content", "scripts", "scipdf.js"))

for base, _dirs, files in os.walk(SRC):
    rel = os.path.relpath(base, SRC)
    dst_dir = os.path.join(OUT, rel)
    os.makedirs(dst_dir, exist_ok=True)
    for name in files:
        src_path = os.path.join(base, name)
        if name in ("addon.ftl", "preferences.ftl"):
            name = cfg["addonRef"] + "-" + name
        dst_path = os.path.join(dst_dir, name)
        if name.endswith((".js", ".json", ".xhtml", ".ftl", ".css", ".svg")):
            text = open(src_path, encoding="utf-8").read()
            for key, val in values.items():
                text = text.replace(key, val)
            if name.endswith(".ftl"):
                text = re.sub(
                    r"(?m)^([A-Za-z0-9_-]+)(\s*=)",
                    cfg["addonRef"] + r"-\1\2",
                    text,
                )
            if name.endswith(".xhtml"):
                # The same prefix as the message ids in the .ftl files.
                text = re.sub(
                    r'(data-l10n-id=")',
                    r"\1" + cfg["addonRef"] + "-",
                    text,
                )
            open(dst_path, "w", encoding="utf-8", newline="\n").write(text)
        else:
            shutil.copy2(src_path, dst_path)

shutil.copy2(os.path.join(ROOT, "LICENSE"), OUT)
with open(os.path.join(OUT, "NOTICE.txt"), "w", encoding="utf-8", newline="\n") as f:
    f.write(
        f"Sci-PDF {pkg['version']}, a modified copy of "
        "https://github.com/syt2/zotero-scipdf by syt2.\n"
        "Modified in December 2026. Not maintained by the original author.\n"
        "Licence: AGPL-3.0-or-later, see LICENSE.\n"
        f"Source of this version: {pkg['homepage'].split('#')[0]}, tag v{pkg['version']}\n"
    )

os.makedirs(os.path.dirname(DEST), exist_ok=True)
with zipfile.ZipFile(DEST, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    names = sorted(
        os.path.relpath(os.path.join(base, name), OUT).replace("\\", "/")
        for base, _dirs, files in os.walk(OUT)
        for name in files
    )
    for name in names:
        info = zipfile.ZipInfo(name, (2026, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        with open(os.path.join(OUT, name), "rb") as f:
            z.writestr(info, f.read())

print("Wrote", os.path.abspath(DEST), os.path.getsize(DEST), "bytes")
print("sha256", hashlib.sha256(open(DEST, "rb").read()).hexdigest())
