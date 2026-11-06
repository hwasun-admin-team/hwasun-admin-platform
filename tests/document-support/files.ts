import { readFileSync } from "node:fs";
import { HwpDocument, initSync } from "@rhwp/core";
import type { Download } from "@playwright/test";

/** Generated solely inside software tests. Never shipped as a user document or public asset. */
export function pdfFormFixture(value = "ORIGINAL_TEST_VALUE"): Buffer {
  const safe = value.replace(/[\\()]/g, (c) => `\\${c}`);
  const content = "BT /Helv 16 Tf 50 750 Td (DOCUMENT ROUNDTRIP TEST) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm 6 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /Helv 4 0 R >> >> /Annots [5 0 R] /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (journal_note) /V (${safe}) /DA (/Helv 12 Tf 0 g) /Rect [50 650 550 690] /P 3 0 R /F 4 >>`,
    "<< /Fields [5 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 4 0 R >> >> /NeedAppearances true >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.7\n";
  const offsets = [0];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets
    .slice(1)
    .map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)
    .join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
let initialized = false;
function core() {
  if (!initialized) {
    initSync({
      module: readFileSync(
        new URL("../../node_modules/@rhwp/core/rhwp_bg.wasm", import.meta.url),
      ),
    });
    initialized = true;
  }
}
export function hangulFixture(
  format: "hwp" | "hwpx",
  text = "ORIGINAL_DOCUMENT_TEXT",
): Buffer {
  core();
  const document = HwpDocument.createEmpty();
  try {
    document.createBlankDocument();
    document.insertText(0, 0, 0, text);
    return Buffer.from(
      format === "hwp" ? document.exportHwp() : document.exportHwpx(),
    );
  } finally {
    document.free();
  }
}
export function hangulText(bytes: Buffer): string {
  core();
  const document = new HwpDocument(bytes);
  try {
    return document.getTextRange(0, 0, 0, 500);
  } finally {
    document.free();
  }
}
export async function downloadedBytes(download: Download): Promise<Buffer> {
  const stream = await download.createReadStream();
  if (!stream) throw new Error("Test download has no byte stream");
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
