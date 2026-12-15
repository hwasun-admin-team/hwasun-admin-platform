import { findScreen } from "./administration-catalog";
import { seoulToday } from "./directory-presentation";
import { foundationBundleById } from "./foundation-catalog";
import { FoundationCloudError, type FoundationScope, type SupabaseFoundationRepository } from "./foundation-cloud-repository";
import { escapePageText as esc } from "./role-page-groups";
import { approvedTemplates, copyName, matchesApprovedTemplate, templatePeriod, type ApprovedTemplate } from "./approved-templates";
import { templatePlan } from "./templates-guide";
import { workflowEntry } from "./workflow-entry";
import "./approved-template-view.css";

type Reader = Pick<SupabaseFoundationRepository, "list" | "download">;
type Access = FoundationScope & { revision: number };
const bundle = (form: ApprovedTemplate) => foundationBundleById(form.bundle)?.title ?? "기초자료";

export function templateEntry(available: boolean) {
  const actions = available ? `<section class="admin-card workflow-actions" data-template-shelf aria-labelledby="template-title">
    <header class="template-controls">
      <h2 id="template-title">승인된 빈 양식</h2>
      <input type="search" aria-label="양식 이름 또는 분야 검색" placeholder="양식명 또는 분야 검색" data-templates-query autocomplete="off">
      <button type="button" class="admin-button" data-templates-refresh>새로고침</button>
    </header>
    <p aria-live="polite" role="status"></p>
    <div data-template-list></div>
    <div class="workflow-action-footer">
      <button class="admin-button" type="button" data-go="기초자료 연결">기초자료 연결 열기</button>
      <p>원본 등록과 개정 이력은 보호자료실에서 확인합니다.</p>
    </div>
  </section>` : '<p class="admin-status-note">현재 계정에서 양식 원본을 열 수 없습니다. 아래에서 작성 기준을 확인하세요.</p>';
  return workflowEntry(findScreen("DOC-01")!, templatePlan, actions);
}

function row(form: ApprovedTemplate) {
  const code = form.id.slice(-8);
  const revised = form.revisionDate ? `개정 ${form.revisionDate}` : "개정일 미기재";
  return `<li>
    <div><span class="template-kind">${esc(bundle(form))} · ${esc(form.extension.toUpperCase())}</span>
      <h3>${esc(form.title)}</h3>
      <p>${form.revision}판 · ${esc(revised)} · 원본 <span aria-label="끝 번호 ${code}">…${code}</span></p>
      <p>${esc(templatePeriod(form))}</p></div>
    <button class="admin-button" type="button" data-copy-template="${form.id}"
      aria-label="${esc(form.title)} ${form.revision}판 작성용 사본 받기, 원본 끝 번호 ${code}">작성용 사본 받기</button>
  </li>`;
}

/** Keep the approved projection only while the same permitted view is open.
 * The repository rechecks membership, version, file type and hash. */
export class ApprovedTemplateShelf {
  private root: HTMLElement | null = null;
  private scope: Access | null = null;
  private generation = 0;
  private forms: ApprovedTemplate[] = [];
  private query = "";
  private message = "";
  private busy = false;
  private urls = new Set<string>();

  constructor(private reader: Reader | null, private access: () => Access | null, private recheck: () => Promise<boolean>) {}

  clear() {
    this.generation++;
    this.root?.replaceChildren();
    this.root = this.scope = null;
    this.forms = [];
    this.query = this.message = "";
    this.busy = false;
    this.urls.forEach(url => URL.revokeObjectURL(url));
    this.urls.clear();
  }

  private same(scope: Access | null) {
    return !!scope && this.scope?.projectId === scope.projectId && this.scope.userId === scope.userId &&
      this.scope.revision === scope.revision;
  }

  private current(token: number) {
    return token === this.generation && !!this.root?.isConnected && this.same(this.access());
  }

  searchFor(term: "시설" | "봉사") {
    if (!this.current(this.generation)) return;
    const field = this.root?.querySelector<HTMLInputElement>("[data-templates-query]");
    if (!field) return;
    field.value = term;
    this.query = term;
    this.paint();
  }

