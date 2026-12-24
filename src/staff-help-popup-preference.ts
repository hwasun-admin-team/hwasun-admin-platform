import type { SharedDutyScope } from "./shared-staff-duty-api";

export type HelpPopupScope = Pick<SharedDutyScope, "userId" | "projectId">;
type PreferenceKey = string;
const eventName = "stage-help-popup-preference";
const memory = new Map<PreferenceKey, boolean>();

function storageKey(scope: HelpPopupScope): PreferenceKey {
  return "hwasun.stage-help.popups:" + scope.projectId + ":" + scope.userId;
}

export function helpPopupsMuted(scope: HelpPopupScope) {
  const key = storageKey(scope);
  const fallback = memory.get(key);
  if (fallback !== undefined) return fallback;
  try { return localStorage.getItem(key) === "off"; }
  catch { return false; }
}

export function helpPopupPreferenceIsTemporary(scope: HelpPopupScope) {
  return memory.has(storageKey(scope));
}

export function setHelpPopupsMuted(scope: HelpPopupScope, muted: boolean) {
  const key = storageKey(scope);
  try {
    if (muted) localStorage.setItem(key, "off");
    else localStorage.removeItem(key);
    memory.delete(key);
  } catch { memory.set(key, muted); }
  window.dispatchEvent(new CustomEvent(eventName, { detail: key }));
}

export function watchHelpPopupPreference(scope: HelpPopupScope, changed: () => void) {
  const key = storageKey(scope);
  const local = (event: Event) => { if ((event as CustomEvent).detail === key) changed(); };
  const remote = (event: StorageEvent) => { if (event.key === key || event.key === null) changed(); };
  window.addEventListener(eventName, local);
  window.addEventListener("storage", remote);
  return () => {
    window.removeEventListener(eventName, local);
    window.removeEventListener("storage", remote);
  };
}

export const helpPopupPreferenceLabel = (muted: boolean) => muted ? "팝업 알림 켜기" : "팝업 알림 끄기";
