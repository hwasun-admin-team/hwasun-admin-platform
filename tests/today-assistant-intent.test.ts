import { expect, test } from "vitest";
import { assistantSelection, interpretToday, refineSelection, type AssistantDraft } from "../src/today-assistant-intent";

const today = "2026-12-17"; // Thursday, Asia/Seoul
const source: AssistantDraft = Object.freeze({
  title: "11월 강사비", shape: "dot", date: "2026-12-21", startTime: "09:00", endTime: "17:00",
});

test.each([
  ["오늘 할 일 알려줘", "all"], ["오늘의 업무를 보여 주세요!", "all"], ["오늘 일정", "all"],
  ["오늘 남은 업무", "pending"], ["미완료만 보여줘", "pending"],
  ["완료한 업무", "done"], ["다음 업무", "next"], ["미완료 업무 찾아줘", "pending"],
])("오늘 내 일정만 요청 · %s", (text, filter) => {
  expect(interpretToday(text, today, source)).toEqual({ kind: "today", filter });
});

test.each([
  ["지난달 강사비 자료 찾아줘", "지난달 강사비", true],
  ["11월 출석부 업무 찾아줘", "11월 출석부", false],
  ["어제 지출 관련 첨부 파일을 찾아 주세요.", "어제 지출", true],
  ["법정의무교육", "법정의무교육", false],
  ["교육일지 검색해줘", "교육일지", false],
  ["이전 자료 찾기", "", true],
  ["기존 업무 찾아줘", "", false],
  ["예전 파일 보여줘", "", true],
  ["오늘 회의 자료 보여줘", "오늘 회의", true],
  ["지난달 완료 보고서 찾아줘", "지난달 완료 보고서", false],
  ["자료 찾아줘", "", true],
] as const)("검색 기간을 유지하고 자료를 구별 · %s", (text, query, files) => {
  expect(interpretToday(text, today, source)).toEqual({ kind: "search", query, files });
});

test.each([
  ["지난달 출석부 자료 찾아서 내일 점 업무로 등록해줘", "지난달 출석부", true, "내일 점 업무로 등록해줘"],
  ["11월 정산 업무 검색해서 내일 띠 업무로 해줘", "11월 정산", false, "내일 띠 업무로 해줘"],
  ["어제 지출 파일 가져와서 오늘 오후 2시 점 업무 만들어줘", "어제 지출", true, "오늘 오후 2시 점 업무 만들어줘"],
] as const)("검색 조건과 선택 후 적용할 수정 요청은 분리 · %s", (input, query, files, refinement) => {
  expect(interpretToday(input, today)).toEqual({ kind: "search", query, files, refinement });
});

test.each([
  ["1번", 1], ["2번으로", 2], ["1번 선택", 1], ["첫 번째", 1], ["두번째로", 2],
  ["셋째", 3], ["네 번째 걸로 해줘", 4], ["다섯 번째 자료를 선택해 줘", 5], ["6번 업무로", 6],
] as const)("결과 목록에서 한 개 고르기 · %s", (input, number) => {
  expect(assistantSelection(input)).toEqual({ number });
});

test.each([
  ["1번으로 내일 오후 2시 점 업무 등록", 1, "내일 오후 2시 점 업무 등록", { date:"2026-12-18", startTime:"14:00", shape:"dot" }],
  ["1번 자료로 내일 띠 업무 만들어줘", 1, "내일 띠 업무 만들어줘", { date:"2026-12-18", shape:"bar" }],
  ["두 번째 업무 선택하고 모레로 변경", 2, "모레로 변경", { date:"2026-12-19" }],
  ["세번째로 제목을 12월 강사비로 바꿔줘", 3, "제목을 12월 강사비로 바꿔줘", { title:"12월 강사비" }],
] as const)("선택과 수정을 한 문장으로 요청 · %s", (input, number, refinement, update) => {
  const choice = assistantSelection(input);
  expect(choice).toEqual({ number, refinement });
  expect(refineSelection(choice!.refinement!, today, source)).toEqual({ ...source, ...update });
});

test("검색과 함께 요청한 설정은 선택한 원본의 초안에만 적용", () => {
  const lookup = interpretToday("지난달 출석부 자료 찾아서 내일 점 업무로 등록해줘", today);
  if (lookup.kind !== "search" || !lookup.refinement) throw Error("검색 후 적용할 요청이 없습니다.");
  const selected = { title:"출석부 점검", date:today, shape:"bar" } as const;
  const updated = refineSelection(lookup.refinement, today, selected);
  expect(updated).toEqual({ title:selected.title, date:"2026-12-18", shape:"dot" });
  expect(refineSelection("오늘", today, updated!)).toEqual({ ...updated, date:today });
});

