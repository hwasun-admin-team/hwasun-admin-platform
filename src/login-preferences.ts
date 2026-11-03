// Only the explicitly opted-in email is persisted. Never accept a password here.
export const rememberedEmailKey = "hwasun-admin.remembered-email.v1";
type EmailStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export function readRememberedEmail(storage: EmailStorage): string {
  try {
    const value = storage.getItem(rememberedEmailKey) ?? "";
    return value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value) ? value : "";
  } catch {
    return "";
  }
}
export function saveRememberedEmail(
  storage: EmailStorage,
  email: string,
  remember: boolean,
): boolean {
  try {
    const value = email.trim();
    if (remember && value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value))
      storage.setItem(rememberedEmailKey, value);
    else storage.removeItem(rememberedEmailKey);
    return true;
  } catch {
    return false;
  }
}
