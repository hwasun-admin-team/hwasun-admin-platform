import { useLayoutEffect, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";

export const inventoryTabs = ["home", "receive", "stock", "items", "scan", "history", "quarterly", "orders"] as const;
export type InventoryTab = (typeof inventoryTabs)[number];
export const inventoryTabNames: Record<InventoryTab, string> = {
  home: "작업 홈", orders: "발주 관리", receive: "재고 등록", stock: "재고대장(현황)", items: "재고 인쇄(라벨링)",
  scan: "QR 배부", history: "최근 입출고", quarterly: "분기별 재고파악",
};
const stages = [
  { tab: "orders", title: "발주", detail: "거래처와 주문 수량을 기록하고 미입고 잔량을 확인합니다." },
  { tab: "receive", title: "재고 등록", detail: "발주나 영수증을 불러와 실수령 수량을 확인합니다. 입고를 확정하면 재고가 늘어납니다." },
  { tab: "items", title: inventoryTabNames.items, detail: "등록된 물품의 보관 위치를 확인하고 선반·제품용 QR 라벨을 출력합니다." },
  { tab: "scan", title: "불출", detail: "물품 QR을 읽고 배부 수량과 수령인을 확인하면 재고가 줄어듭니다." },
  { tab: "history", title: "입출고 이력", detail: "확정한 전표에서 수량과 처리 내역을 대조하고 반납·정정을 기록합니다." },
] as const;

type NavigationProps = { active: InventoryTab; onSelect: (tab: InventoryTab) => void };

export function InventoryWorkspaceTabs({ active, onSelect }: NavigationProps) {
  const list = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => setVertical(getComputedStyle(element).flexDirection === "column");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <nav className="si-tabs" aria-label="물품 업무">
    <div ref={list} role="tablist" aria-label="물품 업무" aria-orientation={vertical ? "vertical" : "horizontal"}>
      {inventoryTabs.map((tab, index) =>
        <button type="button" role="tab" key={tab} id={"si-tab-" + tab} aria-selected={active === tab}
          aria-controls={"si-panel-" + tab} tabIndex={active === tab ? 0 : -1}
          onClick={() => onSelect(tab)} onKeyDown={event => {
            const forward = vertical ? "ArrowDown" : "ArrowRight";
            const back = vertical ? "ArrowUp" : "ArrowLeft";
            const count = inventoryTabs.length;
            let next: number;
            if (event.key === forward) next = (index + 1) % count;
            else if (event.key === back) next = (index + count - 1) % count;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = count - 1;
            else return;
            event.preventDefault();
            onSelect(inventoryTabs[next]);
            list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}>{inventoryTabNames[tab]}</button>)}
    </div>
  </nav>;
}

export function InventoryFlowMap({ active, onSelect }: NavigationProps) {
  const [open, setOpen] = useState(false);
  function go(tab: InventoryTab) {
    setOpen(false);
    onSelect(tab);
    requestAnimationFrame(() => document.getElementById("si-tab-" + tab)?.focus());
  }
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>업무 흐름도</button>
    {open && <InventoryDialog title="물품관리 업무 흐름도" onClose={() => setOpen(false)}>
      <ol className="si-flow-map">{stages.map((stage, index) =>
        <li key={stage.tab}><button type="button" onClick={() => go(stage.tab)} aria-current={active === stage.tab ? "step" : undefined}>
          <span className="si-flow-number" aria-hidden="true">{index + 1}</span><span><strong>{stage.title}</strong><small>{stage.detail}</small></span>
        </button></li>)}</ol>
      <div className="si-flow-alternatives"><button type="button" onClick={() => go("receive")}>현장 구매 · 증빙에서 바로 입고</button>
        <button type="button" onClick={() => go("stock")}>{inventoryTabNames.stock} 열기</button></div>
    </InventoryDialog>}
  </>;
}
