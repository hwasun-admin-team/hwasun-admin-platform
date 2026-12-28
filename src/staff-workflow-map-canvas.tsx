import type { MapDotPreview } from "./use-work-map-dot-preview";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref, type ReactNode } from "react";
import {
  mapNodeHeight, mapNodeWidth,
  type WorkMapGroup, type MapPosition,
} from "./staff-workflow-map-layout";
import type { WorkflowMapEdge, WorkflowMapNode } from "./staff-workflow-map";
import { autoBoard, boardImpact, mapDescendantLabel, routeBoard, type BoardImpact, type BoardPoint, type BoardPositions } from "./staff-workflow-map-geometry";
import { categoryPalette, mapCategoryLayout, matchesClassifiedNode, type MapClassifications } from "./staff-workflow-map-categories";
import { dragBoardPath } from "./staff-workflow-map-routing";
import { moveChartPeer, type ChartPeerGroup } from "./staff-workflow-chart-order";
import { useChartOrder } from "./use-staff-workflow-chart-order";
import { layoutHierarchy, type ChartOrientation } from "./staff-workflow-map-chart-layout";
import { arrangeBoardBranch, type BoardArrangement } from "./staff-workflow-map-arrange";
import { useChartCamera, visibleRect, type CanvasMode } from "./staff-workflow-map-camera";
import { useMapSurface } from "./staff-workflow-map-surface";
import { MapDrawing } from "./staff-workflow-map-drawing";
import { MapRenameField, type CardRename } from "./staff-workflow-map-rename-field";
import "./staff-workflow-map-canvas.css";
import "./staff-workflow-map-chart.css";
import { workflowDotRecurrenceLabels, workflowStatusLabels } from "./staff-workflow-model";

