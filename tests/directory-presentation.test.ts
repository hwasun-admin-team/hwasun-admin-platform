import { expect, it } from "vitest";
import { ageOnDate, directoryAgeLabel, seoulToday, sortDirectoryRows, type DirectorySortable } from "../src/directory-presentation";

it("uses Seoul's civil date instead of the execution host timezone", () => {
  expect(seoulToday(new Date("2026-11-12T14:59:59Z"))).toBe("2026-11-12");
  expect(seoulToday(new Date("2026-11-12T15:00:00Z"))).toBe("2026-11-13");
});
it("shows completed years before/on the birthday, including a real leap-day birthday", () => {
  expect(ageOnDate("2000-11-13", "2026-11-12")).toBe(25);
  expect(ageOnDate("2000-11-13", "2026-11-13")).toBe(26);
  expect(ageOnDate("2000-02-29", "2024-02-28")).toBe(23);
  expect(ageOnDate("2000-02-29", "2024-02-29")).toBe(24);
  expect(ageOnDate("2000-02-29", "2026-02-28")).toBe(25);
  expect(ageOnDate("2000-02-29", "2026-03-01")).toBe(26);
});
it("does not invent ages for absent, impossible or future birthdays", () => {
  for (const birthday of [null, undefined, "", "2001-02-29", "2026-11-14", "26-01-01"]) expect(ageOnDate(birthday, "2026-11-13")).toBeNull();
  expect(directoryAgeLabel("", "2026-11-13")).toBe("생년월일 미입력");
  expect(directoryAgeLabel("2026-11-14", "2026-11-13")).toBe("생년월일 확인 필요");
});
const rows: DirectorySortable[] = [
  { id: "c", data: { name: "다", birthDate: "", status: "active" }, updatedAt: "", source: null },
  { id: "b", data: { name: "나", birthDate: "2000-01-01", status: "inactive" }, updatedAt: "2026-11-12T01:00:00Z", source: { importedAt: "2026-11-11T00:00:00Z" } },
  { id: "a", data: { name: "가", birthDate: "2010-01-01", status: "active" }, updatedAt: "2026-11-11T01:00:00Z", source: { importedAt: "2026-11-12T00:00:00Z" } },
];
it("sorts known ages in both directions, always keeping missing ages last, without mutating its input", () => {
  expect(sortDirectoryRows(rows, "age-young", "2026-11-13").map(r => r.id)).toEqual(["a", "b", "c"]);
  expect(sortDirectoryRows(rows, "age-old", "2026-11-13").map(r => r.id)).toEqual(["b", "a", "c"]);
  expect(rows.map(r => r.id)).toEqual(["c", "b", "a"]);
});
it("sorts Korean names, status, modified and actual imported dates with missing dates last", () => {
  expect(sortDirectoryRows(rows, "name-asc").map(r => r.id)).toEqual(["a", "b", "c"]);
  expect(sortDirectoryRows(rows, "name-desc").map(r => r.id)).toEqual(["c", "b", "a"]);
  expect(sortDirectoryRows(rows, "status").map(r => r.id)).toEqual(["a", "c", "b"]);
  expect(sortDirectoryRows(rows, "updated-new").map(r => r.id)).toEqual(["b", "a", "c"]);
  expect(sortDirectoryRows(rows, "updated-old").map(r => r.id)).toEqual(["a", "b", "c"]);
  expect(sortDirectoryRows(rows, "imported-new").map(r => r.id)).toEqual(["a", "b", "c"]);
  expect(sortDirectoryRows(rows, "imported-old").map(r => r.id)).toEqual(["b", "a", "c"]);
});
it("keeps equal display values deterministic by ID", () => {
  const equal = [{ id: "2", data: { name: "동일", birthDate: null } }, { id: "1", data: { name: "동일", birthDate: null } }];
  expect(sortDirectoryRows(equal, "age-old").map(r => r.id)).toEqual(["1", "2"]);
});
it("does not normalize an impossible modified date into an apparently known date", () => {
  const values = [{ id: "invalid", data: { name: "가" }, updatedAt: "2026-02-30T00:00:00Z" }, { id: "known", data: { name: "나" }, updatedAt: "2026-03-01T00:00:00Z" }];
  expect(sortDirectoryRows(values, "updated-new").map(r => r.id)).toEqual(["known", "invalid"]);
  expect(sortDirectoryRows(values, "updated-old").map(r => r.id)).toEqual(["known", "invalid"]);
});
