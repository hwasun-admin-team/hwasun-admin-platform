import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement, Fragment } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { effectiveDutyWorkType, type DutyPlan } from "./staff-duty-model";
import { StaffDutyWorkspace } from "./staff-duty-workspace";
import type { DutyStorageScope } from "./staff-duty-storage";
import type { SharedDutyTemplate } from "./shared-staff-duty";
import "./common-staff-duty-workspace.css";

type WorkspaceScope = DutyStorageScope & { canManage: boolean };
const isDraftView = (value: string | null) => value === "plan" || value === "admin";

function boardTemplates(plan: DutyPlan): SharedDutyTemplate[] {
  const domains = new Map(plan.domains.map(domain => [domain.id, domain.title]));
  const roles = new Map(plan.roles.map(role => [role.id, role.title]));
  return plan.tasks.map(task => ({
    id: task.id,
    domainKey: task.domainId ?? undefined,
    recurring: task.schedule.kind === "daily" || task.schedule.kind === "weekly" || task.schedule.kind === "monthly",
    title: task.title,
    roleTitle: roles.get(task.roleId ?? ""),
    structure: {
      section: domains.get(task.domainId ?? "") ?? "기타",
      workType: task.workType,
      checklist: task.checklist.map(item => ({
        title: item.title,
        workType: effectiveDutyWorkType(task, item),
      })),
    },
  }));
}

