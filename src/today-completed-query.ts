import { opsDate } from "./operations-model";
import { createDutySearch } from "./shared-duty-search";
import { todayHistoryItems, type CompletionPeriod } from "./today-history";

type CompletedQuery = { range: CompletionPeriod; term: string };
const period = /^(?:내가\s*)?(오늘|이번\s*주|이번\s*달|지난\s*달|저번\s*달)(?:에|의|은|는)?\s*(?:내가\s*)?/;
const lookup = /(?:좀\s*)?(?:찾아|찾기|검색해?|보여|알려|조회해?)\s*(?:줘요?|주세요)?$/;
const command = /등록|저장|추가|생성|만들|바꿔|변경|수정|옮겨|삭제|발송|전송|공유해|완료\s*처리|완료해|취소|보내|초안/;

/** Match a period and an explicit completion qualifier. Leave file searches,
 * draft commands and titles such as ‘완료 보고서’ to the ordinary interpreter. */
export function completedQuery(input: string): CompletedQuery | undefined {
  const text = input.trim().replace(/[?!.,。！？]+$/, "").replace(/\s+/g, " ").trim();
  const match = period.exec(text);
  if (!match || command.test(text) || /자료|첨부|파일|증빙|문서/.test(text)) return;
  const subject = text.slice(match[0].length).replace(lookup, "").trim().replace(/(?:을|를|만)$/, "");
  const qualifier = /^(?:완료\s*[한된]|끝낸|끝난|마친|완료(?=\s*(?:업무|목록|내역|기록|일정)$))\s*/.exec(subject);
  if (!qualifier) return;
  const term = subject.slice(qualifier[0].length).replace(/(?:^|\s)(?:업무|일정|할 일|일|목록|내역|기록)(?:\s*(?:목록|내역|기록))?$/, "").trim();
  const range = match[1] === "오늘" ? "day" : match[1].endsWith("주") ? "week" :
    match[1].startsWith("이번") ? "month" : "previousMonth";
  return { range, term };
}

export function completedResults(sources: Parameters<typeof todayHistoryItems>[0],
  query: NonNullable<ReturnType<typeof completedQuery>>): ReturnType<typeof todayHistoryItems> {
  if (!opsDate(sources.today) || !sources.actorId) return [];
  const matches = createDutySearch(query.term);
  return todayHistoryItems(sources, query.range)
    .filter(item => !matches || matches(item.title))
    // Never pass a mutation target or the complete source record to the assistant.
    .map(({ key, title, context, href, timestamp, date, time }) => ({ key, title, context, href, timestamp, date, time }));
}
