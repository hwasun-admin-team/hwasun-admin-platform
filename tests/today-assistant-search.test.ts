import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test, vi } from "vitest";
import { emptyDutyMetadata } from "../src/shared-duty-metadata";
import { SharedDutyError, type SharedDuty } from "../src/shared-staff-duty-api";
import type { WorkflowDotPlan } from "../src/staff-workflow-dot-plans-api";
import { createStaffWorkflowFilesApi, type WorkflowMaterialItem } from "../src/staff-workflow-files-api";
import { searchAssistantMaterials, searchAssistantTasks, verifyAssistantMaterial } from "../src/today-assistant-search";

const today = "2026-12-17";
const task: SharedDuty = {
  id: "one", assigneeId: "me", assigneeName: "담당자", assignedByName: "배정자", assignedAt: "",
  title: "교육 운영", visibility: "private", dueOn: "2026-11-30", completedAt: null, completedByName: null,
  structure: { section: "교육팀", workType: null, checklist: [
    { title: "출석부 작성", childKind: "dot", workType: null, schedule: { startOn: null, dueOn: "2026-11-26", recurring: false } },
  ] },
};
const plan: WorkflowDotPlan = {
  id: "dot", caseId: "case", dutyId: "case", caseTitle: "교육 정산", stepKey: "run", stepTitle: "진행",
  dotKey: "check", dotTitle: "출석부 검토", occurrenceOn: null, startOn: null, dueOn: "2026-11-29",
  requesterId: "peer", requesterName: "요청자", assigneeId: "me", assigneeName: "담당자",
  note: "비공개 메모", response: "대화 기록", done: true, completedAt: "2026-12-17T00:00:00+09:00", revision: 1, canManage: false, canWork: true,
  color: null, leadTeam: null, budgetBadge: "", metadata: emptyDutyMetadata, files: [], sharedFiles: [],
};

test("업무·단계·초성을 조합해 찾되 선택한 업무의 표시 정보만 돌려준다", () => {
  expect(searchAssistantTasks([task, task], [plan], "지난 달에 교육 ㅊㅅㅂ", today, "me")).toEqual([
    { key: "plan:dot", href:"?view=common-staff-duties&dotAssignment=dot", title: "출석부 검토", parentTitle: "교육 정산 · 진행", shape: "dot", date: "2026-11-29" },
    { key: "duty:one:0", href:"?view=common-staff-duties&resultDuty=one&resultChild=0", title: "출석부 작성", parentTitle: "교육 운영", shape: "dot", date: "2026-11-26" },
  ]);
  expect(searchAssistantTasks([task], [plan], "비공개 메모", today, "me")).toEqual([]);
  expect(searchAssistantTasks([task], [plan], "2026년 11월 29일 진행", today, "me")).toHaveLength(1);
  expect(searchAssistantTasks([task], [plan], "이번달 교육", today, "me")).toEqual([]);
});

test("오늘의 업무 검색에서도 지나간 완료 건과 완료 시각이 없는 점 업무를 제외한다", () => {
  const past = "2026-12-16T14:59:59Z";
  const tasks = [
    { ...task, id:"shared", visibility:"team" as const, completedAt:past },
    { ...task, completedSubtasks:[{index:0,completedAt:past,completedByName:"담당자"}] },
  ];
  const plans = [{ ...plan, completedAt:past }, { ...plan, id:"undated", completedAt:null }];
  expect(searchAssistantTasks(tasks, plans, "지난달", today, "me").map(item => item.key)).toEqual(["duty:one:main"]);
});

test("관리자가 조회할 수 있는 다른 사람의 비공개 업무·점 업무를 제외한다", () => {
  const peer = { ...task, structure: null, assigneeId: "other" };
  const tasks: SharedDuty[] = [
    peer,
    { ...peer, id: "joint", coAssignees: [{ id: "me", name: "본인" }] },
    { ...peer, id: "team", visibility: "team" },
    { ...peer, id: "help", sharedByStageHelp: true },
  ];
  const plans = [{ ...plan, canManage: true, assigneeId: "other" }, { ...plan, id: "sent", requesterId: "me", assigneeId: "other" }];
  expect(searchAssistantTasks(tasks, plans, "", today, "me").map(item => item.key)).toEqual([
    "duty:joint:main", "duty:team:main", "duty:help:main", "plan:sent",
  ]);
  expect(searchAssistantTasks(tasks, plans, "", today, "")).toEqual([]);
});

test("지난달과 지난주를 연도 경계에서 해석하고 반복 일정·제외 날짜를 반영한다", () => {
  const recurring: SharedDuty = { ...task, structure: null, dueOn: "2026-12-18",
    calendar: { startOn: null, color: null, importance: "low", recurring: true, repeat: "weekly" },
    datePresence: [{ date: "2026-12-25", visible: false, childIndex: null }] };
  const lookup = (query: string) => searchAssistantTasks([recurring], [], query, "2027-01-02", "me");
  expect(lookup("지난달")[0]).toMatchObject({ date: "2026-12-18", shape: "dot" });
  expect(lookup("지난주")).toEqual([]);
  expect(lookup("어제")[0]).toMatchObject({ date: "2027-01-01" });
  expect(lookup("2027-01-01")).toHaveLength(1);
  expect(lookup("2027년 2월 30일")).toEqual([]);
});

