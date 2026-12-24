import type { DutyPlan, DutyTask } from "./staff-duty-model";
import type { DutyOccurrence } from "./staff-duty-progress";
import { canWriteDutyTip, deleteDutyTip, DUTY_TIP_MAX_LENGTH, listDutyTips, saveDutyTip } from "./staff-duty-tips";
import "./staff-duty-calendar-popup.css";

type PopupEntry = {
  occurrence: DutyOccurrence; task: DutyTask; item: DutyOccurrence["checklist"][number] | null;
  startDate: string | null; dueDate: string; workDates: string[];
};
type Target = { occurrence: string; item: string | null; date: string; segment: string };
type Options = {
  plan: () => DutyPlan; blocked: () => boolean; role: () => string; referenceDate: () => string;
  apply: (plan: DutyPlan, message: string) => void;
  complete: (key: string, done: boolean, itemId?: string) => void;
  dates: (entry: PopupEntry, date: string) => void;
};
const esc = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const dateLabel = (date: string) => date.replaceAll("-", ".");
const notes = (rows: string[]) => rows.length ? '<ul>' + rows.map(row => '<li>' + row + '</li>').join("") + '</ul>' : "";
const section = (heading: string, content: string) => content ? '<section><h3>' + heading + '</h3>' + content + '</section>' : "";

/** Keep editing state across the calendar's async save and its full DOM refresh. */
export class DutyCalendarPopup {
  private target: Target | null = null;
  private entry: PopupEntry | null = null;
  private host: HTMLElement | null = null;
  private node: HTMLDialogElement | null = null;
  private lastControl: HTMLElement | null = null;
  private tipBase = "";
  private editingTip = false;
  private message = "";

  constructor(private readonly options: Options) {}
  get isOpen() { return this.target !== null; }

