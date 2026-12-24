import { describe, expect, it } from "vitest";
import { formatSignupPhone } from "../src/signup-phone";
import { signupProfileMetadata, validateSignupProfile } from "../src/signup-profile";

describe("signup phone presentation", () => {
  it.each([
    ["01000000001", "010-0000-0001"],
    ["(02) 000.0001", "02-000-0001"],
    ["0200000001", "02-0000-0001"],
    ["0610000001", "061-000-0001"],
    ["061-0000-0001", "061-0000-0001"],
    ["+82 10 0000 0001", "010-0000-0001"],
    ["+82 (0)10-0000-0001", "010-0000-0001"],
    ["+82 2 0000 0001", "02-0000-0001"],
    ["+82 61-000-0001", "061-000-0001"],
  ])("groups %s without adding separators to stored metadata", (raw, display) => {
    expect(formatSignupPhone(raw)).toBe(display);
    expect(formatSignupPhone(display)).toBe(display);
    const profile = { name: "합성 신청인", phone: display, kind: "staff" as const };
    const canonical = display.replaceAll("-", "");
    expect(validateSignupProfile({ ...profile, phone: raw })).toEqual({ ok: true, profile: { ...profile, phone: canonical } });
    expect(signupProfileMetadata(profile).onboarding_profile.phone).toBe(canonical);
  });

  it.each([["0", "0"], ["02", "02"], ["020", "02-0"], ["010", "010"], ["0100000", "010-0000"],
    ["01000001", "010-0000-1"], ["0610000", "061-000-0"]])("groups incomplete numbers as the user types %s", (raw, display) => {
    expect(formatSignupPhone(raw)).toBe(display);
  });

  it.each(["010000000001", "010A00000001", "010****0001", "+1 000 000 0000", "+82", "01000000001 ext 9"])(
    "never strips invalid content into a valid number: %s", raw => {
      const phone = formatSignupPhone(raw);
      expect(phone).toBe(raw);
      expect(validateSignupProfile({ name: "합성 신청인", kind: "staff", phone })).toMatchObject({ ok: false, field: "phone" });
    });
});
