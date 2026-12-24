import type { InventorySnapshot } from "./smart-inventory-types";

export const stockLocations = [
  "스피드렉 1", "스피드렉 2", "스피드렉 3", "강의실1", "강의실2", "강의실3", "사무실", "창고", "기타",
];
export const stockPurposes = ["교육생용", "직원용", "강사용", "기타"];

// Presets do not create shared catalog entries until a user chooses and saves one.
export function purposeChoices(groups: NonNullable<InventorySnapshot["purposeGroups"]>): [string, string][] {
  const ids = new Map(groups.map(group => [group.name, group.id]));
  return [...new Set([...stockPurposes, ...ids.keys()])].map(name => [ids.get(name) ?? "preset:" + name, name]);
}

export function locationChoices(existing: string[]) {
  return [...new Set([...stockLocations, ...existing.filter(Boolean)])];
}
