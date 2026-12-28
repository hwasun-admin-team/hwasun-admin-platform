import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowMapNode } from "./staff-workflow-map";
import type { MapBoardGroup } from "./staff-workflow-map-boards";
import {
  mapNodeHeight,
  mapNodeWidth,
  matchesMapSearch,
  mapSearchRank,
  type MapPosition,
} from "./staff-workflow-map-layout";
import { moveBoard, placeBoard, type BoardPoint, type BoardPositions } from "./staff-workflow-map-geometry";
import { workflowSectionKey, type WorkflowProcedureTemplate, type WorkflowCaseSummary } from "./staff-workflow-model";
import type { RailBoardTemplate } from "./shared-duty-board-defaults";

export type MapClassification = {
  section: string;
  sectionKey: string;
  middle: string | null;
  middleKey: string;
  boardTaskId?: string;
  ownerLabel?: string;
};
export type MapClassifications = ReadonlyMap<string, MapClassification>;
const unassigned = "미지정";

function category(
  section: string,
  middle: string | null,
  boardTaskId?: string,
  ownerLabel?: string,
): MapClassification {
  const middleKey = !middle
    ? "unassigned"
    : boardTaskId
      ? "board:" + boardTaskId
      : "title:" + middle.trim().normalize();
  return { section, sectionKey: workflowSectionKey(section), middle, middleKey, boardTaskId, ownerLabel };
}

export function mapClassifications(
  nodes: readonly WorkflowMapNode[],
  tasks: readonly SharedDuty[],
  sections: ReadonlyMap<string, string>,
  middles: ReadonlyMap<string, string>,
  cases: readonly WorkflowCaseSummary[] = [],
  procedures: readonly WorkflowProcedureTemplate[] = [],
): MapClassifications {
  const byProcedure = new Map(procedures.filter((row) => row.middleTitle).map((row) => [row.id, row]));
  const inheritedBoards = new Map<string, string>();
  for (const entry of cases) {
    const source = entry.mapProcedureId ?? entry.templateId;
    const template = source && byProcedure.get(source);
    if (template && template.boardTaskId) inheritedBoards.set(entry.dutyId, template.boardTaskId);
  }
  const byDuty = new Map(tasks.map((task) => [task.id, task]));
  return new Map(
    nodes.map((node) => {
      const task = byDuty.get(node.dutyId);
      const child = node.childIndex == null ? undefined : task?.structure?.checklist[node.childIndex];
      const section = child?.section?.trim() || sections.get(node.dutyId)?.trim() || node.section?.trim() || unassigned;
      const middle = middles.get(node.dutyId)?.trim() || null;
      const boardTaskId = task?.boardSource?.taskId ?? inheritedBoards.get(node.dutyId);
      return [node.id, category(section, middle, boardTaskId, task?.assigneeName)];
    }),
  );
}

export function mapCategoryChoices(
  classification: MapClassifications,
  boards: readonly RailBoardTemplate[] = [],
  domains: readonly { title: string }[] = [],
  procedures: readonly WorkflowProcedureTemplate[] = [],
) {
  const sections = new Map<string, MapClassification>();
  const middles = new Map<string, Map<string, MapClassification>>();
  const knownBoards = new Set<string>();
  function add(item: MapClassification, withMiddle = true) {
    if (!sections.has(item.sectionKey)) sections.set(item.sectionKey, item);
    if (!withMiddle) return;
    let options = middles.get(item.sectionKey);
    if (!options) middles.set(item.sectionKey, (options = new Map()));
    if (!options.has(item.middleKey)) options.set(item.middleKey, item);
    if (item.boardTaskId) knownBoards.add(item.boardTaskId);
  }
  // Include the same authorized categories offered by calendar registration.
  // This allows defining the first band even in a section with no instances yet.
  for (const domain of domains) add(category(domain.title, null), false);
  for (const board of boards) {
    if (board.source.itemId === null)
      add(category(board.structure.section, board.title, board.source.taskId, board.roleTitle));
  }
  for (const item of classification.values()) add(item);
  for (const row of procedures) {
    if (row.middleTitle && !(row.boardTaskId && knownBoards.has(row.boardTaskId))) {
      add(category(row.section, row.middleTitle, row.boardTaskId ?? undefined));
    }
  }
  return { sections, middles };
}

export function mapMiddleOptions(choices: Map<string, MapClassification> | undefined) {
  const sorted = [...(choices?.values() ?? [])].sort(
    (a, b) =>
      Number(!a.middle) - Number(!b.middle) ||
      (a.middle ?? "").localeCompare(b.middle ?? "", "ko") ||
      a.middleKey.localeCompare(b.middleKey),
  );
  const counts = new Map<string, number>(),
    labels = new Map<string, number>();
  for (const item of sorted) if (item.middle) counts.set(item.middle, (counts.get(item.middle) ?? 0) + 1);
  return sorted.map((item) => {
    const detail = item.middle && counts.get(item.middle)! > 1 ? item.ownerLabel : "";
    const name = [item.middle ?? "중분류 미지정", detail].filter(Boolean).join(" · ");
    const n = (labels.get(name) ?? 0) + 1;
    labels.set(name, n);
    return { key: item.middleKey, label: n > 1 ? name + " (" + n + ")" : name };
  });
}