function material(name: string, uploadedAt = "2026-11-30T14:59:00Z"): WorkflowMaterialItem {
  return {
    file: { id: crypto.randomUUID(), caseId: crypto.randomUUID(), name, uploadedAt, kind: "material",
      stepKey: "run", dotKey: "check", mime: "text/plain", size: 16, sha256: "a".repeat(64), uploaderName: "담당자" },
    caseTitle: "강좌 운영", originalCaseTitle: "프로그램 운영", section: "교육팀",
    stepTitle: "진행", dotTitle: "제출 확인", sameDot: false,
  };
}

test("대화 내용은 전송하지 않고 기관·사용자 범위의 자료 목록에서 한국 업로드 날짜와 파일명으로 찾는다", async () => {
  const scope = { projectId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const expected = material("출석 부.txt");
  const rpc = vi.fn(async () => ({ data: { items: [expected, material("출석부.txt", "2026-11-30T15:00:00Z"), material("사진.txt")],
    sections: ["교육팀"], hasMore: false } }));
  const api = createStaffWorkflowFilesApi({ rpc } as unknown as SupabaseClient, scope, () => true);
  expect(await searchAssistantMaterials(api, "11월에 올린 ㅊㅅㅂ 프로그램", today)).toEqual({ items: [expected], nextOffset: null });
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("portal_staff_workflow_material_library_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_offset: 0, p_query: "", p_section: "", p_dot_title: "",
  });
});

test("결과가 없거나 중간에 끊겨도 검사한 원본 수부터 이어서 찾는다", async () => {
  const rows = Array.from({ length: 97 }, (_, i) => material(i < 90 ? "수업.txt" : "정산서.txt"));
  const api = { searchMaterials: vi.fn(async ({ offset = 0 } = {}) =>
    ({ items: rows.slice(offset, offset + 30), sections: [], hasMore: offset + 30 < rows.length })) };
  const query = (offset: number) => searchAssistantMaterials(api, "정산서", today, offset);
  expect(await query(0)).toEqual({ items: [], nextOffset: 90 });
  expect(await query(90)).toEqual({ items: rows.slice(90, 96), nextOffset: 96 });
  expect(await query(96)).toEqual({ items: rows.slice(96), nextOffset: null });
});

test("계정이 바뀌거나 서버가 접근을 거부하면 진행 중인 자료 조회 결과를 돌려주지 않는다", async () => {
  let active = true;
  const api = { searchMaterials: vi.fn(async () => {
    active = false;
    return { items: [material("자료.txt")], hasMore: true, sections: [] };
  }) };
  await expect(searchAssistantMaterials(api, "", today, 0, () => active)).rejects.toMatchObject({ code: "access" });
  expect(api.searchMaterials).toHaveBeenCalledTimes(1);
  api.searchMaterials.mockRejectedValueOnce(new SharedDutyError("access", "접근 불가"));
  await expect(searchAssistantMaterials(api, "", today)).rejects.toMatchObject({ code: "access" });
});

test("선택한 원본의 권한·이름·파일 정보가 그대로일 때만 등록 화면으로 넘긴다", async () => {
  const item = material("출석부.txt");
  const row = { ...item, usedAt: item.file.uploadedAt, sourceTitle: item.originalCaseTitle, isDefault: false, canSetDefault: false };
  const listMapFiles = vi.fn(async () => ({ items: [row], hasMore: false }));
  listMapFiles.mockResolvedValueOnce({ items: [{ ...row, file: material("다른 파일.txt").file }], hasMore: true });
  const check = (active = () => true) => verifyAssistantMaterial({ listMapFiles }, item, active);
  expect(await check()).toBe(true);
  expect(listMapFiles).toHaveBeenLastCalledWith({ caseId: item.file.caseId, originalsOnly: true }, 1);
  for (const change of [{ caseId: crypto.randomUUID() }, { name: "새이름.txt" }, { sha256: "b".repeat(64) }, { size: 12 }]) {
    listMapFiles.mockResolvedValueOnce({ items: [{ ...row, file: { ...item.file, ...change } }], hasMore: false });
    expect(await check()).toBe(false);
  }
  listMapFiles.mockResolvedValueOnce({ items: [], hasMore: false });
  expect(await check()).toBe(false);
  listMapFiles.mockRejectedValueOnce(new SharedDutyError("access", "권한 변경"));
  await expect(check()).rejects.toMatchObject({ code: "access" });
  let active = true;
  listMapFiles.mockImplementationOnce(async () => { active = false; return { items: [row], hasMore: false }; });
  expect(await check(() => active)).toBe(false);
});
