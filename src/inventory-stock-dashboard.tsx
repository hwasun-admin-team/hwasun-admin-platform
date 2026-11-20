import { useMemo } from "react";
import { InventoryDialog } from "./inventory-dialog";
import { sortGroups } from "./inventory-stock-groups";
import { inventoryStockBand, type StockItem } from "./inventory-stock-model";

const metricLabels = { all: "사용 중 품목", out: "품절", low: "잔량 부족", unlocated: "위치 미지정" } as const;
type Metric = keyof typeof metricLabels;
export type StockScope = Metric | "shortage";
export const stockScopeLabels = { ...metricLabels, shortage: "품절 및 잔량 부족" };

export function matchesStockScope(row: StockItem, scope: StockScope) {
  if (scope === "all") return true;
  if (!row.item.data.active) return false;
  if (scope === "unlocated") return !row.item.data.location.trim();
  const band = inventoryStockBand(row.stock, row.item.data.minimumQuantity);
  return scope === "shortage" ? band !== "sufficient" : band === scope;
}

function stockOverview(rows: StockItem[]) {
  const counts = { all: 0, out: 0, low: 0, unlocated: 0 };
  const locations = new Map<string, { all: number; out: number; low: number }>();
  for (const { item: { data }, stock } of rows) {
    if (!data.active) continue;
    const name = data.location.trim();
    const group = locations.get(name) ?? { all: 0, out: 0, low: 0 };
    counts.all++;
    group.all++;
    const band = inventoryStockBand(stock, data.minimumQuantity);
    if (band !== "sufficient") {
      counts[band]++;
      group[band]++;
    }
    if (!name) counts.unlocated++;
    locations.set(name, group);
  }
  return { counts, locations: sortGroups(locations) };
}

type DashboardProps = {
  rows: StockItem[];
  selected: StockScope | null;
  onMetric: (scope: Metric) => void;
  showLocations: boolean;
  onCloseLocations: () => void;
  onLocation: (name: string) => void;
};

export function StockDashboard({ rows, selected, onMetric, showLocations, onCloseLocations, onLocation }: DashboardProps) {
  const { counts, locations } = useMemo(() => stockOverview(rows), [rows]);
  return <>
    <div className="si-stock-metrics" role="group" aria-label="재고 요약 · 사용 중인 물품 기준">
      {(Object.keys(metricLabels) as Metric[]).map(key => <button key={key} type="button" className={"si-stock-metric metric-" + key} data-attention={counts[key] > 0}
        aria-pressed={selected === key} onClick={() => onMetric(key)}>
        <span>{metricLabels[key]}</span>
        <strong>{counts[key].toLocaleString("ko-KR")}<small>종</small></strong>
      </button>)}
    </div>
    {showLocations && <InventoryDialog title="보관 위치별 재고 요약" onClose={onCloseLocations}>
      <p className="si-help">사용 중인 물품을 위치별로 집계합니다. 잔량 부족은 수량이 있지만 최소 재고에 못 미치는 품목입니다.</p>
      {locations.length > 0 ? <div className="si-table-wrap si-stock-location-summary"><table>
        <thead><tr><th scope="col">보관 위치</th><th scope="col">사용 품목</th><th scope="col">품절</th><th scope="col">잔량 부족</th></tr></thead>
        <tbody>{locations.map(([location, group]) => <tr key={location}>
          <th scope="row"><button type="button" onClick={() => onLocation(location)} aria-label={(location || "기타 위치") + " 물품 보기"}>{location || "기타 위치"}</button></th>
          <td>{group.all.toLocaleString("ko-KR")}종</td><td>{group.out.toLocaleString("ko-KR")}종</td><td>{group.low.toLocaleString("ko-KR")}종</td>
        </tr>)}</tbody>
      </table></div> : <p className="si-empty">현재 사용 중인 물품이 없습니다.</p>}
    </InventoryDialog>}
  </>;
}
