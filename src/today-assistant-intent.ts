import { opsDate } from "./operations-model";
import { dutyDateAdd, dutyWeekRange } from "./staff-duty-progress";

export type AssistantDraft = {
  title: string;
  shape: "bar" | "dot";
  date: string;
  startTime?: string;
  endTime?: string;
};

export type AssistantIntent =
  | { kind: "today"; filter: "all" | "pending" | "done" | "next" }
  | { kind: "search"; query: string; files: boolean; refinement?: string }
  | { kind: "draft"; draft: AssistantDraft; editing?: boolean }
  | { kind: "help"; message: string };

const help = (message: string): AssistantIntent => ({ kind: "help", message });
const guide = "‘오늘 할 일’, ‘지난달 출석부 자료 찾아줘’, ‘내일 출석부 확인 점 업무 등록’처럼 말씀해 주세요.";
const compact = (value: string) => value.trim().replace(/\s+/g, " ");
const sentence = (value: string) => compact(value).replace(/[?!.,。！？]+$/, "").trim();
const pad = (value: number) => String(value).padStart(2, "0");

function agenda(text: string): AssistantIntent | undefined {
  const topic = text.replace(/\s/g, "")
    .replace(/^(?:오늘(?:의|은)?|내가|나의|내(?!일))*/, "")
    .replace(/(?:을|를|만)?(?:알려|보여|정리해|확인해|찾아|뭐(?:야|지|예요|있어)?|어때|있어)?(?:줘요?|주세요)?$/, "");
  if (/^(?:다음|곧할)(?:업무|일정|할일|일)?$/.test(topic)) return { kind: "today", filter: "next" };
  if (/^(?:업무|일정|할일)?(?:미완료|남은|안끝난|안한|해야할|뭐해야해)(?:업무|일정|할일|일)?$/.test(topic)) return { kind: "today", filter: "pending" };
  if (/^(?:업무|일정|할일)?(?:완료[한된]?|끝난|마친)(?:업무|일정|할일|일)?$/.test(topic)) return { kind: "today", filter: "done" };
  if (/^(?:(?:전체|모든)?(?:업무|일정|할일|스케줄|일)|전체|뭐해)?$/.test(topic)) return { kind: "today", filter: "all" };
}

// The search provider resolves periods against the user's calendar. Never turn
// a search date into the date of the new task.
function search(text: string, refinement?: string): AssistantIntent {
  const files = /자료|파일|첨부|증빙|문서/.test(text);
  const query = compact(text
    .replace(/(?:좀\s*)?(?:찾아|찾기|검색해?|보여|가져와|가져오기|알려|조회해?)\s*(?:줘요?|주세요)?$/, "")
    .trim().replace(/(?:을|를|만)$/, "")
    .replace(/(?:^|\s)(?:관련\s*)?(?:첨부\s*)?(?:자료|파일|첨부|증빙|문서|업무|일정)$/, "")
    .replace(/^(?:기존|예전|이전)(?:\s+|$)/, ""));
  return { kind: "search", query, files, ...(refinement ? { refinement } : {}) };
}

const dateToken = /(?<!\d)(?:(?:\d{4}년\s*)?\d{1,2}월\s*\d{1,2}일|\d{4}[-./]\d{1,2}[-./]\d{1,2}|(?:이번|다음)\s*주\s*[월화수목금토일]요일|오늘|내일|모레)(?:부터|까지|으로|로|에)?/g;
const timeToken = /(?<!\d)(?:(오전|오후)\s*)?(\d{1,2})(?::(\d{2})(?!\d)|시(?!간)(?:\s*(반|\d{1,2}분))?)(부터|까지|으로|로|에)?/g;
const shapeToken = /(?<![가-힣])(?:띠|점)(?:\s*(?:업무|일정)(?:으로|로|를|을)?|으로|로)/g;