export class CommonStaffDutyWorkspace {
  private readonly duties = new StaffDutyWorkspace(true, () => this.renderShared?.());
  private scope: WorkspaceScope | null = null;
  private host: HTMLElement | null = null;
  private root: Root | null = null;
  private renderShared: (() => void) | null = null;
  private suspended = false;
  private pending = false;
  private procedurePending = false;
  private procedureReloadToken = 0;
  constructor(private readonly client: SupabaseClient | null) {}

  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return this.pending || this.procedurePending || this.duties.hasPendingWork; }
  view() {
    return `<section id="common-staff-duty-workspace" aria-label="공통업무 통합 업무분장">
      <p class="common-duty-notice" data-common-duty-notice role="status" hidden></p>
      <div class="common-duty-shared"><p role="status">계정·기관을 확인하고 있습니다.</p></div>
    </section>`;
  }
  connect(scope: WorkspaceScope) {
    const sameActor = this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId;
    if (!scope.canManage) this.clearDraftAddress();
    if (sameActor && !this.suspended && this.scope?.canManage === scope.canManage) return;
    const lostManagement = sameActor && this.scope?.canManage && !scope.canManage;
    if (!sameActor) this.clearPrivate();
    this.scope = { ...scope };
    this.suspended = false;
    if (scope.canManage) this.duties.setScope(scope);
    if (lostManagement) this.clearDraft();
    this.syncDraft();
    this.mountShared();
  }
  mount(host: HTMLElement) {
    if (!this.scope || this.suspended || this.host === host) return;
    this.host = host;
    this.syncDraft();
    this.mountShared();
  }
  private clearDraftAddress() {
    const url = new URL(window.location.href);
    const linked = isDraftView(url.searchParams.get("dutyView"));
    if (!linked && !url.searchParams.has("dutyRole")) return;
    if (linked) url.searchParams.delete("dutyView");
    url.searchParams.delete("dutyRole");
    window.history.replaceState(window.history.state, "", url);
  }
  private syncDraft() {
    const host = this.host;
    if (!host) return;
    const existing = host.querySelector<HTMLDetailsElement>("[data-common-duty-draft]");
    if (!this.scope?.canManage) { existing?.remove(); return; }
    if (this.suspended) return;
    if (existing) {
      existing.hidden = false;
      if (existing.open) this.mountDraft();
      return;
    }
    const draft = document.createElement("details");
    draft.className = "common-duty-board";
    draft.setAttribute("data-common-duty-draft", "");
    draft.open = isDraftView(new URLSearchParams(window.location.search).get("dutyView"));
    draft.innerHTML = `<summary>업무분장표 초안</summary><div data-board-procedures></div>${this.duties.view()}`;
    host.append(draft);
    draft.ontoggle = () => {
      if (!this.scope?.canManage || this.host !== host || !draft.isConnected || this.suspended) return;
      if (!draft.open && this.procedurePending) {
        draft.open = true;
        this.showProcedureNotice();
        return;
      }
      if (draft.open) {
        this.mountDraft();
        this.renderShared?.();
      }
      const url = new URL(window.location.href);
      const linked = isDraftView(url.searchParams.get("dutyView"));
      if (draft.open && !linked) url.searchParams.set("dutyView", "plan");
      else if (!draft.open && linked) url.searchParams.delete("dutyView");
      else return;
      window.history.replaceState(window.history.state, "", url);
    };
    if (draft.open) this.mountDraft();
  }
  private mountDraft() {
    if (!this.scope?.canManage || this.suspended || this.duties.mounted) return;
    const host = this.host?.querySelector<HTMLElement>("#staff-duty-workspace");
    if (host) this.duties.mount(host);
  }
  private showProcedureNotice() {
    const notice = this.host?.querySelector<HTMLElement>("[data-common-duty-notice]");
    if (notice) {
      notice.textContent = "작성 중인 공유 절차를 저장하거나 변경을 취소한 뒤 이동해 주세요.";
      notice.hidden = false;
    }
  }
  private resetShared() {
    const root = this.root;
    this.root = null;
    this.renderShared = null;
    this.pending = false;
    this.procedurePending = false;
    this.procedureReloadToken = 0;
    root?.unmount();
  }
  private mountShared() {
    const scope = this.scope, host = this.host, client = this.client;
    if (!scope || !host || this.suspended) return;
    this.resetShared();
    const notice = host.querySelector<HTMLElement>("[data-common-duty-notice]");
    if (notice) notice.hidden = true;
    const panel = host.querySelector<HTMLElement>(".common-duty-shared");
    if (!client || !panel) return;
    panel.replaceChildren();
    const root = createRoot(panel);
    this.root = root;
    const active = () => this.root === root && panel.isConnected && !this.suspended && this.scope === scope;
    const onPendingChange = (pending: boolean) => {
      if (!active()) return;
      this.pending = pending;
      if (!pending && !this.procedurePending && notice) notice.hidden = true;
    };
    void Promise.all([
      import("./shared-staff-duty"),
      scope.canManage ? Promise.all([import("./staff-workflow-board-procedures"), import("./staff-workflow-procedures-api")]) : null,
    ]).then(([{ SharedStaffDuty }, procedureModules]) => {
      if (!active()) return;
      const board = host.querySelector<HTMLDetailsElement>("[data-common-duty-draft]");
      const editorHost = board?.querySelector<HTMLElement>("[data-board-procedures]");
      const procedureApi = procedureModules?.[1].createStaffWorkflowProceduresApi(client, scope, active);
      let editorOpened = false;
      const procedurePending = (pending: boolean) => {
        if (!active()) return;
        this.procedurePending = pending;
        if (!pending && !this.pending && notice) notice.hidden = true;
      };
      const procedureSaved = () => {
        if (!active()) return;
        this.procedureReloadToken++;
        render();
      };
      const render = () => {
        if (!active()) return;
        const savedBoard = scope.canManage ? this.duties.savedBoard() : null;
        if (board?.open) editorOpened = true;
        const editor = procedureModules && procedureApi && editorHost && savedBoard && editorOpened
          ? createPortal(createElement(procedureModules[0].StaffWorkflowBoardProcedures, {
            domains: savedBoard.domains, api: procedureApi, onSaved: procedureSaved, onPendingChange: procedurePending,
          }), editorHost) : null;
        root.render(createElement(Fragment, null, createElement(SharedStaffDuty, {
          client, scope, canManage: scope.canManage, templates: savedBoard ? boardTemplates(savedBoard) : undefined,
          active, onPendingChange, procedureReloadToken: this.procedureReloadToken,
        }), editor));
      };
      render();
      this.renderShared = render;
    }).catch(() => {
      if (active()) root.render(createElement("p", { role: "alert" }, "업무 목록을 불러오지 못했습니다. 이 페이지를 새로고침해 주세요."));
    });
  }
  suspend() {
    if (!this.scope || this.suspended) return;
    this.suspended = true;
    this.resetShared();
    const notice = this.host?.querySelector<HTMLElement>("[data-common-duty-notice]");
    if (notice) {
      notice.textContent = "계정·기관 접근을 다시 확인하고 있습니다.";
      notice.hidden = false;
    }
    if (this.scope.canManage) {
      this.duties.suspend();
      const draft = this.host?.querySelector<HTMLDetailsElement>("[data-common-duty-draft]");
      if (draft) draft.hidden = true;
    }
  }
  private clearDraft() {
    this.duties.unmount();
    this.duties.clearPrivate();
  }
  clearPrivate() {
    this.resetShared();
    this.clearDraft();
    this.host?.replaceChildren();
    this.host = null;
    this.scope = null;
    this.suspended = false;
  }
  leave() {
    if (this.procedurePending) { this.showProcedureNotice(); return false; }
    if (this.pending) {
      const notice = this.host?.querySelector<HTMLElement>("[data-common-duty-notice]");
      if (notice) {
        notice.textContent = "작성 중인 업무나 보관함의 저장을 마친 뒤 이동해 주세요.";
        notice.hidden = false;
      }
      return false;
    }
    if (this.scope?.canManage && !this.duties.leave()) return false;
    this.clearPrivate();
    return true;
  }
}
