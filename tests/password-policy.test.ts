import { describe, expect, it } from "vitest";
import { MIN_PASSWORD_LENGTH, validateNewPassword } from "../src/password-policy";

describe("shared password policy", () => {
  it("requires at least six characters for new passwords", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(6);
    expect(validateNewPassword("test", "test")).toContain("6자");
    expect(validateNewPassword("short", "short")).toContain("6자");
    expect(validateNewPassword("six!6?", "six!6?")).toBeNull();
    expect(validateNewPassword("seven77", "seven77")).toBeNull();
    expect(validateNewPassword("fixture8", "fixture8")).toBeNull();
  });

  it("counts Unicode characters rather than surrogate pairs", () => {
    expect(validateNewPassword("😀".repeat(5), "😀".repeat(5))).not.toBeNull();
    expect(validateNewPassword("😀".repeat(6), "😀".repeat(6))).toBeNull();
  });

  it("preserves significant password whitespace and requires an exact confirmation", () => {
    expect(validateNewPassword("space ", "space ")).toBeNull();
    expect(validateNewPassword(" space", " space")).toBeNull();
    expect(validateNewPassword("fixture ", "fixture")).toContain("확인");
    expect(validateNewPassword("fixture8", " fixture8")).toContain("확인");
  });
});
