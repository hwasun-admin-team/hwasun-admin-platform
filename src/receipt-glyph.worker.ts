import { distinctGlyph, glyphDistance, glyphShape, type GlyphShape } from "./receipt-glyph";

// Scan the bundled Hangul font off the UI thread, without retaining a font atlas.
async function compare(sample: GlyphShape) {
  const fontURL = new URL(import.meta.env.BASE_URL + "document-editor/fonts/NotoSansKR-Regular.woff2", location.origin);
  const response = await fetch(fontURL, { mode: "same-origin", credentials: "omit", redirect: "error" });
  if (!response.ok) return "";
  const font = await new FontFace("ReceiptReference", await response.arrayBuffer()).load();
  (self as unknown as { fonts: { add(font: FontFace): void } }).fonts.add(font);
  const size = 48, columns = 32, batch = columns * 8;
  const sheet = new OffscreenCanvas(size * columns, size * 8);
  const ctx = sheet.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "";
  ctx.font = "36px ReceiptReference";
  let best = "", first = Infinity, second = Infinity;
  for (let start = 0xac00; start <= 0xd7a3; start += batch) {
    const count = Math.min(batch, 0xd7a4 - start);
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, sheet.width, sheet.height);
    ctx.fillStyle = "black";
    for (let i = 0; i < count; i++) {
      ctx.fillText(String.fromCharCode(start + i), size * (i % columns) + 3, size * Math.floor(i / columns) + 38);
    }
    const data = ctx.getImageData(0, 0, sheet.width, sheet.height).data;
    for (let i = 0; i < count; i++) {
      const glyph = glyphShape(data, size, size, size * (i % columns), size * Math.floor(i / columns), sheet.width);
      if (!glyph) continue;
      const d = glyphDistance(glyph, sample);
      if (d < first) {
        second = first; first = d; best = String.fromCharCode(start + i);
      } else if (d < second) second = d;
    }
  }
  return distinctGlyph(best, first, second);
}

self.onmessage = (event: MessageEvent<GlyphShape>) => {
  void compare(event.data).then(result => self.postMessage(result), () => self.postMessage(""));
};
