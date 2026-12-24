import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeCalendarPanel } from "./shared-duty-calendar-actions";
import type { WorkflowMapNode } from "./staff-workflow-map";
import type { MapBoardGroup } from "./staff-workflow-map-boards";
import type { MapClassifications } from "./staff-workflow-map-categories";

export function WorkMapBandIndex({ groups, classification, selectedId, disabled, onJump }: {
  groups: readonly MapBoardGroup[]; classification: MapClassifications; selectedId?: string;
  disabled: boolean; onJump: (node: WorkflowMapNode) => void;
}) {
  const entries = useMemo(() => {
    const bands = groups.flatMap(({ group }) => group.nodes.filter(node => node.kind === "band" || node.kind === "expense"));
    bands.sort((a, b) => a.title.localeCompare(b.title, "ko") || (a.dueOn ?? "").localeCompare(b.dueOn ?? "") || a.id.localeCompare(b.id));
    const titles = new Map<string, number>();
    for (const node of bands) titles.set(node.title, (titles.get(node.title) ?? 0) + 1);
    const used = new Map<string, number>();
    return bands.map(node => {
      const section = classification.get(node.id)?.section ?? node.section ?? "미지정";
      const assignee = node.assigneeName || "미지정";
      const date = node.startOn && node.dueOn && node.startOn !== node.dueOn
        ? node.startOn + " ~ " + node.dueOn : node.dueOn ?? node.startOn ?? "미정";
      const label = titles.get(node.title)! > 1 ? [node.title, section, date, assignee].join(" · ") : node.title;
      const ordinal = (used.get(label) ?? 0) + 1;
      used.set(label, ordinal);
      const suffix = ordinal > 1 ? " (" + ordinal + ")" : "";
      return { node, label: label + suffix, heading: node.title + suffix, section, assignee, date };
    });
  }, [groups, classification]);

  const tipId = useId();
  const tip = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const active = !disabled && anchor && entries.find(entry => entry.node.id === anchor.dataset.bandId);
  const closeTimer = useRef<number | undefined>(undefined);
  const holdTimer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  function show(button: HTMLButtonElement) {
    window.clearTimeout(closeTimer.current);
    setAnchor(button);
  }
  function leave() {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setAnchor(current => current === document.activeElement ? current : null);
    }, 150);
  }
  useEffect(() => () => {
    window.clearTimeout(closeTimer.current);
    window.clearTimeout(holdTimer.current);
  }, []);
  useLayoutEffect(() => {
    const panel = tip.current;
    if (!active || !anchor || !panel) return;
    const place = () => {
      panel.hidden = false;
      const list = anchor.closest("ul")?.getBoundingClientRect();
      const box = anchor.getBoundingClientRect();
      panel.hidden = !list || box.bottom <= list.top || box.top >= list.bottom || !placeCalendarPanel(panel, anchor);
    };
    const outside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !anchor.contains(event.target)) setAnchor(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault(); setAnchor(null);
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [active, anchor]);

  if (!entries.length) return null;
  return <nav className="work-map-band-index" aria-label="띠 업무 바로가기">
    <strong>띠 업무 바로가기</strong>
    <ul>{entries.map(({ node, label }) => <li key={node.id}>
      <button type="button" disabled={disabled} data-band-id={node.id}
        aria-label={label + " 위치로 이동"} aria-current={node.id === selectedId ? "location" : undefined}
        aria-describedby={active && active.node.id === node.id ? tipId : undefined}
        onFocus={event => show(event.currentTarget)} onBlur={leave}
        onPointerEnter={event => { if (event.pointerType !== "touch") show(event.currentTarget); }}
        onPointerLeave={event => { if (event.pointerType !== "touch") leave(); }}
        onPointerDown={event => {
          held.current = false;
          if (event.pointerType !== "touch") return;
          const button = event.currentTarget;
          window.clearTimeout(holdTimer.current);
          holdTimer.current = window.setTimeout(() => { held.current = true; show(button); }, 450);
        }}
        onPointerUp={() => window.clearTimeout(holdTimer.current)}
        onPointerCancel={() => window.clearTimeout(holdTimer.current)}
        onContextMenu={event => { if (held.current || ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch")) event.preventDefault(); }}
        onClick={event => {
          if (held.current && event.detail) { held.current = false; return; }
          setAnchor(null);
          onJump(node);
        }}>{node.title}</button>
    </li>)}</ul>
    {active && createPortal(<div ref={tip} id={tipId} role="tooltip" className="work-map-band-tip"
      onPointerEnter={() => window.clearTimeout(closeTimer.current)} onPointerLeave={leave}>
      <strong>{active.heading}</strong>
      <dl>
        <dt>대분류</dt><dd>{active.section}</dd>
        <dt>담당자</dt><dd>{active.assignee}</dd>
        <dt>일정</dt><dd>{active.date}</dd>
      </dl>
    </div>, anchor?.closest(".work-map[data-full-view]") ?? document.body)}
  </nav>;
}
