import type { SupabaseClient } from "@supabase/supabase-js";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StaffDutyWorkspace } from "./staff-duty-workspace";
import type { DutyStorageScope } from "./staff-duty-storage";
import "./common-staff-duty-workspace.css";

type View = "mine" | "plan";
type WorkspaceScope = DutyStorageScope & { canManage: boolean };

export class CommonStaffDutyWorkspace {
  private readonly duties = new StaffDutyWorkspace(true);
  private scope: WorkspaceScope | null = null;
  private host: HTMLElement | null = null;
  private root: Root | null = null;
  private suspended = false;
  private pending = false;
  private currentView: View = "mine";
  constructor(private readonly client: SupabaseClient | null) {}

  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return this.pending || this.duties.hasPendingWork; }
  view() {
    return `<section id="common-staff-duty-workspace" aria-label="공통업무 통합 업무분장">
      <div class="common-duty-navigation" role="group" aria-label="통합 업무분장 보기">
        <button type="button" data-common-duty-view="mine" aria-pressed="true">나의 업무</button>
        <button type="button" data-common-duty-view="plan" aria-pressed="false">업무분장표</button>
        <p data-common-duty-notice role="status" hidden></p>
      </div>
      <div class="common-duty-shared"><p role="status">계정·기관을 확인하고 있습니다.</p></div>
      <div data-common-duty-draft hidden>${this.duties.view()}</div>
    </section>`;
  }
  connect(scope: WorkspaceScope) {
    const sameActor = this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId;
    if (sameActor && !this.suspended && this.scope?.canManage === scope.canManage) return;
    if (!sameActor) {
      this.clearPrivate();
      const requested = new URLSearchParams(window.location.search).get("dutyView");
      this.currentView = requested === "plan" || requested === "admin" && scope.canManage ? "plan" : "mine";
    }
    this.scope = { ...scope };
    this.suspended = false;
    this.duties.setRolePreview(scope.canManage);
    this.duties.setScope(scope);
    this.mountShared();
  }
  mount(host: HTMLElement) {
    if (!this.scope || this.suspended || this.host === host) return;
    this.host = host;
    host.querySelectorAll<HTMLButtonElement>("[data-common-duty-view]").forEach(button => {
      button.onclick = () => {
        const view = button.dataset.commonDutyView as View;
        if (view === this.currentView || this.suspended || !this.canLeaveShared() || !this.duties.leave()) return;
        this.currentView = view;
        const url = new URL(window.location.href);
        url.searchParams.set("dutyView", view === "mine" ? "personal" : "plan");
        window.history.replaceState(window.history.state, "", url);
        this.mountShared();
        if (view === "plan") this.mountDraft();
      };
    });
    this.mountShared();
    if (this.currentView === "plan") this.mountDraft();
  }
  private mountDraft() {
    if (this.duties.mounted) return;
    const host = this.host?.querySelector<HTMLElement>("#staff-duty-workspace");
    if (host) this.duties.mount(host);
  }
  private resetShared() {
    this.root?.unmount();
    this.root = null;
    this.pending = false;
  }
  private canLeaveShared() {
    if (!this.pending) return true;
    const notice = this.host?.querySelector<HTMLElement>("[data-common-duty-notice]");
    if (notice) {
      notice.textContent = "저장 결과를 확인한 뒤 이동해 주세요.";
      notice.hidden = false;
    }
    return false;
  }
  private mountShared() {
    const scope = this.scope, host = this.host;
    if (!scope || !host || this.suspended) return;
    this.resetShared();
    const view = this.currentView;
    host.querySelectorAll<HTMLButtonElement>("[data-common-duty-view]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.commonDutyView === view));
      button.disabled = false;
    });
    const notice = host.querySelector<HTMLElement>("[data-common-duty-notice]");
    if (notice) notice.hidden = true;
    const draft = host.querySelector<HTMLElement>("[data-common-duty-draft]");
    if (draft) draft.hidden = view !== "plan";
    const panel = host.querySelector<HTMLElement>(".common-duty-shared");
    if (!panel) return;
    const client = this.client;
    panel.hidden = view === "plan" && !scope.canManage;
    panel.replaceChildren();
    if (panel.hidden || !client) return;
    const root = createRoot(panel);
    this.root = root;
    const active = () => this.root === root && panel.isConnected && !this.suspended && this.scope === scope;
    void import("./shared-staff-duty").then(({ SharedStaffDuty }) => {
      if (!active()) return;
      root.render(createElement(SharedStaffDuty, {
        client, scope, view: view === "mine" ? "mine" : "institution", active,
        onPendingChange: pending => {
          if (!active()) return;
          this.pending = pending;
          if (!pending && notice) notice.hidden = true;
        },
      }));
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
    this.host?.querySelectorAll<HTMLButtonElement>("[data-common-duty-view]").forEach(button => {
      button.disabled = true;
    });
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
    if (!this.canLeaveShared() || !this.duties.leave()) return false;
    this.clearPrivate();
    return true;
  }
}
