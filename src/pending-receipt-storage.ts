import { opsUUID } from "./operations-model";
import type { OpsScope } from "./operations-types";

const receiptPrefixes = {
  dispatch: "hwasun.dispatch.v1.",
  circulation: "hwasun.library-circulation.v1.",
} as const;

// The key has a one-way scope fingerprint and a random request number. It never contains a scan or a person.
export async function receiptStoragePrefix(kind: keyof typeof receiptPrefixes, scope: OpsScope): Promise<string | null> {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    // Both original formats used this salt. Keep pending requests readable after upgrades.
    const bytes = new TextEncoder().encode("inventory-dispatch-v1/" + scope.userId + "/" + scope.projectId);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fingerprint = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
    return receiptPrefixes[kind] + fingerprint + ".";
  } catch { return null; }
}
export function rememberPendingReceipt(prefix: string | null, requestId: string) {
  if (!prefix) return false;
  try { window.localStorage.setItem(prefix + requestId, "1"); return true; }
  catch { return false; }
}
export function forgetPendingReceipt(prefix: string | null, requestId: string) {
  if (!prefix) return;
  try { window.localStorage.removeItem(prefix + requestId); } catch { /* A later query is read-only. */ }
}
export function firstPendingReceipt(prefix: string | null, activeId?: string): string | null {
  if (!prefix) return null;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (id !== activeId && opsUUID(id)) return id;
    }
  } catch { /* Storage can be disabled by the browser. */ }
  return null;
}
