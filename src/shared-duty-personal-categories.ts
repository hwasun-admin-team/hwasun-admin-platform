import { useEffect, useMemo, useState } from "react";
import { dutyStorageKey, type DutyStorageScope } from "./staff-duty-storage";

export type FavoriteDutyShape = "all" | "bar" | "dot";
type PersonalCategorySelection = {
  selected: readonly string[]; includeOther: boolean;
  favoriteShape?: FavoriteDutyShape; includeBoardTemplates?: boolean;
};
type StoredSelection = PersonalCategorySelection & { version: 1 };
const emptySelection: PersonalCategorySelection = { selected: [], includeOther: false };
const categoryId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(value);

export function dutyPersonalCategoryStorageKey(scope: DutyStorageScope): string {
  return dutyStorageKey(scope) + ":calendar-personal-categories";
}

function readIsolated(key: string) {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(value)) return new Set(value.filter((id): id is string => typeof id === "string"));
  } catch { /* Personal organization still works within this tab. */ }
  return new Set<string>();
}

/** Isolate only the selected history entry. Titles, schedules and shared duty records stay untouched. */
export function useDutyHistoryIsolation(scope: DutyStorageScope) {
  const key = dutyStorageKey(scope) + ":calendar-isolated-history";
  const load = () => ({ key, ids: readIsolated(key), temporary: false });
  const [stored, setStored] = useState(load);
  const current = stored.key === key ? stored : load();
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setStored(load());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key]);
  function update(id: string, isolated: boolean) {
    const ids = current.temporary ? new Set(current.ids) : readIsolated(key);
    if (isolated) ids.add(id);
    else ids.delete(id);
    let temporary = false;
    try { window.localStorage.setItem(key, JSON.stringify([...ids])); }
    catch { temporary = true; }
    setStored({ key, ids, temporary });
  }
  return { ids: current.ids, temporary: current.temporary, update };
}
export type DutyHistoryIsolation = ReturnType<typeof useDutyHistoryIsolation>;

function readSelection(key: string): StoredSelection | null {
  try {
    const text = window.localStorage.getItem(key);
    if (!text || text.length > 6000) return null;
    const value = JSON.parse(text) as Partial<StoredSelection> | null;
    if (value?.version !== 1 || !Array.isArray(value.selected) || typeof value.includeOther !== "boolean") return null;
    return { version: 1, selected: [...new Set(value.selected.filter(categoryId))], includeOther: value.includeOther,
      favoriteShape: value.favoriteShape === "bar" || value.favoriteShape === "dot" ? value.favoriteShape : "all",
      includeBoardTemplates: value.includeBoardTemplates === true };
  } catch {
    return null;
  }
}

/** Store only references to published categories so names can change without changing a personal filter. */
export function useDutyPersonalCategories(storageKey: string, officialCategoryKeys: readonly string[]) {
  const [record, setRecord] = useState(() => ({ key: storageKey, value: readSelection(storageKey) }));
  const value = record.key === storageKey ? record.value : readSelection(storageKey);
  const allowed = useMemo(() => new Set(officialCategoryKeys), [officialCategoryKeys]);
  const selected = useMemo(() => value ? value.selected.filter(key => allowed.has(key)) : emptySelection.selected, [value, allowed]);

  useEffect(() => {
    const refresh = () => setRecord({ key: storageKey, value: readSelection(storageKey) });
    refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [storageKey]);

  const write = (next: StoredSelection | null) => {
    try {
      if (next) window.localStorage.setItem(storageKey, JSON.stringify(next));
      else window.localStorage.removeItem(storageKey);
    } catch {
      return false;
    }
    setRecord({ key: storageKey, value: next });
    return true;
  };

  return {
    selected,
    includeOther: value?.includeOther ?? emptySelection.includeOther,
    favoriteShape: value?.favoriteShape ?? "all",
    includeBoardTemplates: value?.includeBoardTemplates ?? false,
    hasDefault: value !== null,
    save: (next: PersonalCategorySelection) => write({
      version: 1,
      selected: [...new Set(next.selected.filter(key => categoryId(key) && allowed.has(key)))],
      includeOther: next.includeOther,
      favoriteShape: next.favoriteShape,
      includeBoardTemplates: next.includeBoardTemplates,
    }),
    reset: () => write(null),
  };
}
