import type { AdministrationScreen } from "./administration-catalog";

type Section = { title: string; screens: AdministrationScreen[] };
type Layout = readonly [title: string, ...ids: string[]][];

// Presentation only. The policy editor, SQL page list, routes and existing grants keep their own order.
const layouts: Readonly<Partial<Record<string, Layout>>> = {
  operations: [
    ["회의·행사", "OPS-06", "OPS-01"],
    ["급간식", "OPS-02"],
    ["물품·도서", "OPS-03", "OPS-07"],
    ["시설·봉사", "OPS-04", "OPS-05"],
  ],
  documents: [
    ["양식·기초자료", "DOC-05", "DOC-01"],
    ["공유자료", "DOC-03"],
    ["공문·기록", "DOC-02", "DOC-04"],
  ],
  evaluation: [
    ["실적·조사", "EVAL-01", "EVAL-02"],
    ["평가증빙·보고", "EVAL-03", "EVAL-04"],
  ],
  development: [
    ["직원 의견", "DEV-03"],
    ["계획·담당", "DEV-01", "DEV-02"],
    ["인계·업데이트", "DEV-04", "DEV-05"],
  ],
  settings: [
    ["사용자·기관", "SET-02", "SET-01"],
    ["정책·감사", "SET-03", "SET-04"],
  ],
};

/** Always start with the caller's visible screens. A section definition can never add a link. */
export function menuSections(key: string, visible: AdministrationScreen[]): Section[] {
  const layout = layouts[key];
  if (!layout) return visible.length ? [{ title: "", screens: visible }] : [];
  const available = new Map(visible.map(screen => [screen.id, screen]));
  const sections: Section[] = [];
  for (const [label, ...ids] of layout) {
    const screens: AdministrationScreen[] = [];
    for (const id of ids) {
      const screen = available.get(id);
      if (!screen) continue;
      screens.push(screen);
      available.delete(id);
    }
    // Do not refer to inaccessible siblings in partial grants.
    if (screens.length) sections.push({ title: screens.length === ids.length ? label : "", screens });
  }
  // Preserve newly added, visible pages even before this layout is revised.
  if (available.size) sections.push({ title: "", screens: [...available.values()] });
  return sections;
}

/** Keep other mobile choices in place. Only group the menus whose presentation order changed. */
export function menuChoices(visible: AdministrationScreen[]): AdministrationScreen[] {
  const seen = new Set<string>();
  return visible.flatMap(screen => {
    if (!layouts[screen.menu]) return [screen];
    if (seen.has(screen.menu)) return [];
    seen.add(screen.menu);
    return menuSections(screen.menu, visible.filter(item => item.menu === screen.menu)).flatMap(section => section.screens);
  });
}
