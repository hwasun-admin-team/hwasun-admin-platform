import { structureLimits, type SharedDuty } from "./shared-staff-duty-api";
import { workflowSectionKey } from "./staff-workflow-model";

// Use the accessible history before date, shape, category and search filters.
// A private record belonging to another employee must never affect this index.
const titleKey = (value: string) => workflowSectionKey(value).replace(/\s+/gu, " ");

export function favoriteTitleIndex(tasks: readonly SharedDuty[]) {
  const keys = new Set<string>();
  for (const task of tasks) {
    keys.add(titleKey(task.title));
    for (const check of task.structure?.checklist ?? []) keys.add(titleKey(check.title));
  }
  return keys;
}

// Only treat our trailing " (n)" convention as a copy number. Preserve fiscal
// years, monthly labels and numbers embedded in the user's actual title.
export function copyNumber(title: string) {
  const match = / \(([1-9]\d{0,8})\)$/.exec(title);
  if (!match || !match.index || /^(19|20|21)\d\d$/.test(match[1])) return;
  return { base: title.slice(0, match.index), number: Number(match[1]) };
}

export function favoriteCopyTitle(keys: ReadonlySet<string>, source: string, input = source) {
  const name = input.trim();
  const original = titleKey(source);
  const taken = (value: string) => {
    const key = titleKey(value);
    return key === original || keys.has(key);
  };
  if (!name || !taken(name)) return name;
  const parsed = copyNumber(name);
  const base = parsed?.base ?? name;
  for (let n = (parsed?.number ?? 0) + 1; ; n++) {
    const suffix = " (" + n + ")";
    // The limit is measured in UTF-16 units. Never keep half of an emoji.
    const short = base.slice(0, structureLimits.title - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
    const candidate = short + suffix;
    if (!taken(candidate)) return candidate;
  }
}
