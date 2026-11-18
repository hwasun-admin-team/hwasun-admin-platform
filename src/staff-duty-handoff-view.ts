import { normalizeDutyRoleTitle, type DutyHandoff, type DutyPlan } from "./staff-duty-model";
import { currentHandoffLeaf, dutyOccurrenceKey, type DutyOccurrence } from "./staff-duty-progress";
import {
  acknowledgeDutyHandoff, isDutyHandoffManager, listDutyHandoffCandidates, proposeDutyHandoff,
  reviewDutyHandoff, toggleDutyHandoffCompletion,
} from "./staff-duty-handoffs";
import { DUTY_TIP_MAX_LENGTH, listDutyTips, saveDutyTip } from "./staff-duty-tips";
import "./staff-duty-handoff-view.css";

type Context = { mode: "personal" | "admin"; roleId: string; referenceDate: string };
type Options = { getPlan: () => DutyPlan; apply: (plan: DutyPlan, message: string) => void; isBlocked: () => boolean };
type Draft = { start: string; end: string; unit: string; deputy: string; instructions: string; open: boolean; touched: boolean };
type Candidate = ReturnType<typeof listDutyHandoffCandidates>[number];
function existingLeaf(plan: DutyPlan, handoff: DutyHandoff, occurrence?: DutyOccurrence) {
  // Keep the original request readable even if its duty has since moved.
  try { return currentHandoffLeaf(plan, handoff, occurrence); } catch { return undefined; }
}
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const date = (value: string) => value.replaceAll("-", ".");
const roleName = (value: string) => esc(normalizeDutyRoleTitle(value));
const time = (iso: string) => esc(new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)));
const tipDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric" });
function tipUnavailable(plan: DutyPlan, taskId: string | undefined, itemId: string | null, actor: string, instructions: string): string {
  if (!taskId) return "업무 회차를 선택하면 팁으로 저장할 수 있습니다.";
  if (listDutyTips(plan, taskId, itemId).some(tip => tip.authorRoleId === actor)) return "이 직책의 기존 팁은 일정 상세에서 수정할 수 있습니다.";
  if (!instructions.trim()) return "수행 안내를 입력하면 팁으로 저장할 수 있습니다.";
  if (instructions.trim().length > DUTY_TIP_MAX_LENGTH) return `팁은 ${DUTY_TIP_MAX_LENGTH}자까지 저장할 수 있습니다. 수행 안내 전문은 인계로 보낼 수 있습니다.`;
  return "";
}
function savedTips(plan: DutyPlan, taskId: string, itemId: string | null): string {
  const tips = listDutyTips(plan, taskId, itemId);
  if (!tips.length) return "";
  return `<aside aria-label="이 업무에 저장한 팁"><strong>업무 팁</strong><ul>${tips.map(tip =>
    `<li data-dh-tip><p class="dh-instructions">${esc(tip.text)}</p><small>${roleName(tip.authorRoleTitle)} · 작성 <time datetime="${esc(tip.createdAt)}">${tipDate.format(new Date(tip.createdAt))}</time>${tip.updatedAt === tip.createdAt ? "" : ` · 수정 <time datetime="${esc(tip.updatedAt)}">${tipDate.format(new Date(tip.updatedAt))}</time>`}</small></li>`
  ).join("")}</ul></aside>`;
}
const statusNames = { pending: "승인 대기", approved: "승인됨", rejected: "반려됨" };
const unitKey = (candidate: Candidate) => JSON.stringify([candidate.occurrenceKey, candidate.itemId]);
const none = (message: string) => `<p class="dh-empty">${message}</p>`;

export class DutyHandoffView {
  private drafts = new Map<string, Draft>();
  private managers = new Map<number, string>();
  private notice: { scope: string; text: string; failed: boolean } | null = null;
  private host: HTMLElement | null = null;

  constructor(private readonly options: Options) {}

  clearPrivate() {
    this.drafts.clear();
    this.managers.clear();
    this.notice = null;
    this.host = null;
  }

  private draft(plan: DutyPlan, context: Context) {
    const key = JSON.stringify([plan.year, context.roleId]);
    const existing = this.drafts.get(key);
    const day = context.referenceDate.startsWith(`${plan.year}-`) ? context.referenceDate : `${plan.year}-01-01`;
    if (existing) {
      if (!existing.touched) { existing.start = day; existing.end = day; }
      return existing;
    }
    const draft: Draft = { start: day, end: day, unit: "", deputy: "", instructions: "", open: false, touched: false };
    this.drafts.set(key, draft);
    return draft;
  }

