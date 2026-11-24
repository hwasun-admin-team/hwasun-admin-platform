import { opsUUID } from "./operations-model";
import type { InventoryScope } from "./smart-inventory-types";

export type DispatchRecovery = {
  requestId: string;
  status: "pending" | "missing" | "found" | "unavailable";
  movementId?: string;
};

// The key has a one-way scope fingerprint and a random request number. It never contains a scan or a person.
export async function dispatchStoragePrefix(scope: InventoryScope): Promise<string | null> {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const bytes = new TextEncoder().encode("inventory-dispatch-v1/" + scope.userId + "/" + scope.projectId);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const fingerprint = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
    return "hwasun.dispatch.v1." + fingerprint + ".";
  } catch { return null; }
}
export function rememberDispatch(prefix: string | null, requestId: string) {
  if (!prefix) return false;
  try { window.localStorage.setItem(prefix + requestId, "1"); return true; }
  catch { return false; }
}
export function forgetDispatch(prefix: string | null, requestId: string) {
  if (!prefix) return;
  try { window.localStorage.removeItem(prefix + requestId); } catch { /* A later query is read-only. */ }
}
export function firstOutstandingDispatch(prefix: string | null, activeId?: string): string | null {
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
