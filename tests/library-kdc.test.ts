import { expect, it } from "vitest";
import { isLibraryKdcClassification, libraryKdcLabel, normalizeLibraryKdc } from "../src/library-kdc";

it("keeps temporary subjects distinct from the numeric KDC and named groups", () => {
  for (const [value, label] of [
    ["004", "004 · 컴퓨터과학"], ["group:8", "임시 · 문학"],
    ["other:004", "임시 · 기타 · 004"], ["other:문학", "임시 · 기타 · 문학"],
  ]) {
    expect(normalizeLibraryKdc(value)).toBe(value);
    expect(isLibraryKdcClassification(value)).toBe(true);
    expect(libraryKdcLabel(value)).toBe(label);
  }
});

it("trims only the ends of a custom name and counts Unicode code points", () => {
  const name = "화순  자료" + "📚".repeat(34);
  const draft = `other:\u3000 ${name}\u00a0`;
  expect(isLibraryKdcClassification(draft)).toBe(false);
  expect(libraryKdcLabel(draft)).toBeNull();
  const normalized = normalizeLibraryKdc(draft);
  expect(normalized).toBe(`other:${name}`);
  expect(isLibraryKdcClassification(normalized)).toBe(true);
  expect(libraryKdcLabel(normalized)).toBe(`임시 · 기타 · ${name}`);
  expect(isLibraryKdcClassification(normalized + "가")).toBe(false);
});

it("does not turn blank or malformed drafts into valid classifications", () => {
  for (const value of [
    "other:", "other:  　", "other:가\n나", "other:\r가", "other:가\t", "other:가\u0000나", "other:가\u0085",
    "other:가\u2028나", "other:가\u2029나", "other:가\ud800", "other:" + "가".repeat(41),
    "other", " 004", "004\n", "0044", "group:10", "group: 2", "group:1\n",
  ]) {
    expect(isLibraryKdcClassification(value)).toBe(false);
    expect(isLibraryKdcClassification(normalizeLibraryKdc(value))).toBe(false);
    expect(libraryKdcLabel(value)).toBeNull();
  }
  expect(normalizeLibraryKdc("other:  ")).toBe("other:");
  expect(isLibraryKdcClassification(null)).toBe(false);
  expect(isLibraryKdcClassification(123)).toBe(false);
});
