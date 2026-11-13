import { expect, it } from "vitest";
import { catalog } from "../../src/administration-catalog";
import { administrationNavigation, administrationTabs, type AdministrationContext } from "../../src/administration-shell";

const context: AdministrationContext = { role: "director", staffFocus: "finance", verified: false, developmentAccess: false };
it("keeps each HR page in its staff or instructor section", () => {
  const sections = [["HR-01", "HR-04", "HR-05"], ["HR-02", "HR-03"]];
  for (const ids of sections) for (const id of ids) {
    const page = catalog.find(screen => screen.id === id)!.page;
    const tabs = administrationTabs(page, context);
    const expected = catalog.filter(screen => ids.includes(screen.id));
    expect(tabs.match(/<button /g)).toHaveLength(expected.length);
    for (const screen of expected) expect(tabs).toContain(`data-go="${screen.page}"`);
    const nav = administrationNavigation(page, context);
    const submenu = nav.split('aria-label="인사·강사 하위 메뉴">')[1].split('</div>')[0];
    expect(submenu.match(/<button /g)).toHaveLength(2);
    expect(submenu).toContain(`aria-current="page">${ids.includes("HR-01") ? "직원" : "강사"}</button>`);
  }
});
