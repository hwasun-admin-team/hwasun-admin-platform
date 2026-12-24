import { useLayoutEffect, useRef, useState } from "react";
import { inventoryTabNames, inventoryTabs, type InventoryTab } from "./inventory-navigation";
export { inventoryTabNames, inventoryTabs, type InventoryTab } from "./inventory-navigation";

type NavigationProps = { active: InventoryTab; onSelect: (tab: InventoryTab) => void; tabs?: readonly InventoryTab[] };

const compactNames: Record<InventoryTab, string> = {
  home: "홈", receive: "등록", stock: "대장", items: "라벨", scan: "배부", history: "입출고", quarterly: "검수", orders: "발주",
};

const tabIcons: Record<InventoryTab, string> = {
  home: "M3 10l9-7 9 7v8q0 3-3 3h-3v-8H9v8H6q-3 0-3-3Z",
  receive: "M7 3h10q3 0 3 3v12q0 3-3 3H7q-3 0-3-3V6q0-3 3-3Zm5 5v8m-4-4h8",
  stock: "M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2Zm-2 8h18M10 8h4m-4 8h4",
  items: "M6 9V3h12v6M6 17H3v-6q0-2 2-2h14q2 0 2 2v6h-3M6 14h12v7H6Z",
  scan: "M8 4H4v4m12-4h4v4M4 16v4h4m8 0h4v-4M4 12h16M9 8v1m6-1v1m-6 6v1m6-1v1",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h5m4-4v5l3 2",
  quarterly: "M7 5H5v16h14V5h-2M9 3h6v4H9Zm0 11 2 2 4-5",
  orders: "M2 4h3l3 12h10l3-9H6m4 13h.01M17 20h.01",
};

export function InventoryWorkspaceTabs({ active, onSelect, tabs = inventoryTabs }: NavigationProps) {
  const list = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const nav = element.parentElement!;
    const tabButtons = Array.from(element.children, child => child as HTMLElement);
    const measure = () => {
      const column = getComputedStyle(element).flexDirection === "column";
      const style = getComputedStyle(nav);
      const available = nav.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
      const needed = tabButtons.reduce((sum, tab) => sum + tab.getBoundingClientRect().width, 0) + gap * (tabButtons.length - 1);
      setVertical(column);
      setOverflowing(!column && needed > available + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    tabButtons.forEach(tab => observer.observe(tab));
    return () => observer.disconnect();
  }, [tabs]);
  useLayoutEffect(() => {
    const strip = list.current;
    const selected = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!strip || !selected || !overflowing) return;
    const reveal = () => {
      const bounds = strip.getBoundingClientRect(), tab = selected.getBoundingClientRect();
      if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
      else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [active, overflowing]);

  return <nav className="si-tabs" aria-label="물품 업무">
    <div ref={list} role="tablist" aria-label="물품 업무" aria-orientation={vertical ? "vertical" : "horizontal"}>
      {tabs.map((tab, index) =>
        <button type="button" role="tab" key={tab} id={"si-tab-" + tab} aria-selected={active === tab} aria-label={inventoryTabNames[tab]}
          aria-controls={"si-panel-" + tab} tabIndex={active === tab ? 0 : -1}
          onClick={() => onSelect(tab)} onKeyDown={event => {
            const forward = vertical ? "ArrowDown" : "ArrowRight";
            const back = vertical ? "ArrowUp" : "ArrowLeft";
            const count = tabs.length;
            let next: number;
            if (event.key === forward) next = (index + 1) % count;
            else if (event.key === back) next = (index + count - 1) % count;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = count - 1;
            else return;
            event.preventDefault();
            onSelect(tabs[next]);
            list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
          }}><svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={tabIcons[tab]} /></svg>
          <span className="si-tab-full">{inventoryTabNames[tab]}</span>
          <span className="si-tab-compact">{compactNames[tab]}</span></button>)}
    </div>
    {overflowing && <label className="si-tab-picker">
      <span aria-hidden="true">전체 <span className="si-tab-caret" /></span>
      <select aria-label="물품 업무 전체 목록" value={active}
        onChange={event => onSelect(event.target.value as InventoryTab)}>
        {tabs.map(tab => <option key={tab} value={tab}>{inventoryTabNames[tab]}</option>)}
      </select>
    </label>}
  </nav>;
}
