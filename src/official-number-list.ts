import { draftEscape as esc, draftTeamNames, type OfficialDraft } from "./official-draft-model";
import "./official-number-list.css";

export type NumberLookup = {
  source: "공문수발" | "문서기록";
  allowed: () => boolean;
  search: string;
};

function matchKey(value: string) {
  return value.normalize("NFC").toLocaleLowerCase("ko-KR").replace(/\s+/g, "");
}

/** Use only the verified server snapshot. Local imports and unsaved drafts have no authority to issue numbers. */
export function issuedNumberRows(documents: OfficialDraft[], search: string) {
  const key = matchKey(search);
  const rows = documents
    .filter(row => row.number !== null && row.sequence !== null &&
      (!key || [row.number, row.data.title, draftTeamNames[row.data.team]].some(text => matchKey(text).includes(key))))
    .sort((a, b) => b.data.date.localeCompare(a.data.date) || (b.sequence ?? 0) - (a.sequence ?? 0) || a.id.localeCompare(b.id));
  if (!rows.length) return `<p role="status">${key ? "일치하는 번호가 없습니다. 제목이나 번호를 줄여서 검색해 보세요."
    : "현재 기관에서 확인된 발급 번호가 없습니다."}</p>`;
  return `<p role="status">발급번호 ${rows.length}건 · 작성일이 최근인 순서</p>
    <ol aria-label="발급 문서번호">${rows.map(row => `<li>
      <strong>${esc(row.number)}</strong>
      <div><span>${esc(row.data.title || "제목 없음")}</span>
        <small>작성일 ${esc(row.data.date)} · ${row.data.kind === "internal" ? "내부결재용" : "외부공문용"} · 저장 ${row.revision}판</small>
      </div>
    </li>`).join("")}</ol>`;
}

export function numberLookupView(lookup: NumberLookup, documents: OfficialDraft[] | null, error: string) {
  const waiting = !documents && !error;
  return `<section class="od-number-list" aria-labelledby="od-issued-title">
    <h1 id="od-issued-title" tabindex="-1">발급 문서번호 찾기</h1>
    <p>기안하기에서 발급된 번호입니다. 결재 완료와 실제 발송·접수는 각각의 원본을 확인하세요.</p>
    <div class="od-number-toolbar">
      <button id="od-number-back" type="button">${esc(lookup.source)} · 돌아가기</button>
      <button id="od-number-compose" type="button" ${waiting ? "disabled" : ""}>기안 화면 열기</button>
    </div>
    ${error ? `<p role="alert">${esc(error)}</p><button id="od-number-retry" type="button">다시 조회</button>`
      : documents ? `<label>문서번호·제목·팀 검색<input type="search" id="od-number-filter" maxlength="200"
          autocomplete="off" value="${esc(lookup.search)}"></label>
        <div id="od-number-results">${issuedNumberRows(documents, lookup.search)}</div>`
      : '<p role="status">현재 기관의 발급번호를 확인하고 있습니다.</p>'}
  </section>`;
}