const mapKindNames = { expense: "지출 최종업무", band: "띠 업무", stage: "진행 단계", dot: "점 업무", occurrence: "날짜별 업무" } as const;
export function mapKindName(node: WorkflowMapNode) {
  if (node.childIndex != null && node.kind !== "occurrence") return node.kind === "band" ? "체크 항목(띠)" : "체크 항목(점)";
  if (node.dotKey) return "단계별 점 업무";
  return mapKindNames[node.kind];
}
const repeatNames = { daily: "매일", weekly: "매주", monthly: "매월" } as const;
export function mapCadence(node: WorkflowMapNode) {
  if (node.dotKey) return workflowDotRecurrenceLabels[node.recurrence ?? "once"];
  return node.repeat ? repeatNames[node.repeat] : node.recurring ? "반복" : "";
}
export function mapNodeState(node: WorkflowMapNode) {
  if (node.scheduled) return "예정 회차";
  if (node.stageStatus) return workflowStatusLabels[node.stageStatus];
  if (node.done) return "완료";
  return "";
}
export function MapMark({ kind, color }: { kind: WorkflowMapNode["kind"]; color?: string }) {
  return <span className="work-map-mark" aria-hidden="true" data-kind={kind} style={color ? { backgroundColor: color } : undefined} />;
}
function MapNodeCard({ node, sameName, selected, checked, impact, relation, dragging, hit, disabled, onSelect, onKeyDown, onPointerDown, orderShortcut, chartMode, dotPreview, evidenceLinks = 0, materialCaseId }: {
  materialCaseId?: string; sameName?: number;
  node: WorkflowMapNode; selected: boolean; checked?: boolean; impact?: BoardImpact; relation?: BoardImpact; dragging?: boolean; hit: boolean; disabled: boolean;
  onSelect: (node: WorkflowMapNode, event: MouseEvent<HTMLButtonElement>) => void; evidenceLinks?: number;
  chartMode: boolean; orderShortcut?: string; dotPreview?: MapDotPreview;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  const state = mapNodeState(node);
  const materialCount = node.rollupMaterialCount ?? node.materialCount;
  const pending = node.id === "duty:" + node.dutyId && node.unlinked && node.kind !== "expense";
  const qualifier = sameName && "같은 이름 " + sameName + "번";
  const meta = [node.date ?? node.dueOn, qualifier, mapCadence(node), state, pending ? "연결 대기" : ""].filter(Boolean).join(" · ");
  return <button type="button" className="work-map-node" data-node-id={node.id} data-node-kind={node.kind}
    data-stage-target={materialCaseId && node.caseId === materialCaseId && node.kind === "stage" &&
      node.stageStatus !== "skipped" && node.stageStatus !== "not_applicable" ? node.stepKey : undefined}
    data-title={node.title} data-done={node.done || undefined} data-match={hit || undefined}
    data-checked={checked || undefined} data-impact={impact} data-relation={relation} data-dragging={dragging || undefined}
    aria-pressed={selected || !!checked} disabled={disabled} title={[node.title, meta, orderShortcut && "같은 종류의 카드 위로 끌어서 순서 변경 (" + orderShortcut + ")"].filter(Boolean).join(" · ")}
    aria-keyshortcuts={chartMode ? [orderShortcut, "F2"].filter(Boolean).join(" ") : "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown F2"}
    aria-label={[mapKindName(node), node.title, node.date, qualifier, materialCount ? "자료 " + materialCount + "건" : evidenceLinks ? "증빙 연결 " + evidenceLinks + "곳" : ""].filter(Boolean).join(" · ")}
    aria-controls={dotPreview?.anchor?.dataset.nodeId === node.id ? dotPreview.panelId : undefined}
    onPointerEnter={dotPreview && (event => { if (event.pointerType !== "touch" && !event.buttons) dotPreview.offer(event.currentTarget); })}
    onPointerLeave={dotPreview?.leave}
    onFocus={dotPreview && (event => { if (event.currentTarget.matches(":focus-visible")) dotPreview.offer(event.currentTarget); })}
    onBlur={dotPreview?.leave}
    onClick={event => onSelect(node,event)} onKeyDown={onKeyDown} onPointerDown={onPointerDown}>
    <span className="work-map-kind"><MapMark kind={node.kind} color={node.color} />{mapKindName(node)}
      {(materialCount > 0 || evidenceLinks > 0) && <span className="work-map-file-count">
        {materialCount > 0 ? "자료 " + materialCount : "증빙 연결 " + evidenceLinks}</span>}</span>
    <strong>{node.important && <span aria-label="중요">★ </span>}{node.title}</strong>
    {meta && <small>{meta}</small>}
  </button>;
}

export function MapIsolates({ nodes, selectedId, disabled, onSelect }: {
  nodes: WorkflowMapNode[]; selectedId?: string; query?: string; disabled: boolean; onSelect: (node: WorkflowMapNode) => void;
}) {
  return <details className="work-map-shortcuts"><summary>연결 없는 업무 {nodes.length}개</summary>
    <ul>{nodes.map(node => <li key={node.id}><button type="button" disabled={disabled} aria-pressed={selectedId === node.id}
      onClick={() => onSelect(node)}>{node.title}</button></li>)}</ul></details>;
}

export type MapCanvasHandle = {
  arrange: (rootId: string) => BoardArrangement | undefined;
  revealArrangement: (arrangement: BoardArrangement) => void;
  reveal: (nodeId: string) => void;
  focus: (nodeId: string) => void;
};
type Drag = {
  node: WorkflowMapNode; pointerId: number; start: BoardPoint; last: BoardPoint; grab: BoardPoint;
  ids: Set<string>; active: boolean; dirty: boolean; element: HTMLButtonElement; scrollers: HTMLElement[]; slotKey?: string;
};
const emptyPositions: BoardPositions = {};
const emptySelection: ReadonlySet<string> = new Set();

export function MapCanvas({ chartAccountKey, orientation, onOrientationChange, hierarchyEdges, group, inspectedImpact, duplicateNumbers, classification, day, query, selectedId, disabled, onSelect, onSelectEdge, positions = emptyPositions, onMove,
  checkedIds = emptySelection, multiSelect, onToggle, onDropNode, layoutRootId, canvasRef, onPulse, mode = "board", scopeId, bandIndex,
  onSelectArea, onRename, canRename, titleLimit, onRenameStart, onRenameEnd, dotPreview, materialCaseId }: {
  materialCaseId?: string;
  inspectedImpact?: ReturnType<typeof boardImpact>;
  duplicateNumbers: ReadonlyMap<string, number>;
  dotPreview?: MapDotPreview;
  orientation: ChartOrientation; onOrientationChange: (direction: ChartOrientation) => void; hierarchyEdges: readonly WorkflowMapEdge[];
  chartAccountKey: string; bandIndex?: ReactNode;
  group: WorkMapGroup; classification: MapClassifications; day: string; query: string; selectedId?: string; disabled: boolean; onSelect: (node: WorkflowMapNode, linkId?: string, keyboard?: boolean) => void;
  onSelectEdge: (edge: WorkflowMapEdge) => void;
  mode?: CanvasMode; scopeId?: string; onSelectArea?: (ids: string[], additive: boolean) => void;
  canRename?: (node: WorkflowMapNode) => boolean; onRename?: CardRename["save"]; titleLimit?: (node: WorkflowMapNode) => number;
  onRenameStart?: (node: WorkflowMapNode) => void; onRenameEnd?: () => void;
  positions?: BoardPositions; onMove?: (changed: Record<string, BoardPoint>) => void;
  checkedIds?: ReadonlySet<string>; multiSelect?: boolean; onToggle?: (node: WorkflowMapNode) => void;
  onDropNode?: (node: WorkflowMapNode, clientX: number, clientY: number) => boolean;
  layoutRootId?: string; canvasRef?: Ref<MapCanvasHandle>; onPulse?: (node: WorkflowMapNode, upstream: number, downstream: number) => void;
}) {
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [edit, setEdit] = useState<CardRename>();
  const [relationId, setRelationId] = useState(selectedId);
  const lastClickedCard = useRef<string | undefined>(undefined);
  const localFocus = useRef<string | undefined>(undefined);
  const [pulse, setPulse] = useState<{ id: string; version: number }>();
  const [dragPreview, setDragPreview] = useState<{ ids: Set<string>; dx: number; dy: number; targetId?: string }>();
  const [orderNotice, setOrderNotice] = useState("");
  const { chartOrder, updateChartOrder } = useChartOrder(chartAccountKey);
  const root = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null), frame = useRef(0), suppressClick = useRef(false);
  const arrow = useId().replace(/[^a-z0-9_-]/gi, "");
  const focusedDate = group.nodes.find(node => node.id === selectedId && node.kind === "occurrence")?.id;
  const layout = useMemo(() => autoBoard(group, day, query, focusedDate, limits), [group, day, query, focusedDate, limits]);
  const hierarchy = useMemo(() => mode === "chart" ? layoutHierarchy(layout.positions, layout.edges, {
    orientation, order: chartOrder, classification, allEdges: hierarchyEdges,
  }) : undefined, [mode, layout, orientation, chartOrder, classification, hierarchyEdges]);
  const palette = useMemo(() => categoryPalette(classification), [classification]);
  const areas = useMemo(() => mapCategoryLayout(hierarchy?.positions ?? layout.positions, hierarchy ? null : positions, classification, palette),
    [hierarchy, layout.positions, positions, classification, palette]);
  const {positions:placed, bounds} = areas;
  const byId = useMemo(() => new Map(placed.map(point => [point.node.id,point])), [placed]);
  const first = byId.get(selectedId ?? "") ?? byId.get(layoutRootId ?? "") ?? placed.find(p => p.node.kind === "expense") ?? placed[0];
  const lines = useMemo(() => routeBoard(placed, layout.edges, mode, orientation), [placed, layout.edges, mode, orientation]);
  const surfaceBusy = useRef(false);
  const cameraScope = mode === "chart" ? JSON.stringify([scopeId ?? group.id, orientation]) : (scopeId ?? group.id);
  const lens = useChartCamera({view:root,sheet}, mode, bounds, bounds, cameraScope, first, () => !!drag.current || surfaceBusy.current, orientation);
  const surface = useMapSurface({view:root,sheet}, mode, bounds, placed, lens, !disabled && !edit, !!multiSelect, surfaceBusy, onSelectArea);
  const activeId = byId.has(relationId ?? "") ? relationId : undefined;
  const relation = useMemo(() => !activeId ? undefined : activeId === inspectedImpact?.id ? inspectedImpact
    : boardImpact(group, activeId), [group,activeId,inspectedImpact]);
  const impact = pulse?.id === activeId ? relation : undefined;
  const drawing = useMemo(() => {
    if (!relation || mode !== "chart") return lines;
    const traced: typeof lines = [];
    const remaining: typeof lines = [];
    for (const line of lines) (relation.edges.has(line.edge.id) ? traced : remaining).push(line);
    return remaining.concat(traced);
  }, [lines,relation,mode]);
  const isolated = useMemo(() => {
    const connected = new Set(group.edges.flatMap(edge => [edge.parentId,edge.childId]));
    return group.nodes.filter(node => !connected.has(node.id));
  }, [group]);
  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(undefined), 1050);
    return () => clearTimeout(timer);
  }, [pulse]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  useEffect(() => {
    setRelationId(selectedId);
    if (selectedId && selectedId !== localFocus.current) {
      setPulse(current => ({id:selectedId, version:(current?.version ?? 0) + 1}));
    }
    if (!selectedId) setPulse(undefined);
    localFocus.current = undefined;
  }, [selectedId]);
  function showImpact(node: WorkflowMapNode) {
    setRelationId(node.id);
    localFocus.current = node.id;
    setPulse(current => ({ id:node.id, version:(current?.version ?? 0)+1 }));
    if (onPulse) {
      const traced = boardImpact(group,node.id);
      onPulse(node,traced.upstream,traced.downstream);
    }
  }
  function choose(node: WorkflowMapNode, event?: MouseEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (suppressClick.current && event?.detail) { suppressClick.current = false; return; }
    const doubleClick = event && event.detail > 1 && lastClickedCard.current === node.id;
    lastClickedCard.current = event?.detail ? node.id : undefined;
    if (doubleClick) {
      if (event.detail === 2 && !multiSelect && !event.ctrlKey && !event.metaKey) openRename(node.id);
      return;
    }
    showImpact(node);
    if (onToggle && (multiSelect || event?.ctrlKey || event?.metaKey)) { onToggle(node); return; }
    onSelect(node, undefined, event?.detail === 0);
  }
  function reveal(nodeId: string) {
    const point = byId.get(nodeId), view = root.current;
    if (!point || !view) return;
    if (mode === "chart") {
      const c = lens.camera.current;
      lens.paint({...c, x:view.clientWidth / 2 - (point.left - bounds.x + mapNodeWidth / 2) * c.zoom,
        y:view.clientHeight / 2 - (point.top - bounds.y + mapNodeHeight / 2) * c.zoom});
      return;
    }
    view.scrollLeft = point.left - bounds.x + mapNodeWidth / 2 - view.clientWidth / 2;
    view.scrollTop = point.top - bounds.y + mapNodeHeight / 2 - view.clientHeight / 2;
  }
  const anchor = useRef({ first, reveal });
  anchor.current = { first, reveal };
  useLayoutEffect(() => {
    const viewport = root.current;
    if (!viewport || mode !== "board") return;
    const center = () => { const target = anchor.current; if (target.first && !drag.current) target.reveal(target.first.node.id); };
    center();
  }, [group.id, scopeId, mode, !!first]);

  function openRename(id: string) {
    const node = byId.get(id)?.node;
    if (!node || disabled || !onRename || !canRename?.(node)) return;
    onRenameStart?.(node);
    setEdit({node, save:onRename, limit:titleLimit?.(node) ?? 200});
    if (mode === "chart" && lens.camera.current.zoom < .85) lens.fit([byId.get(id)!]);
  }
  function closeRename() {
    const id = edit?.node.id;
    setEdit(undefined); onRenameEnd?.();
    if (id) requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>(`button[data-node-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true}));
  }
  function changedOnly(next: Record<string, BoardPoint>) {
    const changes: Record<string, BoardPoint> = {};
    for (const [id, coords] of Object.entries(next)) {
      const stored = areas.raw.get(id);
      if (stored && (stored.left !== coords.x || stored.top !== coords.y)) {
        changes[id] = coords;
      }
    }
    return changes;
  }
  useImperativeHandle(canvasRef, () => ({
    reveal, focus(id) {
      const button = root.current?.querySelector<HTMLButtonElement>(`button[data-node-id="${CSS.escape(id)}"]`);
      if (button) { reveal(id); button.focus({preventScroll:true}); root.current?.scrollIntoView({block:"nearest", inline:"nearest"}); }
    },
    arrange(id) {
      if (mode !== "board") return;
      const result = arrangeBoardBranch(id, hierarchyEdges, areas.lanes);
      const anchor = areas.raw.get(id);
      if (!result || !anchor || !Object.keys(result.coordinates).length) return result;
      const saved = positions[id];
      if (saved?.x === anchor.left && saved.y === anchor.top) return result;
      // A saved child can displace an unsaved root. Releasing that child's old
      // spot must not make the root jump back to an earlier default position.
      const after = mapCategoryLayout(layout.positions, {...positions, ...result.coordinates}, classification, palette).raw.get(id);
      if (after && (after.left !== anchor.left || after.top !== anchor.top))
        result.coordinates[id] = { x:anchor.left, y:anchor.top };
      return result;
    },
    revealArrangement({rootId, ids}) {
      const view = root.current, selected = byId.get(rootId);
      if (mode !== "board" || !view || !selected) return;
      const visible = ids.flatMap(id => byId.get(id) ?? []);
      const rect = visibleRect(visible);
      // The whiteboard uses native scrolling. Center the group on axes where
      // it fits, and keep its root inside the viewport on smaller screens.
      const offset = (start: number, size: number, card: number, cardSize: number, viewport: number) =>
        Math.min(card - 12, Math.max(card + cardSize + 12 - viewport, start + size / 2 - viewport / 2));
      view.scrollLeft = offset(rect.x, rect.width, selected.left, mapNodeWidth, view.clientWidth) - bounds.x;
      view.scrollTop = offset(rect.y, rect.height, selected.top, mapNodeHeight, view.clientHeight) - bounds.y;
      view.scrollIntoView({block:"nearest", inline:"nearest"});
    },
  }));
  const evidenceLinks = useMemo(() => {
    const counts = new Map<string, number>();
    for (const edge of group.edges) if (edge.link && edge.link.materialCount > 0) counts.set(edge.childId, (counts.get(edge.childId) ?? 0) + 1);
    return counts;
  }, [group]);
  function deltaAt(item: Drag, client: BoardPoint) {
    const point = byId.get(item.node.id)!, world = surface.toWorld(client);
    return { x:world.x-item.grab.x-point.left, y:world.y-item.grab.y-point.top };
  }
  function chartTarget(item: Drag, client: BoardPoint) {
    const slot = hierarchy?.slots.get(item.node.id), view = root.current;
    if (!slot || slot.key !== item.slotKey || !view) return;
    const rect = view.getBoundingClientRect();
    if (client.x < rect.left || client.x >= rect.right || client.y < rect.top || client.y >= rect.bottom) return;
    const world = surface.toWorld(client);
    return slot.ids.find(id => {
      if (id === item.node.id) return false;
      const other = byId.get(id);
      return other && world.x >= other.left && world.x <= other.left + mapNodeWidth &&
        world.y >= other.top && world.y <= other.top + mapNodeHeight;
    });
  }
  function reorder(slot: ChartPeerGroup, source: WorkflowMapNode, target: string) {
    const persisted = updateChartOrder(order => moveChartPeer(order, slot, source.id, target));
    setOrderNotice(source.title + " · " + slot.ids.length + "개 중 " + (slot.ids.indexOf(target) + 1) +
      "번째로 이동했습니다." + (persisted ? "" : " 이 창에서만 적용됩니다."));
  }
  function updatePreview() {
    const item = drag.current;
    if (!item?.active || !sheet.current || !byId.has(item.node.id)) return;
    const delta = deltaAt(item,item.last);
    setDragPreview({ ids: mode === "chart" ? new Set([item.node.id]) : item.ids, dx:delta.x,dy:delta.y, targetId:chartTarget(item,item.last) });
  }
  function autoPan() {
    const item = drag.current, view = root.current;
    if (!item?.active || !view) return;
    const rect = view.getBoundingClientRect(), p = item.last;
    const speed = (offset: number, size: number) => offset < 24 ? -10 : offset > size-24 ? 10 : 0;
    let scrolled = false;
    if (p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom) {
      const left = view.scrollLeft, top = view.scrollTop;
      const dx = speed(p.x-rect.left,rect.width), dy = speed(p.y-rect.top,rect.height);
      if (mode === "chart" && (dx || dy)) {
        const c = lens.camera.current;
        lens.paint({...c, x:c.x-dx, y:c.y-dy}); scrolled = true;
      } else if (mode === "board") {
        view.scrollBy(dx,dy);
        scrolled = left !== view.scrollLeft || top !== view.scrollTop;
      }
    }
    // Registration targets can be above the board in a scrolled mobile workspace.
    if (!scrolled) {
      for (const container of item.scrollers) {
        const page = container === document.scrollingElement;
        const area = page ? { top:0, height:window.innerHeight } : container.getBoundingClientRect();
        const motion = speed(p.y-area.top,area.height);
        if (!motion) continue;
        // Keep the target under the pointer when the tray borders the window.
        if (document.elementFromPoint(p.x,p.y)?.closest("[data-map-register-drop]")) break;
        const old = container.scrollTop;
        container.scrollTop += motion;
        if (container.scrollTop !== old) { scrolled = true; break; }
      }
    }
    if (scrolled || item.dirty) { item.dirty = false; updatePreview(); }
    frame.current = requestAnimationFrame(autoPan);
  }
  function begin(event: PointerEvent<HTMLButtonElement>, point: MapPosition) {
    if (event.button !== 0 || !event.isPrimary || disabled || drag.current || !onMove && !onDropNode && !hierarchy?.slots.has(point.node.id)) return;
    const world = surface.toWorld({x:event.clientX, y:event.clientY});
    const ids = checkedIds.has(point.node.id) ? new Set(checkedIds) : new Set([point.node.id]);
    const pos = { x:event.clientX, y:event.clientY };
    const scrollers: HTMLElement[] = [];
    for (let el = root.current?.parentElement; el; el = el.parentElement) {
      if (el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight)
        scrollers.push(el);
    }
    suppressClick.current = false;
    drag.current = { node:point.node,pointerId:event.pointerId,start:pos,last:pos,grab:{ x:world.x-point.left,y:world.y-point.top },ids,active:false,dirty:false,element:event.currentTarget,scrollers, slotKey:hierarchy?.slots.get(point.node.id)?.key };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const item = drag.current;
    if (!item || item.pointerId !== event.pointerId) return;
    item.last = { x:event.clientX,y:event.clientY };
    if (!item.active) {
      if (Math.hypot(item.last.x-item.start.x,item.last.y-item.start.y) < (event.pointerType === "touch" ? 7 : 4)) return;
      item.active = true;
      if (mode === "chart") lens.holdView();
      frame.current = requestAnimationFrame(autoPan);
    }
    event.preventDefault();
    item.dirty = true;
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const item = drag.current;
    if (!item || item.pointerId !== event.pointerId) return;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    if (item.element.hasPointerCapture(event.pointerId)) item.element.releasePointerCapture(event.pointerId);
    setDragPreview(undefined);
    if (!item.active) return;
    suppressClick.current = true;
    if (cancel || disabled || !byId.has(item.node.id) || !sheet.current) return;
    if (onDropNode?.(item.node,event.clientX,event.clientY)) return;
    if (mode === "chart") {
      const target = chartTarget(item, { x:event.clientX, y:event.clientY });
      const slot = hierarchy?.slots.get(item.node.id);
      if (slot && target) reorder(slot, item.node, target);
      return;
    }
    const updates = changedOnly(areas.move(item.ids,deltaAt(item,{ x:event.clientX,y:event.clientY })));
    if (Object.keys(updates).length) onMove?.(updates);
  }
  function navigate(event: KeyboardEvent<HTMLButtonElement>, point: MapPosition) {
    if (event.key === "F2" && onRename && canRename?.(point.node)) {
      event.preventDefault(); openRename(point.node.id); return;
    }
    if (event.key === "Escape" && drag.current) {
      const item = drag.current;
      drag.current = null;
      cancelAnimationFrame(frame.current);
      suppressClick.current = item.active;
      if (item.element.hasPointerCapture(item.pointerId)) item.element.releasePointerCapture(item.pointerId);
      setDragPreview(undefined);
      event.preventDefault();
      return;
    }
    const directions: Record<string,BoardPoint> = { ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1} };
    const direction = directions[event.key];
    if (!direction || disabled) return;
    if (mode === "chart" && event.altKey) {
      event.preventDefault();
      const slot = hierarchy?.slots.get(point.node.id);
      const offset = orientation === "horizontal" ? direction.y : direction.x;
      if (slot && offset) {
        const target = slot.ids[slot.ids.indexOf(point.node.id) + offset];
        if (target) {
          lens.holdView();
          reorder(slot, point.node, target);
          requestAnimationFrame(() => anchor.current.reveal(point.node.id));
        }
      }
      return;
    }
    if (mode === "board" && event.altKey && onMove) {
      event.preventDefault();
      const updates = changedOnly(areas.move(checkedIds.has(point.node.id) ? checkedIds : new Set([point.node.id]),
        { x:direction.x*(event.shiftKey ? mapNodeWidth+16 : 24), y:direction.y*(event.shiftKey ? mapNodeHeight+16 : 24) }));
      if (Object.keys(updates).length) onMove(updates);
      return;
    }
    const next = placed.filter(p => direction.x*(p.left-point.left)+direction.y*(p.top-point.top) > 0).sort((a,b) => {
      const cost = (p: MapPosition) => Math.abs(direction.x ? p.left-point.left : p.top-point.top)
        + Math.abs(direction.x ? p.top-point.top : p.left-point.left)*3;
      return cost(a)-cost(b);
    })[0];
    if (!next) return;
    event.preventDefault();
    if (mode === "chart") reveal(next.node.id);
    root.current?.querySelector<HTMLButtonElement>(`button[data-node-id="${CSS.escape(next.node.id)}"]`)?.focus();
  }
  const goal = first?.node;
  const chartMode = mode === "chart";
  const transfer = chartMode && dragPreview && drag.current ? byId.get(drag.current.node.id) : undefined;
  function fitInView(selection?: MapPosition[]) {
    lens.fit(selection);
    root.current?.scrollIntoView({block:"nearest"});
  }
  const chosen = placed.filter(p => checkedIds.size ? checkedIds.has(p.node.id) : selectedId === p.node.id);
  const inkKey = "staff-workflow:board-ink:v1:" + JSON.stringify([chartAccountKey, scopeId ?? group.id]);
  return <div className="work-map-constellation" data-mode={mode} data-orientation={chartMode ? orientation : undefined} onClickCapture={event => {
    // Touch browsers can count a shortcut and the newly centered card as a
    // double click when they occupy the same place on the screen.
    if (!(event.target instanceof Element) || !event.target.closest("button.work-map-node")) lastClickedCard.current = undefined;
  }}>
    {bandIndex}
    {!chartMode && <MapDrawing key={inkKey} storageKey={inkKey} sheet={sheet} bounds={bounds} blocked={disabled || !!edit} />}
    {chartMode && <div className="work-map-chart-tools" role="group" aria-label="조직도 탐색">
      <label className="work-map-chart-direction">배치 방향
        <select value={orientation} disabled={disabled || !!edit}
          onChange={event => onOrientationChange(event.target.value === "vertical" ? "vertical" : "horizontal")}>
          <option value="horizontal">가로형</option><option value="vertical">세로형</option>
        </select>
      </label>
      <div className="work-map-chart-magnifier">
        <button type="button" aria-label="조직도 축소" onClick={() => lens.zoomBy(1 / 1.35)}>−</button>
        <output ref={lens.readout} aria-label="조직도 확대 비율" aria-live="off">100%</output>
        <button type="button" aria-label="조직도 확대" onClick={() => lens.zoomBy(1.35)}>＋</button>
      </div>
      {!!Object.keys(chartOrder).length && <button type="button" disabled={disabled} onClick={() => {
        const persisted = updateChartOrder(() => ({}));
        setOrderNotice(persisted ? "내 조직도 배치를 초기화했습니다." : "이 창의 조직도 배치를 초기화했습니다.");
      }}>내 배치 초기화</button>}
      <button type="button" onClick={() => fitInView()}>전체 맞춤</button>
      <button type="button" disabled={!chosen.length} onClick={() => fitInView(chosen)}>선택 맞춤</button>
      <small id={arrow + "-gestures"} className="work-map-chart-gestures">
        <span>왼쪽 드래그로 영역 선택 · 휠 버튼이나 오른쪽 드래그로 이동</span>
        <span>빈 곳을 밀어 이동 · 여러 개 선택을 켜고 밀어 영역 선택</span>
      </small>
    </div>}
    <div ref={root} className="work-map-scroll" role="group" aria-label={(goal?.title ?? "업무") + " 연결도"}
      aria-describedby={chartMode ? arrow + "-gestures" : undefined}
      onPointerDownCapture={dotPreview?.dismiss} onWheelCapture={dotPreview?.dismiss}
      data-area-mode={multiSelect || undefined} tabIndex={chartMode ? 0 : undefined}
      onContextMenu={event => {
        if (chartMode && !edit && !disabled && event.button === 2) event.preventDefault();
      }}
      onAuxClick={event => {
        if (chartMode && !edit && !disabled && (event.button === 1 || event.button === 2)) event.preventDefault();
      }}
      onPointerDown={surface.start} onPointerMove={event => { if (!surface.move(event)) movePointer(event); }}
      onPointerUp={event => { if (!surface.finish(event)) finish(event); }}
      onPointerCancel={event => { if (!surface.finish(event,true)) finish(event,true); }}
      onLostPointerCapture={event => { if (!surface.finish(event,true)) finish(event,true); }}
      onFocusCapture={event => {
        if (!chartMode || !(event.target instanceof HTMLButtonElement) || !event.target.dataset.nodeId ||
            !event.target.matches(":focus-visible")) return;
        const button = event.target.getBoundingClientRect(), view = event.currentTarget.getBoundingClientRect();
        if (button.right < view.left || button.left > view.right || button.bottom < view.top || button.top > view.bottom)
          reveal(event.target.dataset.nodeId);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && surface.cancel()) { event.preventDefault(); return; }
        if (!chartMode || event.target !== event.currentTarget) return;
        const c = lens.camera.current;
        const pan: Record<string, BoardPoint> = {ArrowRight:{x:-80,y:0},ArrowLeft:{x:80,y:0},ArrowUp:{x:0,y:80},ArrowDown:{x:0,y:-80}};
        if (pan[event.key]) lens.paint({...c,x:c.x+pan[event.key].x,y:c.y+pan[event.key].y});
        else if (event.key === "+" || event.key === "=") lens.zoomBy(1.35);
        else if (event.key === "-") lens.zoomBy(1 / 1.35);
        else if (event.key === "Home") lens.fit();
        else return;
        event.preventDefault();
      }}>
      <div ref={sheet} className="work-map-sheet" style={{ width: bounds.width, height: bounds.height }}>
        {areas.frames.map(box => <div key={box.key} className="work-map-category-area" role="group" aria-label={box.label + " 대분류 영역"}
          style={{left:box.x-bounds.x,top:box.y-bounds.y,width:box.width,height:box.height,
            backgroundColor:`hsl(${box.hue} var(--map-area-fill, 48% 91% / .86))`, borderColor:`hsl(${box.hue} var(--map-area-border, 32% 73%))`}}>
          <span>{box.label}</span>
        </div>)}
        <svg className="work-map-lines" aria-label="업무 연결선" style={chartMode ? undefined : {width:bounds.width,height:bounds.height}}
          viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}>
          <defs>{["recorded", "plan", "muted", "relation"].map(type => <marker key={type} id={arrow + type}
            viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto">
            <path className={"work-map-arrow-" + type} d="M0 0 L8 4 L0 8 Z" />
          </marker>)}</defs>
          {drawing.map(line => {
            const { edge, parent, child } = line;
            const fromDrag = dragPreview?.ids.has(parent.id), toDrag = dragPreview?.ids.has(child.id);
            let path = line.path;
            const together = !chartMode && fromDrag && toDrag && dragPreview;
            if (!chartMode && !together && (fromDrag || toDrag) && dragPreview) {
              const moved = (id: string, moving?: boolean) => {
                const p = byId.get(id)!;
                return moving ? {...p, left:p.left + dragPreview.dx, top:p.top + dragPreview.dy} : p;
              };
              path = dragBoardPath(line, moved(parent.id, fromDrag), moved(child.id, toDrag));
            }
            const active = selectedId === edge.parentId || selectedId === edge.childId;
            const type = edge.kind === "recorded" ? "recorded" : edge.kind === "occurrence" ? "muted" : edge.kind === "related" ? "peer" : "plan";
            return <g key={edge.id} transform={together ? `translate(${together.dx} ${together.dy})` : undefined}><path aria-hidden="true" d={path} className={"work-map-line work-map-line-" + type}
              data-parent-id={edge.parentId} data-child-id={edge.childId} data-link-kind={edge.kind} data-active={active || undefined}
              data-dragging={fromDrag || toDrag || undefined}
              data-relation={relation?.edges.get(edge.id)} data-impact={impact?.edges.get(edge.id)} data-pulse={(pulse?.version ?? 0) % 2}
              markerEnd={chartMode || type === "peer" ? undefined : "url(#" + arrow + (relation?.edges.has(edge.id) ? "relation" : type) + ")"} />
              {(edge.link || edge.dotReference || edge.kind === "related") && <path className="work-map-edge-target" d={path} role="button" tabIndex={disabled ? -1 : 0}
                aria-disabled={disabled} aria-label={["연결 보기", parent.title, child.title, edge.link?.occurrenceOn].filter(Boolean).join(" · ")}
                onClick={event => { if (!disabled && (!event.detail || !surface.shouldIgnoreEdgeClick())) onSelectEdge(edge); }}
                onKeyDown={event => { if (!disabled && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault(); onSelectEdge(edge);
                } }} />}</g>;
          })}
        </svg>
        {placed.map(point => {
          const node = point.node, dragging = !chartMode && !!dragPreview?.ids.has(node.id), editing = edit?.node.id === node.id;
          return <div key={node.id} className="work-map-position" data-pulse={(pulse?.version ?? 0)%2}
            data-drop-peer={dragPreview && drag.current?.slotKey && node.id !== drag.current.node.id && hierarchy?.slots.get(node.id)?.key === drag.current.slotKey || undefined}
            data-drop-target={chartMode && dragPreview?.targetId === node.id || undefined}
            data-dragging={dragging || undefined} data-editing={editing || undefined} style={{ left:point.left-bounds.x,top:point.top-bounds.y,width:mapNodeWidth,height:mapNodeHeight,
              transform:dragging ? `translate(${dragPreview!.dx}px,${dragPreview!.dy}px)` : undefined }}>
            {editing ? <MapRenameField edit={edit} onClose={closeRename} /> : <MapNodeCard node={node} sameName={duplicateNumbers.get(node.id)} dotPreview={node.kind === "dot" && !edit ? dotPreview : undefined} chartMode={chartMode} selected={selectedId === node.id} checked={checkedIds.has(node.id)}
              impact={impact?.nodes.get(node.id)} relation={relation?.nodes.get(node.id)} dragging={dragging} hit={!!query && matchesClassifiedNode(node,query,classification)}
              orderShortcut={hierarchy?.slots.has(node.id) ? (orientation === "horizontal" ? "Alt+ArrowUp Alt+ArrowDown" : "Alt+ArrowLeft Alt+ArrowRight") : undefined}
              evidenceLinks={evidenceLinks.get(node.id)} disabled={disabled} onSelect={choose} materialCaseId={materialCaseId}
              onPointerDown={event => begin(event,point)} onKeyDown={event => navigate(event,point)} />}
            {selectedId === node.id && !multiSelect && !editing && <button type="button" className="work-map-impact-trigger"
              aria-label={"영향 범위 확인 · " + node.title} title="영향 범위 확인" disabled={disabled}
              onClick={() => showImpact(node)}>↗</button>}
          </div>;
        })}
        {transfer && dragPreview && <div className="work-map-chart-transfer" aria-hidden="true"
          style={{left:transfer.left-bounds.x+dragPreview.dx,top:transfer.top-bounds.y+dragPreview.dy,width:mapNodeWidth}}>
          <small>{dragPreview.targetId ? "이 위치로 이동" : drag.current?.slotKey ? "같은 종류의 카드로 이동" : "캘린더 등록"}</small><strong>{transfer.node.title}</strong>
        </div>}
        <div ref={surface.overlay} className="work-map-marquee" aria-hidden="true" hidden />
      </div>
    </div>
    {chartMode && <span className="work-map-chart-order-status" role="status" aria-label="조직도 순서">{orderNotice}</span>}
    <p className="work-map-impact-status" role="status">{relation && (
      relation.direct.length
        ? `직접 연결 ${relation.direct.length}건 · 상위 카드 전체 ${relation.upstream}개 · ${mapDescendantLabel(relation)}${relation.peers ? ` · 관련 업무 ${relation.peers}개` : ""}`
        : "직접 연결된 카드가 없습니다."
    )}</p>
    {!!isolated.length && <MapIsolates nodes={isolated} disabled={disabled} selectedId={selectedId} onSelect={node => {
      root.current?.scrollIntoView({block:"nearest"});
      reveal(node.id);
      choose(node);
    }} />}
    {!!layout.folds.length && <ul className="work-map-folds" aria-label="날짜별 회차 묶음">
      {layout.folds.map(fold => <li key={fold.key}>
        <div><strong>{fold.title}</strong><span>{fold.stored ? "연결 회차" : "예정 회차"} {fold.total}건 중 {fold.shown}건 표시</span>
          {fold.targets && <small>{fold.targets}</small>}</div>
        <div>{fold.shown < fold.total && <>
          <button type="button" disabled={disabled} onClick={() => setLimits(previous => ({ ...previous, [fold.key]: fold.shown + 12 }))}>더 보기</button>
          {fold.total - fold.shown > 12 && <button type="button" disabled={disabled}
            onClick={() => setLimits(previous => ({ ...previous, [fold.key]: fold.total }))}>모두 보기</button>}
        </>}
          {(limits[fold.key] ?? 3) > 3 && <button type="button" disabled={disabled}
            aria-label="회차 접기" aria-expanded="true" data-disclosure=""
            onClick={() => setLimits(previous => ({ ...previous, [fold.key]: 3 }))}>3건만 보기</button>}
        </div>
      </li>)}
    </ul>}
  </div>;
}
