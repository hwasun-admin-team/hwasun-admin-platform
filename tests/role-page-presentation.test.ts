import { expect, test } from "vitest";
import { catalog, isCommonWorkGroup } from "../src/administration-catalog";
import { permissionPageSections } from "../src/role-page-groups";

test("renders each catalog page exactly once with basic and common overlap in the first section", () => {
  const defaults = ["education-programs", "operations-inventory", "operations-meetings"];
  const policy = { defaultPages: defaults.slice(0, 2), allowedPages: ["operations-meetings"] };
  const html = permissionPageSections(policy, (screen, overlap) => `<i data-view="${screen.view}" data-overlap="${overlap}"></i>`);
  const sections = [...html.matchAll(/data-rp-section="(\w+)"[^>]*>([\s\S]*?)<\/section>/g)];
  expect(sections.map(s => s[1])).toEqual(["basic", "common", "other"]);
  const views = sections.map(s => [...s[2].matchAll(/data-view="([^"]+)"/g)].map(item => item[1]));
  expect(views[0].sort()).toEqual(defaults);
  expect(sections[0][2]).toContain('data-view="operations-inventory" data-overlap="true"');
  expect(sections[0][2]).toContain('data-view="operations-meetings" data-overlap="true"');
  expect(views[1].sort()).toEqual(catalog.filter(screen => !defaults.includes(screen.view) && isCommonWorkGroup(screen.menu)).map(screen => screen.view).sort());
  expect(views.flat().sort()).toEqual(catalog.map(screen => screen.view).sort());
});

test("renders a filtered personal list with counts in the same catalog sections", () => {
  const html = permissionPageSections({ defaultPages: ["education-programs"], allowedPages: null }, (screen) => screen.view === "documents-library" ? "<i>자료</i>" : "");
  expect([...html.matchAll(/data-rp-section-count>(\d+)개/g)].map(s => Number(s[1]))).toEqual([0, 1, 0]);
  expect(html.match(/<i>자료<\/i>/g)).toHaveLength(1);
});
