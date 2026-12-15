import { seoulDate } from "../hr-model";
import { bindReviewInput } from "./review-input";
import { reviewVolunteerTime, timeSummary, type TimeReview } from "./volunteer-time";

export function volunteerTimeCard() {
  return `<details class="admin-card table-check time-review">
    <summary>봉사시간 대조 <small>6열 붙여넣기</small></summary>
    <p id="time-instructions">대장의 C~H열을 제목 없이 붙여 넣으세요. 한 사람은 A01 같은 임시 코드 하나로 구분합니다.</p>
    <label for="time-rows">임시 코드, 활동일, 상태, 시작, 종료, 제외(분)</label>
    <textarea id="time-rows" rows="3" spellcheck="false" autocorrect="off" autocomplete="off" autocapitalize="off"
      aria-describedby="time-instructions time-scope" placeholder="예시&#10;A01&#9;2026-01-15&#9;확인&#9;09:00&#9;11:00&#9;15"></textarea>
    <p role="status" aria-atomic="true" data-check-notice></p>
    <div class="table-check-actions">
      <button type="button" class="admin-button" data-check-sample>예시로 보기</button>
      <button type="button" class="admin-button" data-check-clear hidden>입력 지우기</button>
      <button type="button" class="admin-button is-primary" data-check-preview aria-haspopup="dialog" hidden>대조표 미리보기</button>
    </div>
    <div data-check-errors></div>
    <p class="check-scope" id="time-scope">확인된 활동의 시간만 대조합니다. 예정·취소는 제외하며 시간이 겹치면 두 줄 모두 보류합니다.
      입력은 이 화면을 나가면 지워집니다. 인정과 증명은 현장 근거를 따로 확인하세요.</p>
  </details>`;
}

export function bindVolunteerTime(root: HTMLElement, current: () => boolean) {
  const card = root.querySelector<HTMLDetailsElement>(".time-review");
  if (!card) return;
  const input = card.querySelector<HTMLTextAreaElement>("textarea")!;
  const status = card.querySelector<HTMLElement>("[data-check-notice]")!;
  const issues = card.querySelector<HTMLElement>("[data-check-errors]")!;
  const preview = card.querySelector<HTMLButtonElement>("[data-check-preview]")!;
  const live = () => card.isConnected && current();
  const example = [
    "Z01\t2026-01-15\t확인\t09:00\t11:00\t15",
    "Z01\t2026-01-15\t확인\t11:00\t12:00\t0",
    "Z02\t2026-01-15\t확인\t09:00\t10:00\t0",
    "Z02\t2026-01-15\t확인\t09:45\t11:00\t0",
  ].join("\n");
  let result: TimeReview | null = null;
  let synthetic = false;
  bindReviewInput(card, live, example, sample => {
    synthetic = sample;
    result = reviewVolunteerTime(input.value, seoulDate());
    const entered = !!input.value.trim();
    preview.hidden = !result?.included;
    input.setAttribute("aria-invalid", String(entered && (!result || result.held > 0)));
    issues.replaceChildren();
    if (!result) {
      status.textContent = entered ? "1,000줄과 10만 자 이내의 원본을 대조하세요. 일부만 계산하지 않습니다." : "";
      return;
    }
    status.textContent = (sample ? "예시 · " : "") + timeSummary(result);
    const affected = document.createDocumentFragment();
    for (const row of result.rows) {
      if (row.kind !== "held") continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "admin-button";
      button.dataset.checkLine = String(row.line);
      button.textContent = `${row.line}번째 줄 보기 · ${row.reason}`;
      affected.append(button);
    }
    issues.append(affected);
  });
  preview.onclick = async () => {
    if (!live() || !result?.included || preview.hasAttribute("aria-busy")) return;
    const snapshot = result;
    const valid = () => live() && snapshot === result;
    preview.setAttribute("aria-busy", "true");
    try {
      const { showTimeWorksheet } = await import("./worksheet");
      if (valid()) showTimeWorksheet(preview, snapshot, valid, synthetic);
    } catch {
      if (valid()) status.textContent = "대조표를 열지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.";
    } finally {
      if (preview.isConnected) preview.removeAttribute("aria-busy");
    }
  };
}
