import { escapePageText as esc } from "../role-page-groups";
import type { Guide } from "./types";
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

export function showWorksheet(opener: HTMLButtonElement, guide: Guide, current: () => boolean) {
  const root = opener.closest<HTMLElement>(".workflow-entry");
  if (!root || !current() || root.querySelector("dialog[open]")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "workflow-preview";
  dialog.setAttribute("aria-labelledby", "workflow-preview-title");
  dialog.innerHTML = `<div class="workflow-preview-head">
    <h2 id="workflow-preview-title">빈 양식 미리보기</h2>
    <div><button type="button" class="admin-button is-primary" disabled data-print-worksheet>빈 양식 인쇄</button>
      <button type="button" class="admin-button" data-close-worksheet autofocus>닫기</button></div>
    <p role="status">A4 한 장 · 조회한 자료와 개인 정보는 인쇄되지 않습니다.</p>
    </div>`;
  const print = dialog.querySelector<HTMLButtonElement>("[data-print-worksheet]")!;
  const close = dialog.querySelector<HTMLButtonElement>("[data-close-worksheet]")!;
  const status = dialog.querySelector<HTMLElement>("[role=status]")!;
  const frame = document.createElement("iframe");
  frame.title = guide.plan.form;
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
  frame.srcdoc = blankWorksheet(guide);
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
