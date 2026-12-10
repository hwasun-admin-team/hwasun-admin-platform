import { findScreen, navigationCatalog, navigationGroups, sidebarGroupCaption, sidebarPageTitle, type AdministrationScreen } from "./administration-catalog";

export const escapePageText = (value: string) => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

export function pageMenuLabels(screen: AdministrationScreen, menu: string, companions: readonly AdministrationScreen[]) {
  const title = sidebarPageTitle(screen);
  const combinedTitle = [title, ...companions.map(item => sidebarPageTitle(item))].join(" · ");
  const tabs = screen.accessPolicy === "application" ? screen.tabs : [];
  const legacyNames = [screen, ...companions].flatMap(item => [item.title, item.page]);
  const searchText = [menu, combinedTitle, ...legacyNames, ...tabs].join(" ");
  return { title, combinedTitle, searchText };
}

export function pageMenuSearchTerms(query: string) {
  return query.normalize("NFC").trim().toLocaleLowerCase("ko").split(/\s+/u).filter(Boolean);
}

export function pageMenuSections(renderRow: (screen: AdministrationScreen, menu: string, companions: readonly AdministrationScreen[]) => string): string {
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
  return areas.map(({ caption, sections }) => `<div class="rp-menu-area" data-rp-menu-area>
    <h3>${escapePageText(caption)}</h3>${sections.join("")}</div>`).join("");
}
