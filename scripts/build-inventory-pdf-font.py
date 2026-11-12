#!/usr/bin/env python3
"""Rebuild the checked-in PDF font locally; fontTools + Brotli are required.

No network requests. Preserve the bundled font's outlines, names and timestamps.
The browser uses this TTF because fontkit's WOFF2/glyf subsetting can silently
omit Korean composite glyphs. The PDF embeds the complete TTF, never a subset.
"""

from pathlib import Path
from shutil import copyfile
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parent.parent
source = root / "vendor/rhwp/rhwp-studio/public/fonts"
target = root / "src/assets/inventory"
target.mkdir(parents=True, exist_ok=True)
font = TTFont(source / "NotoSansKR-Regular.woff2", recalcTimestamp=False)
font.flavor = None
font.save(target / "NotoSansKR-Regular.ttf")
copyfile(source / "NotoSansKR-OFL.txt", target / "NotoSansKR-OFL.txt")
