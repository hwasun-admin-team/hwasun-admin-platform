import { StaffDirectoryWorkspace } from "./staff-directory-workspace";
import { StaffDirectoryError } from "./staff-directory-repository";
import { StaffDutyWorkspace } from "./staff-duty-workspace";
import type { StaffDirectoryRepository, StaffDirectoryScope, StaffDirectorySnapshot } from "./staff-directory-types";

type StaffPanel = "duties" | "directory";

/** Browser plans and the protected staff directory have separate storage contracts. */
export class StaffWorkspace {
  private host: HTMLElement | null = null;
  private panel: StaffPanel = "duties";
  private scope: StaffDirectoryScope | null = null;
  private generation = 0;
  private authorized = false;
  private checking = false;
  private suspended = false;
  private message = "";
  private readonly directory: StaffDirectoryWorkspace;
  private readonly duties = new StaffDutyWorkspace();
  private readonly checkedRepository: StaffDirectoryRepository | null;

  constructor(private readonly repository: StaffDirectoryRepository | null) {
    this.checkedRepository = repository ? {
      read: scope => this.readChecked(scope),
      command: async (scope, command, requestId) => {
        if (!this.sameScope(scope)) throw new StaffDirectoryError("현재 계정과 기관을 다시 확인해 주세요.", false, true);
        const generation = this.generation;
        try { return await repository.command(scope, command, requestId); }
        catch (error) {
          if (this.current(generation, scope)) this.handleFailure(error);
          throw error;
        }
      },
    } : null;
    this.directory = new StaffDirectoryWorkspace(this.checkedRepository);
  }

  get mounted() { return !!this.host?.isConnected; }
  get hasPendingWork() { return this.directory.hasPendingWork || this.duties.hasPendingWork; }

  view() {
    return '<section id="staff-directory-workspace" class="staff-directory-workspace staff-workspace" aria-label="직원·통합 업무분장"></section>';
  }

  mount(host: HTMLElement) { this.host = host; this.draw(); }

  connect(scope: StaffDirectoryScope) {
    if (!scope.userId || !scope.projectId) { this.clearPrivate(); return; }
    if (this.sameScope(scope)) {
      if (this.suspended && !this.checking) void this.verify();
      return;
    }
    this.clearPrivate();
    this.scope = { ...scope };
    void this.verify();
  }

  clearPrivate() {
    this.generation++;
    this.scope = null; this.authorized = false; this.checking = false; this.suspended = false;
    this.message = ""; this.panel = "duties";
    this.directory.clearPrivate();
    this.duties.clearPrivate();
    this.draw();
  }

  suspend() {
    if (!this.scope) return;
    this.generation++;
    this.authorized = false; this.checking = false; this.suspended = true;
    this.message = "현재 계정과 기관의 접근 권한을 다시 확인합니다. 작성 내용은 확인 전까지 숨겨 보관합니다.";
    this.directory.suspend();
    this.duties.suspend();
    this.draw();
  }

  leave(): boolean {
    if (!this.duties.leave() || !this.directory.leave()) return false;
    this.duties.unmount();
    this.clearPrivate();
    this.host = null;
    return true;
  }

  private sameScope(scope: StaffDirectoryScope) {
    return this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId;
  }

  private current(generation: number, scope: StaffDirectoryScope) {
    return generation === this.generation && this.sameScope(scope);
  }

  private async readChecked(scope: StaffDirectoryScope): Promise<StaffDirectorySnapshot> {
    if (!this.repository || !this.sameScope(scope)) throw new StaffDirectoryError("현재 계정과 기관을 다시 확인해 주세요.", false, true);
    const generation = this.generation;
    this.checking = true; this.authorized = false; this.suspended = true;
    this.message = "현재 기관의 인사관리 권한을 확인하고 있습니다.";
    this.duties.suspend();
    this.draw();
    try {
      const snapshot = await this.repository.read(scope);
      if (!this.current(generation, scope)) return snapshot;
      if (snapshot.projectId !== scope.projectId || snapshot.actorId !== scope.userId) {
        throw new StaffDirectoryError("기관과 계정이 일치하는 응답을 확인하지 못했습니다.", false, true);
      }
      this.authorized = true; this.checking = false; this.suspended = false; this.message = "";
      // The checked response grants access; its personal roster is not a planner seed.
      this.duties.setScope({ ...scope });
      this.draw();
      return snapshot;
    } catch (error) {
      if (this.current(generation, scope)) this.handleFailure(error);
      throw error;
    }
  }

