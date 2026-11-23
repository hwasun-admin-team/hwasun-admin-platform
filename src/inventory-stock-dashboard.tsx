import { useMemo } from "react";
import { seoulToday } from "./directory-presentation";
import { inventoryActivityTrend } from "./inventory-activity-trend";
import { InventoryDialog } from "./inventory-dialog";
import { sortGroups } from "./inventory-stock-groups";
import { inventoryStockBand, type StockItem } from "./inventory-stock-model";
import type { InventoryTransaction } from "./smart-inventory-types";
import "./inventory-activity-trend.css";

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
  transactions: InventoryTransaction[];
  onViewHistory: (from: string, to: string) => void;
  selected: StockScope | null;
  onMetric: (scope: Metric) => void;
  showLocations: boolean;
  onCloseLocations: () => void;
  onLocation: (name: string) => void;
};

export function StockDashboard({ rows, transactions, onViewHistory, selected, onMetric, showLocations, onCloseLocations, onLocation }: DashboardProps) {
  const { counts, locations } = useMemo(() => stockOverview(rows), [rows]);
  return <>
    <div className="si-stock-metrics" role="group" aria-label="재고 요약 · 사용 중인 물품 기준">
      {(Object.keys(metricLabels) as Metric[]).map(key => <button key={key} type="button" className={"si-stock-metric metric-" + key} data-attention={counts[key] > 0}
        aria-pressed={selected === key} onClick={() => onMetric(key)}>
        <span>{metricLabels[key]}</span>
        <strong>{counts[key].toLocaleString("ko-KR")}<small>종</small></strong>
      </button>)}
    </div>
    <StockActivity transactions={transactions} onViewHistory={onViewHistory} />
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

function StockActivity({ transactions, onViewHistory }: Pick<DashboardProps, "transactions" | "onViewHistory">) {
  const today = seoulToday();
  const { days, totals, peak } = useMemo(() => inventoryActivityTrend(transactions, today), [transactions, today]);
  const from = days[0].date;
  return <section className="si-stock-activity" aria-labelledby="si-stock-activity-title">
    <header>
      <h3 id="si-stock-activity-title">최근 14일 입출고</h3>
      <button type="button" onClick={() => onViewHistory(from, today)}>기간 전표 보기</button>
      <p>프로젝트 전체 · 전표 처리일 기준 · 취소 제외</p>
    </header>
    <div className="si-activity-overview">
      <div className="si-activity-totals">
        <span className="si-activity-purchase">입고 <strong>{totals.purchase.toLocaleString("ko-KR")}건</strong></span>
        <span className="si-activity-issue">배부·대여 <strong>{totals.issue.toLocaleString("ko-KR")}건</strong></span>
      </div>
      {peak > 0 ? <div className="si-activity-chart" aria-hidden="true">
        <span className="si-activity-axis">{peak.toLocaleString("ko-KR")}건</span>
        <div className="si-activity-bars">{days.map(day => <div key={day.date}
          title={day.date + " · 입고 " + day.purchase + "건 · 배부·대여 " + day.issue + "건"}>
          <i className="si-activity-purchase" style={{ height: (day.purchase / peak) * 100 + "%", minHeight: day.purchase && 1 }} />
          <i className="si-activity-issue" style={{ height: (day.issue / peak) * 100 + "%", minHeight: day.issue && 1 }} />
        </div>)}</div>
        <div className="si-activity-dates"><time dateTime={from}>{from.slice(5)}</time><time dateTime={today}>{today.slice(5)}</time></div>
      </div> : <p className="si-activity-empty">이 기간에 입고·배부·대여한 전표가 없습니다.</p>}
    </div>
    {(totals.return > 0 || totals.adjust > 0) && <p className="si-activity-other">
      반납 {totals.return.toLocaleString("ko-KR")}건 · 재고 정정 {totals.adjust.toLocaleString("ko-KR")}건
    </p>}
    <details className="si-activity-days">
      <summary>날짜별 건수</summary>
      <table aria-label="날짜별 입고·배부·대여·반납·재고 정정 전표 건수">
        <thead><tr><th scope="col">처리일</th><th scope="col">입고</th><th scope="col">배부·대여</th><th scope="col">반납</th><th scope="col">재고 정정</th></tr></thead>
        <tbody>{days.slice().reverse().map(day => <tr key={day.date}>
          <th scope="row">{day.purchase + day.issue + day.return + day.adjust > 0
            ? <button type="button" onClick={() => onViewHistory(day.date, day.date)} aria-label={day.date + " 전표 보기"}>{day.date}</button>
            : <time dateTime={day.date}>{day.date}</time>}</th>
          <td>{day.purchase.toLocaleString("ko-KR")}</td><td>{day.issue.toLocaleString("ko-KR")}</td>
          <td>{day.return.toLocaleString("ko-KR")}</td><td>{day.adjust.toLocaleString("ko-KR")}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </section>;
}
