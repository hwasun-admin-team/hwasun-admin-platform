import { expect, test } from "vitest";
import { conversationActivity, cooperationActivity, cooperationMessage } from "../src/calendar-cooperation-activity";
import { cooperationPanelExample } from "../src/calendar-cooperation-inbox";
import { materialHandoffMessage } from "../src/staff-workflow-help-presentation";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";

const attachment: StaffWorkflowFile = {
  id: "file", caseId: "case", kind: "material", stepKey: "step", name: "sample.txt", mime: "text/plain", size: 1,
  sha256: "1".repeat(64), uploadedAt: "2026-12-11T01:20:00Z", uploaderName: "담당자",
};
const requested: StageHelpRequest = {
  id: "help", caseId: "case", caseTitle: "교육", stepKey: "step", stepTitle: "확인", senderId: "sender",
  senderName: "요청자", recipientId: "recipient", recipientName: "담당자", state: "requested", note: "확인해 주세요.",
  response: "", requestedAt: "2026-12-11T01:00:00Z", answeredAt: null, resolvedAt: null, resolverName: null,
  files: [attachment], canAnswer: true, canResolve: false, canOpenCase: false,
};
const labels = (marks: { label: string }[]) => marks.map(mark => mark.label);

test("도움말은 현재 요청의 제목과 한국 날짜만 가져오고 내 역할에 맞는 처리를 안내한다", () => {
  const row = { ...requested, requestedAt: "2026-12-10T16:00:00Z", dotKey: "dot", material: "민감한 자료",
    note: materialHandoffMessage + "\n메모 원문", response: "답변 원문" };
  const summary = { kind: "stage" as const, row, key: "id", title: "교육 · 확인", context: "비공개 설명",
    person: "동료명", state: "", done: false, attention: true, priorityDate: 0, action: "자료 보내기" };
  const example = cooperationPanelExample(summary, true, "recipient");
  expect(example.schedule).toMatch(/받은 요청 · 자료만 제출 · 요청일 2026\. 12\. 11\./);
  expect(example.action).toContain("기존 담당자가 완료");
  expect(JSON.stringify(example)).not.toMatch(/민감한 자료|메모 원문|답변 원문|비공개 설명|동료명|sample.txt/);
  expect(cooperationPanelExample({...summary,row:requested},true,"recipient").action).toContain("답변하기");
  expect(cooperationPanelExample({...summary,row:{...requested,state:"answered",canResolve:true}},false,"sender").action).toContain("확인 완료");
  const self = { ...requested, senderId: "recipient", state: "answered" as const, canAnswer: false, canResolve: true };
  expect(cooperationPanelExample({ ...summary, row: self }, true, "recipient").action).toContain("확인 완료");
  expect(cooperationPanelExample({ ...summary, row: { ...self, canResolve: false } }, true, "recipient").action).not.toContain("확인 완료");
  expect(cooperationPanelExample({...summary,attention:false},true,"recipient").action).not.toContain("답변 보내기");
  expect(cooperationPanelExample({...summary,done:true},true,"recipient").action).toContain("이미 처리");
});

test("요청자의 첨부와 응답자의 제출을 구분하고 답변 전에는 제출 준비로만 표시한다", () => {
  const draft = { ...requested, sharedFiles: [attachment] };
  expect(labels(cooperationActivity(draft, true))).toEqual(["자료 받음 1", "제출 준비 1"]);
  expect(labels(cooperationActivity(draft, false))).toEqual(["자료 공유 1"]);
  const answer = { ...draft, state: "answered" as const, response: "확인했습니다." };
  expect(labels(cooperationActivity(answer, true))).toEqual(["자료 받음 1", "자료 제출 1", "답변 보냄"]);
  expect(labels(cooperationActivity(answer, false))).toEqual(["자료 공유 1", "자료 받음 1", "답변 받음"]);
});

test("점 업무는 제출 즉시 자료와 답변을 구분해 표시한다", () => {
  const dot = { response: "검수했습니다.", files: [attachment], sharedFiles: [] };
  expect(labels(cooperationActivity(dot, true))).toEqual(["자료 제출 1", "답변 보냄"]);
  expect(labels(cooperationActivity(dot, false))).toEqual(["자료 받음 1", "답변 받음"]);
});

test("대화와 파일 메모를 따로 집계하고 새 알림·완료·회수를 표시한다", () => {
  expect(conversationActivity([])).toEqual([]);
  expect(labels(conversationActivity([{ fileId: null }, { fileId: null }, { fileId: "file" }]))).toEqual(["대화 2", "파일 메모 1"]);
  const afterRecall = { ...requested, files: [], unread: true, lastRecalledAt: "2026-12-11T02:00:00Z",
    completions: [{ kind: "dot" as const, title: "검수", completedAt: "2026-12-11T01:20:00Z" }] };
  expect(labels(cooperationActivity(afterRecall, false))).toEqual(["새 알림", "회수 이력", "업무 완료 1"]);
  expect(labels(cooperationActivity(afterRecall, true))).not.toContain("업무 완료 1");
});

test("받은 요청은 자료와 요청 문구를, 보낸 요청은 답변을 미리 본다", () => {
  const row = { ...requested, dotKey: "dot", material: "이수증", note: materialHandoffMessage + "\n금요일까지 보내 주세요." };
  expect(cooperationMessage(row, true, "자료 보내기")).toBe("이수증 · 금요일까지 보내 주세요.");
  expect(cooperationMessage(row, false, "답변 대기")).toBe("답변 대기");
  expect(cooperationMessage({ ...row, response: "파일을 확인해 주세요." }, false, "답변 확인")).toBe("파일을 확인해 주세요.");
});
