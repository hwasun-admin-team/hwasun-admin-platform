import { catalog, isCommonWorkGroup, type AdministrationScreen } from "./administration-catalog";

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
