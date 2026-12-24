import type { SupabaseClient } from "@supabase/supabase-js";
import { AccountAccessError } from "./account-access-repository";
import { escapeText as esc } from "./practical-workspace";
import { institutionLogoUrl } from "./institution-brand";
import { seoulToday } from "./directory-presentation";
import { blankDraft, entryKey, parseUpdates, updatePrompt, validDay, type UpdateDraft, type UpdateEntry } from "./update-history-model";
import { UpdateHistoryRepository, type HistoryScope } from "./update-history-repository";
import { showStatusToast } from "./status-toast";

export const updateHistoryPage = "업데이트 이력";
const draftKey = "hwasun.update-history.draft.v1";
const scopeKey = (scope: HistoryScope | null) => scope ? [scope.userId, scope.projectId, scope.writer].join(":") : "";
const shortDay = (date: string) => date.replaceAll("-", ".");
const paths = {
  add: "M12 5v14M5 12h14",
  print: "M6 9V3h12v6 M6 17H3V9h18v8h-3 M6 14h12v7H6z M17 11.5h1",
  reload: "M19 10a7.5 7.5 0 1 0 0 5 M19 5v5h-5",
  copy: "M9 9h11v12H9z M5 15H3V3h11v2",
  history: "M4 10a8.3 8.3 0 1 1 1 7m-1-7h5m-5 0V5m8 2v5l3 2",
};
const icon = (name: keyof typeof paths) => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;

function timeline(entries: UpdateEntry[]) {
  return entries.map((entry, i) => `<article class="uh-row${entry.date === entries[i-1]?.date ? " uh-same-day" : ""}">
    <time datetime="${entry.date}">${shortDay(entry.date)}</time>
    <div><h3>${esc(entry.title)}</h3><ul>${entry.changes.map(change => `<li>${esc(change)}</li>`).join("")}</ul></div>
  </article>`).join("");
}

function editor(draft: UpdateDraft) {
  return `<form class="uh-editor" novalidate>
    <div class="uh-rowbar"><h2>이력 작성</h2>
      <button type="button" data-copy>${icon("copy")}Codex 요청문 복사</button>
    </div>
    <p class="uh-copy-status" role="status"></p>
    <div class="uh-columns">
      <div>
        <div class="uh-defaults">
          <label>업데이트 날짜<input name="day" type="date" min="2000-01-01" max="${seoulToday()}" value="${esc(draft.date)}"></label>
          <label>제목 <span>(선택)</span><input name="title" maxlength="80" placeholder="행정망 업데이트" value="${esc(draft.title)}"></label>
        </div>
        <label for="uh-text">변경 사항</label>
        <textarea name="text" id="uh-text" rows="6" required aria-describedby="uh-help uh-error" placeholder="한 줄에 한 가지씩 입력하거나 Codex 요약을 붙여넣으세요.">${esc(draft.text)}</textarea>
        <p id="uh-help">한 회차에 최대 10줄, 한 줄에 240자까지 입력할 수 있습니다. 개인정보는 적지 마세요.</p>
        <details><summary>여러 날짜를 한 번에 입력하는 방법</summary>
          <p>첫 줄에 날짜와 제목을 쓰고 다음 줄부터 변경 사항을 적으세요. 회차마다 이 양식을 반복하면 최대 31회차를 한 번에 올릴 수 있습니다.</p>
          <pre>${seoulToday()} | 업무 달력 개선
- 달력에서 일정의 담당자를 확인할 수 있습니다.</pre>
        </details>
      </div>
      <section class="uh-preview" aria-label="출력 미리보기"><h2>출력 미리보기</h2><div data-preview></div></section>
    </div>
    <p id="uh-error" role="alert"></p>
    <div class="uh-actions">
      <button type="button" data-discard hidden>초안 지우기</button>
      <button type="button" data-close>닫기</button>
      <button type="submit" class="primary">업로드</button>
    </div>
  </form>`;
}

export class UpdateHistoryWorkspace {
  private readonly repository: UpdateHistoryRepository;
  private host?: HTMLElement;
  private key = "";
  private revision = 0;
  private entries: UpdateEntry[] = [];
  private draft = blankDraft();
  private draftId = "";
  private open = false;
  private storing = false;
  private canPublish = false;
  private from = "";
  private until = "";