export function matchesClassifiedNode(node: WorkflowMapNode, query: string, classification: MapClassifications) {
  if (matchesMapSearch(node, query)) return true;
  const item = classification.get(node.id);
  return !!item && Number.isFinite(mapSearchRank(query)(node.title,node.assigneeName,node.date,item.section,item.middle));
}

// Keep the original board anchor even when the chosen section contains only a
// child. Existing layouts and permissions are keyed to that original anchor.
export function scopeMapBoard(
  board: MapBoardGroup,
  classification: MapClassifications,
  section: string,
  middle: string,
) {
  if (!section) return board;
  const nodes = board.group.nodes.filter((node) => {
    const item = classification.get(node.id);
    return item?.sectionKey === section && (!middle || item.middleKey === middle);
  });
  if (!nodes.length) return;
  if (nodes.length === board.group.nodes.length) return board;
  const ids = new Set(nodes.map((node) => node.id));
  const edges = board.group.edges.filter((edge) => ids.has(edge.parentId) && ids.has(edge.childId));
  return { ...board, group: { ...board.group, nodes, edges } };
}

// Allocate from the entire authorized graph so a filtered board keeps the same
// tint as its overview. Similar or colliding name hashes get distinguishable hues.
export function categoryPalette(classification: MapClassifications) {
  const names = [...new Set([...classification.values()].map((item) => item.sectionKey))].sort();
  const colors = new Map<string, number>();
  const gap = Math.min(48, Math.floor(180 / Math.max(1, names.length)));
  for (const name of names) {
    let hash = 0;
    for (const character of name) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
    let hue = ((hash % 360) + 360) % 360;
    while (
      [...colors.values()].some((existing) => {
        const difference = Math.abs(existing - hue);
        return Math.min(difference, 360 - difference) < gap;
      })
    )
      hue = (hue + 47) % 360;
    colors.set(name, hue);
  }
  return colors;
}

const regionPadding = 16,
  heading = 35,
  regionGap = 18;

export function mapCategoryLayout(
  base: MapPosition[],
  saved: BoardPositions | null,
  classification: MapClassifications,
  palette = categoryPalette(classification),
) {
  const sections = new Map<string, { label: string; points: MapPosition[] }>();
  for (const point of base) {
    const item = classification.get(point.node.id);
    const key = item?.sectionKey ?? unassigned;
    let section = sections.get(key);
    if (!section) sections.set(key, (section = { label: item?.section ?? unassigned, points: [] }));
    section.points.push(point);
  }
  const positions: MapPosition[] = [],
    raw = new Map<string, MapPosition>(),
    lanes = new Map<string, MapPosition[]>();
  const frames: { key: string; label: string; x: number; y: number; width: number; height: number; hue: number }[] = [];
  let left = 0,
    right = 0,
    previousBottom: number | undefined;
  for (const [key, section] of sections) {
    // Removing other categories can leave whole unrelated branches' worth of
    // blank rows. Compact the defaults only; saved manual positions keep their space.
    const rows = [...new Set(section.points.map((p) => p.top))].sort((a, b) => a - b);
    const compact = new Map<number, number>();
    let rowTop = regionPadding;
    for (let i = 0; i < rows.length; i++) {
      if (i) rowTop += Math.min(rows[i] - rows[i - 1], mapNodeHeight + 64);
      compact.set(rows[i], rowTop);
    }
    const defaults = section.points.map((point) => ({ ...point, top: compact.get(point.top)! }));
    const points = saved ? placeBoard(defaults, saved) : defaults;
    lanes.set(key, points);
    let minTop = regionPadding,
      bottom = -Infinity;
    for (const p of points) {
      minTop = Math.min(minTop, p.top);
      bottom = Math.max(bottom, p.top + mapNodeHeight + regionPadding);
      left = Math.min(left, p.left - regionPadding);
      right = Math.max(right, p.left + mapNodeWidth + regionPadding);
    }
    // Translation belongs only to the display. Dragging still stores the original
    // board coordinates, including for boards that were arranged before sections.
    const dy = previousBottom === undefined ? 0 : previousBottom + regionGap + heading - minTop;
    const y = minTop - heading + dy;
    const height = bottom + dy - y;
    previousBottom = y + height;
    frames.push({ key, label: section.label, x: 0, y, width: 0, height, hue: palette.get(key) ?? 180 });
    for (const point of points) {
      raw.set(point.node.id, point);
      positions.push({ ...point, top: point.top + dy });
    }
  }
  for (const frame of frames) {
    frame.x = left;
    frame.width = right - left;
  }
  const y = Math.min(0, frames[0]?.y ?? 0);
  const bounds = { x: left, y, width: Math.max(1, right - left), height: Math.max(1, (previousBottom ?? 0) - y) };
  function move(moving: ReadonlySet<string>, delta: BoardPoint) {
    const keys = new Set([...moving].map((id) => classification.get(id)?.sectionKey ?? unassigned));
    const updates: Record<string, BoardPoint> = {};
    for (const key of keys) {
      const lane = lanes.get(key);
      if (lane) Object.assign(updates, moveBoard(lane, moving, delta));
    }
    return updates;
  }
  return { positions, raw, lanes, frames, bounds, move };
}
