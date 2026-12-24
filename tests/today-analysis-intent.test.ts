import { expect, test } from "vitest";
import { analysisIntent } from "../src/today-analysis-intent";

test.each([
  ["지금 뭘 먼저 해야 할까요?", "priority", []],
  ["지금뭘해야해", "priority", []],
  ["지금 내가 할 일 추천해 줘", "priority", []],
  ["오늘 뭐부터 하면 돼?", "priority", []],
  ["남은 업무 우선순위 알려줘", "priority", []],
  ["급식비와 강사비 중 어떤 일을 먼저 처리해야 해?", "priority", ["급식비", "강사비"]],
  ["급식비 이체부터 결의서까지 무엇이 막혔어?", "blockers", ["급식비", "이체", "결의서"]],
  ["요청자 확인 대기인 이유가 뭐예요?", "blockers", []],
  ["교육 확인증은 왜 아직 대기 중이야?", "blockers", ["교육", "확인증"]],
  ["어느 단계에서 막혔나요?", "blockers", []],
  ["왜 확인 대기 중이야?", "blockers", []],
  ["단계별로 빠진 증빙은?", "evidence", []],
  ["오늘 빠진 증빙 자료가 있나요?", "evidence", []],
  ["단계별 증빙 누락 점검해줘", "evidence", []],
  ["급식비 이체에 빠진 파일이 뭐야?", "evidence", ["급식비", "이체"]],
  ["12월 강사비, 강사비 첨부파일이 부족한가요?", "evidence", ["12월", "강사비"]],
] as const)("실행안의 초점과 업무 범위 · %s", (text, focus, terms) => {
  expect(analysisIntent(text)).toEqual({ kind: "analysis", focus, terms });
});

test.each([
  "", "오늘 할 일", "오늘 일정 보여줘", "완료한 업무", "다음 업무", "미완료 업무 찾아줘",
  "자료 안내", "증빙 서류 안내문",
  "지난달 증빙 자료 찾아줘", "증빙 누락 보고서 검색해줘", "증빙 누락 자료 찾아서 내일로 변경",
  "우선순위 분석 자료 찾아줘", "내일 오후 2시 누락 서류 확인 점 업무 등록",
  "제목을 우선순위 분석으로 바꿔줘", "내일로 해줘", "첨부 누락 자료 요청해 주세요",
  "급한 업무 완료 처리해줘", "먼저 파일 보내줘", "급한 업무 삭제해줘", "1번 선택",
])("일정, 검색, 초안 및 명령 구분 유지 · %s", text => {
  expect(analysisIntent(text)).toBeUndefined();
});
