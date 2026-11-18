import { describe, expect, it } from "vitest";
import { readSignupProfileMetadata, signupKinds, signupProfileMetadata, validateSignupProfile, type SignupProfile } from "../src/signup-profile";

const profile: SignupProfile = { name: "검증용 신청인", phone: "01000000000", kind: "staff" };

describe("signup contact profile", () => {
  it.each(signupKinds)("round-trips a single self-declared %s category", kind => {
    const result = validateSignupProfile({ name: "  검증용 신청인  ", phone: "010-0000-0000", kind });
    expect(result).toEqual({ ok: true, profile: { ...profile, kind } });
    if (result.ok) expect(readSignupProfileMetadata(signupProfileMetadata(result.profile))).toEqual(result.profile);
  });

  it.each(["010 0000 0000", "(010) 0000-0000", "010.0000.0000", "+82 10-0000-0000"])("normalizes a full formatted telephone number: %s", phone => {
    expect(validateSignupProfile({ ...profile, phone })).toEqual({ ok: true, profile });
  });

  it("trims names, preserves internal spaces and accepts the existing 120-character limit", () => {
    expect(validateSignupProfile({ ...profile, name: "  검증용  이름  " })).toEqual({ ok: true, profile: { ...profile, name: "검증용  이름" } });
    expect(validateSignupProfile({ ...profile, name: "가".repeat(120) }).ok).toBe(true);
    expect(validateSignupProfile({ ...profile, name: "가".repeat(121) })).toMatchObject({ ok: false, field: "name" });
  });

  it.each(["", "   ", "검증\n이름", "검증\u0000이름"])("requires a bounded name without control characters", name => {
    expect(validateSignupProfile({ ...profile, name })).toMatchObject({ ok: false, field: "name" });
  });

  it.each(["", "0000", "010-****-0000", "name@example.invalid", "01000000000 ext 1", "010\n00000000", "+1 000 000 0000", "010000000000"])("rejects incomplete, masked or unsupported telephone input: %s", phone => {
    expect(validateSignupProfile({ ...profile, phone })).toMatchObject({ ok: false, field: "phone" });
  });

  it.each(["", "admin", "operator", "Staff", ["staff", "instructor"], null])("requires exactly one supported category", kind => {
    expect(validateSignupProfile({ ...profile, kind })).toMatchObject({ ok: false, field: "kind" });
  });

  it("serializes only declared contact fields, even if the caller supplies privileges", () => {
    const untrusted = { ...profile, role: "operator", approved: true, permissions: { read: true }, institutionId: "synthetic" };
    expect(signupProfileMetadata(untrusted)).toEqual({ onboarding_profile: { schemaVersion: 1, ...profile, institutionCode: "hwasun" } });
    expect(readSignupProfileMetadata({ role: "operator", onboarding_profile: { ...untrusted, schemaVersion: 1 } })).toEqual(profile);
  });

  it.each([null, [], {}, { onboarding_profile: { ...profile } }, { onboarding_profile: { ...profile, schemaVersion: 2 } }, { onboarding_profile: { ...profile, schemaVersion: 1, phone: "0000" } }])("does not adopt missing, unknown or invalid metadata", metadata => {
    expect(readSignupProfileMetadata(metadata)).toBeNull();
  });

  it("does not execute accessor fields in untrusted metadata", () => {
    const metadata = Object.defineProperty({}, "onboarding_profile", { get: () => { throw new Error("untrusted accessor executed"); }, enumerable: true });
    expect(readSignupProfileMetadata(metadata)).toBeNull();
    expect(readSignupProfileMetadata(new Proxy({}, { getPrototypeOf: () => { throw new Error("opaque object"); } }))).toBeNull();
  });

  it("does not serialize invalid caller data", () => {
    expect(() => signupProfileMetadata({ ...profile, name: "" })).toThrow("이름");
  });
});
