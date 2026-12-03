import { expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { SharedDutyTemplate } from "../src/shared-staff-duty";
import { boardQuickId, linkedDutyDefaults, railBoardTemplates } from "../src/shared-duty-board-defaults";
import { availableEntrySuggestions, buildDutyEntry, dutyEntryMiddleOptions, dutyEntrySections, dutyEntryTitle, importEntrySuggestions, selectEntryHierarchy, type DutyHierarchyDraft } from "../src/shared-duty-entry-hierarchy";

const empty: DutyHierarchyDraft = { section: "", templateId: "", middleTitle: "", workType: null, checklist: [] };
const office: SharedDutyTemplate = { id: "board-a", title: "물품 관리", roleTitle: "교육팀",
  structure: { section: "예산·회계", workType: "primary", checklist: [{ title: "검수 기록", workType: "secondary" }] },
  checklistSource: [{ id: "check", title: "검수 기록" }] };
const other = { ...office, id: "board-b", structure: { ...office.structure, section: "교육 운영", checklist: [] }, checklistSource: [] };
const changes = [
  { taskId: office.id, itemId: null, actorId: "a", actorName: "담당", own: true, title: "내 물품 관리" },
  { taskId: office.id, itemId: "check", actorId: "a", actorName: "담당", own: true, title: "검수표 확인" },
];
const entries = railBoardTemplates([office, other], changes);
const [parent, child] = entries;
const index = new Map(entries.map(item => [boardQuickId(item.source), item]));
function readBack(draft: DutyHierarchyDraft) {
  const saved = buildDutyEntry(draft, index, draft.section);
  const task: SharedDuty = { assigneeId: "a", assignedAt: "", assigneeName: "", id: "123", visibility: "private", dueOn: null,
    assignedByName: "", completedByName: null, completedAt: null, ...saved, structure: saved.structure ?? null };
  return linkedDutyDefaults([task], changes, [], [office, other])[0];
}

it("offers each empty or populated major and restricts middle options to official parents in it", () => {
  expect(dutyEntrySections([{ title: "빈 영역" }, { title: office.structure.section }], entries, "")).toEqual(["빈 영역", "예산·회계", "교육 운영"]);
  expect(dutyEntryMiddleOptions(entries, "예산·회계").map(row => row.id)).toEqual([office.id]);
  expect(dutyEntryMiddleOptions(entries, "교육 운영").map(row => row.id)).toEqual([other.id]);
});

it("keeps a typed single unassigned duty directly completable; supports middle-only with empty rows", () => {
  const authored = { ...empty, checklist: [{ key: "1", title: " 재고 조사 ", workType: null }] };
  expect(buildDutyEntry(authored, index, "")).toEqual({ title: "재고 조사" });
  const middle = selectEntryHierarchy(empty, "예산·회계", parent);
  expect(availableEntrySuggestions(middle, parent)).toHaveLength(1);
  expect(middle.checklist).toEqual([]);
  expect(dutyEntryTitle(middle)).toBe("내 물품 관리");
  expect(readBack(middle)).toMatchObject({ title: "내 물품 관리", boardSource: { taskId: office.id, itemId: null }, structure: { checklist: [] } });
});

it("keeps entered child titles visible after reload even when a linked middle and its seeded child have personal default names", () => {
  const middle = selectEntryHierarchy(empty, "예산·회계", parent);
  const selected = { ...middle, checklist: importEntrySuggestions(middle, parent, 100) };
  expect(availableEntrySuggestions(selected, parent)).toHaveLength(0);
  expect(dutyEntryTitle(selected)).toBe("검수표 확인");
  expect(readBack(selected)).toMatchObject({ title: "검수표 확인", structure: { checklist: [{ title: "검수표 확인" }] } });
  const typed = { ...selected, checklist: selected.checklist.map(row => ({ ...row, title: "사진과 수량 대조" })) };
  expect(readBack(typed)).toMatchObject({ title: "사진과 수량 대조", structure: { checklist: [{ title: "사진과 수량 대조" }] },
    boardSource: { taskId: office.id, itemId: null, childItemIds: ["check"] } });
  const switched = selectEntryHierarchy(typed, "교육 운영", entries.at(-1));
  expect(buildDutyEntry(switched, index, switched.section)).toMatchObject({ title: "사진과 수량 대조",
    boardSource: { taskId: other.id, itemId: null }, structure: { section: "교육 운영", checklist: [{ title: "사진과 수량 대조" }] } });
  expect(switched.checklist[0].boardItemId).toBeUndefined();
  const custom = { ...middle, checklist: [{ key: "k", title: "사진 전달", workType: null }] };
  const withSuggestions = { ...custom, checklist: importEntrySuggestions(custom, parent, 100) };
  expect(readBack(withSuggestions)).toMatchObject({ title: "사진 전달", structure: { checklist: [{ title: "사진 전달" }, { title: "검수표 확인" }] } });
});

it("preserves an individual quick-rail source then maps its original child ID when additional work is entered", () => {
  const quick = selectEntryHierarchy(empty, child.structure.section, child);
  expect(quick).toMatchObject({ templateId: office.id, middleTitle: parent.title });
  expect(buildDutyEntry(quick, index, quick.section)).toMatchObject({ title: child.originalTitle, boardSource: child.source,
    structure: { checklist: [] } });
  const typed = { ...quick, checklist: [...quick.checklist, { key: "extra", title: "물품 배치", workType: null }] };
  expect(buildDutyEntry(typed, index, typed.section)).toMatchObject({ boardSource: { taskId: office.id, itemId: null, childItemIds: ["check", null] },
    structure: { checklist: [{ title: "검수 기록" }, { title: "물품 배치" }] } });
});

it("keeps the worker's stored child name when a linked board item was retired or cannot be loaded", () => {
  const quick = selectEntryHierarchy(empty, child.structure.section, child);
  const edited = { ...quick, checklist: quick.checklist.map(row => ({ ...row, title: "현장 검수 사진" })) };
  const saved = readBack(edited);
  expect(linkedDutyDefaults([saved], changes, [], [])[0].title).toBe("현장 검수 사진");
});

it("records an explicitly changed child work type even when it ends up as the only standalone task", () => {
  const draft = selectEntryHierarchy(empty, child.structure.section, child);
  const edited = { ...draft, checklist: draft.checklist.map(row => ({ ...row, workType: "primary" as const, workTypeEdited: true })) };
  expect(buildDutyEntry(edited, index, edited.section)).toMatchObject({ structure: { workType: "primary", checklist: [] } });
  expect(dutyEntryTitle({ ...empty, checklist: [{ key: "empty", title: " ", workType: null }, ...edited.checklist] })).toBe(child.title);
});
