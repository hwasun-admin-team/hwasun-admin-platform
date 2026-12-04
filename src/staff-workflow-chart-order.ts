export type ChartOrder = Readonly<Record<string, readonly string[]>>;
export type ChartPeerGroup = { key: string; ids: readonly string[] };

// New or filtered-out peers keep their default slots.
export function applyChartOrder(defaults: readonly string[], saved?: readonly string[]): string[] {
  if (!saved?.length) return [...defaults];
  const visible = new Set(defaults);
  const ordered = [...new Set(saved.filter(id => visible.has(id)))];
  const moved = new Set(ordered);
  let index = 0;
  return defaults.map(id => moved.has(id) ? ordered[index++] : id);
}

export function moveChartPeer(order: ChartOrder, group: ChartPeerGroup, source: string, target: string): ChartOrder {
  if (source === target) return order;
  const saved = order[group.key] ?? [];
  const visible = applyChartOrder(group.ids, saved);
  const from = visible.indexOf(source), to = visible.indexOf(target);
  if (from < 0 || to < 0) return order;
  visible.splice(from, 1);
  visible.splice(to, 0, source);
  const all = [...new Set([...saved, ...group.ids])];
  return { ...order, [group.key]: applyChartOrder(all, visible) };
}

export function readChartOrder(raw: string | null): ChartOrder {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([key, ids]) =>
      key.startsWith("[") && Array.isArray(ids) && ids.length > 1 && ids.every(id => typeof id === "string")));
  } catch {
    return {};
  }
}
