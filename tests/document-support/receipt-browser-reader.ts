import type { PdfReviewRequest } from "../../src/receipt-pdf-reader";

type Bound = Window & {
  readSyntheticPdf: (identity: Omit<PdfReviewRequest, "pdf">, bytes: Uint8Array) => Promise<unknown>;
};

// Only Playwright installs this in-memory binding. There is no HTTP endpoint.
export function syntheticReader() {
  return {
    mode: "synthetic" as const, service: "합성 시험",
    async read({ pdf, ...identity }: PdfReviewRequest, signal: AbortSignal) {
      const binding = (window as unknown as Bound).readSyntheticPdf;
      if (location.hostname !== "127.0.0.1" || typeof binding !== "function" ||
          pdf instanceof File || pdf.type !== "application/pdf") throw new Error("invalid synthetic boundary");
      signal.throwIfAborted();
      const bytes = new Uint8Array(await pdf.arrayBuffer());
      signal.throwIfAborted();
      return binding(identity, bytes);
    },
  };
}
