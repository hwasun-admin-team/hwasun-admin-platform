import { expect, it } from "vitest";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { SharedDutyTemplate } from "../src/shared-staff-duty";
import type { WorkflowCaseSummary, WorkflowDetails, WorkflowStep } from "../src/staff-workflow-model";
import { calendarEvidenceCases, calendarQuickCategories, calendarStageEvidence, type CalendarEvidenceSample } from "../src/shared-duty-calendar-suggestions";
import { boardQuickId, linkedDutyDefaults, railBoardTemplates } from "../src/shared-duty-board-defaults";

const today = "2026-12-01";
function task(id: string, title: string, section: string, assignedAt: string): SharedDuty {
  return { id, title, assignedAt, assigneeId: "actor", assigneeName: "", assignedByName: "", dueOn: null, visibility: "private",
    completedAt: null, completedByName: null, structure: { section, workType: null, checklist: [] } };
}
function board(id: string, title: string, section: string): SharedDutyTemplate {
  return { id, title, structure: { section, workType: null, checklist: [] } };
}

it("ranks by the inclusive Seoul window while keeping board templates and existing duties distinct", () => {
  const oldest = task("oldest", "점검", "검수", "2026-09-02T15:00:00Z");
  const recent = task("recent", "점검", "검수", "2026-11-30T22:30:00Z");
  const other = task("other", "정리", "행사", "2026-12-01T08:00:00Z");
  const expired = { ...task("expired", "기한 밖", "과거", "2026-09-02T14:59:59Z"), completedAt: "2026-09-03T10:00:00Z" };
  const future = { ...task("future", "미래", "미래", "2026-12-01T15:00:00Z"), completedAt: "2026-12-02T10:00:00Z" };
  const earlier = task("earlier", "같은 날", "교육", "2026-11-30T23:30:00Z");
  const sections = calendarQuickCategories([board("b", "점검", "검수"), board("unused", "빈 양식", "기타")],
    [recent, other, expired, future, oldest, oldest, earlier], undefined, today);
  expect(sections.map(s => [s.category, s.recentCount])).toEqual([["검수", 2], ["행사", 1], ["교육", 1], ["기타", 0]]);
  expect(sections[0].tasks.map(item => [item.id, item.kind, item.recentCount, item.lastUsedOn])).toEqual([
    ["board:b", "template", 2, today], ["task:oldest", "existing", 2, today], ["task:recent", "existing", 2, today],
  ]);
  expect(sections[1].tasks[0].id).toBe("task:other");
});

it("keeps each existing duty tied to its own identity even when names and shapes coincide", () => {
  const a = task("a", "수업 준비", "원래 분류", "2026-11-20T08:00:00Z");
  const b = { ...a, id: "b", assignedAt: "2026-11-21T08:00:00Z" };
  const point: SharedDuty = { ...a, id: "point", calendar: { startOn: null, importance: "low", color: null, recurring: true } };
  const tasks = [a, b, point];
  const [section] = calendarQuickCategories([], tasks, new Map(tasks.map(t => [t.id, "교육"])), today);
  expect(section.tasks.map(t => [t.id, t.shape, t.recentCount])).toEqual([["task:a", "bar", 2], ["task:b", "bar", 2], ["task:point", "dot", 1]]);
  expect(section.category).toBe("교육");
  expect(calendarQuickCategories([], [], undefined, today)).toEqual([]);
});

