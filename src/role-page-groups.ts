import { catalog, findScreen, isCommonWorkGroup, navigationCatalog, navigationGroups, sidebarGroupCaption, type AdministrationScreen } from "./administration-catalog";

import type { RolePagePolicy } from "./role-page-access-types";

export const escapePageText = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

/** Group by the saved role so unsaved edits do not move the row under the user's pointer. */
export function permissionPageSections(policy: Pick<RolePagePolicy, "defaultPages" | "allowedPages">, renderRow: (screen: AdministrationScreen, overlap: boolean) => string): string {
  const defaults = new Set([...policy.defaultPages, ...(policy.allowedPages ?? [])]);
  const rows: Record<"basic" | "common" | "other", string[]> = { basic: [], common: [], other: [] };
  for (const screen of catalog) {
    const basic = defaults.has(screen.view);
    const common = isCommonWorkGroup(screen.menu);
    const html = renderRow(screen, basic && common);
    if (html) rows[basic ? "basic" : common ? "common" : "other"].push(html);
  }
  const titles = { basic: "역할의 기본 업무 페이지", common: "공통 업무", other: "기타 업무" };
  return (["basic", "common", "other"] as const).map(section => `<section class="rp-catalog-section" data-rp-section="${section}" aria-label="${titles[section]}">
    <h3>${titles[section]} <small data-rp-section-count>${rows[section].length}개</small></h3>
    <div class="rp-catalog-rows">${rows[section].join("")}</div></section>`).join("");
}

export function personalPageMenuSections(renderRow: (screen: AdministrationScreen, menu: string, companions: readonly AdministrationScreen[]) => string): string {
  const areas: { caption: string; sections: string[] }[] = [];
  for (const group of navigationGroups) {
    const caption = sidebarGroupCaption(group.key);
    const screens = group.screenIds.map(id => findScreen(id)!).filter(screen => !screen.policyView);
    const rows = screens.map(screen => renderRow(screen, caption + " " + group.label, navigationCatalog.filter(item => item.policyView === screen.view)));
    let area = areas.at(-1);
    if (area?.caption !== caption) {
      area = { caption, sections: [] };
      areas.push(area);
    }
    area.sections.push(`<section class="rp-catalog-section" data-rp-section="${escapePageText(group.key)}" aria-label="${escapePageText(group.label)}">
      <h4>${escapePageText(group.label)} <small data-rp-section-count>${rows.length}개</small></h4>
      <div class="rp-catalog-rows">${rows.join("")}</div></section>`);
  }
  return areas.map(({ caption, sections }) => `<div class="rp-person-menu-area" data-rp-menu-area>
    <h3>${escapePageText(caption)}</h3>${sections.join("")}</div>`).join("");
}
