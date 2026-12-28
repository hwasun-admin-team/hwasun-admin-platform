import type { ApprovedTemplate } from "./approved-templates";
import type { CatalogForm } from "./work-form-catalog-manager";
import type { WorkFile, WorkFolder } from "./work-forms-api";

const initials = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
function normalize(value: string) {
  // Keep filename punctuation literal (especially periods and hyphens).
  return value.normalize("NFC").toLowerCase()
    .replace(/[ᄀ-ᄒ]/gu, ch => initials[ch.charCodeAt(0) - 0x1100])
    .replace(/[\s·ㆍ]+/gu, "");
}

function termRank(key: string) {
  const characters = Array.from(key);
  const mixed = characters.some(ch => initials.includes(ch));
  return (value: string) => {
    if (value === key) return 0;
    if (value.startsWith(key)) return 1;
    if (value.includes(key)) return 2;
    if (!mixed) return Infinity;
    const text = Array.from(value);
    for (let start = 0; start <= text.length - characters.length; start++) {
      if (characters.every((ch, i) => {
        const target = text[start + i];
        return ch === target || (/[가-힣]/u.test(target) &&
          initials[Math.floor((target.charCodeAt(0) - 0xac00) / 588)] === ch);
      })) return start > 0 ? 5 : text.length === characters.length ? 3 : 4;
    }
    return Infinity;
  };
}

// Whole names rank above individual words spread across the visible fields.
function searchRank(query: string) {
  const key = normalize(query);
  const full = termRank(key);
  const words = query.trim().split(/\s+/u).map(normalize).filter(Boolean).map(termRank);
  return (fields: string[]) => {
    if (!key) return 0;
    const values = fields.map(normalize);
    const direct = Math.min(...values.map(full));
    if (Number.isFinite(direct) || words.length < 2) return direct;
    return 6 + Math.max(...words.map(word => Math.min(...values.map(word))));
  };
}

function ordered<T>(rows: readonly T[], rank: (row: T) => number) {
  return rows.map(row => ({row, score: rank(row)}))
    .filter(match => Number.isFinite(match.score))
    .sort((a, b) => a.score - b.score)
    .map(match => match.row);
}

// Inputs are already scoped to the current user and view. Search never opens
// a folder or consults previous revisions to introduce additional results.
export function searchCatalog(rows: readonly CatalogForm[], query: string) {
  const rank = searchRank(query);
  const relatedIds = new Set<string>();
  const categoryIds = new Set<string>();
  const results = ordered(rows, row => {
    const names = [row.title, row.versions[0]?.file.name ?? ""];
    const direct = rank(names);
    if (Number.isFinite(direct)) return direct;
    const grouped = [...names, row.group];
    const category = rank(grouped);
    if (Number.isFinite(category)) {
      categoryIds.add(row.id);
      relatedIds.add(row.id);
      return 20 + category;
    }
    const related = rank([...grouped, row.description, row.base?.keywords ?? "",
      ...row.base?.fields ?? [], ...row.base?.columns ?? []]);
    if (Number.isFinite(related)) relatedIds.add(row.id);
    return 40 + related;
  });
  return { results, relatedIds, categoryIds };
}

export function searchFiles(files: readonly WorkFile[], folders: readonly WorkFolder[], query: string) {
  const rank = searchRank(query);
  const names = new Map(folders.map(folder => [folder.id, folder.name]));
  return ordered(files, file => {
    const folder = names.get(file.folderId);
    if (folder === undefined) return Infinity;
    const fields = [file.name, file.title];
    const direct = rank(fields);
    return Number.isFinite(direct) ? direct : 20 + rank([...fields, folder]);
  });
}

export function searchApproved<T extends Pick<ApprovedTemplate, "title">>(rows: readonly T[], query: string) {
  const rank = searchRank(query);
  return ordered(rows, row => rank([row.title]));
}