  private candidates(plan: DutyPlan, roleId: string, draft: Draft) {
    if (!draft.start || !draft.end || draft.end < draft.start) return { items: [], hint: "휴가 시작일과 종료일을 확인하세요." };
    try {
      const items = listDutyHandoffCandidates(plan, roleId, draft.start, draft.end);
      return { items, hint: items.length ? "" : "이 기간에 제안할 수 있는 업무가 없습니다." };
    } catch (error) {
      return { items: [], hint: error instanceof Error ? error.message : "휴가 기간을 확인하세요." };
    }
  }

  private chooser(plan: DutyPlan, roleId: string, draft: Draft) {
    const { items, hint } = this.candidates(plan, roleId, draft);
    if (!items.some(item => unitKey(item) === draft.unit)) draft.unit = "";
    const options = items.map(item => {
      const dates = item.workDates.filter(day => day >= draft.start && day <= draft.end);
      const when = dates.length ? `작업 ${date(dates[0])}${dates.length > 1 ? ` 외 ${dates.length - 1}일` : ""}` : "";
      const label = [item.itemTitle ?? item.taskTitle, item.itemTitle && item.taskTitle, when, item.dueDate ? `마감 ${date(item.dueDate)}` : "상시"].filter(Boolean).join(" · ");
      const key = unitKey(item);
      return `<option value="${esc(key)}" data-task-id="${esc(item.taskId)}" data-item-id="${esc(item.itemId ?? "")}"${key === draft.unit ? " selected" : ""}>${esc(label)}</option>`;
    });
    const selected = items.find(item => unitKey(item) === draft.unit);
    return { options: `<option value="">인계할 업무 선택</option>${options.join("")}`, hint,
      tips: selected ? savedTips(plan, selected.taskId, selected.itemId) : "" };
  }

  private form(plan: DutyPlan, context: Context, draft: Draft) {
    const choices = draft.open ? this.chooser(plan, context.roleId, draft) : { options: "", hint: "", tips: "" };
    const otherRoles = plan.roles.filter(role => role.id !== context.roleId);
    const disabled = this.options.isBlocked() ? " disabled" : "";
    return `<form class="dh-form" data-dh-proposal>
      <fieldset${disabled}><legend>인계 제안하기</legend><div class="dh-fields">
        <label>휴가 시작일<input type="date" name="start" required min="${plan.year}-01-01" max="${plan.year}-12-31" value="${esc(draft.start)}"></label>
        <label>휴가 종료일<input type="date" name="end" required min="${esc(draft.start || plan.year + "-01-01")}" max="${plan.year}-12-31" value="${esc(draft.end)}"></label>
        <label class="dh-wide">인계할 업무 회차<select name="unit" required>${choices.options}</select></label>
        <span class="dh-hint dh-wide" data-dh-candidates role="status">${esc(choices.hint)}</span>
        <div class="dh-wide" data-dh-candidate-tips ${choices.tips ? "" : "hidden"}>${choices.tips}</div>
        <label>대체 담당 직책<select name="deputy" required><option value="">직책 선택</option>${otherRoles.map(role => `<option value="${esc(role.id)}"${role.id === draft.deputy ? " selected" : ""}>${roleName(role.title)}</option>`).join("")}</select></label>
        <label class="dh-wide">수행 안내<textarea name="instructions" required maxlength="3000" rows="2" placeholder="어디에서 무엇을 확인하고 마치면 되는지 적어 주세요.">${esc(draft.instructions)}</textarea></label>
        <div class="dh-wide"><label class="dh-tip-choice"><input type="checkbox" name="saveTip" aria-describedby="dh-tip-choice-hint" autocomplete="off">이 수행 안내를 업무 팁으로도 저장 (선택)</label>
        <p class="dh-hint" id="dh-tip-choice-hint"></p></div>
      </div><button type="submit" class="dh-primary">인계 제안 기록</button></fieldset>
    </form>`;
  }

