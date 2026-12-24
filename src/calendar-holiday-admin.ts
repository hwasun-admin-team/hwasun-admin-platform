import { validDate } from "./academic-schedule";
import { seoulToday } from "./directory-presentation";
import { nationalHoliday, type HolidayData } from "./shared-duty-business-days";
import "./calendar-holiday-admin.css";

export type HolidayChange = {
  date: string;
  action: "set" | "exclude" | "reset";
  title: string | null;
  revision: number;
};

function checkedTime(value: string | null | undefined) {
  if (!value || !Number.isFinite(Date.parse(value))) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(value));
}

export function renderHolidayAdmin(
  host: HTMLElement, year: number, selected: string, data: HolidayData,
  save: (change: HolidayChange) => Promise<void>, dirty: (value: boolean) => void,
) {
  const previous = host.querySelector<HTMLDetailsElement>(".calendar-holiday-admin");
  const hadFocus = previous?.contains(document.activeElement);
  const priorDate = previous?.querySelector<HTMLInputElement>('input[type="date"]')?.value;
  const block = document.createElement("details");
  block.className = "calendar-holiday-admin";
  block.open = previous?.open ?? false;
  block.innerHTML = `
    <summary aria-label="공휴일 관리">공휴일 관리 <small></small></summary>
    <div class="holiday-body">
      <p class="holiday-sync"></p>
      <fieldset aria-label="공휴일 정정">
        <div class="holiday-corrections"></div>
        <div class="holiday-fields">
          <label>공휴일 날짜<input type="date" required></label>
          <div role="radiogroup" aria-label="정정 방법">
            <label><input type="radio" name="holiday-action" value="set" checked>공휴일 지정</label>
            <label><input type="radio" name="holiday-action" value="exclude">공휴일 제외</label>
            <label><input type="radio" name="holiday-action" value="reset">자동 기준 복원</label>
          </div>
          <label>공휴일 이름<input type="text" maxlength="80" autocomplete="off" placeholder="예) 임시공휴일"></label>
        </div>
        <div class="holiday-preview" aria-live="polite" aria-atomic="true">
          <div>현재 <strong></strong></div><div>저장 후 <strong></strong></div>
        </div>
        <p class="holiday-guide"></p>
        <p role="alert"></p>
        <div class="holiday-actions">
          <button type="button" class="holiday-cancel">입력 취소</button>
          <button type="button" class="primary">정정 저장</button>
        </div>
      </fieldset>
    </div>`;
  const date = block.querySelector<HTMLInputElement>('input[type="date"]')!;
  const title = block.querySelector<HTMLInputElement>('input[type="text"]')!;
  const set = block.querySelector<HTMLInputElement>('[value="set"]')!;
  const exclude = block.querySelector<HTMLInputElement>('[value="exclude"]')!;
  const reset = block.querySelector<HTMLInputElement>('[value="reset"]')!;
  const fields = block.querySelector("fieldset")!;
  const submit = block.querySelector<HTMLButtonElement>("button.primary")!;
  const cancel = block.querySelector<HTMLButtonElement>("button.holiday-cancel")!;
  const alert = block.querySelector<HTMLElement>('[role="alert"]')!;
  const preview = block.querySelectorAll("strong");
  const guide = block.querySelector(".holiday-guide")!;
  const list = block.querySelector(".holiday-corrections")!;
  const snapshot = data.years.find(y => y.year === year);
  const overrides = data.overrides.filter(o => o.date.startsWith(year + "-"));
  const active = overrides.filter(o => o.active).sort((a, b) => a.date.localeCompare(b.date));
  const checked = checkedTime(snapshot?.checkedAt);
  const updated = checkedTime(snapshot?.updatedAt);
  const source = snapshot?.provider === "kasi-mirror" ? "한국천문연구원 공휴일 공개 사본" : "한국천문연구원 공휴일 자료";
  const status = snapshot?.status === "failed" ? "갱신 실패" : snapshot?.status === "ok" && updated ? "갱신 정상" : "자료 대기";
  block.querySelector("summary small")!.textContent = `${year}년 · ${status} · 정정 ${active.length}건`;
  block.querySelector(".holiday-sync")!.textContent = [
    source, "매주 월요일 오전 5시 15분 확인", checked && "최근 확인 " + checked,
    updated ? "적용 자료 " + updated : "자동 자료가 준비될 때까지 기본 달력을 사용합니다.",
    status === "갱신 실패" && updated && "마지막으로 확인된 자료를 유지합니다.",
  ].filter(Boolean).join(" · ");
  block.classList.toggle("holiday-failed", status === "갱신 실패");

  const baseline = { ...data, overrides: [] };
  const inYear = (value?: string): value is string => validDate(value) && value.startsWith(year + "-");
  date.min = year + "-01-01";
  date.max = year + "-12-31";
  date.value = [block.open && priorDate || "", selected, seoulToday()].find(inYear) ?? date.min;
  let current = "";
  let automatic = "";
  let revision = 0;
  let busy = false;
  let changed = false;
  let action: HolidayChange["action"] = "set";
  function previewChange() {
    alert.textContent = "";
    action = reset.checked ? "reset" : exclude.checked ? "exclude" : "set";
    const isSet = action === "set";
    const modified = !isSet || title.value !== current;
    const valid = inYear(date.value);
    const next = isSet ? title.value.trim() : action === "reset" ? automatic : "";
    title.parentElement!.hidden = !isSet;
    preview[0].textContent = valid ? current || "공휴일 아님" : "날짜 확인";
    preview[1].textContent = !valid ? "날짜 확인" : next || (isSet ? "이름 입력" : "공휴일 아님");
    guide.textContent = !valid ? `${year}년 안에서 날짜를 선택하세요.`
      : action === "reset" ? "직접 정정을 해제하고 이후 자동 갱신을 따릅니다."
      : "이 날짜의 전국 공휴일만 교육원 전체에서 정정합니다. 다음 자동 갱신 후에도 유지되며 기관 휴무와 업무 일정은 바뀌지 않습니다.";
    cancel.hidden = !modified;
    submit.disabled = !valid || (isSet ? !next || next === current : action === "reset" ? reset.disabled : exclude.disabled);
    date.disabled = modified;
    list.querySelectorAll("button").forEach(button => { button.disabled = modified; });
    if (modified !== changed) {
      changed = modified;
      dirty(modified);
    }
  }
  function selectDay() {
    const valid = inYear(date.value);
    const override = overrides.find(o => o.date === date.value);
    revision = override?.revision ?? 0;
    current = valid ? nationalHoliday(date.value, data) : "";
    automatic = valid ? nationalHoliday(date.value, baseline) : "";
    set.checked = true;
    title.value = current;
    title.disabled = !valid;
    exclude.disabled = !current;
    reset.disabled = !override?.active;
    previewChange();
  }
  for (const o of active) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = o.date.slice(5).replace("-", ".") + " · " + (o.title ?? "공휴일 제외");
    button.onclick = () => { date.value = o.date; selectDay(); date.focus(); };
    list.append(button);
  }
  date.oninput = date.onchange = selectDay;
  title.oninput = previewChange;
  set.onchange = exclude.onchange = reset.onchange = previewChange;
  cancel.onclick = () => { selectDay(); date.focus(); };
  submit.onclick = async () => {
    if (busy || submit.disabled || !inYear(date.value)) return;
    busy = true;
    fields.disabled = true;
    submit.textContent = "저장 중…";
    alert.textContent = "";
    try {
      await save({ date: date.value, action, title: action === "set" ? title.value.trim() : null, revision });
      dirty(false);
    } catch (error) {
      alert.textContent = error instanceof Error ? error.message : "정정을 저장하지 못했습니다. 입력을 확인하고 다시 시도하세요.";
    } finally {
      fields.disabled = false;
      busy = false;
      submit.textContent = "정정 저장";
    }
  };
  selectDay();
  host.replaceChildren(block);
  if (hadFocus) (block.open ? date : block.querySelector("summary")!).focus({ preventScroll: true });
}
