import { useLayoutEffect, useRef, useState } from "react";
import { inventoryTabNames, inventoryTabs, type InventoryTab } from "./inventory-navigation";
export { inventoryTabNames, inventoryTabs, type InventoryTab } from "./inventory-navigation";

const compactTabs: Partial<Record<InventoryTab, string>> = {
  home: "홈", receive: "등록", stock: "대장", items: "라벨", scan: "배부",
};

type NavigationProps = { active: InventoryTab; onSelect: (tab: InventoryTab) => void; tabs?: readonly InventoryTab[] };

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
    const bounds = strip.getBoundingClientRect(), tab = selected.getBoundingClientRect();
    if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right;
  }, [active, overflowing]);

  return <nav className="si-tabs" aria-label="물품 업무">
    <div ref={list} role="tablist" aria-label="물품 업무" aria-orientation={vertical ? "vertical" : "horizontal"}>
      {tabs.map((tab, index) =>
        <button type="button" role="tab" key={tab} id={"si-tab-" + tab} aria-selected={active === tab}
          aria-label={inventoryTabNames[tab]} data-short={compactTabs[tab]}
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
          }}><span>{inventoryTabNames[tab]}</span></button>)}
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
