import { describe, expect, it } from "vitest";
import { findScreen } from "../../src/administration-catalog";
import { fullAccessPermissions } from "../../src/account-routing";
import { administrationNavigation, administrationTabs, type AdministrationContext } from "../../src/administration-shell";

const context: AdministrationContext = { role: "director", staffFocus: "finance", verified: true, developmentAccess: false };
const pages = (html: string) => Array.from(html.matchAll(/data-go="([^"]+)"/g), match => match[1]);

describe("staff and instructor navigation", () => {
  it("keeps the active page and submenu in its current staff or instructor group", () => {
    const sections = [
      { label: "직원 인사", ids: ["HR-01", "HR-04", "HR-05"] },
      { label: "강사 관리", ids: ["HR-02", "HR-03", "FIN-05"] },
    ];
    for (const section of sections) for (const id of section.ids) {
      const page = findScreen(id)!.page;
      const expected = section.ids.map(id => findScreen(id)!.page);
      const tabs = administrationTabs(page, context);
      expect(pages(tabs)).toEqual(expected);
      expect(tabs).toContain(`data-go="${page}" aria-current="page"`);

      const nav = administrationNavigation(page, context);
      if (section.label === "강사 관리") {
        expect(nav).toContain(`class="admin-nav-item is-active" data-go="${expected[0]}"`);
        expect(nav).not.toContain('class="admin-nav-submenu"');
        continue;
      }
      const submenu = nav.split(`aria-label="${section.label} 하위 메뉴">`)[1]?.split("</div>")[0];
      expect(submenu).toBeDefined();
      expect(pages(submenu!)).toEqual(expected);
      expect(submenu).toContain(`data-go="${page}" aria-current="page"`);
      expect(nav.match(/class="admin-nav-submenu"/g)).toHaveLength(1);
    }
  });

  it("filters the instructor group using current account permissions and removes it when read access is withdrawn", () => {
    const permissions = fullAccessPermissions();
    for (const permission of Object.values(permissions)) permission.read = false;
    permissions.instructors.read = true;
    const staff: AdministrationContext = { ...context, accountMode: "staff", accountPermissions: permissions };
    const page = findScreen("HR-02")!.page;
    expect(pages(administrationTabs(page, staff))).toEqual([page]);
    const nav = administrationNavigation(page, staff);
    expect(nav).toContain(`data-go="${page}"`);
    for (const id of ["HR-01", "HR-03", "HR-04", "HR-05", "FIN-05"]) {
      expect(nav).not.toContain(`data-go="${findScreen(id)!.page}"`);
    }

    permissions.instructors.read = false;
    expect(pages(administrationTabs(page, staff))).toEqual([]);
    expect(administrationNavigation(page, staff)).not.toContain(`data-go="${page}"`);
  });

  it("does not expose employee HR or instructor administration from an instructor account's presentation role", () => {
    const instructor: AdministrationContext = { ...context, accountMode: "instructor", accountPermissions: fullAccessPermissions() };
    const nav = administrationNavigation(findScreen("HR-02")!.page, instructor);
    for (const id of ["HR-01", "HR-02", "HR-03", "HR-04", "HR-05", "FIN-05"]) {
      const page = findScreen(id)!.page;
      expect(nav).not.toContain(`data-go="${page}"`);
      expect(pages(administrationTabs(page, instructor))).toEqual([]);
    }
  });
});