  constructor(client: SupabaseClient | null, private readonly preview: boolean, private readonly scope: () => HistoryScope | null) {
    this.repository = new UpdateHistoryRepository(client, preview);
  }

  get mounted() { return !!this.host?.isConnected && !!this.key && this.key === scopeKey(this.scope()); }
  get hasPendingWork() { return this.storing || this.hasDraft; }
  private get hasDraft() { return !!(this.draft.text || this.draft.title); }

  private resetDraft() {
    this.draft = blankDraft();
    this.open = false;
    this.draftId = "";
    try { sessionStorage.removeItem(draftKey); } catch { /* In-memory drafts still work. */ }
  }

  clear() {
    this.repository.invalidate();
    this.revision++;
    if (this.key) this.resetDraft();
    this.key = this.from = this.until = "";
    this.entries = [];
    this.canPublish = this.storing = false;
    this.host?.replaceChildren();
    this.host = undefined;
  }

  mount(host: HTMLElement) {
    const key = scopeKey(this.scope());
    if (key !== this.key) this.clear();
    this.host = host;
    this.key = key;
    if (!key) { host.textContent = "개발 프로젝트의 접근 권한을 확인해 주세요."; return; }
    void this.refresh();
  }

  private restore() {
    if (this.hasDraft) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(draftKey) || "null");
      if (!saved) return;
      if (saved.key !== this.key) { this.resetDraft(); return; }
      const { date, title, text } = saved.draft;
      if ([date, title, text].every(value => typeof value === "string")) {
        this.draft = { date, title, text };
        this.draftId = typeof saved.id === "string" ? saved.id : "";
      }
    } catch { /* Ignore unavailable or malformed session data. */ }
  }

  private remember() {
    try {
      if (this.hasDraft) sessionStorage.setItem(draftKey, JSON.stringify({ key: this.key, draft: this.draft, id: this.draftId }));
      else sessionStorage.removeItem(draftKey);
    } catch { /* The in-memory copy and beforeunload warning remain active. */ }
  }

  private async refresh() {
    const scope = this.scope(), host = this.host;
    if (!scope || !host || !this.mounted) return;
    const revision = ++this.revision;
    this.storing = false;
    host.innerHTML = '<p role="status">업데이트 이력을 불러오는 중입니다.</p>';
    try {
      const snapshot = await this.repository.load(scope);
      if (!this.mounted || revision !== this.revision) return;
      this.entries = snapshot.entries;
      this.canPublish = snapshot.canPublish;
      if (this.canPublish) this.restore();
      else this.resetDraft();
      this.render();
    } catch (error) {
      if (revision === this.revision && this.mounted) this.failed(error);
    }
  }

  private failed(error: unknown) {
    const denied = error instanceof AccountAccessError && error.code === "access";
    if (denied) this.resetDraft();
    this.entries = [];
    const host = this.host!;
    host.innerHTML = `<h1>업데이트 이력</h1><p role="alert">${denied ? "계정과 개발 프로젝트 권한을 다시 확인해 주세요." : "업데이트 이력을 불러오지 못했습니다. 연결을 확인해 주세요."}</p><button type="button">다시 불러오기</button>`;
    host.querySelector("button")!.onclick = () => { if (this.mounted) void this.refresh(); };
  }

  private render(message = "") {
    const host = this.host!;
    if (message) showStatusToast(message);
    host.innerHTML = `<div class="uh-rowbar uh-head">
      <div><h1>업데이트 이력</h1><p>${this.preview ? "미리보기용 이력" : "프로젝트에 공유된 변경 사항"}을 최신 날짜부터 확인할 수 있습니다.</p></div>
      <div class="uh-actions">
        <button type="button" data-print disabled>${icon("print")}A4 인쇄</button>
        ${this.canPublish && !this.open ? `<button type="button" class="primary" data-write>${icon("add")}${this.hasDraft ? "이어서 작성" : "이력 작성"}</button>` : ""}
      </div>
    </div>
    ${this.canPublish && this.open ? editor(this.draft) : ""}
    <div class="uh-list">
      <div class="uh-rowbar uh-toolbar">
        <div class="uh-count"><h2>등록 이력 <span aria-live="polite"></span></h2>
          <button type="button" data-reload aria-label="이력 새로고침" title="이력 새로고침">${icon("reload")}</button></div>
        <div class="uh-range" role="group" aria-label="조회 및 인쇄 기간">
          <label>시작일<input type="date" name="from" value="${this.from}"></label>
          <label>종료일<input type="date" name="until" value="${this.until}"></label>
          <button type="button" data-all>전체 기간</button>
        </div>
      </div>
      <div class="uh-report"></div>
    </div>`;
    const write = host.querySelector<HTMLButtonElement>("[data-write]");
    if (write) write.onclick = () => {
      if (!this.mounted) return;
      this.open = true;
      if (!this.hasDraft) this.draft = blankDraft();
      this.render();
      host.querySelector<HTMLTextAreaElement>("#uh-text")!.focus();
    };
    host.querySelector<HTMLButtonElement>("[data-reload]")!.onclick = () => { if (!this.storing) void this.refresh(); };
    const from = host.querySelector<HTMLInputElement>("[name=from]")!;
    const until = host.querySelector<HTMLInputElement>("[name=until]")!;
    from.oninput = until.oninput = () => {
      this.from = from.value; this.until = until.value;
      this.report(from.validity.badInput || until.validity.badInput);
    };
    host.querySelector<HTMLButtonElement>("[data-all]")!.onclick = () => {
      this.from = this.until = from.value = until.value = "";
      this.report();
    };
    this.report();
    if (this.open) this.bindEditor(host.querySelector("form")!);
  }

  private report(invalid = false) {
    const host = this.host!;
    const target = host.querySelector<HTMLElement>(".uh-report")!;
    const print = host.querySelector<HTMLButtonElement>("[data-print]")!;
    const error = invalid || this.from && !validDay(this.from) || this.until && !validDay(this.until)
      ? "조회할 날짜를 확인해 주세요."
      : this.from && this.until && this.from > this.until ? "시작일은 종료일보다 늦을 수 없습니다." : "";
    const rows = error ? [] : this.entries.filter(item => item.date >= this.from && (!this.until || item.date <= this.until));
    host.querySelector(".uh-count span")!.textContent = rows.length + "건";
    print.disabled = !rows.length;
    print.onclick = () => { if (this.mounted && rows.length) window.print(); };
    if (!rows.length) {
      target.innerHTML = `<div class="uh-empty" role="status">${icon("history")}
        <strong>${error || (this.from || this.until ? "선택한 기간에 등록된 이력이 없습니다." : "아직 등록된 업데이트가 없습니다.")}</strong>
        ${!error && !this.from && !this.until && this.canPublish && !this.open ? "<p>이력 작성을 눌러 직접 적거나 Codex 요약을 붙여넣으세요.</p>" : ""}
      </div>`;
      return;
    }
    const start = shortDay(this.from || rows[rows.length-1].date);
    const end = shortDay(this.until || rows[0].date);
    target.innerHTML = `<div class="uh-print-heading">
      <div><h2>행정망 업데이트 이력</h2><p>${start === end ? start : start + " ~ " + end} · ${rows.length}건${this.preview ? " · 미리보기" : ""}</p></div>
      <img src="${institutionLogoUrl}" alt="화순장애인평생교육원">
    </div>${timeline(rows)}`;
  }

  private bindEditor(form: HTMLFormElement) {
    const host = this.host!;
    const area = form.querySelector("textarea")!;
    const day = form.querySelector<HTMLInputElement>("[name=day]")!;
    const title = form.querySelector<HTMLInputElement>("[name=title]")!;
    const alert = form.querySelector<HTMLElement>("#uh-error")!;
    const copy = form.querySelector<HTMLButtonElement>("[data-copy]")!;
    const discard = form.querySelector<HTMLButtonElement>("[data-discard]")!;
    discard.onclick = () => {
      if (!this.mounted || this.storing || !confirm("작성 중인 초안을 지울까요? 등록된 이력은 유지됩니다.")) return;
      this.resetDraft();
      this.render();
      host.querySelector<HTMLButtonElement>("[data-write]")?.focus();
    };
    copy.onclick = async () => {
      const status = form.querySelector<HTMLElement>(".uh-copy-status")!;
      const prompt = updatePrompt(this.entries[0]);
      try {
        await navigator.clipboard.writeText(prompt);
        if (!status.isConnected) return;
        status.replaceChildren();
        showStatusToast("요청문을 복사했습니다. Codex에 붙여넣고 받은 요약을 변경 사항에 입력하세요.");
      } catch {
        status.textContent = "요청문을 직접 복사해 주세요.";
        const fallback = document.createElement("textarea");
        fallback.readOnly = true;
        fallback.setAttribute("aria-label", "Codex 요청문");
        fallback.value = prompt;
        status.append(fallback);
        fallback.select();
      }
    };
    const preview = () => {
      discard.hidden = !this.hasDraft;
      const { entries, error, dated } = parseUpdates(this.draft);
      form.querySelector<HTMLElement>(".uh-defaults")!.hidden = dated;
      form.querySelector<HTMLElement>("[data-preview]")!.innerHTML = entries.length
        ? timeline(entries) : `<p>${this.draft.text.trim() ? error : "변경 사항을 입력하면 날짜와 제목, 요약이 여기에 표시됩니다."}</p>`;
    };
    preview();
    form.oninput = event => {
      if (!this.mounted || this.storing || event.target !== day && event.target !== title && event.target !== area) return;
      this.draft = { date: day.value, title: title.value, text: area.value };
      this.draftId = "";
      this.remember();
      alert.textContent = "";
      preview();
    };
    const close = () => {
      if (!this.mounted || this.storing) return;
      this.open = false;
      this.render(this.hasDraft ? "이 창에서 이어서 작성할 수 있습니다." : "");
      host.querySelector<HTMLButtonElement>("[data-write]")?.focus();
    };
    form.querySelector<HTMLButtonElement>("[data-close]")!.onclick = close;
    form.onkeydown = event => {
      if (event.isComposing) return;
      if (event.key === "Escape") close();
      if (event.key === "Enter" && event.target === title) { event.preventDefault(); area.focus(); }
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const scope = this.scope();
      if (!this.mounted || !scope?.writer || this.storing || !this.canPublish || !form.isConnected) return;
      const { entries, error, dated } = parseUpdates(this.draft);
      const existing = new Set(this.entries.map(entryKey));
      const additions = entries.filter(row => !existing.has(entryKey(row)));
      if (error || !additions.length) {
        alert.textContent = error || "이미 등록된 내용입니다. 날짜와 변경 사항을 확인해 주세요.";
        if (!dated && (!validDay(day.value) || day.value > seoulToday())) day.focus();
        else area.focus();
        return;
      }
      const revision = ++this.revision;
      this.storing = true;
      const submit = form.querySelector<HTMLButtonElement>("[type=submit]")!;
      const controls = host.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLTextAreaElement>(".uh-editor input,.uh-editor textarea,.uh-editor button,[data-reload]");
      controls.forEach(control => { control.disabled = true; });
      submit.textContent = "업로드 중…";
      alert.textContent = "";
      try {
        if (!this.draftId) this.draftId = crypto.randomUUID();
        this.remember();
        const snapshot = await this.repository.load(scope, { id: this.draftId, entries });
        if (revision !== this.revision || this.key !== scopeKey(this.scope())) return;
        this.entries = snapshot.entries;
        this.canPublish = snapshot.canPublish;
        this.resetDraft();
        this.from = this.until = "";
        if (!this.mounted) return;
        this.render(this.preview ? "이 브라우저에 저장했습니다." : "공용 이력에서 등록 내용을 확인했습니다.");
        host.querySelector<HTMLElement>("[data-write], [data-reload]")?.focus();
      } catch (cause) {
        if (revision !== this.revision || !this.mounted) return;
        if (cause instanceof AccountAccessError && cause.code === "access") { this.failed(cause); return; }
        controls.forEach(control => { control.disabled = false; });
        submit.textContent = "업로드";
        alert.textContent = this.preview ? "브라우저 저장 공간을 확인한 뒤 다시 시도해 주세요."
          : cause instanceof AccountAccessError && cause.code === "invalid" ? "날짜와 글자 수를 확인한 뒤 다시 올려 주세요."
          : "업로드 결과를 확인하지 못했습니다. 입력은 유지됩니다. 같은 내용으로 다시 올려도 중복되지 않습니다.";
        submit.focus();
      } finally {
        if (revision === this.revision) this.storing = false;
      }
    };
  }
}