function calendarDay(token: string, today: string): string {
  if (token.startsWith("오늘")) return today;
  if (token.startsWith("내일")) return dutyDateAdd(today, 1);
  if (token.startsWith("모레")) return dutyDateAdd(today, 2);
  const weekday = /([월화수목금토일])요일/.exec(token);
  if (weekday) {
    const offset = "월화수목금토일".indexOf(weekday[1]) + (token.startsWith("다음") ? 7 : 0);
    return dutyDateAdd(dutyWeekRange(today).from, offset);
  }
  const numbers = token.match(/\d+/g)!.map(Number);
  const year = numbers.length === 3 ? numbers.shift() : today.slice(0, 4);
  return year + "-" + pad(numbers[0]) + "-" + pad(numbers[1]);
}

function clockTime(match: RegExpMatchArray, period = match[1]): string | null {
  const hour = Number(match[2]);
  const minute = match[4] === "반" ? 30 : Number.parseInt(match[3] ?? match[4] ?? "0", 10);
  if (hour > 23 || minute > 59 || (period && (hour < 1 || hour > 12))) return null;
  if (!period && !match[3] && hour >= 1 && hour <= 12) return null;
  return pad(period ? hour % 12 + (period === "오후" ? 12 : 0) : hour) + ":" + pad(minute);
}

const edit = /(?:바꿔|바꾸기|변경|수정|옮겨)(?:해)?\s*(?:줘요?|주세요)?$/;
const create = /(?:등록|추가|만들기|만들어|생성|잡아|넣어|작성|초안)(?:해)?\s*(?:줘요?|주세요)?$/;
const askTitle = "새 업무의 제목을 알려 주세요. ‘내일 출석부 확인 점 업무 등록’처럼 입력할 수 있어요.";

