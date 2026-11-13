import institutionLogo from "./assets/institution-logo.png";
import {
  copyOfficialDraft,
  draftEscape as esc,
  draftTeamNames,
  exportOfficialDraft,
  importOfficialDraft,
  importOfficialSourceText,
  newOfficialDraft,
  officialBodyText,
  officialClipboardHTML,
  officialDocumentText,
  parseOfficialDraftData,
  type DraftScope,
  type DraftTeam,
  type OfficialDraft,
  type OfficialDraftData,
} from "./official-draft-model";
import {
  OfficialDraftError,
  type OfficialCommand,
  type OfficialCounter,
  type OfficialDraftRepository,
  type OfficialSnapshot,
} from "./official-draft-repository";
import { readOfficialHwp } from "./official-hwp-import";
import "./official-draft-workspace.css";
type Context = { key: string; scope: DraftScope | null; canWrite: boolean };
type LocalDraft = {
  id: string;
  revision: number;
  number: string | null;
  data: OfficialDraftData;
  dirty: boolean;
};
type Pending =
  | { id: string; command: OfficialCommand }
  | { id: string; counter: OfficialCounter; reason: string };
export class OfficialDraftWorkspace {
  private root: HTMLElement | null = null;
  private key = "";
  private generation = 0;
  private busy = false;
  private loaded = false;
  private snapshot: OfficialSnapshot | null = null;
  private local = new Map<string, LocalDraft>();
  private selected = "";
  private search = "";
  private team = "";
  private kind = "";
  private message = "";
  private error = "";
  private pending: Pending | null = null;
  private tab = "select";
  private context: Context = { key: "", scope: null, canWrite: false };
  constructor(
    private repo: OfficialDraftRepository | null,
    private getContext: () => Context,
  ) {}
  get hasPendingWork() {
    return (
      this.busy ||
      !!this.pending ||
      Array.from(this.local.values()).some((d) => d.dirty)
    );
  }
  clear() {
    this.generation++;
    this.repo?.invalidate();
    this.snapshot = null;
    this.local.clear();
    this.selected = "";
    this.search = "";
    this.team = "";
    this.kind = "";
    this.message = "";
    this.error = "";
    this.pending = null;
    this.loaded = false;
    this.busy = false;
    this.root = null;
    this.key = "";
  }
  private sync() {
    const next = this.getContext();
    if (this.key !== next.key || (!!this.context.scope && !next.scope)) {
      const root = this.root;
      this.clear();
      this.root = root;
      this.key = next.key;
    }
    this.context = next;
  }
  refreshContext() {
    this.sync();
    this.paint();
  }
  private deny(message: string) {
    const root = this.root;
    this.clear();
    this.root = root;
    this.key = this.getContext().key;
    this.loaded = true;
    this.message = message;
    this.paint();
  }
  view() {
    this.sync();
    return `<section id="official-draft-workspace">${this.content()}</section>`;
  }
  mount(host: HTMLElement) {
    this.sync();
    this.root = host;
    this.paint();
    if (!this.loaded && this.context.scope) void this.refresh();
  }
  leave() {
    if (this.busy || this.pending) {
      this.message = "진행 중인 저장 결과를 확인한 뒤 이동해 주세요.";
      this.paint();
      return false;
    }
    this.root = null;
    return true;
  }
  private current() {
    return this.local.get(this.selected);
  }
  private newDraft(data = newOfficialDraft()) {
    const draft = {
      id: crypto.randomUUID(),
      revision: 0,
      number: null,
      data,
      dirty: true,
    };
    this.local.set(draft.id, draft);
    this.selected = draft.id;
    this.tab = "body";
    this.message =
      "새 기안입니다. 작성한 내용은 저장 또는 파일로 보관해 주세요.";
    this.paint();
  }
  private select(id: string) {
    const existing = this.local.get(id),
      source = this.snapshot?.documents.find((d) => d.id === id);
    if (!existing && source)
      this.local.set(id, {
        id,
        revision: source.revision,
        number: source.number,
        data: structuredClone(source.data),
        dirty: false,
      });
    if (this.local.has(id)) {
      this.selected = id;
      this.tab = "body";
      this.paint();
    }
  }
  private async refresh() {
    this.sync();
    const scope = this.context.scope;
    if (!scope || !this.repo || this.busy || this.pending) return;
    const token = this.generation;
    this.busy = true;
    this.error = "";
    this.paint();
    try {
      const snapshot = await this.repo.read(scope);
      if (token !== this.generation) return;
      this.snapshot = snapshot;
      this.loaded = true;
      this.message = "현재 프로젝트의 기안 문서를 확인했습니다.";
    } catch (e) {
      if (
        token === this.generation &&
        e instanceof OfficialDraftError &&
        e.code === "access"
      ) {
        this.deny(
          "계정·문서 권한을 확인하지 못해 기안 자료와 초안을 닫았습니다.",
        );
        return;
      }
      if (token === this.generation) {
        this.snapshot = null;
        this.error =
          e instanceof Error ? e.message : "기안 목록을 확인하지 못했습니다.";
        this.loaded = true;
      }
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.paint();
      }
    }
  }
  private async execute(intent: Pending) {
    this.sync();
    if (
      !this.repo ||
      !this.context.scope ||
      !this.context.canWrite ||
      this.busy
    )
      return;
    const token = this.generation;
    this.pending = intent;
    this.busy = true;
    this.message = "서버에서 처리 결과를 확인합니다.";
    this.paint();
    try {
      if ("counter" in intent) {
        await this.repo.configure(
          this.context.scope,
          intent.id,
          intent.counter,
          intent.reason,
        );
        if (token !== this.generation) return;
        if (this.snapshot)
          this.snapshot.counters = [
            { ...intent.counter, revision: intent.counter.revision + 1 },
            ...this.snapshot.counters.filter(
              (c) =>
                c.team !== intent.counter.team ||
                c.year !== intent.counter.year,
            ),
          ];
        this.message = "기존 문서대장의 마지막 번호를 확인해 적용했습니다.";
      } else {
        const result = await this.repo.execute(
          this.context.scope,
          intent.id,
          intent.command,
        );
        if (token !== this.generation) return;
        const local = this.local.get(result.id);
        if (local) {
          local.revision = result.revision;
          local.number = result.number;
          local.data = structuredClone(result.data);
          local.dirty = false;
        }
        if (this.snapshot)
          this.snapshot.documents = [
            result,
            ...this.snapshot.documents.filter((d) => d.id !== result.id),
          ];
        this.message =
          intent.command.type === "issue"
            ? `문서번호 ${result.number} 발급을 확인했습니다. 결재·문서24 발송은 별도입니다.`
            : "기안 임시저장을 서버에서 확인했습니다.";
      }
      this.pending = null;
    } catch (e) {
      if (
        token === this.generation &&
        e instanceof OfficialDraftError &&
        e.code === "access"
      ) {
        this.deny(
          "계정·문서 권한을 확인하지 못해 기안 자료와 초안을 닫았습니다.",
        );
        return;
      }
      if (token === this.generation) {
        this.message =
          e instanceof Error ? e.message : "처리 결과를 확인하지 못했습니다.";
        if (e instanceof OfficialDraftError && e.code !== "uncertain")
          this.pending = null;
      }
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.paint();
      }
    }
  }
  private save() {
    const d = this.current();
    if (!d || this.pending) return;
    try {
      const data = parseOfficialDraftData(d.data);
      void this.execute({
        id: crypto.randomUUID(),
        command: { type: "save", id: d.id, expectedRevision: d.revision, data },
      });
    } catch (e) {
      this.message = (e as Error).message;
      this.paint();
    }
  }
  private issue() {
    const d = this.current();
    if (!d || d.dirty || !d.revision || this.pending) return;
    void this.execute({
      id: crypto.randomUUID(),
      command: { type: "issue", id: d.id, expectedRevision: d.revision },
    });
  }
  private async clipboard(whole: boolean) {
    const d = this.current();
    if (!d) return;
    const token = this.generation;
    const text = whole
      ? officialDocumentText(d.data, d.number)
      : officialBodyText(d.data);
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write)
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([text], { type: "text/plain" }),
            "text/html": new Blob(
              [officialClipboardHTML(d.data, whole, d.number)],
              { type: "text/html" },
            ),
          }),
        ]);
      else await navigator.clipboard.writeText(text);
      if (token === this.generation)
        this.message = whole
          ? "공문 전체를 복사했습니다. 문서24에 붙여넣은 뒤 제목·수신자·문단·붙임을 확인하세요."
          : "본문·붙임을 복사했습니다. 문서24 본문 편집기에 붙여넣으세요. 첨부파일은 문서24에서 별도로 첨부합니다.";
    } catch {
      if (token === this.generation)
        this.message =
          "자동 복사를 허용하지 않아 아래 복사용 본문을 선택했습니다. Ctrl+C로 복사하세요.";
      const area =
        this.root?.querySelector<HTMLTextAreaElement>("#od-copy-text");
      if (area) {
        const details = area.closest("details");
        if (details) details.open = true;
        area.value = text;
        area.focus();
        area.select();
      }
    }
    if (token === this.generation) this.paintStatus();
  }
  private download() {
    const d = this.current();
    if (!d) return;
    const url = URL.createObjectURL(
        new Blob([exportOfficialDraft(d.data)], { type: "application/json" }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = `${draftTeamNames[d.data.team]}-${d.data.title.replace(/[\\/:*?"<>|]/g, "").slice(0, 60) || "새 기안"}.draft.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.message =
      "기안 파일을 내려받았습니다. 이 파일에는 문서번호·결재·서명·첨부파일이 포함되지 않습니다.";
    this.paintStatus();
  }
  private async importFile(file: File) {
    if (this.busy || this.pending) return;
    const token = this.generation;
    this.busy = true;
    this.paint();
    try {
      if (file.size > 20 * 1024 * 1024)
        throw new Error("20MB 이하 파일을 선택하세요.");
      let data: OfficialDraftData;
      if (file.name.toLowerCase().endsWith(".json"))
        data = importOfficialDraft(await file.text());
      else {
        const text = file.name.toLowerCase().endsWith(".hwp")
          ? await readOfficialHwp(file)
          : await file.text();
        data = importOfficialSourceText(text, file.name);
      }
      if (token !== this.generation) return;
      this.busy = false;
      this.newDraft(data);
      this.message =
        "과거 문서를 새 기안으로 가져왔습니다. 문서번호·결재·직인·서명은 복제하지 않습니다. HWP의 표와 배치는 원본과 대조하고 본문·붙임을 확인하세요.";
    } catch (e) {
      if (token === this.generation)
        this.message =
          e instanceof Error ? e.message : "문서를 읽지 못했습니다.";
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.paint();
      }
    }
  }
  private content() {
    const d = this.current(),
      canSave =
        !!this.context.scope && this.context.canWrite && !!this.snapshot,
      frozen = this.busy || !!this.pending;
    const rows = [
      ...(this.snapshot?.documents || []).map((doc) => ({
        id: doc.id,
        title: doc.data.title,
        team: doc.data.team,
        kind: doc.data.kind,
        number: doc.number,
        date: doc.data.date,
      })),
      ...Array.from(this.local.values())
        .filter((l) => !this.snapshot?.documents.some((s) => s.id === l.id))
        .map((l) => ({
          id: l.id,
          title: l.data.title,
          team: l.data.team,
          kind: l.data.kind,
          number: l.number,
          date: l.data.date,
        })),
    ]
      .filter(
        (r) =>
          (!this.team || r.team === this.team) &&
          (!this.kind || r.kind === this.kind) &&
          (!this.search ||
            `${r.title} ${r.number || ""}`.includes(this.search)),
      )
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          a.title.localeCompare(b.title, "ko") ||
          a.id.localeCompare(b.id),
      );
    return `<header class="od-heading"><div><p class="admin-breadcrumb">전자결재 / 기안하기</p><h1>기안하기</h1><p>기관 공문 서식으로 작성하고, 과거 문서를 복제하거나 문서24로 본문을 복사합니다.</p></div><button type="button" id="od-new" ${frozen ? "disabled" : ""}>새 기안 작성</button></header><p class="od-status" role="status" aria-live="polite">${esc(this.message || "작성 중인 내용은 이 창에만 유지됩니다. 새로고침 전 공동 저장 또는 파일로 보관하세요.")}</p>${!this.context.scope ? '<p class="od-note">공동 문서는 로그인·프로젝트·문서 권한 확인 후 이용할 수 있습니다. 아래에서 빈 기안 작성과 파일 보관·복사는 가능합니다.</p>' : ""}${this.error ? `<p class="od-note">${esc(this.error)}</p>` : ""}<nav class="od-tabs" aria-label="기안 작성 단계">${[
      ["select", "문서 선택"],
      ["body", "본문·붙임"],
      ["preview", "미리보기·복사"],
    ]
      .map(
        ([id, label]) =>
          `<button type="button" data-od-tab="${id}" aria-pressed="${this.tab === id}">${label}</button>`,
      )
      .join("")}</nav>
 ${
   this.tab === "select"
     ? `<section class="od-card"><div class="od-toolbar"><label>목록 검색<input id="od-search" type="search" value="${esc(this.search)}" placeholder="제목·문서번호 검색"></label><label>작성 팀<select id="od-team-filter"><option value="">전체</option>${Object.entries(
         draftTeamNames,
       )
         .map(
           ([id, label]) =>
             `<option value="${id}" ${this.team === id ? "selected" : ""}>${label}</option>`,
         )
         .join(
           "",
         )}</select></label><label>문서 구분<select id="od-kind-filter"><option value="">전체</option><option value="internal" ${this.kind === "internal" ? "selected" : ""}>내부결재</option><option value="external" ${this.kind === "external" ? "selected" : ""}>외부 발송 공문</option></select></label><button type="button" id="od-refresh" ${!this.context.scope || frozen ? "disabled" : ""}>공동 문서 다시 읽기</button></div><p>${rows.length}개 표시 · ${this.snapshot ? "현재 프로젝트 조회 완료" : "공동 목록 조회 전 / 이 창의 초안만 표시"}</p><label>과거 문서 가져와 새 기안 작성<input id="od-import" type="file" accept=".hwp,.txt,.json" ${frozen ? "disabled" : ""}></label><p class="od-note">HWP는 본문 텍스트를 가져와 수정합니다. 원본 파일은 유지하며 표·사진·서명·직인은 자동 복제하지 않습니다. 원래 서식 자체의 편집은 <button type="button" data-go="교육일지 작업실">문서 작업실</button>에서 이용하세요.</p><div class="od-table-wrap"><table><caption>기안·과거 문서</caption><thead><tr><th>문서번호</th><th>제목</th><th>팀·구분</th><th>작성일</th><th>작업</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.number || "미발급")}</td><th scope="row">${esc(r.title || "제목 입력 전")}</th><td>${draftTeamNames[r.team]} · ${r.kind === "internal" ? "내부결재" : "외부공문"}</td><td>${esc(r.date)}</td><td><button type="button" data-od-open="${r.id}" ${frozen ? "disabled" : ""}>열기</button> <button type="button" data-od-copy="${r.id}" ${frozen ? "disabled" : ""}>복제하여 새 기안</button></td></tr>`).join("") || '<tr><td colspan="5">현재 확인한 문서가 없습니다. 새 기안이나 과거 문서 가져오기로 시작하세요.</td></tr>'}</tbody></table></div></section>`
     : ""
 }
 ${this.tab !== "select" && !d ? '<section class="od-card">문서를 선택하거나 새 기안을 작성해 주세요.</section>' : ""}
 ${d && this.tab === "body" ? this.editablePaper(d, frozen, canSave) : ""}
 ${d && this.tab === "preview" ? `<div class="od-actions"><button type="button" id="od-copy-body">문서24용 본문·붙임 복사</button><button type="button" id="od-copy-whole">공문 전체 복사</button><button type="button" id="od-print">A4 인쇄</button><button type="button" id="od-export">기안 파일로 보관</button></div><p class="od-note">문서24에서 수신기관·제목·붙임파일을 확인해 직접 발송합니다. 이 앱에서 자동 발송하거나 결재·직인을 생성하지 않습니다.</p><article class="od-paper"><header><p>“미래를 함께 그려요”</p><img src="${institutionLogo}" alt="화순장애인평생교육원"><h2>화순장애인평생교육원</h2></header><dl><dt>수신자</dt><dd>${esc(d.data.kind === "internal" ? "내부결재" : d.data.recipient || "수신기관 입력 전")}</dd><dt>(경유)</dt><dd>${esc(d.data.via)}</dd><dt>제목</dt><dd><strong>${esc(d.data.title || "제목 입력 전")}</strong></dd></dl><div class="od-letter-body">${esc(officialBodyText(d.data))}</div><p class="od-sender">화순장애인평생교육원장</p><footer><div>작성 · 검토 · 결재: 별도 확인</div><p>시행　${esc(d.number || "문서번호 미발급")} (${esc(d.data.date)})</p><p>${d.data.disclosure === "private" ? "비공개" : "공개"}</p></footer></article><details class="od-card"><summary>복사용 본문 직접 선택</summary><textarea id="od-copy-text" readonly rows="10">${esc(officialBodyText(d.data))}</textarea></details>` : ""}
 ${d ? `<section class="od-card od-number"><h2>문서번호</h2><p><strong>${esc(d.number || `${draftTeamNames[d.data.team]}${d.data.year}-자동 발급 대기`)}</strong></p><p>팀·연도별로 하나의 문서대장을 사용합니다. 내부결재·외부공문은 같은 팀의 번호를 공유하며 복제 문서는 새 번호를 발급받습니다.</p><button type="button" id="od-issue" ${!canSave || d.dirty || !d.revision || !!d.number || frozen ? "disabled" : ""}>기안 등록·문서번호 발급</button><p class="od-note">먼저 공동 임시저장 후 발급합니다. 최초 사용 시 관리자가 기존 문서대장의 마지막 번호를 확인해야 하며, 발급이 결재 완료나 문서24 발송을 뜻하지 않습니다.</p>${this.snapshot?.canConfigure ? `<details><summary>기존 문서대장 마지막 번호 확인·설정</summary><form id="od-counter-form"><label>${draftTeamNames[d.data.team]} ${d.data.year}년 기존 마지막 번호<input name="lastValue" type="number" min="${this.snapshot.counters.find((c) => c.team === d.data.team && c.year === d.data.year)?.lastValue || 0}" max="999999998" required></label><label>확인 근거<input name="reason" maxlength="500" required></label><label class="od-check"><input name="confirmed" type="checkbox" required>기존 문서대장을 확인했습니다.</label><button type="submit" ${frozen ? "disabled" : ""}>확인한 번호 적용</button></form></details>` : ""}</section>` : ""}${this.pending ? '<button type="button" id="od-retry">같은 요청으로 처리 결과 확인</button>' : ""}`;
  }
  private editablePaper(
    d: LocalDraft,
    frozen: boolean,
    canSave: boolean,
  ): string {
    const value = d.data;
    const field = (name: "title" | "recipient" | "via", label: string) =>
      `<dt>${label}</dt><dd><input aria-label="${label}" name="${name}" value="${esc(value[name])}" maxlength="${name === "title" ? 200 : 300}" ${name === "title" ? "required" : ""} ${name === "recipient" && value.kind === "internal" ? "readonly" : ""}><span class="od-edit-print" data-od-mirror="${name}">${esc(value[name])}</span></dd>`;
    return `<form id="od-form"><fieldset ${frozen ? "disabled" : ""}><legend class="od-direct-title">문서에 직접 작성</legend><section class="od-card od-settings"><label>작성 팀<select name="team" ${d.number ? "disabled" : ""}>${Object.entries(
      draftTeamNames,
    )
      .map(
        ([id, label]) =>
          `<option value="${id}" ${value.team === id ? "selected" : ""}>${label}</option>`,
      )
      .join(
        "",
      )}</select></label><label>문서 구분<select name="kind"><option value="internal" ${value.kind === "internal" ? "selected" : ""}>내부결재</option><option value="external" ${value.kind === "external" ? "selected" : ""}>외부 발송 공문 · 문서24</option></select></label><label>작성일<input type="date" name="date" value="${esc(value.date)}" ${d.number ? "readonly" : ""}></label><label>공개 구분<select name="disclosure"><option value="private" ${value.disclosure === "private" ? "selected" : ""}>비공개</option><option value="public" ${value.disclosure === "public" ? "selected" : ""}>공개</option></select></label></section><p class="od-note">아래 A4 문서의 수신자·제목·본문·붙임 위치에 바로 입력하세요. 입력한 내용은 미리보기·복사·기안 보관에 함께 반영됩니다.</p><article class="od-paper od-editable-paper"><header><p>“미래를 함께 그려요”</p><img src="${institutionLogo}" alt="화순장애인평생교육원"><h2>화순장애인평생교육원</h2></header><dl>${field("recipient", "수신자")}${field("via", "(경유)")}${field("title", "제목")}</dl><section class="od-direct-body"><label>본문<textarea name="body" rows="13" maxlength="50000" placeholder="기안 취지와 1. / 가. / 1) 등 세부 내용을 이 위치에 작성하세요.">${esc(value.body)}</textarea></label><label>붙임 목록<textarea name="attachments" rows="3" maxlength="10000" placeholder="1. 세부 계획(안) 1부.">${esc(value.attachments)}</textarea></label><div class="od-edit-print od-letter-body" data-od-print-body>${esc(officialBodyText(value))}</div></section><p class="od-sender">화순장애인평생교육원장</p><footer><div>작성 · 검토 · 결재: 별도 확인</div><p>시행　${esc(d.number || "문서번호 미발급")} (<span data-od-mirror="date">${esc(value.date)}</span>)</p><p data-od-disclosure>${value.disclosure === "private" ? "비공개" : "공개"}</p></footer></article><p class="od-note">붙임 목록은 공문에 적는 제목이며 실제 파일 전송은 아닙니다. 문서24 발송 시 실제 붙임파일을 확인하세요.</p><div class="od-actions"><button type="submit" ${!canSave ? "disabled" : ""}>공동 임시저장</button><button type="button" id="od-copy-body">문서24용 본문·붙임 복사</button><button type="button" id="od-copy-whole">공문 전체 복사</button><button type="button" id="od-print">A4 인쇄</button><button type="button" id="od-export">기안 파일로 보관</button><button type="button" data-od-tab="preview">미리보기·복사</button><button type="button" id="od-duplicate">복제하여 새 기안</button></div></fieldset></form>`;
  }
  private paintStatus() {
    const status = this.root?.querySelector<HTMLElement>(".od-status");
    if (status) status.textContent = this.message;
  }
  private paint() {
    if (!this.root?.isConnected) return;
    const active = document.activeElement as HTMLInputElement | null,
      field =
        active && this.root.contains(active) ? active.name || active.id : "",
      start = active?.selectionStart;
    this.root.innerHTML = this.content();
    this.bind();
    if (field) {
      const input = this.root.querySelector<HTMLInputElement>(
        `[name="${CSS.escape(field)}"],#${CSS.escape(field)}`,
      );
      input?.focus();
      if (input && (input.type === "text" || input.type === "search"))
        input.setSelectionRange(start ?? 0, start ?? 0);
    }
  }
  private bind() {
    const root = this.root!;
    root
      .querySelector<HTMLButtonElement>("#od-new")
      ?.addEventListener("click", () => this.newDraft());
    root.querySelectorAll<HTMLButtonElement>("[data-od-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          this.tab = b.dataset.odTab!;
          this.paint();
        }),
    );
    root
      .querySelector<HTMLButtonElement>("#od-refresh")
      ?.addEventListener("click", () => void this.refresh());
    root
      .querySelector<HTMLInputElement>("#od-search")
      ?.addEventListener("input", (e) => {
        this.search = (e.target as HTMLInputElement).value;
        this.paint();
      });
    for (const [id, key] of [
      ["od-team-filter", "team"],
      ["od-kind-filter", "kind"],
    ] as const) {
      root
        .querySelector<HTMLSelectElement>(`#${id}`)
        ?.addEventListener("change", (e) => {
          this[key] = (e.target as HTMLSelectElement).value;
          this.paint();
        });
    }
    root
      .querySelectorAll<HTMLButtonElement>("[data-od-open]")
      .forEach((b) => (b.onclick = () => this.select(b.dataset.odOpen!)));
    root
      .querySelectorAll<HTMLButtonElement>("[data-od-copy]")
      .forEach((b) => (b.onclick = () => this.duplicate(b.dataset.odCopy!)));
    root
      .querySelector<HTMLButtonElement>("#od-duplicate")
      ?.addEventListener("click", () => this.duplicate(this.selected));
    root
      .querySelector<HTMLInputElement>("#od-import")
      ?.addEventListener("change", (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (file) void this.importFile(file);
      });
    const form = root.querySelector<HTMLFormElement>("#od-form");
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        this.save();
      };
      form.oninput = (e) => {
        const input = e.target as
            | HTMLInputElement
            | HTMLSelectElement
            | HTMLTextAreaElement,
          d = this.current();
        if (
          !d ||
          !(input.name in d.data) ||
          input.name === "year" ||
          input.name === "copiedFrom"
        )
          return;
        const name = input.name as keyof OfficialDraftData;
        (d.data as unknown as Record<string, unknown>)[name] = input.value;
        if (name === "date") d.data.year = Number(input.value.slice(0, 4));
        if (name === "kind") {
          d.data.recipient = input.value === "internal" ? "내부결재" : "";
          this.paint();
        }
        d.dirty = true;
        root.querySelectorAll<HTMLElement>("[data-od-mirror]").forEach((el) => {
          const key = el.dataset.odMirror as keyof OfficialDraftData;
          el.textContent = String(d.data[key] ?? "");
        });
        const body = root.querySelector<HTMLElement>("[data-od-print-body]");
        if (body) body.textContent = officialBodyText(d.data);
        const disclosure = root.querySelector<HTMLElement>(
          "[data-od-disclosure]",
        );
        if (disclosure)
          disclosure.textContent =
            d.data.disclosure === "private" ? "비공개" : "공개";
        const issue = root.querySelector<HTMLButtonElement>("#od-issue");
        if (issue) issue.disabled = true;
        this.message =
          "이 창에 작성 중입니다. 새로고침 전 저장 또는 파일로 보관하세요.";
        this.paintStatus();
      };
    }
    root
      .querySelector<HTMLButtonElement>("#od-export")
      ?.addEventListener("click", () => this.download());
    root
      .querySelector<HTMLButtonElement>("#od-copy-body")
      ?.addEventListener("click", () => void this.clipboard(false));
    root
      .querySelector<HTMLButtonElement>("#od-copy-whole")
      ?.addEventListener("click", () => void this.clipboard(true));
    root
      .querySelector<HTMLButtonElement>("#od-issue")
      ?.addEventListener("click", () => this.issue());
    root
      .querySelector<HTMLButtonElement>("#od-retry")
      ?.addEventListener("click", () => {
        if (this.pending) void this.execute(this.pending);
      });
    root
      .querySelector<HTMLButtonElement>("#od-print")
      ?.addEventListener("click", () => {
        document.body.dataset.odPrint = "true";
        window.addEventListener(
          "afterprint",
          () => delete document.body.dataset.odPrint,
          { once: true },
        );
        window.print();
      });
    root
      .querySelector<HTMLFormElement>("#od-counter-form")
      ?.addEventListener("submit", (e) => {
        e.preventDefault();
        const data = new FormData(e.target as HTMLFormElement),
          d = this.current();
        if (!d || data.get("confirmed") !== "on") return;
        const old = this.snapshot?.counters.find(
          (c) => c.team === d.data.team && c.year === d.data.year,
        );
        void this.execute({
          id: crypto.randomUUID(),
          counter: {
            team: d.data.team,
            year: d.data.year,
            lastValue: Number(data.get("lastValue")),
            revision: old?.revision || 0,
          },
          reason: String(data.get("reason") || ""),
        });
      });
  }
  private duplicate(id: string) {
    const local = this.local.get(id),
      source = this.snapshot?.documents.find((d) => d.id === id);
    if (source && (!local || !local.dirty))
      this.newDraft(copyOfficialDraft(source));
    else if (local) {
      const today = newOfficialDraft(local.data.team);
      this.newDraft({
        ...structuredClone(local.data),
        date: today.date,
        year: today.year,
        copiedFrom: source?.id || local.data.copiedFrom,
      });
    }
    this.message =
      "원본은 유지하고 새 기안으로 복제했습니다. 이전 문서번호·결재·발송 상태는 이어받지 않습니다.";
    this.paintStatus();
  }
}
