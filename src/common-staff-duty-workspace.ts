import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement, Fragment } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { mobileBackStack } from "./mobile-back-stack";
import type { RolePageAccessRole } from "./role-page-access-types";
import { effectiveDutyWorkType, type DutyPlan } from "./staff-duty-model";
import { StaffDutyWorkspace } from "./staff-duty-workspace";
import { createDutyBoardApi, type DutyBoardApi } from "./staff-duty-board-api";
import { dutyDefaultChanges, isRepeatingDuty } from "./staff-duty-default-changes";
import { createStaffDutyDefaultsApi, staffDutyDefaultValues, StaffDutyDefaultError, type StaffDutyDefaultSnapshot, type StaffDutyDefaultValues } from "./staff-duty-defaults-api";
import type { DutyStorageScope } from "./staff-duty-storage";
import type { SharedDutyTemplate } from "./shared-staff-duty";
import { calendarDrawerAccessRestored, calendarDrawerLeaveRequest, protectedCalendarDrawer } from "./shared-duty-drawer-events";
import "./common-staff-duty-workspace.css";
import "./staff-duty-default-changes.css";

type WorkspaceScope = DutyStorageScope & { pageRole: RolePageAccessRole; canManage: boolean; canViewTeam?: boolean; canUseForms?:boolean };