const ordinals = ["첫", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"];

/** One-based position within the results actually displayed, never a task or file ID. */
export function assistantSelection(input: string): { number: number; refinement?: string } | undefined {
  const text = sentence(input);
  const choice = /^(?:(\d+)\s*번(?:째)?|([가-힣]+?)\s*번째|([가-힣]+?)째)(?:\s*(?:자료|업무|파일|항목|결과|거|걸|것))?(?:으로|로|을|를)?(?=\s|$)/.exec(text);
  if (!choice) return;
  const ordinal = choice[2] || choice[3]?.replace("둘", "두").replace("셋", "세").replace("넷", "네");
  const number = choice[1] ? Number(choice[1]) : ordinals.indexOf(ordinal) + 1;
  if (!Number.isSafeInteger(number) || number < 1) return;
  const refinement = text.slice(choice[0].length).trim()
    .replace(/^선택(?:하고|해서)\s+/, "")
    .replace(/^(?:선택|(?:선택)?해\s*(?:줘요?|주세요))$/, "");
  return refinement ? { number, refinement } : { number };
}

/** The source supplies the title and defaults. Only explicit edits can override them. */
export function refineSelection(input: string, today: string, draft: AssistantDraft): AssistantDraft | undefined {
  const text = sentence(input);
  if (!text || !opsDate(today)) return;
  const change = text === "오늘" ? "오늘로 변경" : text.replace(create, " 변경");
  const intent = interpretToday(change, today, draft);
  return intent.kind === "draft" && intent.editing ? intent.draft : undefined;
}

/** Only interpret input. Neither selecting a source nor wording like ‘등록’ authorizes a write. */
export function interpretToday(input: string, today: string, previous?: AssistantDraft): AssistantIntent {
  const request = sentence(input);
  const text = request
    .replace(/^(?:이걸|이거|이 업무를|이 초안을)\s+/, "")
    .replace(/(으로|로)\s*해\s*(?:줘요?|주세요)$/, "$1 변경");
  if (!text || /^(?:도움말|사용법|무엇을 할 수 있나요|안녕(?:하세요)?)$/.test(text)) return help(guide);
  if (/(?:삭제|저장|발송|전송|공유|요청|완료\s*처리|완료|취소|첨부|보내)(?:해|시켜)?\s*(?:줘요?|주세요)$/.test(text))
    return help("업무를 직접 변경하거나 보내지 않아요. 오늘 일정과 기존 자료를 찾거나 새 업무 초안을 만들 수 있어요.");
  // A combined request still needs the user to choose the original first.
  const lookup = /^(.+?)(?:찾아서|검색해서|가져와서)\s+(.+)$/.exec(request);
  if (lookup) return search(lookup[1], lookup[2]);
  if (!create.test(text) && !edit.test(text)) {
    const view = agenda(text);
    if (view) return view;
    if (/찾아|찾기|검색|조회|가져와|가져오기|보여|알려/.test(text)) return search(text);
  }

  const rename = /^(?:제목|업무명)(?:을|를|은|는|만)?\s+(.+)$/.exec(text.replace(edit, "").trim());
  if (rename && !create.test(text)) {
    if (!previous) return help(askTitle);
    const title = edit.test(text) ? rename[1].replace(/(?:으로|로)$/, "").trim() : rename[1];
    return title ? { kind: "draft", draft: { ...previous, title }, editing: true } : help(askTitle);
  }

  const dates = text.match(dateToken) ?? [];
  const times = [...text.matchAll(timeToken)];
  const shapes = text.match(shapeToken) ?? [];
  if (!create.test(text) && !edit.test(text) && !shapes.length && !(previous && (dates.length || times.length)))
    return search(text);
  if (!opsDate(today)) return help("오늘 날짜를 확인할 수 없어요. 창을 다시 열어 주세요.");
  if (shapes.length > 1) return help("띠 업무와 점 업무 중 한 가지를 선택해 주세요.");
  const remaining = compact(text.replace(create, "").replace(edit, "").replace(shapeToken, " ")
    .replace(dateToken, " ").replace(timeToken, " ").replace(/\s+[~–-]\s+/g, " "));
  if (dates.length > 1 || (!dates.length && /\d+\s*[년월]/.test(remaining)) ||
    /\d+\s*일|\d+[-./]\d+|[월화수목금토일]요일|(?:지난|이번|다음)\s*(?:주|달)|어제|매일|매주|매월|주말|내년|모레|까지|부터/.test(remaining))
    return help("초안은 날짜 하나로 시작해요. ‘내일’이나 ‘2027년 1월 8일’처럼 지정한 뒤 등록 화면에서 기간이나 반복을 정해 주세요.");
  const date = dates[0] ? calendarDay(dates[0], today) : undefined;
  if (date && !opsDate(date)) return help("달력에 있는 날짜인지 확인해 주세요. 연도와 월, 일을 함께 적어도 좋아요.");
  const first = times[0] && clockTime(times[0]);
  const last = times[1] && clockTime(times[1], times[1][1] || times[0][1]);
  if (times.length > 2 || first === null || last === null || (first && last && last < first) || /오전|오후|\d+:|\d+분/.test(remaining))
    return help("시간을 확인해 주세요. ‘오후 2시’ 또는 ‘14:00~15:30’처럼 입력할 수 있어요.");

  const title = remaining.replace(/^(?:새\s*업무|업무|일정|날짜|시간|형태)(?:를|을|는|은|만)?(?:\s+|$)/, "")
    .replace(/(?:\s+(?:업무|일정|초안)(?:로|으로|을|를)?|(?:을|를))$/, "").trim();
  const editing = edit.test(text) || (!title && !create.test(text));
  const base = editing ? previous : undefined;
  if (editing && (!base || title || !(date || first || shapes.length)))
    return help(base ? "‘내일로 바꿔줘’, ‘띠 업무로 변경’, ‘제목을 출석 확인으로 바꿔줘’처럼 말씀해 주세요." : askTitle);
  if (!base && (!title || /^(?:새\s*)?(?:업무|일정|초안)$/.test(title))) return help(askTitle);
  const shape = shapes[0] ? (shapes[0].startsWith("띠") ? "bar" : "dot") : base?.shape ?? "dot";
  const draft: AssistantDraft = { ...base, title: base?.title ?? title, date: date ?? base?.date ?? today, shape };
  if (first) {
    if (times[0][5] === "까지") draft.endTime = first;
    else draft.startTime = first;
    if (last) draft.endTime = last;
    if (draft.startTime && draft.endTime && draft.startTime > draft.endTime)
      return help("종료 시간이 시작 시간보다 빨라요. 시작과 종료 시간을 함께 알려 주세요.");
  }
  return base ? { kind: "draft", draft, editing: true } : { kind: "draft", draft };
}
