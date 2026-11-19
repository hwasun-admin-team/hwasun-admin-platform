import { catalog, groups, isCommonWorkGroup, type AdministrationScreen } from "./administration-catalog";

export const escapePageText = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

export function pageGroups(common: boolean, row: (screen: AdministrationScreen) => string) {
  return groups.filter(group => isCommonWorkGroup(group.key) === common).map(group => {
    const screens = group.screenIds.map(id => catalog.find(screen => screen.id === id)!);
    const rows = screens.map(row).join("");
    return rows ? `<fieldset class="rp-group"><legend>${escapePageText(group.label)}</legend><div>${rows}</div></fieldset>` : "";
  }).join("");
}

export function commonWorkSection(rows: string) {
  return `<section data-rp-common aria-label="공통 업무"><h3>공통 업무</h3><div class="rp-groups">${rows}</div></section>`;
}
