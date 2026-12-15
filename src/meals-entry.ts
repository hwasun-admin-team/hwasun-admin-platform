import { findScreen } from "./administration-catalog";
import { seoulToday } from "./directory-presentation";
import { mealFormLabels, validMealMonth, type MealDestination } from "./meals-model";
import { mealsPlan } from "./meals-guide";
import { workflowEntry } from "./workflow-entry";

const descriptions = {
  applications: "요일별 신청과 동의 여부",
  photos: "날짜별 사진과 미제공일",
  menu: "사진 또는 수기로 쓴 식단",
};

export function mealsEntry(month: string | null) {
  const actions = month === null
    ? '<p class="admin-status-note">현재 계정에서 급간식 기록을 열 수 없습니다. 아래에서 업무별 작성 기준을 확인하세요.</p>'
    : `<form class="admin-card workflow-actions" data-open-meals aria-label="급간식 기록 선택">
        <div class="workflow-action-heading"><h2>급간식 기록 열기</h2>
          <label>대상 월 <input name="month" type="month" min="2000-01" max="2200-12" required
            value="${validMealMonth(month) ? month : seoulToday().slice(0, 7)}"></label>
        </div>
        <div class="workflow-choices">
          ${(Object.keys(mealFormLabels) as Array<keyof typeof mealFormLabels>).map(id =>
            `<button type="submit" value="${id}" aria-label="${mealFormLabels[id]} 열기">
              <strong>${mealFormLabels[id]}</strong><span>${descriptions[id]}</span></button>`).join("")}
        </div>
        <div class="workflow-action-footer">
          <button type="submit" class="admin-button" value="archive">이 달 보관본 찾기</button>
          <p>신청 인원과 실제 제공 인원은 따로 확인합니다.</p>
        </div>
        <p role="status" aria-live="polite"></p>
      </form>`;
  return workflowEntry(findScreen("OPS-02")!, mealsPlan, actions);
}

export function bindMealsEntry(root: HTMLElement, open: (month: string, destination: MealDestination) => Promise<boolean>) {
  const form = root.querySelector<HTMLFormElement>("[data-open-meals]");
  if (!form) return;
  const status = form.querySelector<HTMLElement>("[role=status]")!;
  const month = form.querySelector<HTMLInputElement>("input[name=month]")!;
  form.onsubmit = async event => {
    event.preventDefault();
    if (form.getAttribute("aria-busy") === "true") return;
    const choice = event.submitter instanceof HTMLButtonElement ? event.submitter.value : "";
    if (choice !== "archive" && !Object.hasOwn(mealFormLabels, choice)) return;
    if (!validMealMonth(month.value)) {
      status.textContent = "대상 월을 연도와 월로 선택해 주세요.";
      month.focus();
      return;
    }
    form.setAttribute("aria-busy", "true");
    status.textContent = "기록을 열 수 있는지 확인하고 있습니다.";
    try {
      const opened = await open(month.value, choice as MealDestination);
      status.textContent = opened ? "" : "기록을 열지 못했습니다. 현재 계정과 연결 상태를 확인하세요.";
    } catch {
      status.textContent = "기록을 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
    } finally {
      form.removeAttribute("aria-busy");
    }
  };
}
