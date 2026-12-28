import { createDutySearch } from "./shared-duty-search";

// Only explicit name and team matches. A query cannot add or remove a recipient.
const normalized = (value: string) => value.normalize("NFKC").toLocaleLowerCase("ko-KR").replace(/\s+/gu, "");

export function directShareMatches<T>(rows: readonly T[], query: string, fields: (row: T) => (string | null | undefined)[]) {
  const matches = createDutySearch(query);
  if (!matches) return rows;
  const term = normalized(query);
  return rows.flatMap(row => {
    const values = fields(row);
    if (!matches(...values)) return [];
    const rank = Math.min(...values.map((value, index) => {
      if (!value || !matches(value)) return 8;
      const text = normalized(value);
      const score = term === text ? 0 : text.startsWith(term) ? 1 : text.includes(term) ? 2 : 3;
      return index === 0 ? score : score + 4;
    }));
    // Combined team/name queries may span two fields.
    return [{row, rank}];
  }).sort((a,b) => a.rank - b.rank).map(item => item.row);
}

export function shareDirectory<T extends {name: string; team?: string | null}>(rows: readonly T[], query: string) {
  return directShareMatches(rows, query, person => [person.name, person.team]);
}