test.each(["0번", "자료 찾아줘", "1번지", "첫 번째로부터", "1번과 2번", "12월 1일", "9007199254740992번"])(
  "선택 번호가 불명확하면 선택하지 않는다 · %s", input => {
    expect(assistantSelection(input)).toBeUndefined();
  });
test.each(["", "아무거나", "자료 전송해줘", "삭제해줘", "오늘 일정", "새 제목 점 업무 등록", "내일 다른 제목",
  "지난주 자료 찾아줘", "내일 모레 점 업무 등록", "25:00 등록", "2월 31일 업무 추가"])(
  "선택 후 인식할 수 없는 말을 제목으로 쓰지 않는다 · %s", input => {
    expect(refineSelection(input, today, source)).toBeUndefined();
  });

test("지난 초안의 정보를 새 업무에 넣지 않는다", () => {
  expect(interpretToday("내일 오후 2시 강사비 확인 점 업무로 등록해줘", today, source)).toEqual({
    kind: "draft", draft: { title: "강사비 확인", shape: "dot", date: "2026-12-18", startTime: "14:00" },
  });
  expect(interpretToday("다음 주 월요일부터 교육 준비 띠 업무 추가", today, source)).toEqual({
    kind: "draft", draft: { title: "교육 준비", shape: "bar", date: "2026-12-21" },
  });
  expect(interpretToday("물품 검수 등록해줘", today, source)).toEqual({
    kind: "draft", draft: { title: "물품 검수", shape: "dot", date: today },
  });
  expect(interpretToday("내일 12월 출석부 정리 점 업무 등록", today, source)).toEqual({
    kind: "draft", draft: { title: "12월 출석부 정리", shape: "dot", date: "2026-12-18" },
  });
});

test.each([
  ["내일로 바꿔줘", { date: "2026-12-18" }],
  ["날짜를 내일로 변경", { date: "2026-12-18" }],
  ["띠 업무로 변경", { shape: "bar" }],
  ["이걸 띠로 해줘", { shape: "bar" }],
  ["형태만 점으로 변경", { shape: "dot" }],
  ["제목만 회의로 해줘", { title: "회의" }],
  ["오후 3시로 변경", { startTime: "15:00" }],
  ["모레 오전 9시 반으로 바꿔줘", { date: "2026-12-19", startTime: "09:30" }],
  ["제목을 12월 강사비 확인으로 바꿔줘", { title: "12월 강사비 확인" }],
  ["제목을 교육일지로 변경", { title: "교육일지" }],
])("선택한 초안만 수정 · %s", (text, update) => {
  expect(interpretToday(text, today, source)).toEqual({ kind: "draft", draft: { ...source, ...update }, editing: true });
  expect(interpretToday(text, today).kind).toBe("help");
});

test("변경할 정보만 말한 경우에도 원래 선택과 나머지 초안을 보존한다", () => {
  expect(interpretToday("내일", today, source)).toEqual({
    kind: "draft", draft: { ...source, date: "2026-12-18" }, editing: true,
  });
  expect(interpretToday("제목은 출입 경로", today, source)).toEqual({
    kind: "draft", draft: { ...source, title: "출입 경로" }, editing: true,
  });
});

test.each([
  ["내일 오전 12시", "2027-01-01", "00:00", undefined],
  ["모레 오후 12시 10분", "2027-01-02", "12:10", undefined],
  ["다음 주 월요일 14:00~15:30", "2027-01-04", "14:00", "15:30"],
  ["2028년 2월 29일 오후 1시부터 3시까지", "2028-02-29", "13:00", "15:00"],
  ["2027-01-03 오후 4시까지", "2027-01-03", undefined, "16:00"],
])("서울 기준 날짜와 시각 · %s", (when, date, startTime, endTime) => {
  expect(interpretToday(when + " 교육 점검 띠 업무 등록", "2026-12-31")).toEqual({
    kind: "draft", draft: { title: "교육 점검", shape: "bar", date, startTime, endTime },
  });
});

test.each([
  "", "내일 점 업무로 등록", "다음 주 교육 추가", "모레부터 12월 22일까지 정산 등록",
  "2월 30일 수업 추가", "2027-02-29 회의 추가", "12일 정산 등록", "매주 월요일 회의 등록", "1/2 회의 추가",
  "내일 오후 15시 청소 추가", "내일 2시 회의 등록", "오늘 25:00 회의 추가", "09:60 회의 등록",
  "오늘 14:30~09:10 회의 등록", "띠 업무 점 업무로 등록", "자료 전송해줘", "업무 삭제해줘", "완료해줘",
])("잘못되거나 모호한 요청과 실행 명령은 안내만 반환 · %s", text => {
  expect(interpretToday(text, today, source)).toMatchObject({ kind: "help", message: expect.any(String) });
});
