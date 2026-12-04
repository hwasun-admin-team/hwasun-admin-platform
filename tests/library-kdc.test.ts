import { describe, expect, it } from "vitest";
import { isLibraryKdcClassification, isLibraryKdcNumber, libraryKdcLabel } from "../src/library-kdc";

describe("Korean Decimal Classification input", () => {
  it.each(["000", "004", "813", "900", "999"])("keeps %s as a text code", value => {
    expect(isLibraryKdcNumber(value)).toBe(true);
    expect(isLibraryKdcClassification(value)).toBe(true);
    expect(libraryKdcLabel(value)).toBe(value);
  });

  it.each([["기타1", "기타(주제 분명)"], ["기타2", "기타2(주제 모호)"]])("labels the fallback %s", (value, label) => {
    expect(isLibraryKdcNumber(value)).toBe(false);
    expect(isLibraryKdcClassification(value)).toBe(true);
    expect(libraryKdcLabel(value)).toBe(label);
  });

  it.each([4, 430, "", "4", "012.", "004.16", "813.7", " 004", "004\n", "0045", "４３０", "기타3"])("rejects the noncanonical value %s", value => {
    expect(isLibraryKdcClassification(value)).toBe(false);
  });
});
