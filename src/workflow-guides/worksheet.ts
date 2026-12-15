import { escapePageText as esc } from "../role-page-groups";
import { amountSummary, budgetTable, lastRowNote, type ReconciledBudget } from "./budget-check";
import type { Guide } from "./types";
import { timeSummary, type TimeReview } from "./volunteer-time";
import styles from "./worksheet.css?inline";

/** The isolated print surface uses static form definitions only, never the current DOM or records. */
export function blankWorksheet({ plan, sheet }: Guide) {
  const lines = Array.from({ length: 6 }, (_, index) =>
    `<tr><th scope="row">${index + 1}</th>${sheet.columns.map(label => `<td data-label="${esc(label)}"></td>`).join("")}</tr>`
  ).join("");
  return `<!doctype html><html lang="ko"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${esc(plan.form)} · 양식 검토안</title><style>${styles}</style></head>
    <body><main class="sheet">
      <header><div class="bar"><span>화순장애인평생교육원</span><span>양식 검토안</span></div>
        <h1>${esc(plan.form)}</h1><p>${esc(plan.purpose)}</p></header>
      <section aria-label="확인할 원본" class="references">
        <p><strong>작성 시점</strong>${esc(sheet.when)}</p>
        <p><strong>대조 자료</strong>${esc(sheet.source)}</p>
      </section>
      <div class="fields">${[sheet.reference, "기준일 · 작성일", "작성 담당", "검토 담당"].map(title =>
        `<div><span>${esc(title)}</span></div>`).join("")}</div>
      <h2>확인 내역</h2>
      <table aria-label="${esc(plan.form)} 확인 내역"><thead><tr><th scope="col">순번</th>
        ${sheet.columns.map(label => `<th scope="col">${esc(label)}</th>`).join("")}</tr></thead>
        <tbody>${lines}</tbody></table>
      <section aria-label="확인할 항목"><h2>마치기 전에</h2>
        <ul>${sheet.checks.map(label => `<li>${esc(label)}</li>`).join("")}</ul>
        <div class="notes"><div>차이 · 보완 내용과 사유</div><div>담당 · 재확인 기한</div></div>
      </section>
      <footer><p><strong>다음 업무</strong>${esc(sheet.next)}</p>
        <p>업무 검토용 빈 양식입니다. 승인과 제출은 기관의 기존 절차를 따릅니다.</p>
      </footer>
    </main></body></html>`;
}

/** Only validated whole-won values are formatted here. No clipboard source or record text. */
export function budgetCheckSheet(check: ReconciledBudget, example = false) {
  const perPage = 12;
  const count = Math.ceil(check.rows.length / perPage);
  const pages = Array.from({ length: count }, (_, index) => {
    const offset = index * perPage;
    const last = index === count - 1;
    return `<section class="sheet">
      <header><div class="bar"><span>화순장애인평생교육원</span><span>${example ? "예시 · " : ""}금액 검산용 · ${index + 1} / ${count}쪽</span></div>
        <h1>예산 편성·변경 대비표</h1><p>기존액과 증감액을 더한 값이 입력한 변경액과 일치합니다.</p></header>
      <div class="fields"><div>회계연도 · 사업 · 재원</div><div>근거 판본 · 대조일</div></div>
      <h2>${lastRowNote(check.lastRow)}입력 순서별 대조</h2>
      ${budgetTable(check.rows.slice(offset, offset + perPage), offset)}
      <footer>${last ? `<p><strong>전체 ${check.rows.length}줄</strong>${amountSummary(check.sums)}</p>`
        : "<p>전체 입력액의 합계는 마지막 쪽에 있습니다.</p>"}
        <p>입력한 숫자만 더한 검토안입니다. 승인 여부와 적용일, 재원과 세목은 원본을 확인하세요. 이 표로 집행할 수 없습니다.</p>
      </footer>
    </section>`;
  }).join("");
  return `<!doctype html><html lang="ko"><head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>예산 편성·변경 대비표 · 금액 검산용</title><style>${styles}
  .fields { margin-top: 12px; } .sheet + .sheet { break-before: page; }
  .budget-numbers td { padding-inline: 7px; text-align: right; font-variant-numeric: tabular-nums; }
  @media screen and (max-width: 590px) { .budget-numbers td::before { float: left; margin-right: 7px; } }
  @media print {
    .budget-numbers td { height: 10mm; font-size: 10pt; }
    .budget-numbers th:first-child { width: 3.7em; }
    footer p:first-child { display: flex; flex-wrap: wrap; }
  }</style></head><body>${pages}</body></html>`;
}

