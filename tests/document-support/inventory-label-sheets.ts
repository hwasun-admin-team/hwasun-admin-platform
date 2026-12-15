import { expect } from "@playwright/test";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
} from "pdf-lib";

type ExpectedInventorySheet = { kind: "rack" | "product"; items: number; distinctItems?: number };

export async function expectInventorySheets(bytes: Buffer, expected: ExpectedInventorySheet[]) {
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(expected.length);
  for (const [index, sheet] of expected.entries()) {
    const page = pdf.getPage(index);
    expect(page.getWidth()).toBeCloseTo((210 * 72) / 25.4, 3);
    expect(page.getHeight()).toBeCloseTo((297 * 72) / 25.4, 3);
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray
      ? contents.asArray().map(value => pdf.context.lookup(value) as PDFRawStream)
      : [contents as PDFRawStream];
    const operators = streams.map(stream =>
      Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1")
    ).join("\n");
    const objects = page.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict);
    const qrs: string[] = [], logos: string[] = [];
    for (const match of operators.matchAll(/\/([\w-]+)\s+Do\b/g)) {
      const name = PDFName.of(match[1]);
      const object = pdf.context.lookup(objects.get(name));
      if (!(object instanceof PDFRawStream)) throw new Error("Expected an embedded PDF drawing");
      const subtype = object.dict.get(PDFName.of("Subtype"))?.toString();
      const reference = objects.get(name)!.toString();
      if (subtype === "/Form") qrs.push(reference);
      if (subtype === "/Image") logos.push(reference);
    }
    expect(logos.length, "institution branding should be drawn on every downloaded sheet").toBeGreaterThan(0);
    expect(qrs).toHaveLength(sheet.items * (sheet.kind === "rack" ? 2 : 1));
    expect(new Set(qrs).size).toBe(sheet.distinctItems ?? sheet.items);
    if (sheet.kind === "rack") {
      for (let row = 0; row < sheet.items; row++) expect(qrs[row * 2]).toBe(qrs[row * 2 + 1]);
    }
  }
}
