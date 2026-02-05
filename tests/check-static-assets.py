#!/usr/bin/env python3
from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
HTML_GLOB = "**/*.html"
ASSET_PATTERN = re.compile(r"\b(?:src|href)=[\"'](/[^\"'#?]+)")

EXCLUDED_PREFIXES = (
    "/http",
    "/https",
    "//",
)


def normalize_path(path: str) -> pathlib.Path:
    if path == "/":
        path = "/index.html"
    elif path.endswith("/"):
        path = f"{path}index.html"
    return ROOT / path.lstrip("/")


def main() -> int:
    missing: list[str] = []
    for html_path in ROOT.glob(HTML_GLOB):
        if html_path.is_dir():
            continue
        content = html_path.read_text(encoding="utf-8")
        for match in ASSET_PATTERN.findall(content):
            if match.startswith(EXCLUDED_PREFIXES):
                continue
            asset_path = normalize_path(match)
            if not asset_path.exists():
                missing.append(f"{html_path.relative_to(ROOT)} -> {match}")
    if missing:
        print("Missing assets referenced by HTML:")
        for entry in sorted(set(missing)):
            print(f"- {entry}")
        return 1
    print("All referenced local assets exist.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
