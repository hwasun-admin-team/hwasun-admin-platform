import { useLayoutEffect, useRef, useState } from "react";
import { InventoryDialog } from "./inventory-dialog";

import { inventoryTabNames, inventoryTabs, type InventoryTab } from "./inventory-navigation";
export { inventoryTabNames, inventoryTabs, type InventoryTab } from "./inventory-navigation";

const stages = [
  { tab: "orders", title: inventoryTabNames.orders, detail: "거래처와 주문 수량을 기록하고 미입고 잔량을 확인합니다." },
  { tab: "receive", title: "재고 등록", detail: "발주나 영수증을 불러와 실수령 수량을 확인합니다. 입고를 확정하면 재고가 늘어납니다." },
  { tab: "items", title: inventoryTabNames.items, detail: "등록된 물품의 보관 위치를 확인하고 선반·제품용 QR 라벨을 출력합니다." },
  { tab: "scan", title: inventoryTabNames.scan, detail: "물품 QR을 읽고 배부 수량과 수령인을 확인하면 재고가 줄어듭니다." },
  { tab: "history", title: inventoryTabNames.history, detail: "확정한 전표에서 수량과 처리 내역을 대조하고 반납·정정을 기록합니다." },
] as const;

type NavigationProps = { active: InventoryTab; onSelect: (tab: InventoryTab) => void };

export function InventoryWorkspaceTabs({ active, onSelect }: NavigationProps) {
  const list = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const nav = element.parentElement!;
    const tabs = Array.from(element.children, child => child as HTMLElement);
    const measure = () => {
      const column = getComputedStyle(element).flexDirection === "column";
      const style = getComputedStyle(nav);
      const available = nav.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
      const needed = tabs.reduce((sum, tab) => sum + tab.getBoundingClientRect().width, 0) + gap * (tabs.length - 1);
      setVertical(column);
      setOverflowing(!column && needed > available + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    tabs.forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const strip = list.current;
    const selected = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!strip || !selected || !overflowing) return;
    const bounds = strip.getBoundingClientRect(), tab = selected.getBoundingClientRect();
    if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
  }, [active, overflowing]);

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
    {overflowing && <label className="si-tab-picker">
      <span aria-hidden="true">전체 <span className="si-tab-caret" /></span>
      <select aria-label="물품 업무 전체 목록" value={active}
        onChange={event => onSelect(event.target.value as InventoryTab)}>
        {inventoryTabs.map(tab => <option key={tab} value={tab}>{inventoryTabNames[tab]}</option>)}
      </select>
    </label>}
  </nav>;
}

export function InventoryFlowMap({ active, onSelect, writable, dispatch, approve }: NavigationProps & {
  writable: boolean; dispatch: boolean; approve: boolean;
}) {
  const [open, setOpen] = useState(false);
  function go(tab: InventoryTab) {
    setOpen(false);
    onSelect(tab);
    requestAnimationFrame(() => document.getElementById("si-tab-" + tab)?.focus());
  }
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>업무 흐름도</button>
    {open && <InventoryDialog title="물품관리 업무 흐름도" onClose={() => setOpen(false)}>
      <p className="si-flow-guide">{!writable ? "조회 권한으로 재고대장의 수량·위치와 최근 입출고 전표를 확인할 수 있습니다."
        : approve ? "검수 관리자입니다. 연간·수시 재고 검수에서 실사 차이와 수동 승인 기록을 확인하세요."
        : dispatch ? "현장 담당자는 입고 때 재고 등록을, 배부 때 QR 배부를 열면 됩니다."
        : "입고와 실사 수량을 기록할 수 있습니다. 수령인 QR 배부에는 수령인 열람 권한이 필요합니다."}</p>
      <ol className="si-flow-map">{stages.map((stage, index) =>
        <li key={stage.tab}><button type="button" onClick={() => go(stage.tab)} aria-current={active === stage.tab ? "step" : undefined}>
          <span className="si-flow-number" aria-hidden="true">{index + 1}</span><span><strong>{stage.title}</strong><small>{stage.detail}</small></span>
        </button></li>)}</ol>
      <div className="si-flow-alternatives"><button type="button" onClick={() => go("receive")}>현장 구매 · 증빙에서 바로 입고</button>
        <button type="button" onClick={() => go("stock")}>{inventoryTabNames.stock} 열기</button><button type="button" onClick={() => go("quarterly")}>연간·수시 재고 검수</button></div>
      <details className="si-flow-support"><summary>저장·권한 문제 문의</summary>
        <p>기관의 프로젝트 관리자에게 화면 이름({inventoryTabNames[active]}), 발생 시각, 화면에 표시된 오류 문구를 알려 주세요. 배부 저장 중 연결이 끊겼다면 QR 배부에서 원래 요청 결과를 먼저 확인하세요.</p>
      </details>
    </InventoryDialog>}
  </>;
}
