/** A self-declared signup category; it is never an authorized account role. */
export const signupKinds = ["instructor", "staff", "volunteer"] as const;
export type SignupKind = typeof signupKinds[number];
export type SignupProfile = { name: string; phone: string; kind: SignupKind };
export type SignupProfileValidation =
  | { ok: true; profile: SignupProfile }
  | { ok: false; field: keyof SignupProfile; message: string };
export const signupInstitution = { code: "hwasun", name: "화순장애인평생교육원" } as const;
export type SignupProfileMetadata = {
  onboarding_profile: SignupProfile & { schemaVersion: 1; institutionCode: typeof signupInstitution.code };
};

function record(value: unknown): Record<string, unknown> | null {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) return null;
    const copy: Record<string, unknown> = Object.create(null);
    for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
      if (!Object.hasOwn(descriptor, "value")) return null;
      copy[key] = descriptor.value;
    }
    return copy;
  } catch {
    return null;
  }
}

/** Keep unsupported characters intact so invalid input still fails validation. */
export function normalizeSignupPhone(value: string): string {
  const digits = value.replace(/[ .()-]/g, "");
  return /^\+82\d+$/.test(digits) ? digits.replace(/^\+820?/, "0") : digits;
}

/** Validate contact details only; password policy is shared separately. */
export function validateSignupProfile(input: unknown): SignupProfileValidation {
  const value = record(input);
  const name = typeof value?.name === "string" ? value.name.trim() : "";
  if (!name || name.length > 120 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) {
    return { ok: false, field: "name", message: "이름을 1~120자로 입력해 주세요." };
  }
  const rawPhone = typeof value?.phone === "string" ? value.phone.trim() : "";
  const phone = normalizeSignupPhone(rawPhone);
  if (!rawPhone || rawPhone.length > 80 || !/^[0-9+ .()-]+$/.test(rawPhone) || !/^0\d{8,10}$/.test(phone)) {
    return { ok: false, field: "phone", message: "전화번호 전체를 입력해 주세요. 공백·하이픈·+82 표기를 사용할 수 있습니다." };
  }
  if (!signupKinds.some(kind => kind === value?.kind)) {
    return { ok: false, field: "kind", message: "외부강사·직원·자원봉사자 중 하나를 선택해 주세요." };
  }
  return { ok: true, profile: { name, phone, kind: value!.kind as SignupKind } };
}

/** The institution code is an application destination; the server resolves it and decides access. */
export function signupProfileMetadata(profile: SignupProfile): SignupProfileMetadata {
  const result = validateSignupProfile(profile);
  if (!result.ok) throw new Error(result.message);
  return { onboarding_profile: { schemaVersion: 1, name: result.profile.name, phone: result.profile.phone, kind: result.profile.kind, institutionCode: signupInstitution.code } };
}

/** Only suitable for an editable contact preview; this is not proof of access. */
export function readSignupProfileMetadata(metadata: unknown): SignupProfile | null {
  const value = record(record(metadata)?.onboarding_profile);
  if (value?.schemaVersion !== 1) return null;
  const result = validateSignupProfile(value);
  return result.ok ? result.profile : null;
}