it("materializes an assigned board item in the same rail slot and applies only the assignee's defaults", () => {
  const source = { taskId: "source", itemId: "child", quickPlacement: true } as const;
  const base = task("live", "점검", "교구", "2026-11-21T08:00:00Z");
  const current = { ...base, boardSource: source };
  const closed = { ...current, id: "closed", completedAt: "2026-11-22T08:00:00Z" };
  const other = { ...current, id: "other", assigneeId: "other-actor" };
  const sourceTemplate = { ...board("source", "준비", "교구"), assigned: true, domainKey: "supplies",
    structure: { section: "교구", workType: null, checklist: [{ title: "점검", workType: null }] },
    checklistSource: [{ id: "child", title: "점검" }] };
  const override = { taskId: source.taskId, itemId: source.itemId, own: true, actorId: base.assigneeId,
    title: "현장 점검", domainLabel: "실습 준비", recurring: true };
  const templates = railBoardTemplates([sourceTemplate], [override]);
  const display = linkedDutyDefaults([current, other, closed], [override]);
  expect(display.map(entry => entry.title)).toEqual(["현장 점검", "점검", "점검"]);
  expect(linkedDutyDefaults([current], [])[0].title).toBe("점검");
  const entries = calendarQuickCategories(templates, display, undefined, today, () => true, base.assigneeId).flatMap(group => group.tasks);
  const linked = entries.filter(entry => entry.id === boardQuickId(source));
  expect(linked).toEqual([expect.objectContaining({ title: "현장 점검", category: "실습 준비", kind: "existing",
    parentId: current.id, assigned: true, recurring: true })]);
  expect(entries.find(entry => entry.id === "task:other")?.assigned).toBeUndefined();
});

const stage: WorkflowStep = { key: "prepare", title: "준비물 확인", requirement: "required", status: "done", note: "", followUpOn: null };
function summary(id: string, changes: Partial<WorkflowCaseSummary> = {}): WorkflowCaseSummary {
  return { id, dutyId: id, title: "합성", assigneeId: "actor", assigneeName: "", dueOn: null, category: "event",
    mode: "template", templateId: "p1", templateRevision: 1, basisVersion: "board-v1", section: "교육",
    year: 2026, sourceCaseId: null, status: "closed", revision: 1, completedAt: "2026-11-10T08:00:00Z", ...changes };
}
function sample(record: WorkflowCaseSummary, step = stage): CalendarEvidenceSample {
  const details: WorkflowDetails = { case: { ...record, steps: [step], outcome: "" }, history: [], canEdit: false, canManage: false, workCompletedAt: record.completedAt ?? null };
  const file = { id: "file", caseId: record.id, kind: "material" as const, stepKey: stage.key, mime: "application/pdf" };
  return { details, files: [file] };
}

it("considers only visible closed cases from the same section and procedure before loading their files", () => {
  const current = summary("active", { status: "open" });
  const newest = summary("newest", { completedAt: "2026-12-01T00:00:00Z", templateRevision: 2 });
  const older = summary("older");
  expect(calendarEvidenceCases(current, [summary("open", { status: "open" }), current, older, summary("other-family", { templateId: "p2" }),
    summary("other-category", { category: "general" }), summary("other-section", { section: "회계" }), newest]).map(c => c.id))
    .toEqual(["newest", "older"]);
});

it("counts distinct matching cases and returns only observed formats for the completed step", () => {
  const current = summary("active", { status: "open" });
  const first = sample(summary("one")), second = sample(summary("two"));
  const [source] = first.files;
  first.files = [source, { ...source, id: "copy" }, { ...source, mime: "text/csv", caseId: "other" },
    { ...source, mime: "image/png", stepKey: "other-step" }, { ...source, mime: "text/csv", kind: "final" },
    { ...source, mime: "image/webp" }, { ...source, mime: "private-name-do-not-render" }];
  const history = [first, first, second, sample(summary("other"), { ...stage, title: "다른 단계" }),
    sample(summary("uncompleted"), { ...stage, status: "skipped" }), sample(summary("bad-family", { templateId: "p2" }))];
  expect(calendarStageEvidence(current, stage, history)).toEqual([{ label: "PDF 문서", caseCount: 2 }, { label: "사진·이미지", caseCount: 1 }]);
  expect(calendarStageEvidence(current, { ...stage, key: "unknown" }, history)).toEqual([]);
});

it("recalls Hangul documents, legacy Excel sheets and HEIC photos from earlier submissions", () => {
  const current = summary("active", { status: "open" });
  const prior = sample(summary("prior"));
  const formats = ["application/x-hwp", "application/vnd.hancom.hwpx", "application/vnd.ms-excel", "image/heic"];
  prior.files = formats.map((mime, index) => ({ ...prior.files[0], id: String(index), mime }));
  const labels = calendarStageEvidence(current, stage, [prior]).map(item => item.label);
  expect(labels.sort()).toEqual(["한글 문서", "엑셀 표", "사진·이미지"].sort());
});
