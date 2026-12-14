import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("@pdf-lib/fontkit");
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("defers the font engine until a PDF is requested and keeps documents separate", async () => {
  const load = vi.fn(() => ({ default: {} }));
  vi.doMock("@pdf-lib/fontkit", load);
  const [inventory] = await Promise.all([
    import("../src/inventory-label-pdf"),
    import("../src/meals-pdf"),
    import("../src/instructor-payment-pdf"),
  ]);
  expect(inventory.productLabelTotal([1, 2])).toBe(3);
  expect(load).not.toHaveBeenCalled();
  const { createPrintDocument } = await import("../src/print-pdf-document");
  const [first, second] = await Promise.all([createPrintDocument(), createPrintDocument()]);
  expect(load).toHaveBeenCalledTimes(1);
  first.addPage();
  expect(second.getPageCount()).toBe(0);
});

it("reports a font engine loading failure as a print-only retry", async () => {
  vi.doMock("@pdf-lib/fontkit", () => { throw new Error("simulated module fetch failure"); });
  const { createPrintDocument } = await import("../src/print-pdf-document");
  await expect(createPrintDocument()).rejects.toThrow("PDF 출력만 다시 시도하세요.");
});

it("stops a pending output when the inventory scope ends during the font engine request", async () => {
  const controller = new AbortController();
  let release!: () => void;
  let started!: () => void;
  const finish = new Promise<void>(resolve => { release = resolve; });
  const loading = new Promise<void>(resolve => { started = resolve; });
  vi.doMock("@pdf-lib/fontkit", async () => {
    started();
    await finish;
    return { default: {} };
  });

  const { generateInventoryLabelsPDF } = await import("../src/inventory-label-pdf");
  const output = generateInventoryLabelsPDF([], {
    blankTemplate: true, layout: "rack", fontBytes: new Uint8Array([1]), signal: controller.signal,
  });
  await loading;
  controller.abort();
  release();
  await expect(output).rejects.toMatchObject({ name: "AbortError" });
});

it("hints only the built, same-origin font engine once and does not run it during label review", async () => {
  const load = vi.fn(() => ({ default: {} }));
  vi.doMock("@pdf-lib/fontkit", load);
  const { preparePrintFontEngine, createPrintDocument } = await import("../src/print-pdf-document");
  let content = "";
  const supports = vi.fn().mockReturnValue(false);
  const append = vi.fn();
  vi.stubGlobal("location", { origin: "https://print.example.test" });
  vi.stubGlobal("document", {
    querySelector: (selector: string) => selector === 'meta[name="print-engine"]'
      ? (content ? { content } : null)
      : (append.mock.calls[0]?.[0] ?? null),
    createElement: () => ({ relList: { supports }, dataset: {} }),
    head: { append },
  });
  preparePrintFontEngine();
  for (const value of ["https://example.org/assets/fontkit.es-abc.js", "/assets/other-abc.js",
    "/assets/fontkit.es-abc.js?q=x", "/assets/fontkit.es-abc/../../other.js"]) {
    content = value;
    preparePrintFontEngine();
  }
  expect(supports).not.toHaveBeenCalled();
  content = "/assets/fontkit.es-abc_12-K.js";
  preparePrintFontEngine();
  expect(supports).toHaveBeenCalledWith("modulepreload");
  expect(append).not.toHaveBeenCalled();
  supports.mockReturnValue(true);
  preparePrintFontEngine();
  preparePrintFontEngine();
  expect(append).toHaveBeenCalledTimes(1);
  expect(append.mock.calls[0][0]).toMatchObject({
    href: "https://print.example.test/assets/fontkit.es-abc_12-K.js",
    rel: "modulepreload",
    dataset: { printEngine: "" },
  });
  expect(load).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  await createPrintDocument();
  expect(load).toHaveBeenCalledTimes(1);
});