  private record(handoff: DutyHandoff, context: Context, plan: DutyPlan, occurrence?: DutyOccurrence, progress?: DutyPlan["progress"][number]) {
    const owner = roleName(handoff.ownerRoleTitle), deputy = roleName(handoff.deputyRoleTitle);
    const reviewRole = plan.roles.find(role => role.id === handoff.reviewedByRoleId);
    const actor = progress && plan.roles.find(role => role.id === progress.byRoleId);
    const unit = existingLeaf(plan, handoff, occurrence);
    const done = unit?.done === true;
    const disabled = this.options.isBlocked() ? " disabled" : "";
    const before = context.referenceDate < handoff.startDate;
    const expired = context.referenceDate > handoff.endDate;
    const receiver = context.mode === "personal" && handoff.deputyRoleId === context.roleId && handoff.status === "approved";
    const ready = unit && !before && !expired && unit.visibleFrom <= context.referenceDate;
    const canUndo = progress?.handoffId === handoff.id && progress.byRoleId === context.roleId;
    const dates = handoff.workDates.filter(day => day >= handoff.startDate && day <= handoff.endDate);
    const timeline = [
      `제안 ${owner} · ${time(handoff.proposedAt)}`,
      handoff.reviewedAt && `${handoff.status === "approved" ? "승인" : "반려"} ${reviewRole ? roleName(reviewRole.title) : "관리자"} · ${time(handoff.reviewedAt)}`,
      handoff.acknowledgedAt && `확인 ${deputy} · ${time(handoff.acknowledgedAt)}`,
      progress && `${progress.done ? "완료" : "완료 취소"} ${actor ? roleName(actor.title) : esc(progress.byRoleId)} · ${time(progress.at)}`,
    ].filter(Boolean);
    const state = handoff.status === "approved" && done ? "완료" : statusNames[handoff.status];
    let actions = "";
    if (context.mode === "admin" && handoff.status === "pending") {
      const hasManager = plan.roles.some(role => isDutyHandoffManager(role.id));
      actions = `<button type="button" class="dh-primary" data-dh-action="approved"${disabled || (!hasManager || expired || !unit || done ? " disabled" : "")}>승인</button>
        <button type="button" data-dh-action="rejected"${disabled || (!hasManager ? " disabled" : "")}>반려</button>`;
    } else if (receiver) {
      const checkLabel = done ? "완료 취소" : "대신 완료";
      actions = `${!handoff.acknowledgedAt && !expired && unit ? `<button type="button" data-dh-action="read"${disabled}>읽음 확인</button>` : ""}
        <button type="button" class="dh-primary" data-dh-action="${done ? "undo" : "complete"}"${disabled || (!ready || (done && !canUndo) ? " disabled" : "")}>${checkLabel}</button>`;
    }
    const unavailable = handoff.status !== "rejected" && (!unit ? "원 업무의 일정이나 담당이 변경되었습니다."
      : expired && !done ? "휴가 기간 종료" : receiver && !done && (before || unit.visibleFrom > context.referenceDate) ? `${date(handoff.startDate > unit.visibleFrom ? handoff.startDate : unit.visibleFrom)}부터 대리 처리 가능` : "");
    return `<li class="dh-record" data-dh-id="${esc(handoff.id)}">
      <div class="dh-title"><strong>${esc(handoff.itemTitle ?? handoff.taskTitle)}</strong><span class="dh-state" data-state="${handoff.status}">${state}</span></div>
      ${handoff.itemTitle ? `<small>상위 업무 · ${esc(handoff.taskTitle)}</small>` : ""}
      <div class="dh-route">원 담당 ${owner}<span aria-hidden="true"> → </span>대체 담당 ${deputy}</div>
      <dl><div><dt>휴가</dt><dd>${date(handoff.startDate)} ~ ${date(handoff.endDate)}</dd></div>
      <div><dt>휴가 중 작업일</dt><dd>${dates.length ? dates.map(date).join(" · ") : "지정일 없음"}</dd></div>
      <div><dt>업무 마감</dt><dd>${handoff.dueDate ? date(handoff.dueDate) : "상시"}</dd></div></dl>
      <p class="dh-instructions">${esc(handoff.instructions)}</p>${savedTips(plan, handoff.taskId, handoff.itemId)}<p class="dh-history">${timeline.join(" / ")}</p>
      ${unavailable ? `<small>${esc(unavailable)}</small>` : ""}${actions ? `<div class="dh-actions">${actions}</div>` : ""}</li>`;
  }

