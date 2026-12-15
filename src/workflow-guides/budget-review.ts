import { amountSummary, budgetTable, lastRowNote, reviewBudgetChanges, type ReconciledBudget, type LastRow } from "./budget-check";
import { escapePageText as esc } from "../role-page-groups";
import "./budget-review.css";

export function budgetReviewCard() {
  return `<details class="admin-card budget-review">
    <summary>예산 변경액 검산 <small>금액 3열 붙여넣기</small></summary>
    <p id="budget-instructions">같은 사업·재원의 <strong>기존액 → 증감액 → 변경액</strong> 순서로 숫자만 넣으세요. 제목·소계·합계는 빼고 감액에는 −를 붙이세요.</p>
    <label for="budget-changes">검산할 금액(원)</label>
    <textarea id="budget-changes" rows="3" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off"
      aria-describedby="budget-instructions budget-scope" placeholder="예시&#10;100,000  -5,000  95,000"></textarea>
    <p role="status" aria-atomic="true" data-check-notice tabindex="-1"></p>
    <div class="budget-tools" data-check-kind hidden>
      <button type="button" class="admin-button" data-last-total>합계 줄 제외</button>
      <button type="button" class="admin-button" data-last-item>별도 항목으로 포함</button>
    </div>
    <div data-check-errors></div>
    <div class="budget-tools">
      <button type="button" class="admin-button" data-check-sample>예시로 보기</button>
      <button type="button" class="admin-button" data-check-clear hidden>입력 지우기</button>
      <button type="button" class="admin-button is-primary" data-check-preview aria-haspopup="dialog" hidden>검산표 미리보기</button>
    </div>
    <button type="button" class="admin-button" data-last-reset hidden>마지막 줄 다시 구분</button>
    <p id="budget-scope">개인정보는 빼세요. 검산은 저장·승인되지 않으며 화면을 떠나면 지워집니다.</p>
    <div data-check-report></div>
  </details>`;
}

const sampleAmounts = "100,000\t-5,000\t95,000\n50,000\t5,000\t55,000";

export function bindBudgetReview(root: HTMLElement, current: () => boolean) {
  const card = root.querySelector<HTMLDetailsElement>(".budget-review");
  if (!card) return;
  const input = card.querySelector<HTMLTextAreaElement>("#budget-changes")!;
  const report = card.querySelector<HTMLElement>("[data-check-report]")!;
  const errors = card.querySelector<HTMLElement>("[data-check-errors]")!;
  const status = card.querySelector<HTMLElement>("[data-check-notice]")!;
  const sample = card.querySelector<HTMLButtonElement>("[data-check-sample]")!;
  const clear = card.querySelector<HTMLButtonElement>("[data-check-clear]")!;
  const preview = card.querySelector<HTMLButtonElement>("[data-check-preview]")!;
  const choose = card.querySelector<HTMLElement>("[data-check-kind]")!;
  const reset = card.querySelector<HTMLButtonElement>("[data-last-reset]")!;
  const live = () => card.isConnected && current();
  let example = false;
  let checked: ReconciledBudget | null = null;
  const refresh = (lastRow?: LastRow) => {
    if (!live()) return;
    const value = input.value;
    const review = reviewBudgetChanges(value, lastRow);
    choose.hidden = review.kind !== "confirm";
    reset.hidden = review.kind !== "matched" || !review.lastRow;
    preview.hidden = review.kind !== "matched";
    checked = review.kind === "matched" ? review : null;
    clear.hidden = !value;
    sample.hidden = !!value;
    input.setAttribute("aria-invalid", String(review.kind === "fix"));
    errors.replaceChildren();
    report.replaceChildren();
    if (review.kind === "empty") {
      status.textContent = "";
    } else if (review.kind === "confirm") {
      status.textContent = `${review.line}번째 줄이 앞선 줄의 합계와 같습니다. 마지막 줄을 구분하세요.`;
    } else if (review.kind === "fix") {
      status.textContent = `확인할 항목 ${review.issues.length}건 · 고칠 줄을 선택하세요.`;
      errors.innerHTML = review.issues.map(issue =>
        `<button type="button" class="admin-button" data-check-line="${issue.line}">${issue.line}번째 줄 · ${esc(issue.message)}</button>`).join("");
    } else {
      status.textContent = `${example ? "예시 · " : ""}${lastRowNote(review.lastRow)}${review.rows.length}줄 계산 일치. ${amountSummary(review.sums)}`;
      report.innerHTML = budgetTable(review.rows);
    }
  };
  const decide = (value?: LastRow) => {
    if (!live()) return;
    refresh(value);
    status.focus();
  };
  choose.querySelector<HTMLButtonElement>("[data-last-total]")!.onclick = () => decide("total");
  choose.querySelector<HTMLButtonElement>("[data-last-item]")!.onclick = () => decide("item");
  reset.onclick = () => decide();
  errors.onclick = event => {
    const line = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-check-line]")?.dataset.checkLine : null;
    if (!live() || !line) return;
    const rows = input.value.split("\n");
    const index = Number(line) - 1;
    if (rows[index] === undefined) return;
    const start = rows.slice(0, index).reduce((n, row) => n + row.length + 1, 0);
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: "center" });
    input.setSelectionRange(start, start + rows[index].length);
  };
  card.ontoggle = () => {
    if (card.open && live() && input.getBoundingClientRect().bottom > window.innerHeight - 80)
      card.scrollIntoView({ block: "start" });
  };
  input.oninput = () => { example = false; refresh(); };
  clear.onclick = () => {
    if (!live()) return;
    example = false;
    input.value = "";
    refresh();
    input.focus();
  };
  sample.onclick = () => {
    if (!live() || input.value) return;
    example = true;
    input.value = sampleAmounts;
    refresh();
    input.focus();
  };
  preview.onclick = async () => {
    if (!live() || !checked || preview.getAttribute("aria-busy") === "true") return;
    const snapshot = checked;
    const valid = () => live() && snapshot === checked;
    preview.setAttribute("aria-busy", "true");
    try {
      const { showBudgetWorksheet } = await import("./worksheet");
      if (valid()) showBudgetWorksheet(preview, snapshot, valid, example);
    } catch {
      if (valid()) status.textContent = "검산표를 열지 못했습니다. 연결 상태를 확인한 뒤 다시 시도하세요.";
    } finally {
      if (preview.isConnected) preview.removeAttribute("aria-busy");
    }
  };
  refresh();
}