  show(target: Target) {
    this.close(false);
    this.target = target;
    this.message = "";
  }
  close(restoreFocus = true) {
    const target = this.target, host = this.host;
    if (this.node?.open) this.node.close();
    this.node?.remove();
    this.node = null; this.target = null; this.entry = null; this.tipBase = ""; this.editingTip = false;
    this.lastControl = null;
    if (target && restoreFocus && host?.isConnected) {
      const bars = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-dc-occurrence]"));
      const match = bars.find(button => button.dataset.dcOccurrence === target.occurrence && (button.dataset.dcEventItem || null) === target.item
        && button.dataset.dcEventDate === target.segment);
      (match ?? host.querySelector<HTMLElement>("#dc-selected-details"))?.focus({ preventScroll: true });
    }
    this.host = null;
  }
  private element() {
    const dialog = document.createElement("dialog");
    dialog.className = "dc-duty-popup";
    dialog.setAttribute("aria-labelledby", "dc-popup-title");
    dialog.innerHTML = `<header><h2 id="dc-popup-title"></h2><button type="button" data-popup-close autofocus>닫기</button></header>
      <div class="dc-popup-body"><div data-popup-details></div>
      <label class="dc-popup-check"><input type="checkbox" data-popup-complete><span>이 회차 완료</span></label><p data-popup-check-note></p>
      <section data-popup-tip-section><h3 data-popup-tips-heading>업무 팁</h3><div data-popup-tips></div>
      <button type="button" data-popup-toggle-tip data-disclosure aria-controls="dc-popup-composer" aria-expanded="false">한 줄 팁 남기기 (선택)</button>
      <div data-popup-compose id="dc-popup-composer" hidden><label for="dc-popup-tip">내 업무 팁</label><textarea id="dc-popup-tip" data-popup-tip rows="2" maxlength="${DUTY_TIP_MAX_LENGTH}" placeholder="다음에 이 업무를 할 때 참고할 내용을 남기세요."></textarea>
      <div class="dc-popup-tip-actions"><button type="button" data-popup-save-tip>업무 팁에 저장</button><button type="button" data-popup-delete-tip>내 팁 삭제</button></div></div></section>
      <p data-popup-message role="status" aria-live="polite"></p><button type="button" data-popup-dates>작업일 변경</button></div>`;
    const current = () => this.node === dialog && dialog.isConnected && dialog.parentElement === this.host;
    dialog.oncancel = event => { event.preventDefault(); if (current()) this.close(); };
    dialog.querySelector<HTMLButtonElement>("[data-popup-close]")!.onclick = () => { if (current()) this.close(); };
    dialog.addEventListener("focusin", event => {
      const node = event.target;
      if (current() && node instanceof HTMLElement && node.matches("button, textarea, input")) this.lastControl = node;
    });
    dialog.querySelector<HTMLInputElement>("[data-popup-complete]")!.onchange = event => {
      const entry = this.entry, checkbox = event.currentTarget as HTMLInputElement;
      if (!current() || !entry || this.options.blocked() || (!entry.item && entry.task.checklist.length)) return;
      this.options.complete(entry.occurrence.key, checkbox.checked, entry.item?.id);
    };
    const tip = dialog.querySelector<HTMLTextAreaElement>("[data-popup-tip]")!;
    const toggleTip = dialog.querySelector<HTMLButtonElement>("[data-popup-toggle-tip]")!;
    toggleTip.onclick = () => {
      if (!current()) return;
      this.editingTip = !this.editingTip;
      toggleTip.setAttribute("aria-expanded", String(this.editingTip));
      dialog.querySelector<HTMLElement>("[data-popup-compose]")!.hidden = !this.editingTip;
      toggleTip.textContent = this.editingTip ? "팁 작성" : this.tipBase ? "내 팁 수정" : "한 줄 팁 남기기 (선택)";
      if (this.editingTip) tip.focus();
    };
    tip.oninput = () => {
      if (!current()) return;
      dialog.querySelector<HTMLButtonElement>("[data-popup-save-tip]")!.disabled = this.options.blocked() || !tip.value.trim() || tip.value.trim() === this.tipBase;
    };
    for (const action of ["save", "delete"] as const) {
      dialog.querySelector<HTMLButtonElement>("[data-popup-" + action + "-tip]")!.onclick = () => {
        const entry = this.entry;
        if (!current() || !entry || this.options.blocked()) return;
        const { task, item } = entry, actor = this.options.role(), plan = this.options.plan();
        if (!canWriteDutyTip(plan, task.id, item?.id ?? null, actor, this.options.referenceDate())) return;
        try {
          const previous = listDutyTips(plan, task.id, item?.id ?? null).find(row => row.authorRoleId === actor)?.text ?? "";
          if (previous !== this.tipBase) throw new Error("다른 창에서 내 팁을 수정했습니다. 내용을 복사한 뒤 창을 다시 열어 주세요.");
          const next = action === "delete" ? deleteDutyTip(plan, task.id, item?.id ?? null, actor)
            : saveDutyTip(plan, task.id, item?.id ?? null, actor, tip.value, new Date().toISOString(), this.options.referenceDate());
          this.tipBase = action === "delete" ? "" : tip.value.trim(); tip.value = this.tipBase;
          this.message = "";
          this.options.apply(next, action === "delete" ? "내 업무 팁을 삭제했습니다." : "업무 팁에 반영했습니다.");
        } catch (error) {
          this.message = error instanceof Error ? error.message : "업무 팁을 확인해 주세요.";
          dialog.querySelector<HTMLElement>("[data-popup-message]")!.textContent = this.message;
        }
      };
    }
    dialog.querySelector<HTMLButtonElement>("[data-popup-dates]")!.onclick = () => {
      const entry = this.entry, date = this.target?.date;
      if (!current() || !entry || !date || this.options.blocked()) return;
      this.close(false); this.options.dates(entry, date);
    };
    return dialog;
  }

  refresh(host: HTMLElement, entries: PopupEntry[], readonly: boolean, error = "") {
    const target = this.target;
    if (!target) return;
    const entry = entries.find(row => row.occurrence.key === target.occurrence && (row.item?.id ?? null) === target.item && row.workDates.includes(target.date));
    if (!entry) { this.close(); return; }
    this.host = host; this.entry = entry;
    const first = !this.node;
    const dialog = this.node ??= this.element();
    const reattach = dialog.parentElement !== host;
    if (reattach) {
      // A disconnected dialog can retain the open attribute without being modal.
      dialog.removeAttribute("open");
      host.append(dialog);
    }
    const field = <T extends HTMLElement>(name: string) => dialog.querySelector<T>("[data-popup-" + name + "]")!;
    field<HTMLButtonElement>("close").disabled = false;
    const plan = this.options.plan(), { task, item, occurrence } = entry, role = this.options.role();
    dialog.querySelector("h2")!.textContent = item?.title ?? task.title;
    const instructions = plan.instructions.filter(row => row.taskId === task.id && row.toRoleId === occurrence.roleId && (row.scheduleVersion === undefined || row.scheduleVersion === occurrence.scheduleVersion));
    const handoffs = (plan.handoffs ?? []).filter(row => row.occurrenceKey === occurrence.key && row.itemId === (item?.id ?? null) && row.startDate <= target.date && row.endDate >= target.date);
    const status = { pending: "승인 대기", approved: "승인", rejected: "반려" };
    const timing = ["선택일 " + dateLabel(target.date), entry.startDate && "시작 " + dateLabel(entry.startDate), "마감 " + dateLabel(entry.dueDate)].filter(Boolean).join(" · ");
    field("details").innerHTML = `${item ? '<p class="dc-popup-parent">상위 업무 · ' + esc(task.title) + '</p>' : ''}<p class="dc-popup-meta">${timing}</p>
      ${section(item ? "상위 업무 지시" : "업무 지시", notes(instructions.map(row => '<strong>' + esc(row.byRoleTitle) + '</strong> · ' + esc(row.message))))}
      ${section("이 날짜의 휴가 인계", notes(handoffs.map(row => '<strong>' + esc(row.ownerRoleTitle) + ' → ' + esc(row.deputyRoleTitle) + '</strong> · ' + (row.assignmentEnded ? "배정 종료" : status[row.status]) + '<br>' + esc(row.instructions))))}`;
    const state = item ?? occurrence, canComplete = !!item || task.checklist.length === 0;
    const complete = field<HTMLInputElement>("complete");
    complete.parentElement!.hidden = !canComplete;
    complete.checked = state.done;
    const blocked = this.options.blocked();
    complete.disabled = blocked || state.visibleFrom > this.options.referenceDate() || !canComplete;
    field("check-note").textContent = !canComplete ? "완료는 각 세부업무에서 체크합니다." : state.visibleFrom > this.options.referenceDate() ? dateLabel(state.visibleFrom) + "부터 체크할 수 있습니다." : "";
    const tips = listDutyTips(plan, task.id, item?.id ?? null);
    const own = tips.find(row => row.authorRoleId === role)?.text ?? "";
    field("tips").innerHTML = notes(tips.map(row => '<strong>' + esc(row.authorRoleTitle) + '</strong> · ' + esc(row.text)));
    const editor = field<HTMLTextAreaElement>("tip");
    if (first || editor.value === this.tipBase) { editor.value = own; this.tipBase = own; }
    const writable = !readonly && canWriteDutyTip(plan, task.id, item?.id ?? null, role, this.options.referenceDate());
    field("tip-section").hidden = !writable && !tips.length;
    field("tips-heading").hidden = !tips.length;
    const toggleTip = field<HTMLButtonElement>("toggle-tip");
    toggleTip.disabled = false;
    toggleTip.hidden = !writable;
    toggleTip.setAttribute("aria-expanded", String(this.editingTip));
    toggleTip.textContent = this.editingTip ? "팁 작성" : own ? "내 팁 수정" : "한 줄 팁 남기기 (선택)";
    field("compose").hidden = !writable || !this.editingTip;
    editor.disabled = blocked;
    field<HTMLButtonElement>("save-tip").disabled = blocked || !editor.value.trim() || editor.value.trim() === this.tipBase;
    field<HTMLButtonElement>("delete-tip").hidden = !own;
    field<HTMLButtonElement>("delete-tip").disabled = blocked;
    field<HTMLButtonElement>("dates").hidden = readonly;
    field<HTMLButtonElement>("dates").disabled = blocked;
    const saveState = host.closest("#staff-duty-workspace")?.querySelector("#dp-save-state")?.textContent;
    field("message").textContent = error || this.message || (saveState === "저장 확인 필요" ? "저장 확인이 필요합니다. 창을 닫고 저장 상태를 확인해 주세요." : "");
    if (!dialog.matches(":modal")) {
      const restore = this.lastControl;
      dialog.showModal();
      if (restore && !restore.matches(":disabled") && restore.getClientRects().length) restore.focus({ preventScroll: true });
      if (restore) this.lastControl = restore;
    }
  }
}