/** The paper copy contains no person codes, dates, raw text or appointment details. */
export function volunteerTimeSheet(review: TimeReview, example = false) {
  const perPage = 13;
  const count = Math.ceil(review.rows.length / perPage);
  const pages = Array.from({ length: count }, (_, index) => {
    const offset = index * perPage;
    const entries = review.rows.slice(offset, offset + perPage).map(row => {
      const kind = row.kind === "included" ? "시간 대조" : row.kind === "excluded" ? "제외" : "보류";
      const detail = row.kind === "included" ? row.minutes + "분" : row.reason;
      return `<tr><th scope="row">${row.line}</th><td data-label="구분">${kind}</td>
        <td data-label="시간 또는 사유">${esc(detail)}</td></tr>`;
    }).join("");
    return `<section class="sheet">
      <header><div class="bar"><span>${example ? "예시 · " : ""}활동 확인용</span><span>${index + 1} / ${count}쪽</span></div>
      <h1>봉사시간 대조표</h1><p>같은 사람의 같은 날 활동을 대조하고 휴게 시간을 뺐습니다.</p></header>
      <h2>원본 순서</h2>
      <table aria-label="활동 시간과 보류 사유"><thead><tr><th scope="col">줄</th><th scope="col">구분</th>
        <th scope="col">시간 또는 사유</th></tr></thead><tbody>${entries}</tbody></table>
      <footer><p>${index === count - 1 ? `전체 ${timeSummary(review)}` : "전체 합계는 마지막 쪽에 있습니다."}</p>
        <p>현장 근거와 인정 기준을 확인하세요. 이 대조표는 활동 증명서로 사용할 수 없습니다.</p></footer>
    </section>`;
  }).join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>봉사시간 대조표</title>
    <style>${styles}
      .sheet + .sheet { break-before: page; } footer p:first-child { display: block; font-weight: 600; }
      th:first-child { width: 4em; } th:nth-child(2) { width: 7em; }
      td { padding-inline: 8px; }
      @media screen and (max-width: 590px) { tbody th:first-child { width: auto; } td::before { display:block; } }
      @media print { td { height: 11mm; font-size: 10pt; } }
    </style></head><body>${pages}</body></html>`;
}

export function showTimeWorksheet(opener: HTMLButtonElement, review: TimeReview, current: () => boolean, example: boolean) {
  openSheet(opener, current, "봉사시간 대조표", volunteerTimeSheet(review, example), "time");
}

export function showWorksheet(opener: HTMLButtonElement, guide: Guide, current: () => boolean) {
  openSheet(opener, current, guide.plan.form, blankWorksheet(guide), "blank");
}

export function showBudgetWorksheet(opener: HTMLButtonElement, check: ReconciledBudget, current: () => boolean, example: boolean) {
  openSheet(opener, current, "예산 편성·변경 대비표 금액 검산용", budgetCheckSheet(check, example), "budget");
}

function openSheet(opener: HTMLButtonElement, current: () => boolean, title: string, markup: string, kind: "blank" | "budget" | "time") {
  const surface = kind === "time" ? "대조표" : kind === "budget" ? "검산표" : "빈 양식";
  const description = kind === "time" ? "원문 줄 번호와 대조 결과만 인쇄됩니다. 임시 코드와 활동일은 인쇄하지 않습니다."
    : kind === "budget" ? "입력한 금액과 합계만 인쇄됩니다. 제출·결재용으로 사용할 수 없습니다."
    : "A4 한 장 · 조회한 자료와 개인 정보는 인쇄되지 않습니다.";
  const root = opener.closest<HTMLElement>(".workflow-entry");
  if (!root || !current() || root.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "workflow-preview";
  dialog.setAttribute("aria-labelledby", "workflow-preview-title");
  dialog.innerHTML = `<div class="workflow-preview-head">
    <h2 id="workflow-preview-title">${surface} 미리보기</h2>
    <div><button type="button" class="admin-button is-primary" disabled data-print-worksheet>${surface} 인쇄</button>
      <button type="button" class="admin-button" data-close-worksheet autofocus>닫기</button></div>
    <p role="status">${description}</p>
    </div>`;
  const print = dialog.querySelector<HTMLButtonElement>("[data-print-worksheet]")!;
  const close = dialog.querySelector<HTMLButtonElement>("[data-close-worksheet]")!;
  const status = dialog.querySelector<HTMLElement>("[role=status]")!;
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.referrerPolicy = "no-referrer";
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.onload = () => {
    if (!current() || !dialog.isConnected) return;
    if (!frame.contentDocument?.querySelector(".sheet")) {
      status.textContent = "양식을 표시하지 못했습니다. 닫은 뒤 다시 열어 주세요.";
      return;
    }
    print.disabled = false;
  };
  frame.srcdoc = markup;
  print.onclick = () => {
    if (!current() || !dialog.open || !frame.contentWindow || print.disabled) return;
    try { frame.contentWindow.print(); }
    catch { status.textContent = "이 브라우저에서 인쇄를 열 수 없습니다. 다른 브라우저에서 이용해 주세요."; }
  };
  close.onclick = () => dialog.close();
  dialog.onclose = () => {
    dialog.remove();
    if (opener.isConnected && current()) opener.focus({ preventScroll: true });
  };
  dialog.append(frame);
  root.append(dialog);
  dialog.showModal();
}
