Noto Sans KR Regular is copied from the repository's bundled document editor:
`vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2`.
Its copyright and SIL Open Font License are preserved in `NotoSansKR-OFL.txt`.
No font outlines, glyph names, or metrics are edited.

The TTF is a local, lossless format conversion needed by the PDF renderer.
The pinned `@pdf-lib/fontkit` can silently omit composite Korean glyphs when
subsetting the bundled WOFF2 or a decompressed TTF. Inventory PDFs therefore
embed the full TTF once per document. This also makes printing independent of
installed fonts and outside font services.

To reproduce with Python 3, fontTools and Brotli installed locally:

```
python3 scripts/build-inventory-pdf-font.py
```

The script performs no network requests. The converted font is checked in;
fontTools is not needed to build or run the application. The original WOFF2
SHA-256 is `d1bf8649914a4fe9477a8735bf056383e44e466141fb3d61897252e06d900c1a`.
