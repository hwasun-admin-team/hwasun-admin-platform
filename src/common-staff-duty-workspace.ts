import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { effectiveDutyWorkType, type DutyPlan } from "./staff-duty-model";
import { StaffDutyWorkspace } from "./staff-duty-workspace";
import type { DutyStorageScope } from "./staff-duty-storage";
import type { SharedDutyTemplate } from "./shared-staff-duty";
import "./common-staff-duty-workspace.css";

type WorkspaceScope = DutyStorageScope & { canManage: boolean };

function boardTemplates(plan: DutyPlan): SharedDutyTemplate[] {
  const domains = new Map(plan.domains.map(domain => [domain.id, domain.title]));
  const roles = new Map(plan.roles.map(role => [role.id, role.title]));
  return plan.tasks.map(task => ({
    id: task.id,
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
  constructor(private readonly client: SupabaseClient | null) {}

  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return this.pending || this.duties.hasPendingWork; }
  view() {
    const requested = new URLSearchParams(window.location.search).get("dutyView");
    const open = requested === "plan" || requested === "admin" && this.scope?.canManage;
    return `<section id="common-staff-duty-workspace" aria-label="공통업무 통합 업무분장">
      <p class="common-duty-notice" data-common-duty-notice role="status" hidden></p>
      <div class="common-duty-shared"><p role="status">계정·기관을 확인하고 있습니다.</p></div>
      <details class="common-duty-board" data-common-duty-draft${open ? " open" : ""}>
        <summary>업무분장표</summary>
        ${this.duties.view()}
      </details>
    </section>`;
  }
  connect(scope: WorkspaceScope) {
    const sameActor = this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId;
    if (sameActor && !this.suspended && this.scope?.canManage === scope.canManage) return;
    if (!sameActor) this.clearPrivate();
    this.scope = { ...scope };
    this.suspended = false;
    this.duties.setRolePreview(scope.canManage);
    this.duties.setScope(scope);
    this.mountShared();
  }
  mount(host: HTMLElement) {
    if (!this.scope || this.suspended || this.host === host) return;
    this.host = host;
    const draft = host.querySelector<HTMLDetailsElement>("[data-common-duty-draft]");
    if (draft) {
      draft.ontoggle = () => {
        if (this.host !== host || !host.isConnected || this.suspended) return;
        if (draft.open) this.mountDraft();
        const url = new URL(window.location.href);
        const requested = url.searchParams.get("dutyView");
        if (draft.open && requested !== "plan") url.searchParams.set("dutyView", "plan");
        else if (!draft.open && (requested === "plan" || requested === "admin")) url.searchParams.delete("dutyView");
        else return;
        window.history.replaceState(window.history.state, "", url);
      };
      if (draft.open) this.mountDraft();
    }
    this.mountShared();
  }
  private mountDraft() {
    if (this.suspended || this.duties.mounted) return;
    const host = this.host?.querySelector<HTMLElement>("#staff-duty-workspace");
    if (host) this.duties.mount(host);
  }
  private resetShared() {
    const root = this.root;
    this.root = null;
    this.renderShared = null;
    this.pending = false;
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
      if (!pending && notice) notice.hidden = true;
    };
    void import("./shared-staff-duty").then(({ SharedStaffDuty }) => {
      if (!active()) return;
      const render = () => {
        if (!active()) return;
        const templates = scope.canManage ? boardTemplates(this.duties.savedBoard()) : undefined;
        root.render(createElement(SharedStaffDuty, {
          client, scope, canManage: scope.canManage, templates, active, onPendingChange,
        }));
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
    this.duties.suspend();
  }
  clearPrivate() {
    this.resetShared();
    this.duties.unmount();
    this.duties.clearPrivate();
    this.host?.replaceChildren();
    this.host = null;
    this.scope = null;
    this.suspended = false;
  }
  leave() {
    if (this.pending) {
      const notice = this.host?.querySelector<HTMLElement>("[data-common-duty-notice]");
      if (notice) {
        notice.textContent = "배정·완료 저장 결과를 확인한 뒤 이동해 주세요.";
        notice.hidden = false;
      }
      return false;
    }
    if (!this.duties.leave()) return false;
    this.clearPrivate();
    return true;
  }
}
