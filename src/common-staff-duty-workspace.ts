import { StaffDutyWorkspace } from "./staff-duty-workspace";
import type { DutyStorageScope } from "./staff-duty-storage";

export class CommonStaffDutyWorkspace {
  private readonly duties = new StaffDutyWorkspace();
  private scope: DutyStorageScope | null = null;
  private suspended = false;

  get mounted() { return this.duties.mounted; }
  get hasPendingWork() { return this.duties.hasPendingWork; }
  view() {
    return '<section aria-label="공통업무 통합 업무분장"><p class="callout">내부직원 시험 운영입니다. 변경은 현재 계정·기관의 이 브라우저에만 저장되며, 다른 직원에게 공유되거나 정식 지시로 전달되지 않습니다.</p>' + this.duties.view() + '</section>';
  }
  connect(scope: DutyStorageScope) {
    if (!this.suspended && this.scope?.userId === scope.userId && this.scope.projectId === scope.projectId) return;
    this.scope = { ...scope };
    this.suspended = false;
    this.duties.setScope(scope);
  }
  mount(host: HTMLElement) { if (this.scope && !this.suspended) this.duties.mount(host); }
  suspend() {
    if (!this.scope) return;
    this.suspended = true;
    this.duties.suspend();
  }
  clearPrivate() {
    this.duties.unmount();
    this.duties.clearPrivate();
    this.scope = null;
    this.suspended = false;
  }
  leave() {
    if (!this.duties.leave()) return false;
    this.clearPrivate();
    return true;
  }
}
