import { describe, expect, it } from "vitest";
import { isLibraryKdcClassification, isLibraryKdcNumber } from "../src/library-kdc";

describe("Korean Decimal Classification input", () => {
  it.each(["000", "004.16", "813.7", "900", "123.1234567890123456"])("keeps %s as a text code", value => {
    expect(isLibraryKdcNumber(value)).toBe(true);
    expect(isLibraryKdcClassification(value)).toBe(true);
  });

  it.each(["기타1", "기타2"])("accepts %s as a separate review category", value => {
    expect(isLibraryKdcNumber(value)).toBe(false);
    expect(isLibraryKdcClassification(value)).toBe(true);
  });

  it.each([4, "", "4", "012.", "004.1.6", " 004", "004\n", "기타3", "100.12345678901234567"])("rejects the noncanonical value %s", value => {
    expect(isLibraryKdcClassification(value)).toBe(false);
  });
});