  mount(host: HTMLElement, context: Context, occurrences: DutyOccurrence[]) {
    this.host = host;
    const plan = this.options.getPlan();
    const scope = JSON.stringify([plan.year, context.mode, context.roleId]);
    const handoffs = [...(plan.handoffs ?? [])].reverse();
    const byKey = new Map(occurrences.map(occurrence => [occurrence.key, occurrence]));
    const latest = new Map<string, DutyPlan["progress"][number]>();
    for (const event of plan.progress) {
      const key = dutyOccurrenceKey(event.taskId, event.roleId, event.scheduleVersion, event.periodKey);
      latest.set(JSON.stringify([key, event.checklistItemId ?? null]), event);
    }
    const renderList = (records: DutyHandoff[]) => `<ul class="dh-records">${records.map(record => this.record(record, context, plan,
      byKey.get(record.occurrenceKey), latest.get(JSON.stringify([record.occurrenceKey, record.itemId])))).join("")}</ul>`;
    const flash = this.notice?.scope === scope ? this.notice : null;
    const status = `<p class="dh-notice${flash?.failed ? " is-error" : ""}" role="status" aria-live="polite">${flash ? esc(flash.text) : ""}</p>`;
    const draft = this.draft(plan, context);
    if (context.mode === "admin") {
      const managers = plan.roles.filter(role => isDutyHandoffManager(role.id));
      const manager = managers.find(role => role.id === this.managers.get(plan.year)) ?? managers.find(role => role.id === "director") ?? managers[0];
      if (manager) this.managers.set(plan.year, manager.id);
      const pending = handoffs.filter(record => record.status === "pending");
      const reviewed = handoffs.filter(record => record.status !== "pending");
      host.innerHTML = `<section aria-labelledby="dh-admin-title"><div class="dh-bar"><h3 id="dh-admin-title">휴가 인계 승인 <small>${pending.length}건 대기</small></h3>
      ${pending.length && managers.length ? `<label>검토 직책 <select data-dh-manager>${managers.map(role => `<option value="${esc(role.id)}"${role.id === manager!.id ? " selected" : ""}>${roleName(role.title)}</option>`).join("")}</select></label>` : ""}</div>
      ${status}${pending.length && !managers.length ? none("계획에 검토 가능한 관리자 직책이 없습니다.") : ""}${pending.length ? renderList(pending) : none("승인 대기 중인 인계 제안이 없습니다.")}
      ${reviewed.length ? `<details><summary>검토한 인계 ${reviewed.length}건</summary>${renderList(reviewed)}</details>` : ""}</section>`;
    } else {
      const own = handoffs.filter(record => record.ownerRoleId === context.roleId);
      const received = handoffs.filter(record => record.deputyRoleId === context.roleId && record.status === "approved");
      host.innerHTML = `${received.length ? `<section aria-labelledby="dh-inbox-title"><h3 id="dh-inbox-title">대체로 맡은 업무 <small>${received.length}건</small></h3>${renderList(received)}</section>` : ""}
      ${status}<details data-dh-panel${draft.open ? " open" : ""}><summary>휴가 업무 인계${own.length ? ` · 내가 제안한 ${own.length}건` : ""}</summary>
      ${this.form(plan, context, draft)}${own.length ? `<h4>내가 제안한 인계</h4>${renderList(own)}` : ""}</details>`;
    }
    const current = () => this.host === host && host.isConnected;
    const message = (text: string, failed: boolean) => {
      this.notice = { scope, text, failed };
      const statusNode = host.querySelector<HTMLElement>(".dh-notice");
      if (current() && statusNode) { statusNode.textContent = text; statusNode.classList.toggle("is-error", failed); }
    };
    const change = (command: (plan: DutyPlan) => DutyPlan, text: string, success?: () => void) => {
      if (!current() || this.options.isBlocked()) return;
      try {
        const next = command(this.options.getPlan());
        success?.(); message(text, false); this.options.apply(next, text);
      } catch (error) { message(error instanceof Error ? error.message : "인계 변경을 확인해 주세요.", true); }
    };
    const panel = host.querySelector<HTMLDetailsElement>("[data-dh-panel]");

    const managerSelect = host.querySelector<HTMLSelectElement>("[data-dh-manager]");
    if (managerSelect) managerSelect.onchange = () => { if (current()) this.managers.set(plan.year, managerSelect.value); };
    const form = host.querySelector<HTMLFormElement>("[data-dh-proposal]");
    if (form) {
      const start = form.elements.namedItem("start") as HTMLInputElement, end = form.elements.namedItem("end") as HTMLInputElement;
      const unit = form.elements.namedItem("unit") as HTMLSelectElement, deputy = form.elements.namedItem("deputy") as HTMLSelectElement;
      const instructions = form.elements.namedItem("instructions") as HTMLTextAreaElement;
      const saveTip = form.elements.namedItem("saveTip") as HTMLInputElement;
      const tipHint = form.querySelector<HTMLElement>("#dh-tip-choice-hint")!;
      const resetTipChoice = () => {
        const selected = unit.selectedOptions[0]?.dataset;
        const reason = tipUnavailable(this.options.getPlan(), selected?.taskId, selected?.itemId || null, context.roleId, instructions.value);
        saveTip.checked = false; saveTip.disabled = !!reason;
        tipHint.textContent = reason || "선택하면 다음 담당자도 이 업무의 팁에서 수행 안내를 볼 수 있습니다.";
      };
      resetTipChoice();
      const saveDraft = () => { Object.assign(draft, { start: start.value, end: end.value, unit: unit.value, deputy: deputy.value, instructions: instructions.value, open: panel!.open, touched: true }); };
      const updateChoices = () => {
        const choices = this.chooser(this.options.getPlan(), context.roleId, draft);
        unit.innerHTML = choices.options;
        form.querySelector<HTMLElement>("[data-dh-candidates]")!.textContent = choices.hint;
        const tips = form.querySelector<HTMLElement>("[data-dh-candidate-tips]")!;
        tips.innerHTML = choices.tips;
        tips.hidden = !choices.tips;
        resetTipChoice();
      };
      panel!.ontoggle = () => {
        if (!current()) return;
        if (panel!.open && !draft.open) updateChoices();
        draft.open = panel!.open;
      };
      form.oninput = event => {
        if (!current() || event.target === saveTip) return;
        saveDraft();
        if (event.target === instructions) resetTipChoice();
      };
      form.onchange = event => {
        if (!current()) return;
        if (event.target === start || event.target === end) {
          if (event.target === start && start.value && end.value < start.value) end.value = start.value;
          end.min = start.value || `${plan.year}-01-01`;
          saveDraft(); updateChoices();
        } else {
          saveDraft();
          if (event.target === unit) updateChoices();
          else if (event.target === deputy) resetTipChoice();
        }
      };
      form.onsubmit = event => {
        event.preventDefault();
        if (!current() || !form.reportValidity()) return;
        saveDraft();
        change(latest => {
          const item = listDutyHandoffCandidates(latest, context.roleId, draft.start, draft.end).find(value => unitKey(value) === draft.unit);
          if (!item) throw new Error("휴가 기간에 인계할 업무 회차를 다시 선택하세요.");
          const at = new Date().toISOString();
          const proposed = proposeDutyHandoff(latest, { ownerRoleId: context.roleId, deputyRoleId: draft.deputy, startDate: draft.start, endDate: draft.end,
            occurrenceKey: item.occurrenceKey, itemId: item.itemId, instructions: draft.instructions }, at, context.referenceDate);
          if (!saveTip.checked || saveTip.disabled || tipUnavailable(latest, item.taskId, item.itemId, context.roleId, draft.instructions)) return proposed;
          return saveDutyTip(proposed, item.taskId, item.itemId, context.roleId, draft.instructions, at, context.referenceDate);
        }, "계획에 인계 제안을 기록했습니다. 승인하면 대체 직책의 업무 화면에 표시됩니다.", () => { draft.unit = ""; draft.instructions = ""; });
      };
    }
    for (const button of Array.from(host.querySelectorAll<HTMLButtonElement>("[data-dh-action]"))) button.onclick = () => {
      const id = button.closest<HTMLElement>("[data-dh-id]")!.dataset.dhId!, action = button.dataset.dhAction!;
      if (button.disabled) return;
      const at = new Date().toISOString();
      if (context.mode === "admin" && (action === "approved" || action === "rejected")) {
        change(latest => reviewDutyHandoff(latest, id, this.managers.get(latest.year) ?? "", action, at, context.referenceDate), action === "approved" ? "인계를 승인했습니다." : "인계를 반려했습니다.");
      } else if (context.mode === "personal" && action === "read") {
        change(latest => acknowledgeDutyHandoff(latest, id, context.roleId, at, context.referenceDate), "인계 안내를 확인했습니다.");
      } else if (context.mode === "personal" && (action === "complete" || action === "undo")) {
        const done = action === "complete";
        change(latest => toggleDutyHandoffCompletion(latest, id, done, context.roleId, at, context.referenceDate),
          done ? "원 담당의 업무에 대리 완료를 기록했습니다." : "대리 완료 취소를 기록했습니다.");
      }
    };
  }
}
