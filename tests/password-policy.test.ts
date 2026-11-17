import { describe, expect, it } from "vitest";
import { MIN_PASSWORD_LENGTH, validateNewPassword } from "../src/password-policy";

describe("shared password policy", () => {
  it("accepts eight characters and rejects seven", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(8);
    expect(validateNewPassword("seven77", "seven77")).not.toBeNull();
    expect(validateNewPassword("fixture8", "fixture8")).toBeNull();
  });

  it("counts Unicode characters rather than surrogate pairs", () => {
    expect(validateNewPassword("😀".repeat(4), "😀".repeat(4))).not.toBeNull();
    expect(validateNewPassword("😀".repeat(8), "😀".repeat(8))).toBeNull();
  });

  it("preserves significant password whitespace and requires an exact confirmation", () => {
    expect(validateNewPassword("fixture ", "fixture ")).toBeNull();
    expect(validateNewPassword(" fixture", " fixture")).toBeNull();
    expect(validateNewPassword("fixture ", "fixture")).toContain("확인");
    expect(validateNewPassword("fixture8", " fixture8")).toContain("확인");
  });
});