  bind(host: HTMLElement | null) {
    const scope = host && this.access();
    if (!host || !scope || !this.reader) { this.clear(); return; }
    const first = !this.same(scope);
    if (first) this.clear();
    this.root = host;
    this.scope = scope;
    const query = host.querySelector<HTMLInputElement>("[data-templates-query]")!;
    query.value = this.query;
    query.oninput = () => {
      if (!this.current(this.generation)) return;
      this.query = query.value;
      if (!this.busy && this.forms.length) this.message = "";
      this.paint();
    };
    host.querySelector<HTMLButtonElement>("[data-templates-refresh]")!.onclick = () => { void this.run(null); };
    if (first) void this.run(null, true);
    else this.paint();
  }

  private paint() {
    if (!this.root || !this.current(this.generation)) return;
    const query = this.query.trim().toLocaleLowerCase("ko");
    const filtered = this.forms.filter(form =>
      [form.title, bundle(form), form.id.slice(-8)].some(s => s.toLocaleLowerCase("ko").includes(query)));
    const list = this.root.querySelector<HTMLElement>("[data-template-list]")!;
    const status = this.root.querySelector<HTMLElement>("[role=status]")!;
    const refresh = this.root.querySelector<HTMLButtonElement>("[data-templates-refresh]")!;
    refresh.setAttribute("aria-disabled", String(this.busy));
    list.setAttribute("aria-busy", String(this.busy));
    status.textContent = this.message || (!this.forms.length ? "지금 사용할 수 있는 승인 양식이 없습니다."
      : filtered.length ? `${filtered.length}개 양식` : "조건에 맞는 양식이 없습니다. 검색어를 바꿔 보세요.");
    const previous = list.contains(document.activeElement) && document.activeElement instanceof HTMLElement
      ? document.activeElement.dataset.copyTemplate : "";
    list.innerHTML = filtered.length ? `<ul>${filtered.map(row).join("")}</ul>` : "";
    const buttons = list.querySelectorAll<HTMLButtonElement>("[data-copy-template]");
    buttons.forEach(button => {
      button.setAttribute("aria-disabled", String(this.busy));
      button.onclick = () => {
        const form = filtered.find(item => item.id === button.dataset.copyTemplate);
        if (form) void this.run(form);
      };
      if (previous && button.dataset.copyTemplate === previous) button.focus({ preventScroll: true });
    });
    if (previous && !filtered.length) refresh.focus({ preventScroll: true });
  }

  private async run(form: ApprovedTemplate | null, initial = false) {
    if (this.busy || !this.scope || !this.reader || !this.current(this.generation)) return;
    const token = this.generation;
    const { projectId, userId } = this.scope;
    const scope = { projectId, userId };
    this.busy = true;
    if (!form) this.forms = [];
    this.message = form ? "승인 버전과 원본을 확인하고 있습니다." : "허용된 양식을 조회하고 있습니다.";
    this.paint();
    try {
      if (!initial && !await this.recheck()) throw Error("권한 재확인");
      if (!this.current(token)) return;
      if (!form) {
        const snapshot = await this.reader.list(scope);
        if (!this.current(token)) return;
        this.forms = approvedTemplates(snapshot, projectId, seoulToday());
        this.message = "";
        return;
      }
      const file = await this.reader.download(scope, form.id, form.versionId, (item, version, role) =>
        this.current(token) && matchesApprovedTemplate(form, item, version, role, projectId, seoulToday()));
      if (!this.current(token)) return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(file.bytes).buffer], { type: file.version.mime }));
      this.urls.add(url);
      const link = document.createElement("a");
      link.href = url;
      link.download = copyName(form);
      link.click();
      window.setTimeout(() => { URL.revokeObjectURL(url); this.urls.delete(url); }, 1000);
      this.message = `${form.revision}판 작성용 사본 받기를 시작했습니다. 원본은 그대로입니다.`;
    } catch (error) {
      if (!this.current(token)) return;
      this.forms = [];
      this.message = error instanceof FoundationCloudError && error.code === "conflict"
        ? "승인 상태나 원본이 바뀌었습니다. 새로고침 후 다시 선택하세요."
        : "양식을 확인하지 못했습니다. 권한과 연결을 확인하고 새로고침하세요.";
    } finally {
      if (token === this.generation) {
        this.busy = false;
        if (!this.current(token)) this.clear();
        else this.paint();
      }
    }
  }
}
