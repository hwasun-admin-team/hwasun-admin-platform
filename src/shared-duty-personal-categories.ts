import { useEffect, useMemo, useState } from "react";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import { dutyStorageKey, type DutyStorageScope } from "./staff-duty-storage";

// Keep the existing storage field so switching the list does not reset saved categories.
export type FavoriteDutyShape = "mine" | "shared";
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

function readDutyIds(key: string) {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(value)) return new Set(value.filter((id): id is string => typeof id === "string"));
  } catch { /* Personal organization still works within this tab. */ }
  return new Set<string>();
}

/** Browser preferences store references only, scoped to the signed-in person and institution. */
export function useDutyIdSet(scope: DutyStorageScope, suffix: string) {
  const key = dutyStorageKey(scope) + ":" + suffix;
  const load = () => ({ key, ids: readDutyIds(key), temporary: false });
  const [stored, setStored] = useState(load);
  const current = stored.key === key ? stored : load();
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setStored(load());
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key]);
  function update(id: string, included: boolean) {
    const ids = current.temporary ? new Set(current.ids) : readDutyIds(key);
    if (included) ids.add(id);
    else ids.delete(id);
    let temporary = false;
    try { window.localStorage.setItem(key, JSON.stringify([...ids])); }
    catch { temporary = true; }
    setStored({ key, ids, temporary });
  }
  return { ids: current.ids, temporary: current.temporary, update };
}

/** Resolve references against today's authorized sources before filtering or grouping favorites. */
export function railTrashEntries(groups: readonly CalendarQuickCategory[], ids: ReadonlySet<string>) {
  if (!ids.size) return [];
  const available = new Map<string, CalendarQuickTask>();
  for (const group of groups) for (const task of group.tasks) {
    if (ids.has(task.id) && (task.personal || task.favoriteSource === "shared" || task.kind === "template" && task.assigned)) {
      available.set(task.id, task);
    }
  }
  return [...ids].reverse().flatMap(id => available.get(id) ?? []);
}

export function useDutyRailTrash(scope: DutyStorageScope, rail: "favorites" | "recurring", sources: readonly CalendarQuickCategory[]) {
  // Keep the old isolation key so earlier hidden tasks are immediately restorable.
  const stored = useDutyIdSet(scope, rail === "favorites" ? "calendar-isolated-history" : "calendar-isolated-repeats");
  const entries = useMemo(() => railTrashEntries(sources, stored.ids), [sources, stored.ids]);
  return { ...stored, entries };
}

/** A favorite's source is still in the calendar. Keep its existing hidden ID
 * and suppress just the restore entry so it cannot be suggested again on reload. */
export function useFavoriteRailTrash(scope: DutyStorageScope, sources: readonly CalendarQuickCategory[]) {
  const bin = useDutyRailTrash(scope, "favorites", sources);
  const dismissed = useDutyIdSet(scope, "calendar-dismissed-favorites");
  const entries = useMemo(() => bin.entries.filter(task => !dismissed.ids.has(task.id)), [bin.entries, dismissed.ids]);
  const ids = useMemo(() => new Set([...bin.ids, ...dismissed.ids]), [bin.ids, dismissed.ids]);
  return { ...bin, ids, entries, dismissed, temporary: bin.temporary || dismissed.temporary };
}

export type DutyRailTrash = ReturnType<typeof useDutyRailTrash> & {
  dismissed?: ReturnType<typeof useDutyIdSet>;
  deleteAction?: (task: CalendarQuickTask) => ((opener: HTMLButtonElement) => void) | undefined;
};

function readSelection(key: string): StoredSelection | null {
  try {
    const text = window.localStorage.getItem(key);
    if (!text || text.length > 6000) return null;
    const value = JSON.parse(text) as Partial<StoredSelection> | null;
    if (value?.version !== 1 || !Array.isArray(value.selected) || typeof value.includeOther !== "boolean") return null;
    return { version: 1, selected: [...new Set(value.selected.filter(categoryId))], includeOther: value.includeOther,
      favoriteShape: value.favoriteShape === "shared" ? "shared" : "mine",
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
    favoriteShape: value?.favoriteShape ?? "mine",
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
