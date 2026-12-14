import type { PdfReviewRequest } from "../../src/receipt-pdf-reader";
type Bound = Window & { readSyntheticPdf: (input: Omit<PdfReviewRequest,"pdf">) => Promise<unknown> };
export function syntheticReader() {
  return {
    mode: "synthetic" as const, service: "합성 시험",
    async read({ pdf, ...identity }: PdfReviewRequest) {
      if (pdf instanceof File || pdf.type !== "application/pdf") throw new Error("unexpected file metadata");
      return (window as unknown as Bound).readSyntheticPdf(identity);
    },
  };
}
