import { check, receiptDeadline, receiptOCRLimits, receiptPage, renderReceiptPage, wholePage, withReceiptInput } from "./receipt-image";

/** A PDF upload is returned intact, including its text layer and every page.
 * Camera photos use the same upright coordinate system as the receipt preview. */
export function receiptScanPdf(file: File, signal?: AbortSignal): Promise<Blob> {
  return receiptDeadline(signal, async lifetime => {
    if (!file.size || file.size > receiptOCRLimits.bytes) throw new Error("20MB 이내의 증빙 파일을 선택하세요.");
    if (/\.pdf$/i.test(file.name)) {
      const signature = await file.slice(0, 5).text();
      check(lifetime);
      if (signature !== "%PDF-") throw new Error("원본 PDF 형식을 확인하세요.");
      return file.slice(0, file.size, "application/pdf");
    }

    return withReceiptInput(file, lifetime, async input => {
      const source = await receiptPage(input, 1, lifetime);
      const { canvas } = await renderReceiptPage(source, wholePage, false, lifetime);
      try {
        const png = /\.png$/i.test(file.name);
        const scan = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
          blob => blob ? resolve(blob) : reject(new Error("영수증 사진을 PDF에 넣지 못했습니다.")),
          png ? "image/png" : "image/jpeg", .95,
        ));
        const [{ PDFDocument, PageSizes }, data] = await Promise.all([import("pdf-lib"), scan.arrayBuffer()]);
        check(lifetime);
        const pdf = await PDFDocument.create();
        const image = png ? await pdf.embedPng(data) : await pdf.embedJpg(data);
        const scale = PageSizes.A4[1] / Math.max(image.width, image.height);
        const { width, height } = image.scale(scale);
        const page = pdf.addPage([width, height]);
        page.drawImage(image, { x: 0, y: 0, width, height });
        const bytes = await pdf.save();
        check(lifetime);
        return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
      } finally {
        canvas.width = canvas.height = 0;
      }
    });
  });
}
