import { describe, expect, test, vi } from "vitest";
import {
  foundationFileLimit,
  foundationLocalLimit,
  foundationFilePreview,
  readFoundationFiles,
} from "../src/foundation-file-import";

// Synthetic bytes only; no institutional documents, people or payment records.
const pdf = (name = "검증.pdf") => new File(["%PDF-1.7\nsynthetic-file"], name);
const csv = (text: string, name = "검증.csv") => new File([text], name, { type: "text/csv" });
function binary(bytes: readonly number[], name: string, length = bytes.length) {
  const value = new Uint8Array(length); value.set(bytes);
  return new File([value], name);
}
const ole = (name: string) => binary([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], name, 512);
const png = () => binary([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0], "검증.png", 33);
const jpeg = () => binary([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xd9], "검증.JPG");
const webp = () => binary([82, 73, 70, 70, 12, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 32, 0, 0, 0, 0], "검증.webp");
const heic = () => binary([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99, 0, 0, 0, 0, 104, 101, 105, 99, 109, 105, 102, 49], "검증.heic");

describe("foundation file selection", () => {
  test("identifies supported originals from bytes and computes a stable digest", async () => {
    const files = [pdf(), ole("검증.hwp"), ole("검증.xls"), csv("번호,설명\n1,검증"), png(), jpeg(), webp(), heic()];
    const result = await readFoundationFiles(files, foundationLocalLimit, () => true);
    expect(result?.issues).toEqual([]);
    expect(result?.accepted.map(file => file.kind)).toEqual(["pdf", "hwp", "xls", "csv", "image", "image", "image", "heic"]);
    expect(result?.accepted.map(file => file.mime)).toEqual([
      "application/pdf", "application/x-hwp", "application/vnd.ms-excel", "text/csv",
      "image/png", "image/jpeg", "image/webp", "image/heic",
    ]);
    for (const file of result!.accepted) {
      expect(file.bytes.byteLength).toBe(files.find(original => original.name === file.filename)!.size);
      expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
    const again = await readFoundationFiles([pdf("other-name.pdf")], 1024, () => true);
    expect(again?.accepted[0].sha256).toBe(result?.accepted[0].sha256);
  });

  test("a browser MIME claim cannot turn executable or mismatched bytes into a document", async () => {
    const disguised = new File(["<script>not a photo</script>"], "wrong.png", { type: "image/png" });
    const wrongExtension = new File(["%PDF-1.7\nsynthetic"], "wrong.jpg", { type: "image/jpeg" });
    const result = await readFoundationFiles([disguised, wrongExtension, new File(["<svg/>"], "vector.svg"), pdf()], 1024, () => true);
    expect(result?.accepted.map(file => file.filename)).toEqual(["검증.pdf"]);
    expect(result?.issues).toHaveLength(3);
  });

  test("empty, oversized and invalid filenames are rejected before reading their bytes", async () => {
    const large = { name: "large.pdf", size: foundationFileLimit + 1, arrayBuffer: vi.fn() } as unknown as File;
    const empty = new File([], "empty.csv");
    const emptyRead = vi.spyOn(empty, "arrayBuffer");
    const traversal = pdf("../outside.pdf");
    const traversalRead = vi.spyOn(traversal, "arrayBuffer");
    const result = await readFoundationFiles([large, empty, traversal, pdf()], foundationLocalLimit, () => true);
    expect(result?.accepted).toHaveLength(1);
    expect(result?.issues).toHaveLength(3);
    expect(large.arrayBuffer).not.toHaveBeenCalled();
    expect(emptyRead).not.toHaveBeenCalled();
    expect(traversalRead).not.toHaveBeenCalled();
  });

  test("byte-count changes and read failures retain valid siblings without leaking diagnostics", async () => {
    const changed = pdf("changed.pdf");
    vi.spyOn(changed, "arrayBuffer").mockResolvedValue(new TextEncoder().encode("%PDF-").buffer);
    const failed = pdf("failed.pdf");
    vi.spyOn(failed, "arrayBuffer").mockRejectedValue(new Error("private internal diagnostic"));
    const result = await readFoundationFiles([changed, failed, pdf()], 1024, () => true);
    expect(result?.accepted.map(file => file.filename)).toEqual(["검증.pdf"]);
    expect(result?.issues).toHaveLength(2);
    expect(JSON.stringify(result?.issues)).not.toContain("private internal diagnostic");
  });

  test("a remaining-byte budget skips an oversized sibling without losing smaller files", async () => {
    const first = pdf();
    const large = { name: "large.pdf", size: first.size + 1, arrayBuffer: vi.fn() } as unknown as File;
    const result = await readFoundationFiles([first, large, pdf("second.pdf")], first.size * 2, () => true);
    expect(result?.accepted.map(file => file.filename)).toEqual(["검증.pdf", "second.pdf"]);
    expect(result?.issues).toHaveLength(1);
    expect(large.arrayBuffer).not.toHaveBeenCalled();
  });

  test("a batch exceeding 100 files cannot publish an unbounded list", async () => {
    const files = Array.from({ length: 101 }, (_, index) => pdf(`file-${index}.pdf`));
    const lastRead = vi.spyOn(files[100], "arrayBuffer");
    const result = await readFoundationFiles(files, foundationLocalLimit, () => true);
    expect(result!.accepted.length).toBeLessThanOrEqual(100);
    expect(result!.issues.length).toBeGreaterThan(0);
    expect(lastRead).not.toHaveBeenCalled();
  });

  test("an account or project change discards a late read and previously accepted siblings", async () => {
    let current = true;
    let finish!: (bytes: ArrayBuffer) => void;
    const delayed = pdf("delayed.pdf");
    vi.spyOn(delayed, "arrayBuffer").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const result = readFoundationFiles([pdf(), delayed], 1024, () => current);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    current = false;
    finish(await pdf("delayed.pdf").arrayBuffer());
    expect(await result).toBeNull();
  });

  test("already cancelled work does not read any file", async () => {
    const file = pdf(); const read = vi.spyOn(file, "arrayBuffer");
    expect(await readFoundationFiles([file], 1024, () => false)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

describe("readonly foundation previews", () => {
  test("CSV preserves Korean, BOM, quoted separators, newlines and doubled quotes", async () => {
    const result = await foundationFilePreview(csv('\ufeff번호,내용,비고\r\n1,"쉼표, 포함","줄1\n줄2"\r\n2,"큰따옴표 ""보존""",끝'));
    expect(result?.kind).toBe("table");
    if (result?.kind !== "table") throw new Error("Expected an actual CSV preview");
    expect(result.columns).toEqual(["번호", "내용", "비고"]);
    expect(result.rows).toEqual([["1", "쉼표, 포함", "줄1\n줄2"], ["2", '큰따옴표 "보존"', "끝"]]);
    expect(result.truncated).toBe(false);
  });

  test("formula-looking and HTML-looking cells remain literal values without network calls", async () => {
    const request = vi.spyOn(globalThis, "fetch");
    try {
      const result = await foundationFilePreview(csv('a,b,c,d\n=1+1,+SUM(A1:A2),@NOW(),"<img src=x onerror=alert(1)>"'));
      expect(result?.kind).toBe("table");
      if (result?.kind !== "table") throw new Error("Expected an actual CSV preview");
      expect(result.rows[0]).toEqual(["=1+1", "+SUM(A1:A2)", "@NOW()", "<img src=x onerror=alert(1)>"]);
      expect(request).not.toHaveBeenCalled();
    } finally { request.mockRestore(); }
  });

  test("an Excel UTF-16 BOM is decoded before checking binary control bytes", async () => {
    const text = "번호,내용\n1,검증";
    const bytes = new Uint8Array(2 + text.length * 2); bytes.set([0xff, 0xfe]);
    for (let index = 0; index < text.length; index++) {
      bytes[2 + index * 2] = text.charCodeAt(index) & 255;
      bytes[3 + index * 2] = text.charCodeAt(index) >>> 8;
    }
    const result = await foundationFilePreview(new File([bytes], "utf16.csv"));
    if (result?.kind !== "table") throw new Error("Expected a decoded Excel CSV");
    expect(result.columns).toEqual(["번호", "내용"]);
    expect(result.rows).toEqual([["1", "검증"]]);
  });

  test("valid Korean legacy CSV is decoded without replacement characters", async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode("name\n"), 0xb0, 0xa1]);
    const result = await foundationFilePreview(new File([bytes], "euckr.csv"));
    if (result?.kind !== "table") throw new Error("Expected a decoded Korean CSV");
    expect(result.rows).toEqual([["가"]]);
    expect(JSON.stringify(result)).not.toContain("�");
  });

  test("malformed quoted CSV and binary control content are refused", async () => {
    await expect(foundationFilePreview(csv('a,b\n1,"unterminated'))).rejects.toThrow();
    await expect(foundationFilePreview(csv('a,b\n1,\u0000binary'))).rejects.toThrow();
  });

  test("the CSV table preview is bounded and reports omitted rows and columns", async () => {
    const header = Array.from({ length: 40 }, (_, index) => `column-${index}`);
    const body = Array.from({ length: 250 }, (_, index) => header.map((_, column) => `${index}:${column}`).join(","));
    const result = await foundationFilePreview(csv([header.join(","), ...body].join("\n")));
    expect(result?.kind).toBe("table");
    if (result?.kind !== "table") throw new Error("Expected a bounded table preview");
    expect(result.columns.length).toBeLessThanOrEqual(30);
    expect(result.rows.length).toBeLessThanOrEqual(200);
    expect(result.rows.every(row => row.length <= 30)).toBe(true);
    expect(result.truncated).toBe(true);
  });

  test("an invalid hidden tail is still checked after the displayed-row limit", async () => {
    const body = Array.from({ length: 220 }, (_, index) => `${index},valid`).join("\n");
    await expect(foundationFilePreview(csv(`a,b\n${body}\n221,"not closed`))).rejects.toThrow();
  });

  test("a long cell is explicitly shortened while preserving the original file", async () => {
    const original = csv(`a,b\n1,${"값".repeat(5000)}`);
    const before = await original.arrayBuffer();
    const result = await foundationFilePreview(original);
    if (result?.kind !== "table") throw new Error("Expected a bounded cell preview");
    expect(result.rows[0][1].length).toBeLessThanOrEqual(4096);
    expect(result.truncated).toBe(true);
    expect(new Uint8Array(await original.arrayBuffer())).toEqual(new Uint8Array(before));
  });

  test("a CSV larger than the preview budget is refused instead of allocating a full table", async () => {
    await expect(foundationFilePreview(csv(`a\n${"x".repeat(2 * 1024 * 1024)}`))).rejects.toThrow();
  });

  test("photo preview needs no remote URL and unsupported legacy previews remain explicit", async () => {
    expect(await foundationFilePreview(png())).toMatchObject({ kind: "image", mime: "image/png" });
    expect(await foundationFilePreview(ole("old.xls"))).toMatchObject({ kind: "download" });
    expect(await foundationFilePreview(heic())).toMatchObject({ kind: "download" });
  });

  test("an identity change during preview returns no late table content", async () => {
    let current = true;
    let finish!: (bytes: ArrayBuffer) => void;
    const file = csv("a,b\n1,2");
    vi.spyOn(file, "arrayBuffer").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const preview = foundationFilePreview(file, () => current);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    current = false;
    finish(new TextEncoder().encode("a,b\n1,2").buffer);
    expect(await preview).toBeNull();
  });
});