function boardTemplates(plan: DutyPlan, boardRoleId?: string | null): SharedDutyTemplate[] {
  const domains = new Map(plan.domains.map(domain => [domain.id, domain.title]));
  const roles = new Map(plan.roles.map(role => [role.id, role.title]));
  return plan.tasks.map(task => ({
    id: task.id,
    domainKey: task.domainId ?? undefined,
    recurring: isRepeatingDuty(task.schedule),
    title: task.title,
    roleId: task.roleId ?? undefined,
    roleTitle: roles.get(task.roleId ?? ""),
    assigned: !!boardRoleId && task.roleId === boardRoleId,
    checklistSource: task.checklist.map(item => ({
      id: item.id,
      title: item.title,
      recurring: isRepeatingDuty(item.schedule ?? task.schedule),
    })),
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
  private readonly duties = new StaffDutyWorkspace(true, () => {
    this.renderShared?.();
    this.reloadDefaults?.();
  });
  private scope: WorkspaceScope | null = null;
  private allowedMenuKeys: readonly string[] = [];
  private host: HTMLElement | null = null;
  private root: Root | null = null;
  private renderShared: (() => void) | null = null;
  private reloadDefaults: (() => void) | null = null;
  private boardApi: DutyBoardApi | null = null;
  private staffBoard: DutyPlan | null = null;
  private staffRead: "idle" | "loading" | "ready" | "error" = "idle";
  private boardOpen = false;
  private suspended = false;
  private heldControls: HTMLElement[] = [];
  private heldFocus: HTMLElement | null = null;
  private pending = false;
  private procedurePending = false;
  private procedureReloadToken = 0;
  constructor(private readonly client: SupabaseClient | null) {}

  get mounted() { return !!this.host?.isConnected; }
  get holdingDraft() { return this.heldControls.length > 0; }
  get hasPendingWork() { return this.pending || this.procedurePending || this.duties.hasPendingWork || this.mounted && !!protectedCalendarDrawer(); }
  view() {
    const params = new URLSearchParams(window.location.search);
    const detached = params.get("view") === "common-staff-duties" && ["calendar","today"].includes(params.get("dutyWindow") ?? "");
    return `<section id="common-staff-duty-workspace" aria-label="공통업무 통합 업무분장">
      <p class="common-duty-notice" data-common-duty-notice role="status" hidden></p>
      <div class="common-duty-shared"><p role="status"${detached ? ' class="shared-calendar-window-loading"' : ""}>계정·기관을 확인하고 있습니다.</p></div>
    </section>`;
  }
  connect({ allowedMenuKeys, ...scope }: WorkspaceScope & { allowedMenuKeys: readonly string[] }, policyVerified = false) {
    const sameActor = this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId;
    if (sameActor && !this.suspended && this.scope?.canManage === scope.canManage
      && !!this.scope.canViewTeam === !!scope.canViewTeam && this.scope.pageRole === scope.pageRole) {
      const restoring = this.heldControls.length > 0;
      if (restoring && !policyVerified) return;
      const focus = this.heldFocus;
      if (restoring) this.releaseControls();
      // Keep the same React tree, draft and API scope. Publish any changed
      // choices before a previously suspended drawer resumes handling input.
      if (!!this.scope.canUseForms !== !!scope.canUseForms || this.allowedMenuKeys.length !== allowedMenuKeys.length ||
          allowedMenuKeys.some((key,index) => key !== this.allowedMenuKeys[index])) {
        this.allowedMenuKeys = allowedMenuKeys;
        this.scope.canUseForms = scope.canUseForms;
        flushSync(() => this.renderShared?.());
      }
      if (restoring) {
        window.dispatchEvent(new Event(calendarDrawerAccessRestored));
        if (focus?.isConnected && document.activeElement === document.body) focus.focus({ preventScroll: true });
      }
      return;
    }
    if (this.heldControls.length) this.suspend();
    const managementChanged = sameActor && this.scope?.canManage !== scope.canManage;
    if (!sameActor) this.clearPrivate();
    else if (managementChanged) this.clearDraft();
    const currentScope = { ...scope };
    this.scope = currentScope;
    this.allowedMenuKeys = allowedMenuKeys;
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
    const loading = host.querySelector<HTMLElement>(".shared-calendar-window-loading");
    if (loading && typeof loading.showPopover === "function") {
      loading.setAttribute("popover", "manual");
      loading.showPopover();
    }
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
      <p class="common-duty-notice" data-board-defaults-notice role="status" hidden>현장 기본값 변경 표시를 불러오지 못했습니다. <button type="button">다시 확인</button></p>
      ${manager ? `${this.duties.view()}<div data-board-procedures></div>` : '<div data-board-readonly></div>'}`;
      const refresh = board.querySelector<HTMLButtonElement>("[data-common-duty-refresh]");
      if (refresh) refresh.onclick = () => { this.refreshStaffBoard(); this.reloadDefaults?.(); };
      const refreshDefaults = board.querySelector<HTMLButtonElement>("[data-board-defaults-notice] button");
      if (refreshDefaults) refreshDefaults.onclick = () => this.reloadDefaults?.();
      host.append(board);
    }
    const query = new URLSearchParams(window.location.search), view = query.get("dutyView");
    // Old role-preview addresses return to the verified account's calendar.
    this.boardOpen = !["calendar","today"].includes(query.get("dutyWindow") ?? "") && (view === "board" || !query.has("dutyRole") && (view === "plan" || view === "admin"));
    this.syncBoardAddress();
    board.hidden = !this.boardOpen;
    if (this.boardOpen) this.mountDraft();
  }
  private changeBoard(open: boolean) {
    const board = this.host?.querySelector<HTMLElement>("#common-staff-duty-board");
    if (!board?.isConnected || !this.scope || this.suspended) return false;
    if (open === this.boardOpen) return true;
    if (!open && this.procedurePending) {
      this.showProcedureNotice();
      return false;
    }
    if (open && this.pending) return false;
    this.boardOpen = open;
    board.hidden = !open;
    if (open) {
      this.reloadDefaults?.();
      if (this.scope.canManage) {
        this.mountDraft();
        this.duties.refreshBoard();
      } else this.refreshStaffBoard();
    }
    this.syncBoardAddress(true);
    this.renderShared?.();
    return true;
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
  boardAddress(href: string) {
    const url = new URL(href);
    const view = url.searchParams.get("dutyView");
    if (this.boardOpen) url.searchParams.set("dutyView", "board");
    else if (view === "board" || view === "plan" || view === "admin") url.searchParams.delete("dutyView");
    url.searchParams.delete("dutyRole");
    return url;
  }
  private syncBoardAddress(push = false) {
    const url = this.boardAddress(window.location.href);
    if (url.href !== window.location.href) {
      if (push && mobileBackStack.replaceMenuEntry(url)) return;
      if (push) window.history.pushState(window.history.state, "", url);
      else window.history.replaceState(window.history.state, "", url);
    }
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
    this.reloadDefaults = null;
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
    const current = () => this.root === root && panel.isConnected && !this.suspended && this.scope === scope;
    const active = () => current() && !this.heldControls.length;
    const onPendingChange = (pending: boolean) => {
      if (!current()) return;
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
      const defaultsNotice = board?.querySelector<HTMLElement>("[data-board-defaults-notice]");
      const procedureApi = procedureModules?.[1].createStaffWorkflowProceduresApi(client, scope, active);
      const defaultsApi = createStaffDutyDefaultsApi(client, scope, active);
      let defaults: StaffDutyDefaultSnapshot | undefined;
      let defaultsUnavailable = false;
      let defaultsVersion = 0;
      let savingDefault = false;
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
      const readDefaults = () => {
        if (!active() || savingDefault) return;
        const version = ++defaultsVersion;
        void defaultsApi.read().then(snapshot => {
          if (!active() || version !== defaultsVersion) return;
          defaults = snapshot;
          defaultsUnavailable = false;
          render();
        }).catch(() => {
          if (!active() || version !== defaultsVersion) return;
          defaults = undefined;
          defaultsUnavailable = true;
          render();
        });
      };
      const saveDefault = async (taskId: string, itemId: string | null, values: StaffDutyDefaultValues, openedWith?: StaffDutyDefaultValues) => {
        if (!active() || defaultsUnavailable || !defaults || savingDefault) {
          throw new StaffDutyDefaultError("unavailable", "업무 기본값의 연결과 저장 상태를 확인해 주세요.");
        }
        defaultsVersion++;
        savingDefault = true;
        const expected = openedWith ?? staffDutyDefaultValues(defaults.overrides.find(row => row.own && row.taskId === taskId && row.itemId === itemId));
        try {
          defaults = await defaultsApi.save(taskId, itemId, values, expected);
          defaultsUnavailable = false;
          render();
        } catch (error) {
          if (error instanceof StaffDutyDefaultError && error.code === "conflict") queueMicrotask(readDefaults);
          throw error;
        } finally {
          savingDefault = false;
        }
      };
      const render = () => {
        if (!active()) return;
        const savedBoard = scope.canManage ? this.duties.savedBoard() : this.staffBoard;
        const defaultChanges = savedBoard && defaults ? dutyDefaultChanges(savedBoard, defaults.overrides) : new Map<string, string[]>();
        if (scope.canManage) this.duties.setDefaultChanges(defaultChanges);
        if (defaultsNotice) defaultsNotice.hidden = !defaultsUnavailable;
        if (this.boardOpen) boardVisited = true;
        const editor = procedureModules && procedureApi && editorHost && savedBoard && boardVisited
          ? createPortal(createElement(procedureModules[0].StaffWorkflowBoardProcedures, {
            domains: savedBoard.domains, api: procedureApi, onSaved: procedureSaved, onPendingChange: procedurePending,
          }), editorHost) : null;
        const readonlyBoard = boardVisited && readHost && readonlyModule ? createPortal(
          this.staffRead === "ready" && this.staffBoard
            ? createElement(readonlyModule.SharedDutyBoardReadonly, { plan: this.staffBoard, defaultChanges })
            : createElement("p", { className: "common-duty-board-status", role: "status" },
              this.staffRead === "ready" ? "아직 기관에 게시된 업무분장표가 없습니다."
                : this.staffRead === "error" ? "업무분장표를 불러오지 못했습니다. 새로고침해 주세요."
                : "기관 업무분장표를 불러오고 있습니다."), readHost,
        ) : null;
        root.render(createElement(Fragment, null, createElement(SharedStaffDuty, {
          client, scope, canManage: scope.canManage, canViewTeam: scope.canViewTeam,
          canUseForms: scope.canUseForms, allowedMenuKeys: this.allowedMenuKeys,
          templates: savedBoard ? boardTemplates(savedBoard, defaults?.boardRoleId) : undefined,
          boardOpen: this.boardOpen,
          boardDomains: savedBoard?.domains, defaults, defaultsUnavailable, onSaveDefault: saveDefault, onRefreshDefaults: readDefaults,
          navigationHost: document.getElementById("admin-duty-submenu"),
          onBoardChange: (open: boolean) => active() && this.changeBoard(open),
          active, onPendingChange, procedureReloadToken: this.procedureReloadToken,
        }), editor, readonlyBoard));
      };
      render();
      this.renderShared = render;
      this.reloadDefaults = readDefaults;
      readDefaults();
    }).catch(() => {
      if (active()) root.render(createElement("p", { role: "alert" }, "업무 목록을 불러오지 못했습니다. 이 페이지를 새로고침해 주세요."));
    });
  }
  /** Keep an active draft, file chooser or today's selection hidden and inert until
   * the same actor, project and page role are verified again. */
  holdDraftForPolicyCheck() {
    if (this.heldControls.length) return true;
    if (!this.host?.isConnected || this.suspended) return false;
    const input = document.querySelector<HTMLInputElement>('input[type="file"][data-workflow-file-choice]');
    // The same timeline root can move between documents during the check.
    // A floating root does not inherit the workspace's inert or hidden state.
    const pip = (window as Window & { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    const timeline = document.querySelector<HTMLElement>(".today-pin-slot .today-pin-root")
      ?? (pip && !pip.closed ? pip.document.querySelector<HTMLElement>(".today-pin-root") : null);
    // The copy preview, expanded timeline and sticker editor own local state
    // even before they register a dirty form. Don't rebuild the calendar on focus.
    const calendar = this.renderShared && !this.pending && !this.procedurePending && !this.boardOpen &&
      this.host.querySelector('.shared-duty-content > div:not([hidden]) .shared-duty-calendar[aria-busy="false"]');
    if (!timeline && !input && !calendar && !document.querySelector("dialog.shared-duty-calendar-drawer[open][data-duty-editing]")) return false;
    if (input?.closest('.workflow-case[aria-busy="true"]')) return false;
    const controls = [this.host, ...Array.from(document.querySelectorAll<HTMLElement>(
      "#admin-duty-submenu, dialog:modal, body > :is(.shared-calendar-task-context, .shared-calendar-action-menu, .shared-calendar-memo-preview, .shared-calendar-overflow)"
    ))];
    if (timeline) controls.push(timeline);
    const focus = document.activeElement;
    this.heldFocus = focus instanceof HTMLElement && controls.some(node => node.contains(focus)) ? focus : null;
    this.heldControls = controls.filter(node => !node.inert);
    for (const node of this.heldControls) {
      node.inert = true;
      node.classList.add('workflow-permission-check');
    }
    return true;
  }
  private releaseControls() {
    for (const node of this.heldControls) {
      node.classList.remove('workflow-permission-check');
      node.inert = false;
    }
    this.heldControls = [];
    this.heldFocus = null;
  }
  suspend() {
    this.releaseControls();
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
    this.releaseControls();
    this.resetShared();
    this.clearDraft();
    this.host?.replaceChildren();
    this.host = null;
    this.scope = null;
    this.allowedMenuKeys = [];
    this.suspended = false;
  }
  leave() {
    const drawer = this.mounted && protectedCalendarDrawer();
    if (drawer) { drawer.dispatchEvent(new Event(calendarDrawerLeaveRequest)); return false; }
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
