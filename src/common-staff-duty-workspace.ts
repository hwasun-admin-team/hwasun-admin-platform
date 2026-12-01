import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement, Fragment } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { effectiveDutyWorkType, type DutyPlan } from "./staff-duty-model";
import { StaffDutyWorkspace } from "./staff-duty-workspace";
import { createDutyBoardApi, type DutyBoardApi } from "./staff-duty-board-api";
import type { DutyStorageScope } from "./staff-duty-storage";
import type { SharedDutyTemplate } from "./shared-staff-duty";
import "./common-staff-duty-workspace.css";

type WorkspaceScope = DutyStorageScope & { canManage: boolean; canViewTeam?: boolean };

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
  private boardApi: DutyBoardApi | null = null;
  private staffBoard: DutyPlan | null = null;
  private staffRead: "idle" | "loading" | "ready" | "error" = "idle";
  private boardOpen = false;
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
    if (sameActor && !this.suspended && this.scope?.canManage === scope.canManage
      && !!this.scope.canViewTeam === !!scope.canViewTeam) return;
    const roleChanged = sameActor && this.scope?.canManage !== scope.canManage;
    if (!sameActor) this.clearPrivate();
    else if (roleChanged) this.clearDraft();
    const currentScope = { ...scope };
    this.scope = currentScope;
    this.suspended = false;
    this.boardApi = this.client ? createDutyBoardApi(this.client, currentScope, () => this.scope === currentScope && !this.suspended) : null;
    if (scope.canManage) this.duties.setScope(currentScope, this.boardApi ?? undefined);
    else {
      this.staffRead = "idle";
      this.refreshStaffBoard();
    }
    this.mountBoard();
    this.mountShared();
  }
  mount(host: HTMLElement) {
    if (!this.scope || this.suspended || this.host === host) return;
    this.host = host;
    this.mountBoard();
    this.mountShared();
  }
  private mountBoard() {
    const host = this.host;
    if (!host || !this.scope || this.suspended) return;
    let board = host.querySelector<HTMLElement>("#common-staff-duty-board");
    const manager = this.scope.canManage;
    if (!board) {
      board = document.createElement("section");
      board.id = "common-staff-duty-board";
      board.className = "common-duty-board";
      board.setAttribute("role", "tabpanel");
      board.setAttribute("aria-labelledby", "shared-duty-view-board");
      board.tabIndex = 0;
      board.hidden = true;
      if (manager) board.dataset.commonDutyDraft = "";
      board.innerHTML = `${manager ? "" : `<header class="common-duty-board-heading">
        <h2>업무분장표</h2>
        <button type="button" data-common-duty-refresh>새로고침</button>
      </header>`}
      <p class="common-duty-notice" data-board-notice role="status" hidden></p>
      ${manager ? `${this.duties.view()}<div data-board-procedures></div>` : '<div data-board-readonly></div>'}`;
      const refresh = board.querySelector<HTMLButtonElement>("[data-common-duty-refresh]");
      if (refresh) refresh.onclick = () => this.refreshStaffBoard();
      host.append(board);
    }
    const query = new URLSearchParams(window.location.search), view = query.get("dutyView");
    // Old role-preview addresses return to the verified account's calendar.
    this.boardOpen = view === "board" || !query.has("dutyRole") && (view === "plan" || view === "admin");
    this.syncBoardAddress();
    board.hidden = !this.boardOpen;
    if (this.boardOpen) this.mountDraft();
  }
  private changeBoard(open: boolean) {
    const board = this.host?.querySelector<HTMLElement>("#common-staff-duty-board");
    if (!board?.isConnected || !this.scope || this.suspended || open === this.boardOpen) return;
    if (!open && this.procedurePending) {
      this.showProcedureNotice();
      return;
    }
    if (open && this.pending) return;
    this.boardOpen = open;
    board.hidden = !open;
    if (open) {
      if (this.scope.canManage) {
        this.mountDraft();
        this.duties.refreshBoard();
      } else this.refreshStaffBoard();
    }
    this.syncBoardAddress();
    this.renderShared?.();
  }
  private refreshStaffBoard() {
    const api = this.boardApi;
    if (!this.scope || this.scope.canManage || this.suspended || this.staffRead === "loading") return;
    this.staffBoard = null;
    this.staffRead = api ? "loading" : "error";
    this.renderShared?.();
    if (!api) return;
    void api.read().then(snapshot => {
      if (this.boardApi !== api || this.suspended) return;
      this.staffBoard = snapshot?.plan ?? null;
      this.staffRead = "ready";
      this.renderShared?.();
    }).catch(() => {
      if (this.boardApi !== api || this.suspended) return;
      this.staffRead = "error";
      this.renderShared?.();
    });
  }
  private syncBoardAddress() {
    const url = new URL(window.location.href);
    const view = url.searchParams.get("dutyView");
    if (this.boardOpen) url.searchParams.set("dutyView", "board");
    else if (view === "board" || view === "plan" || view === "admin") url.searchParams.delete("dutyView");
    url.searchParams.delete("dutyRole");
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }
  private mountDraft() {
    if (!this.scope?.canManage || this.suspended || this.duties.mounted) return;
    const host = this.host?.querySelector<HTMLElement>("#staff-duty-workspace");
    if (host) this.duties.mount(host);
  }
  private showProcedureNotice() {
    const notice = this.host?.querySelector<HTMLElement>(".common-duty-board:not([hidden]) [data-board-notice]")
      ?? this.host?.querySelector<HTMLElement>("[data-common-duty-notice]");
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
      scope.canManage ? null : import("./shared-duty-board-readonly"),
    ]).then(([{ SharedStaffDuty }, procedureModules, readonlyModule]) => {
      if (!active()) return;
      const board = host.querySelector<HTMLElement>("#common-staff-duty-board");
      const readHost = board?.querySelector<HTMLElement>("[data-board-readonly]");
      const editorHost = board?.querySelector<HTMLElement>("[data-board-procedures]");
      const procedureApi = procedureModules?.[1].createStaffWorkflowProceduresApi(client, scope, active);
      let boardVisited = false;
      const procedurePending = (pending: boolean) => {
        if (!active()) return;
        this.procedurePending = pending;
        if (!pending) {
          const boardNotice = board?.querySelector<HTMLElement>("[data-board-notice]");
          if (boardNotice) boardNotice.hidden = true;
          if (!this.pending && notice) notice.hidden = true;
        }
      };
      const procedureSaved = () => {
        if (!active()) return;
        this.procedureReloadToken++;
        render();
      };
      const render = () => {
        if (!active()) return;
        const savedBoard = scope.canManage ? this.duties.savedBoard() : this.staffBoard;
        if (this.boardOpen) boardVisited = true;
        const editor = procedureModules && procedureApi && editorHost && savedBoard && boardVisited
          ? createPortal(createElement(procedureModules[0].StaffWorkflowBoardProcedures, {
            domains: savedBoard.domains, api: procedureApi, onSaved: procedureSaved, onPendingChange: procedurePending,
          }), editorHost) : null;
        const readonlyBoard = boardVisited && readHost && readonlyModule ? createPortal(
          this.staffRead === "ready" && this.staffBoard
            ? createElement(readonlyModule.SharedDutyBoardReadonly, { plan: this.staffBoard })
            : createElement("p", { className: "common-duty-board-status", role: "status" },
              this.staffRead === "ready" ? "아직 기관에 게시된 업무분장표가 없습니다."
                : this.staffRead === "error" ? "업무분장표를 불러오지 못했습니다. 새로고침해 주세요."
                : "기관 업무분장표를 불러오고 있습니다."), readHost,
        ) : null;
        root.render(createElement(Fragment, null, createElement(SharedStaffDuty, {
          client, scope, canManage: scope.canManage, canViewTeam: scope.canViewTeam, templates: savedBoard ? boardTemplates(savedBoard) : undefined,
          boardSections: savedBoard?.domains.map(domain => domain.title), boardOpen: this.boardOpen,
          onBoardChange: (open: boolean) => { if (active()) this.changeBoard(open); },
          active, onPendingChange, procedureReloadToken: this.procedureReloadToken,
        }), editor, readonlyBoard));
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
    if (this.scope.canManage) this.duties.suspend();
    const board = this.host?.querySelector<HTMLElement>("#common-staff-duty-board");
    if (board) board.hidden = true;
    this.boardApi = null;
    this.staffBoard = null;
    this.staffRead = "idle";
  }
  private clearDraft() {
    this.host?.querySelector("#common-staff-duty-board")?.remove();
    this.boardApi = null;
    this.staffBoard = null;
    this.staffRead = "idle";
    this.boardOpen = false;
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