  private async verify() {
    if (!this.scope || this.checking) return;
    if (!this.checkedRepository) {
      this.authorized = false; this.suspended = true;
      this.message = "직원 업무 연결을 확인하지 못했습니다. 접근을 확인한 뒤 다시 열어 주세요.";
      this.draw(); return;
    }
    const scope = { ...this.scope };
    try { await this.checkedRepository.read(scope); }
    catch { /* The checked repository renders an explicit unavailable/denied state. */ }
  }

  private handleFailure(error: unknown) {
    this.checking = false; this.authorized = false; this.suspended = true;
    const denied = error instanceof StaffDirectoryError && error.denied;
    if (denied) {
      this.generation++;
      this.directory.clearPrivate();
      this.duties.clearPrivate();
    } else this.duties.suspend();
    this.message = error instanceof StaffDirectoryError ? error.message : "직원 업무 접근을 확인하지 못했습니다. 조회 실패를 빈 자료로 표시하지 않습니다.";
    this.draw();
  }

  private select(panel: StaffPanel) {
    if (panel === this.panel) return;
    if (this.panel === "directory" && !this.directory.leave()) return;
    if (this.panel === "duties") {
      if (!this.duties.leave()) return;
      this.duties.unmount();
    }
    this.panel = panel; this.draw();
    this.host?.querySelector<HTMLButtonElement>(`#staff-tab-${panel}`)?.focus();
  }

  private draw() {
    if (!this.host) return;
    this.host.setAttribute("aria-busy", String(this.checking));
    if (this.scope && (!this.authorized || this.suspended)) {
      this.duties.unmount();
      this.host.innerHTML = '<section class="sd-card" aria-label="직원 업무 접근 확인"><h1>직원·업무분장</h1><p id="staff-access-notice" role="status" aria-live="polite"></p><button type="button" id="staff-access-retry">접근 다시 확인</button></section>';
      this.host.querySelector("#staff-access-notice")!.textContent = this.message;
      const retry = this.host.querySelector<HTMLButtonElement>("#staff-access-retry")!;
      retry.disabled = this.checking;
      retry.onclick = () => { void this.verify(); };
      return;
    }
    const tabs: [StaffPanel, string][] = [["duties", "통합 업무분장"], ["directory", "직원 명부"]];
    this.host.innerHTML = `<nav class="staff-workspace-tabs" role="tablist" aria-label="직원 업무 화면">${tabs.map(([id, title]) => `<button type="button" id="staff-tab-${id}" role="tab" aria-selected="${this.panel === id}" aria-controls="staff-panel-${id}" tabindex="${this.panel === id ? "0" : "-1"}">${title}</button>`).join("")}</nav><section id="staff-panel-${this.panel}" role="tabpanel" aria-labelledby="staff-tab-${this.panel}">${this.panel === "duties" ? this.duties.view() : '<div id="staff-basics-workspace" class="staff-directory-workspace"></div>'}</section>`;
    for (const [id] of tabs) {
      const button = this.host.querySelector<HTMLButtonElement>(`#staff-tab-${id}`)!;
      button.onclick = () => this.select(id);
      button.onkeydown = event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        this.select(event.key === "Home" ? "duties" : event.key === "End" ? "directory" : id === "duties" ? "directory" : "duties");
      };
    }
    if (this.panel === "duties") {
      const host = this.host.querySelector<HTMLElement>("#staff-duty-workspace");
      if (host) this.duties.mount(host);
    } else {
      const host = this.host.querySelector<HTMLElement>("#staff-basics-workspace");
      if (host) this.directory.mount(host);
      if (this.scope && this.authorized && !this.suspended) this.directory.connect(this.scope);
    }
  }
}
