import { useCallback, useSyncExternalStore } from "react";

export const cooperationFilters = {
  all: "전체",
  attention: "처리 필요",
  open: "진행 중",
  done: "완료",
} as const;
type Filter = keyof typeof cooperationFilters;
const isFilter = (value: string | undefined | null): value is Filter =>
  !!value && Object.hasOwn(cooperationFilters, value);

const changeEvent = "calendar-cooperation-preference";
// Keep quick navigation and unavailable storage local to this window. Never
// store a request, person name or message in these preference keys.
const overrides = new Map<string, { value: string; failed: boolean }>();

function usePreference(key?: string, legacyKey?: string) {
  const subscribe = useCallback((changed: () => void) => {
    if (!key) return () => {};
    const local = (event: Event) => {
      if ((event as CustomEvent).detail === key) changed();
    };
    const remote = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        overrides.delete(key);
        changed();
      }
    };
    window.addEventListener(changeEvent, local);
    window.addEventListener("storage", remote);
    return () => {
      window.removeEventListener(changeEvent, local);
      window.removeEventListener("storage", remote);
    };
  }, [key]);
  const value = useSyncExternalStore(subscribe, () => {
    if (!key) return;
    const override = overrides.get(key);
    if (override) return override.value;
    try {
      return localStorage.getItem(key) ??
        (legacyKey ? sessionStorage.getItem(legacyKey)?.split("/")[1] : undefined);
    } catch { return; }
  }, () => undefined);
  const save = useCallback((next: string, temporary = false) => {
    if (!key) return;
    if (temporary) overrides.set(key, { value: next, failed: false });
    else try {
      localStorage.setItem(key, next);
      overrides.delete(key);
    } catch { overrides.set(key, { value: next, failed: true }); }
    window.dispatchEvent(new CustomEvent(changeEvent, { detail: key }));
  }, [key]);
  const clearTemporary = useCallback(() => {
    if (key && overrides.get(key)?.failed === false) {
      overrides.delete(key);
      window.dispatchEvent(new CustomEvent(changeEvent, { detail: key }));
    }
  }, [key]);
  return { value, save, clearTemporary, failed: !!key && !!overrides.get(key)?.failed };
}

export function useCooperationPreferences(projectId?: string, actorId?: string) {
  const scope = projectId && actorId ? projectId + ":" + actorId : undefined;
  const { value, save: saveFilter, clearTemporary, failed } = usePreference(
    scope && "hwasun:cooperation-filter:" + scope, scope && "hwasun:cooperation-view:" + scope,
  );
  const bubble = usePreference(scope && "hwasun:cooperation-preview:" + scope);
  const setFilter = useCallback((next: string, temporary = false) => {
    if (isFilter(next)) saveFilter(next, temporary);
  }, [saveFilter]);
  return {
    filter: isFilter(value) ? value : "attention" as const,
    clearTemporary,
    setFilter,
    preview: bubble.value !== "off",
    setPreview: (on: boolean) => bubble.save(on ? "on" : "off"),
    failed: failed || bubble.failed,
  };
}
