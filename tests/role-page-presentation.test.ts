import { expect, test } from "vitest";
import { catalog, navigationGroups } from "../src/administration-catalog";
import { pageMenuLabels, pageMenuSearchTerms, pageMenuSections } from "../src/role-page-groups";

test("renders each editable permission in sidebar order alongside a separate work allocation status", () => {
  const html = pageMenuSections(screen => `<i data-view="${screen.view}" data-editable="${screen.accessPolicy !== "application"}"></i>`);
  expect([...html.matchAll(/data-rp-section="([^"]+)"/g)].map(match => match[1])).toEqual(navigationGroups.map(group => group.key));
  const editable = [...html.matchAll(/data-view="([^"]+)" data-editable="true"/g)].map(match => match[1]);
  const viewById = new Map(catalog.map(screen => [screen.id, screen.view]));
  expect(editable).toEqual(navigationGroups.flatMap(group => group.screenIds.flatMap(id => viewById.get(id) ?? [])));
  expect(editable).toHaveLength(new Set(editable).size);
  expect(html).toContain('data-view="common-staff-duties" data-editable="false"');
  expect(html).not.toContain('data-view="operations-library"');
});

test("search labels include sidebar captions, former page titles and companion pages", () => {
  const labels = new Map<string, ReturnType<typeof pageMenuLabels>>();
  pageMenuSections((screen, menu, companions) => {
    labels.set(screen.view, pageMenuLabels(screen, menu, companions));
    return "";
  });
  const inventory = labels.get("operations-inventory")!;
  expect(inventory).toMatchObject({ title: "물품관리", combinedTitle: "물품관리 · 도서관리" });
  expect(pageMenuSearchTerms(" 공통 업무  도서관리 ").every(term => inventory.searchText.includes(term))).toBe(true);
  expect(inventory.searchText).toContain("구매·물품");
  const calendar = labels.get("education-calendar")!;
  expect(calendar.title).toBe("시간표");
});
