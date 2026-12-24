export type AnalysisIntent = {
  kind: "analysis";
  focus: "priority" | "blockers" | "evidence";
  /** Match any of the named work items. No names means today's full scope. */
  terms: string[];
};

// Leave commands, explicit lookups, and edits to the existing assistant.
const command = /(?:등록|추가|만들기|만들어|생성|잡아|넣어|작성|초안|바꿔|바꾸기|변경|수정|옮겨|삭제|저장|발송|전송|공유|요청|완료처리|완료|취소|첨부|보내)(?:해|시켜)?(?:줘요?|주세요)?$/;
const lookup = /찾아|찾기|검색|조회|가져와|가져오기/;
const evidence = /증빙|자료|서류|첨부|파일|문서|증명서|확인증/;
const missing = /빠[진졌져]|빠뜨|빼먹|누락|미제출|미첨부|없[는어나요지을]|부족|모자라|안(?:냈|낸|올|붙|보냈|내[고면]|챙|제출|첨부)|필요|챙겨|더내야|준비해야|남았|미비/;
const blockers = /막[힌혔혀히힘]|걸림돌|병목|지연|멈[춘췄춰]|안(?:되|돼|됐|끝|넘어|오|와)|기다[려리]|(?:왜|이유|언제|누구|어떻|뭐|무엇|조건|원인|분석).*대기|대기.*(?:왜|이유|언제|누구|어떻|뭐|무엇|조건|원인|분석)/;
const priority = /우선순위|우선처리|먼저|급한|급해|시급|급하|순서|(?:뭘|뭐|무엇을?|어떤(?:일|업무))(?:부터|해야|하면|할까|해요|하지)|다음(?:에|행동|단계|조치)|실행(?:안|계획)|(?:업무|일정|단계별|종합|상황|진행|함께|같이|비교|오늘)분석|분석해|(?:업무|할일)추천|계획(?:을)?(?:세워|짜)|어떻게(?:진행|처리|시작)/;

// Remove the question's vocabulary, preserving task names, months and amounts.
// Splitting on particles at word boundaries keeps names like '강사비' intact.
const context = new Set([
  "오늘 지금 현재 내가 나는 나의 우리 아직 당장 남은 전체 모든 여러 함께 같이 한번에 그리고 또는 관련 중에",
  "업무 할일 일정 과제 요청자 협조 공유 요청 받은 보낸 답변 확인 처리 진행 단계 단계별 대기 상태 상황 미완료 완료 조건 이유 원인",
  "누락 미제출 미첨부 미비 증빙 증빙자료 증빙서류 자료 서류 첨부 첨부파일 파일 문서 제출 점검",
  "우선 순위 먼저 제일 가장 순서 다음 어떤 추천 종합 비교 분석 실행 행동 조치 이야 인가요 해요 하나요 할까요",
].join(" ").split(" "));
const question = /^(?:무엇|뭐|뭘|어디|어떻|언제|누구|누가|어느|왜|있[는어나요지을]|해야|하면|해줘|할까|일까|될까|되나|알려|보여|설명|세워|짜줘|부탁|주세요)/;
const instruction = /^(?:우선순위|순서|먼저|급[한해하]|시급|실행안|실행계획|계획|(?:처리|확인|진행|분석|정리|추천|점검)해|막[힌혔혀히힘]|병목|걸림돌|멈[춘췄춰]|지연|기다|대기[인중하야해])/;

function topics(input: string): string[] {
  const words = input.replace(/(?:우선\s*순위|할\s*일|단계\s*별|어떤\s*일|대기\s*중|지금\s*당장|어떻게\s*진행)/g, " ")
    .replace(/^(?:오늘[은의]?|지금|내가)\s*/g, "")
    .replace(/(?:부터|까지)(?=[가-힣])/g, " ")
    .match(/[가-힣A-Za-z0-9]+/g) ?? [];
  const terms = words.map(word => word.replace(/(?<=..)(?:에서|부터|까지|하고|이랑|관련|랑|은|는|을|를|이|가|과|와|에|도|만)$/, ""))
    .filter(word => word.length > 1 && !context.has(word) && !question.test(word) && !instruction.test(word) && !missing.test(word));
  return [...new Set(terms)];
}

/** Purely local disambiguation. It never authorizes an action or queries records. */
export function analysisIntent(input: string): AnalysisIntent | undefined {
  const text = input.trim().replace(/[?!.,。！？]+$/, "").replace(/\s/g, "");
  if (!text || command.test(text) || lookup.test(text) || /^(?:제목|업무명)|(?:으로|로)해(?:줘요?|주세요)$/.test(text)) return;
  const focus = evidence.test(text) && (missing.test(text) || /점검|단계별|분석해/.test(text))
    ? "evidence" : blockers.test(text) ? "blockers" : priority.test(text) ? "priority" : undefined;
  if (focus) return { kind: "analysis", focus, terms: topics(input) };
}
