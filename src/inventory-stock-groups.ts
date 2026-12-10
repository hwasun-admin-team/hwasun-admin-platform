import { categoryForSave, parseInventoryCategory, type InventoryCategoryPath, type StockItem } from "./inventory-stock-model";
import { inventorySupportIssuer, inventorySupportLabel } from "./inventory-support-source";

export const categoryLevels = ["gwan", "hang", "mok"] as const;
export type CategoryLevel = (typeof categoryLevels)[number];
export const levelLabels = { gwan: "관", hang: "항", mok: "목" };
export const emptyCategory = (): InventoryCategoryPath => ({ gwan: "", hang: "", mok: "" });

export function categoryPrefix(path: InventoryCategoryPath, level: CategoryLevel): InventoryCategoryPath {
  return {
    gwan: path.gwan,
    hang: level === "gwan" ? "" : path.hang,
    mok: level === "mok" ? path.mok : "",
  };
}

export function belongsToCategory(path: InventoryCategoryPath, prefix: InventoryCategoryPath, level: CategoryLevel) {
  return path.gwan === prefix.gwan && (level === "gwan" || path.hang === prefix.hang)
    && (level !== "mok" || path.mok === prefix.mok);
}

const collator = new Intl.Collator("ko", { numeric: true });
export function sortGroups<T>(groups: Map<string, T>) {
  return [...groups].sort(([a], [b]) => Number(!a) - Number(!b) || collator.compare(a, b));
}

export const unassignedPurposeLabel = "기타(용도지정없음)";

export function stockSearchText({ item: { data }, displayName, serial, productCode, category, purposeName, support }: StockItem) {
  return [displayName, data.name, serial, productCode, data.spec, data.location.trim() || "기타 위치",
    category.gwan || "관 미지정", category.hang || "항 미지정", category.mok || "목 미지정",
    categoryForSave(category) || "미분류", purposeName || unassignedPurposeLabel,
    support ? inventorySupportLabel(support) + " 지원물품" : ""].join(" ").toLocaleLowerCase("ko-KR");
}

export function stockSearchWords(query: string) {
  return query.trim().toLocaleLowerCase("ko-KR").split(/\s+/u).filter(Boolean);
}

export function stockMatchesWords(text: string, words: readonly string[]) {
  return words.every(word => text.includes(word));
}

export function searchMatches(value: string, query: string) {
  const text = value.toLocaleLowerCase("ko-KR");
  return stockMatchesWords(text, stockSearchWords(query));
}

type CategoryNode = {
  count: number;
  children: Map<string, CategoryNode>;
  items: StockItem[];
};

// A saved empty category may stop at 관 or 항. Only actual items need all three levels.
export function stockCategoryTree(items: StockItem[], savedPaths: string[]) {
  const roots = new Map<string, CategoryNode>();
  function insert(path: InventoryCategoryPath, lastLevel: CategoryLevel, item?: StockItem) {
    let children = roots;
    for (const level of categoryLevels) {
      const name = path[level];
      let node = children.get(name);
      if (!node) {
        node = { count: 0, children: new Map(), items: [] };
        children.set(name, node);
      }
      if (item) node.count++;
      if (level === lastLevel) {
        if (item) node.items.push(item);
        break;
      }
      children = node.children;
    }
  }
  for (const item of items) insert(item.category, "mok", item);
  for (const value of savedPaths) {
    const path = parseInventoryCategory(value);
    insert(path, path.mok ? "mok" : path.hang ? "hang" : "gwan");
  }
  return roots;
}

/** Walk the same group order as the browser, including collapsed groups. */
export function categoryRowsInDisplayOrder(tree: Map<string, CategoryNode>): StockItem[] {
  const rows: StockItem[] = [];
  function visit(groups: Map<string, CategoryNode>) {
    for (const [, group] of sortGroups(groups)) {
      for (const row of group.items) rows.push(row);
      if (group.children.size) visit(group.children);
    }
  }
  visit(tree);
  return rows;
}

export function stockLocationGroups(items: StockItem[], savedLocations: string[]) {
  const result = new Map<string, StockItem[]>(savedLocations.map(name => [name, []]));
  for (const row of items) {
    const name = row.item.data.location.trim();
    const existing = result.get(name);
    if (existing) existing.push(row);
    else result.set(name, [row]);
  }
  return sortGroups(result);
}

export function stockSupportGroups(items: StockItem[]) {
  const groups = new Map<string, StockItem[]>();
  for (const row of items) {
    if (!row.support) continue;
    const name = inventorySupportIssuer(row.support);
    const group = groups.get(name);
    if (group) group.push(row);
    else groups.set(name, [row]);
  }
  return sortGroups(groups);
}

/** Include each ancestor as a possible destination, even when it has no directly assigned items. */
export function stockCategoryDestinations(items: StockItem[], saved: string[]): Map<string, string> {
  const destinations = new Map([["", "미지정 분류"]]);
  const paths = [...items.map(row => row.category), ...saved.map(parseInventoryCategory)];
  for (const path of paths) {
    const labels: string[] = [];
    for (const level of categoryLevels) {
      labels.push(path[level] || levelLabels[level] + " 미지정");
      if (path[level]) destinations.set(categoryForSave(categoryPrefix(path, level)), labels.join(" › "));
    }
  }
  return destinations;
}

export function stockPurposeGroups(items: StockItem[], directory: { id: string; name: string }[], showEmpty: boolean, query: string) {
  const members = new Map<string, StockItem[]>();
  for (const row of items) {
    const id = row.purposeId ?? "";
    const group = members.get(id);
    if (group) group.push(row);
    else members.set(id, [row]);
  }
  const groups = [...directory].sort((a, b) => collator.compare(a.name, b.name));
  return [{ id: "", name: unassignedPurposeLabel }, ...groups]
    .map((group): [string, { name: string; items: StockItem[] }] => [group.id, { name: group.name, items: members.get(group.id) ?? [] }])
    .filter(([, group]) => group.items.length > 0 || showEmpty && searchMatches(group.name, query));
}
