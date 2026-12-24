import { boardQuickId, type RailBoardTemplate } from "./shared-duty-board-defaults";
import type { SharedDutyBoardSource, SharedDutyStructure } from "./shared-staff-duty-api";

export type EntryChild = SharedDutyStructure["checklist"][number] & {
  key: string; boardItemId?: string; seededTitle?: string; seedPosition?: number; workTypeEdited?: boolean;
};
export type DutyHierarchyDraft = {
  templateId: string; middleTitle: string; section: string; workType: SharedDutyStructure["workType"];
  checklist: EntryChild[]; boardSource?: Pick<SharedDutyBoardSource, "taskId" | "itemId">;
};

export function dutyEntrySections(domains: readonly { title: string }[], entries: readonly RailBoardTemplate[], section: string) {
  return [...new Set([...domains.map(item => item.title), ...entries.filter(item => item.source.itemId === null)
    .map(item => item.structure.section), section].filter(Boolean))];
}

export function dutyEntryMiddleOptions(entries: readonly RailBoardTemplate[], section: string, selected?: string) {
  return entries.filter(item => item.source.itemId === null && (item.structure.section === section || item.id === selected));
}

// Carry authored work across a category change, dropping links to the previous board item.
export function selectEntryHierarchy(current: DutyHierarchyDraft, section: string, choice?: RailBoardTemplate): DutyHierarchyDraft {
  const authored = current.checklist.filter(row => row.title.trim() && (row.title !== row.seededTitle || row.workTypeEdited))
    .map(({ key, title, workType, workTypeEdited }) => ({ key, title, workType, workTypeEdited }));
  const checklist: EntryChild[] = [...authored];
  if (choice?.source.itemId) {
    const selected = { title: choice.title, workType: choice.structure.workType, boardItemId: choice.source.itemId,
      seededTitle: choice.title, key: crypto.randomUUID() };
    const index = checklist.findIndex(row => row.title.trim() === selected.title.trim());
    if (index >= 0) {
      const row = checklist[index];
      checklist[index] = { ...selected, key: row.key, workTypeEdited: row.workTypeEdited,
        workType: row.workTypeEdited ? row.workType : selected.workType };
    }
    else checklist.push(selected);
  }
  return {
    templateId: choice?.source.taskId ?? "", middleTitle: choice?.parentTitle ?? choice?.title ?? "",
    section, workType: choice ? choice.structure.workType : current.boardSource ? null : current.workType,
    boardSource: choice?.source, checklist,
  };
}

export function availableEntrySuggestions(draft: DutyHierarchyDraft, middle?: RailBoardTemplate) {
  if (!middle || draft.templateId !== middle.source.taskId || middle.source.itemId !== null) return [];
  const entered = draft.checklist.filter(row => row.title.trim());
  const linked = new Set(entered.map(row => row.boardItemId).filter(Boolean));
  const imported = new Set(entered.map(row => row.seedPosition));
  return middle.structure.checklist.flatMap((child, seedPosition) => {
    const boardItemId = middle.checklistSource?.[seedPosition]?.id;
    if (boardItemId ? linked.has(boardItemId) : imported.has(seedPosition)) return [];
    return [{ ...child, boardItemId, seededTitle: child.title, seedPosition }];
  });
}

export function importEntrySuggestions(draft: DutyHierarchyDraft, middle: RailBoardTemplate, limit: number) {
  const rows = draft.checklist.filter(row => row.title.trim());
  for (const suggestion of availableEntrySuggestions(draft, middle)) {
    const typed = rows.findIndex(row => !row.boardItemId && row.seedPosition === undefined && row.title.trim() === suggestion.title.trim());
    if (typed >= 0) {
      rows[typed] = { ...suggestion, key: rows[typed].key, title: rows[typed].title, workTypeEdited: rows[typed].workTypeEdited,
        workType: rows[typed].workTypeEdited ? rows[typed].workType : rows[typed].workType ?? suggestion.workType };
    } else if (rows.length < limit) {
      rows.push({ ...suggestion, key: crypto.randomUUID() });
    }
  }
  return rows;
}

export function dutyEntryTitle(draft: DutyHierarchyDraft) {
  return draft.checklist.find(row => row.title.trim())?.title.trim() || draft.middleTitle.trim();
}

export function buildDutyEntry(draft: DutyHierarchyDraft, templates: ReadonlyMap<string, RailBoardTemplate>, section: string,
  title = dutyEntryTitle(draft)) {
  const rows = draft.checklist.filter(row => row.title.trim());
  const source = draft.boardSource;
  const singleBoardChild = !!source?.itemId && rows.length === 1 && rows[0].boardItemId === source.itemId;
  const storedSource = source && { taskId: source.taskId, itemId: singleBoardChild ? source.itemId : null };
  const template = storedSource && templates.get(boardQuickId(storedSource));
  const storedSection = template && section === template.structure.section ? template.originalSection : section;
  const leaf = singleBoardChild || !source && rows.length === 1 ? rows[0] : undefined;
  const workType = leaf?.workTypeEdited ? leaf.workType : draft.workType;
  const storedWorkType = template && workType === template.structure.workType ? template.originalWorkType : workType;
  // The first editor row names the duty. Only an imported board item has its own
  // completion identity there. Keep board IDs aligned with the stored checks.
  const children = singleBoardChild ? [] : rows.slice(rows[0]?.boardItemId || rows[0]?.seedPosition !== undefined ? 0 : 1);
  const checklist: SharedDutyStructure["checklist"] = children.map(child => {
    const original = child.boardItemId && source ? templates.get(boardQuickId({ taskId: source.taskId, itemId: child.boardItemId })) : undefined;
    return {
      // Unscheduled DOT children are internal checks and do not inherit the band interval.
      childKind: "dot" as const,
      title: original && child.title.trim() === original.title ? original.originalTitle : child.title.trim(),
      workType: original && child.workType === original.structure.workType ? original.originalWorkType : child.workType,
      ...(child.section && child.section !== original?.structure.section ? { section: child.section } : {}),
    };
  });
  const storedTitle = (children[0] === rows[0] ? checklist[0]?.title : undefined) ?? (template && title === template.title ? template.originalTitle : title);
  const hasStructure = !!(source || section || workType || children.length || storedTitle.length > 200);
  return {
    title: storedTitle,
    ...(hasStructure ? { structure: { section: storedSection || "미지정", workType: storedWorkType, checklist } } : {}),
    ...(storedSource ? { boardSource: { ...storedSource, ...(children.some(row => row.boardItemId)
      ? { childItemIds: children.map(row => row.boardItemId ?? null) } : {}) } } : {}),
  };
}
