import { issuedNumberRows, numberLookupView, type NumberLookup } from "./official-number-list";
import institutionLogo from "./assets/official-print-logo.png";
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
const officeAddress = "우 58110　전남광주통합특별시 화순군 화순읍 쌍충로 127, 2층 화순장애인평생교육원";
const officeContact = "전화번호 061-372-8396　 팩스번호 061-372-8397　 /　 hedu8396@naver.com";
const officialPosition = (position?: string) => position?.trim() === "원장" ? "교육원장" : position?.trim() || "";
type DraftStaff = { id: string; name: string; position: string };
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
  private staff: DraftStaff[] = [];
  private closeHangulEditor: (() => void) | null = null;
  private routing = new Map<string, { author: string; approver: string; collaborator: string; approvalDate?: string }>();
  private numberLookup: NumberLookup | null = null;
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
    private loadStaff?: (scope: DraftScope) => Promise<{ author: string; staff: DraftStaff[] }>,
  ) {}
  get hasPendingWork() {
    return (
      !!this.closeHangulEditor ||
      this.busy ||
      !!this.pending ||
      Array.from(this.local.values()).some((d) => d.dirty)
    );
  }
  clear() {
    this.closeHangulEditor?.();
    this.generation++;
    this.repo?.invalidate();
    this.snapshot = null;
    this.local.clear();
    this.staff = [];
    this.routing.clear();
    this.selected = "";
    this.numberLookup = null;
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
  openNumberLookup(source: NumberLookup["source"], allowed: () => boolean) {
    this.sync();
    if (!this.context.scope || !this.repo || this.pending || this.busy || this.closeHangulEditor) return false;
    // Re-read on entry. Leave the regular list's filters, editor and local drafts untouched.
    this.numberLookup = { source, allowed, search: "" };
    this.loaded = false;
    this.snapshot = null;
    this.message = this.error = "";
    return true;
  }
  leave() {
    if (this.numberLookup && !this.pending) {
      // Only a lookup can be abandoned here. The write guard below is unchanged.
      this.numberLookup = null;
      if (this.busy) {
        this.generation++;
        this.repo?.invalidate();
        this.loaded = this.busy = false;
      }
    }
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
  private newDraft(data = { ...newOfficialDraft(), body: "1. "+String.fromCharCode(10)+"  가. "+String.fromCharCode(10)+"    1) " }) {
    const draft = {
      id: crypto.randomUUID(),
      revision: 0,
      number: null,
      data,
      dirty: true,
    };
    this.local.set(draft.id, draft);
    this.selected = draft.id;
    this.routing.set(draft.id, { author: "", approver: "", collaborator: "" });
    void this.loadRouting(draft.id);
    this.tab = "body";
    this.message =
      "새 기안입니다. 작성한 내용은 저장 또는 파일로 보관해 주세요.";
    this.paint();
  }
  private async loadRouting(id: string) {
    const scope = this.context.scope;
    const generation = this.generation;
    if (!scope || !this.loadStaff) return;
    try {
      const result = await this.loadStaff(scope);
      const route = this.routing.get(id);
      const active = this.getContext();
      if (generation !== this.generation || !route || active.scope?.userId !== scope.userId || active.scope?.projectId !== scope.projectId) return;
      route.author = result.author;
      this.staff = result.staff;
      if (this.selected === id) {
        const footer = this.root?.querySelector(".od-routing");
        if (footer) {
          footer.outerHTML = this.routingFooter(id);
          const picker = this.root?.querySelector<HTMLElement>("[data-od-collaborator-picker]");
          if (picker) { picker.innerHTML = this.collaboratorPicker(id); this.bindCollaborator(); }
        }
      }
    } catch {
      // The empty staff selectors stay available with an explicit unavailable label.
    }
  }
  private numberLabel(draft: LocalDraft) {
    if (draft.number) return draft.number;
    const { team, year } = draft.data;
    const counter = this.snapshot?.counters.find(row => row.team === team && row.year === year);
    const next = (counter?.lastValue ?? 0) + 1;
    return `${draftTeamNames[team]}${year}-${String(next).padStart(3, "0")}`;
  }
  private routingFooter(id: string) {
    const route = this.routing.get(id);
    if (!route) return '<div class="od-routing">기안자 · 결재자 · 협조자 확인</div>';
    const final = this.staff.find(row => row.id === route.approver);
    const collaborator = this.staff.find(row => row.id === route.collaborator);
    const date = route.approvalDate?.replace(/-/g, ".") ?? "";
    return `<div class="od-routing"><span class="od-author">기안자 <strong>${esc(route.author || "직원 계정 확인 필요")}</strong></span><div class="od-final"><span>${esc(officialPosition(final?.position) || "결재자")}</span><span class="od-final-name">${date ? `<time>${esc(date)}</time>` : ""}<strong>${esc(final?.name ?? "")}</strong></span></div>${collaborator ? `<span class="od-collaborator"><span>협조자</span><span>${esc(officialPosition(collaborator.position))}</span><span>${esc(collaborator.name)}</span></span>` : ""}</div>`;
  }
  private collaboratorPicker(id: string) {
    const route = this.routing.get(id);
    if (!route || !this.staff.length) return "";
    return `<details class="od-collaborator-picker"><summary>협조자 선택 (선택 사항)</summary><label>협조자<select id="od-collaborator"><option value="">협조자 없음</option>${this.staff.map(row => `<option value="${esc(row.id)}" ${row.id === route.collaborator ? "selected" : ""}>${esc(row.position)} ${esc(row.name)}</option>`).join("")}</select></label></details>`;
  }
  private officialFooter(draft: LocalDraft) {
    const date = draft.data.date.replace(/-/g, ". ") + ".";
    return `<footer class="od-office-footer">${this.routingFooter(draft.id)}<table aria-label="공문 시행 및 접수 정보"><tbody><tr><th scope="row">시행</th><td>${esc(draft.number || "문서번호 미발급")}　( <span data-od-date>${esc(date)}</span> )</td><th scope="row" class="od-receipt-label">접수</th><td class="od-receipt-space">(　　　　　　)</td></tr><tr><td colspan="4">${esc(officeAddress)} / <span>http://heducation.co.kr</span></td></tr><tr><td colspan="4">${esc(officeContact)}　 /　 <span data-od-disclosure>${draft.data.disclosure === "private" ? "비공개" : "공개"}</span></td></tr></tbody></table></footer>`;
  }
  private seal() {
    return ["localhost", "127.0.0.1"].includes(location.hostname)
      ? '<img class="od-seal" src="/local-office/seal.png" alt="기관 직인">' : "";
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
    if (!scope || !this.repo || this.busy || this.pending || (this.numberLookup && !this.numberLookup.allowed())) return;
    const token = this.generation;
    this.busy = true;
    this.error = "";
    this.paint();
    try {
      const snapshot = await this.repo.read(scope);
      if (token !== this.generation) return;
      if (this.numberLookup && !this.numberLookup.allowed()) {
        this.deny("현재 기관과 문서 권한을 다시 확인해 주세요.");
        return;
      }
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
        if (this.snapshot && result.sequence !== null) {
          const counter = this.snapshot.counters.find(row => row.team === result.data.team && row.year === result.data.year);
          if (counter && result.sequence > counter.lastValue) {
            counter.lastValue = result.sequence;
            counter.revision++;
          }
        }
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
  private async openHangul() {
    const draft = this.current();
    if (!draft || this.closeHangulEditor) return;
    const data = structuredClone(draft.data);
    const dialog = document.createElement("dialog");
    dialog.className = "od-hangul-dialog";
    dialog.setAttribute("aria-label", "공문 한글 편집기");
    dialog.innerHTML = '<header><strong>공문 한글 편집기</strong><button type="button" data-hwp-save disabled>한글 파일 내려받기</button><button type="button" data-hwp-close>닫기</button></header><p role="status">편집기를 여는 중입니다.</p><div class="od-hangul-host"></div>';
    document.body.append(dialog);
    const abort = new AbortController();
    let editor: import("./document-hangul-engine").HangulEditorHandle | undefined;
    let edited = false;
    const close = () => {
      abort.abort();
      editor?.destroy();
      dialog.close();
      dialog.remove();
      this.closeHangulEditor = null;
    };
    this.closeHangulEditor = close;
    const status = dialog.querySelector("p")!;
    const requestClose = () => {
      if (!edited || window.confirm("내려받지 않은 한글 편집 내용이 있습니다. 닫을까요?")) close();
    };
    dialog.querySelector<HTMLButtonElement>("[data-hwp-close]")!.onclick = requestClose;
    dialog.oncancel = event => { event.preventDefault(); requestClose(); };
    dialog.showModal();
    try {
      const [{ createOfficialHangulDocument }, { mountHangulEditor }] = await Promise.all([
        import("./official-hangul-core"), import("./document-hangul-engine"),
      ]);
      if (abort.signal.aborted) return;
      const documentModel = await createOfficialHangulDocument();
      let bytes: Uint8Array;
      try {
        const lines = officialDocumentText(data, draft.number).split("\n");
        const logoResponse = await fetch(institutionLogo, { signal: abort.signal });
        if (!logoResponse.ok) throw new Error("공문 로고를 읽지 못했습니다.");
        const logo = new Uint8Array(await logoResponse.arrayBuffer());
        const sender = lines.lastIndexOf("화순장애인평생교육원장");
        lines.splice(sender + 1);
        const route = this.routing.get(draft.id);
        const staff = (id?: string) => this.staff.find(row => row.id === id);
        const approver = staff(route?.approver);
        const author = this.staff.find(row => row.name === route?.author);
        const formatDate = data.date.replace(/-/g, ". ") + ".";
        const footerRows = [
          [`${author?.position || "기안자"}　${route?.author || ""}`, `${officialPosition(approver?.position)}　${route?.approvalDate ? route.approvalDate.replace(/-/g, ".") + "\n" : ""}${approver?.name || ""}`],
          [staff(route?.collaborator) ? `협조자　${officialPosition(staff(route?.collaborator)?.position)}　${staff(route?.collaborator)?.name}` : "", ""],
          [`시행　${draft.number || "번호 미발급"}　( ${formatDate} )`, "접수　　　　　　 (　　　　　)"],
          [`${officeAddress} / http://heducation.co.kr`, ""],
          [`${officeContact}　 /　 ${data.disclosure === "private" ? "비공개" : "공개"}`, ""],
        ];
        const bodyStart = sender - officialBodyText(data).split("\n").length - 1;
        const bodyFont = documentModel.findOrCreateFontId("함초롬바탕");
        lines.forEach((line, index) => {
          if (index) documentModel.splitParagraph(0, index - 1, documentModel.getParagraphLength(0, index - 1));
          if (line) {
            documentModel.insertText(0, index, 0, line);
            if (index >= bodyStart && index < sender - 1) {
              documentModel.applyCharFormat(0, index, 0, documentModel.getParagraphLength(0, index),
                JSON.stringify({ fontSize: 1300, ...(bodyFont >= 0 && { fontId: bodyFont }) }));
            }
          }
        });
        documentModel.insertPicture(0, 0, 0, "[]", logo, 3400, 4437, 590, 770, "png", "화순장애인평생교육원 로고");
        if (this.seal()) {
          const seal = await fetch("/local-office/seal.png", { signal: abort.signal });
          if (!seal.ok) throw new Error("기관 직인을 읽지 못했습니다.");

          documentModel.insertPicture(0, sender, documentModel.getParagraphLength(0, sender), "[]",
            new Uint8Array(await seal.arrayBuffer()), 5000, 5000, 88, 88, "png", "기관 직인");
        }
        const table = JSON.parse(documentModel.createTable(0, sender, documentModel.getParagraphLength(0, sender), footerRows.length, 2));
        if (!table.ok) throw new Error("공문 하단 표를 생성하지 못했습니다.");
        for (const row of [4, 3, 1]) documentModel.mergeTableCells(0, table.paraIdx, table.controlIdx, row, 0, row, 1);
        let cell = 0;
        for (const [row, values] of footerRows.entries()) {
          for (const value of [1, 3, 4].includes(row) ? values.slice(0, 1) : values) {
            if (value) value.split("\n").forEach((line, index, parts) => { if (index) documentModel.splitParagraphInCell(0, table.paraIdx, table.controlIdx, cell, index - 1, parts[index - 1].length); documentModel.insertTextInCell(0, table.paraIdx, table.controlIdx, cell, index, 0, line); });
            cell++;
          }
        }
        bytes = documentModel.exportHwp();
      } finally {
        documentModel.free();
      }
      const filename = (data.title.replace(/[\\/:*?"<>|]/g, "").slice(0, 60) || "새 공문") + ".hwp";
      editor = await mountHangulEditor(dialog.querySelector(".od-hangul-host")!, bytes, filename,
        () => { edited = true; }, { signal: abort.signal });
      status.textContent = "편집기에서 표를 삽입하고 수정본을 한글 파일로 내려받으세요.";
      const save = dialog.querySelector<HTMLButtonElement>("[data-hwp-save]")!;
      save.disabled = false;
      save.onclick = async () => {
        save.disabled = true;
        try {
          const result = await editor!.export();
          if (abort.signal.aborted) return;
          const url = URL.createObjectURL(new Blob([new Uint8Array(result)]));
          const link = document.createElement("a");
          link.href = url;
          link.download = filename;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          await editor!.markSaved();
          edited = false;
          status.textContent = "한글 파일로 내려받았습니다.";
        } catch {
          status.textContent = "한글 파일을 내려받지 못했습니다. 편집 내용을 확인해 주세요.";
        } finally {
          save.disabled = false;
        }
      };
    } catch {
      if (!abort.signal.aborted) status.textContent = "한글 편집기를 열지 못했습니다. 창을 닫고 다시 시도해 주세요.";
    }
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
    if (this.numberLookup) {
      if (!this.context.scope || !this.numberLookup.allowed())
        return '<p class="od-note" role="alert">발급번호를 볼 수 없습니다. 현재 기관과 문서 권한을 확인하세요.</p>';
      return numberLookupView(this.numberLookup, this.snapshot?.documents ?? null, this.error);
    }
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
 ${d && this.tab === "preview" ? `<div class="od-actions"><button type="button" id="od-copy-body">문서24용 본문·붙임 복사</button><button type="button" id="od-copy-whole">공문 전체 복사</button><button type="button" id="od-hangul">한글 편집기 · 표 삽입</button><button type="button" id="od-print">A4 인쇄</button><button type="button" id="od-export">기안 파일로 보관</button></div><p class="od-note">문서24에서 수신기관·제목·붙임파일을 확인해 직접 발송합니다. 이 앱에서 발송은 문서24에서 처리합니다.</p><article class="od-paper"><header><p>“미래를 함께 그려요”</p><img class="od-brand" src="${institutionLogo}" alt="화순장애인평생교육원 로고"><h2>화순장애인평생교육원</h2></header><dl><dt>수신자</dt><dd>${esc(d.data.kind === "internal" ? "내부결재" : d.data.recipient || "수신기관 입력 전")}</dd><dt>(경유)</dt><dd>${esc(d.data.via)}</dd><dt>제목</dt><dd><strong>${esc(d.data.title || "제목 입력 전")}</strong></dd></dl><div class="od-letter-body">${esc(officialBodyText(d.data))}</div><p class="od-sender">화순장애인평생교육원장${this.seal()}</p>${this.officialFooter(d)}</article><details class="od-card"><summary>복사용 본문 직접 선택</summary><textarea id="od-copy-text" readonly rows="10">${esc(officialBodyText(d.data))}</textarea></details>` : ""}
 ${d ? `<section class="od-card od-number"><h2>문서번호</h2><p><strong data-od-next>${esc(this.numberLabel(d))}</strong>${d.number ? "" : this.snapshot?.counters.some(row => row.team === d.data.team && row.year === d.data.year) ? " · 다음 발급 예정" : " · 번호 형식 예시"}</p><p>팀·연도별로 하나의 문서대장을 사용합니다. 내부결재·외부공문은 같은 팀의 번호를 공유하며 복제 문서는 새 번호를 발급받습니다.</p><button type="button" id="od-issue" ${!canSave || d.dirty || !d.revision || !!d.number || frozen ? "disabled" : ""}>기안 등록·문서번호 발급</button><p class="od-note">먼저 공동 임시저장 후 발급합니다. 최초 사용 시 관리자가 기존 문서대장의 마지막 번호를 확인해야 하며, 발급이 결재 완료나 문서24 발송을 뜻하지 않습니다.</p>${this.snapshot?.canConfigure ? `<details><summary>기존 문서대장 마지막 번호 확인·설정</summary><form id="od-counter-form"><label>${draftTeamNames[d.data.team]} ${d.data.year}년 기존 마지막 번호<input name="lastValue" type="number" min="${this.snapshot.counters.find((c) => c.team === d.data.team && c.year === d.data.year)?.lastValue || 0}" max="999999998" required></label><label>확인 근거<input name="reason" maxlength="500" required></label><label class="od-check"><input name="confirmed" type="checkbox" required>기존 문서대장을 확인했습니다.</label><button type="submit" ${frozen ? "disabled" : ""}>확인한 번호 적용</button></form></details>` : ""}</section>` : ""}${this.pending ? '<button type="button" id="od-retry">같은 요청으로 처리 결과 확인</button>' : ""}`;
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
      )}</select></label><label>문서 구분<select name="kind"><option value="internal" ${value.kind === "internal" ? "selected" : ""}>내부결재</option><option value="external" ${value.kind === "external" ? "selected" : ""}>외부 발송 공문 · 문서24</option></select></label><label>작성일<input type="date" name="date" value="${esc(value.date)}" ${d.number ? "readonly" : ""}></label><label>공개 구분<select name="disclosure"><option value="private" ${value.disclosure === "private" ? "selected" : ""}>비공개</option><option value="public" ${value.disclosure === "public" ? "selected" : ""}>공개</option></select></label></section><p class="od-note">아래 A4 문서의 수신자·제목·본문·붙임 위치에 바로 입력하세요. 입력한 내용은 미리보기·복사·기안 보관에 함께 반영됩니다.</p><article class="od-paper od-editable-paper"><header><p>“미래를 함께 그려요”</p><img class="od-brand" src="${institutionLogo}" alt="화순장애인평생교육원 로고"><h2>화순장애인평생교육원</h2></header><dl>${field("recipient", "수신자")}${field("via", "(경유)")}${field("title", "제목")}</dl><section class="od-direct-body"><label>본문<textarea name="body" rows="13" maxlength="50000" placeholder="기안 취지와 1. / 가. / 1) 등 세부 내용을 이 위치에 작성하세요.">${esc(value.body)}</textarea></label><label>붙임 목록<textarea name="attachments" rows="3" maxlength="10000" placeholder="1. 세부 계획(안) 1부.">${esc(value.attachments)}</textarea></label><div class="od-edit-print od-letter-body" data-od-print-body>${esc(officialBodyText(value))}</div></section><p class="od-sender">화순장애인평생교육원장${this.seal()}</p>${this.officialFooter(d)}</article><div data-od-collaborator-picker>${this.collaboratorPicker(d.id)}</div><p class="od-note">붙임 목록은 공문에 적는 제목이며 실제 파일 전송은 아닙니다. 문서24 발송 시 실제 붙임파일을 확인하세요.</p><div class="od-actions"><button type="submit" ${!canSave ? "disabled" : ""}>공동 임시저장</button><button type="button" id="od-copy-body">문서24용 본문·붙임 복사</button><button type="button" id="od-copy-whole">공문 전체 복사</button><button type="button" id="od-hangul">한글 편집기 · 표 삽입</button><button type="button" id="od-print">A4 인쇄</button><button type="button" id="od-export">기안 파일로 보관</button><button type="button" data-od-tab="preview">미리보기·복사</button><button type="button" id="od-duplicate">복제하여 새 기안</button></div></fieldset></form>`;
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
  private bindCollaborator() {
    const input = this.root?.querySelector<HTMLSelectElement>("#od-collaborator");
    if (!input) return;
    input.onchange = () => {
      const route = this.routing.get(this.selected);
      if (!route || (input.value && !this.staff.some(row => row.id === input.value))) return;
      route.collaborator = input.value;
      const footer = this.root?.querySelector(".od-routing");
      if (footer) footer.outerHTML = this.routingFooter(this.selected);
    };
  }
  private bindNumberLookup(lookup: NumberLookup) {
    const root = this.root!;
    const valid = () => this.numberLookup === lookup && root.isConnected && !!this.context.scope && lookup.allowed();
    const input = root.querySelector<HTMLInputElement>("#od-number-filter");
    if (input) input.oninput = () => {
      const area = root.querySelector<HTMLElement>("#od-number-results");
      if (!area || !valid() || !this.snapshot) return;
      lookup.search = input.value;
      area.innerHTML = issuedNumberRows(this.snapshot.documents, lookup.search);
    };
    root.querySelector("#od-number-back")?.addEventListener("click", () => {
      if (valid()) window.history.back();
    });
    root.querySelector("#od-number-retry")?.addEventListener("click", () => {
      if (valid()) void this.refresh();
    });
    root.querySelector("#od-number-compose")?.addEventListener("click", () => {
      if (!valid() || this.busy || this.pending) return;
      this.numberLookup = null;
      this.paint();
      root.querySelector<HTMLButtonElement>("[data-od-tab][aria-pressed=true]")?.focus();
    });
  }
  private bind() {
    if (this.numberLookup) return this.bindNumberLookup(this.numberLookup);
    this.bindCollaborator();
    const root = this.root!;
    root.querySelector<HTMLButtonElement>("#od-hangul")?.addEventListener("click", () => void this.openHangul());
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
      const bodyInput = form.querySelector<HTMLTextAreaElement>('textarea[name="body"]');
      bodyInput?.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
        const cursor = bodyInput.selectionStart;
        if (cursor !== bodyInput.selectionEnd || ![undefined, "\n"].includes(bodyInput.value[cursor])) return;
        const line = bodyInput.value.slice(0, cursor).split("\n").at(-1) ?? "";
        const item = /^(\s*)(\d{1,4}|[가나다라마바사아자차카타파하])([.)])\s+\S/.exec(line);
        if (!item) return;
        const alphabet = "가나다라마바사아자차카타파하";
        const next = /^\d+$/.test(item[2]) ? String(Number(item[2]) + 1) : alphabet[alphabet.indexOf(item[2]) + 1];
        if (!next) return;
        if (bodyInput.value.length + next.length + item[1].length + 3 > bodyInput.maxLength) return;
        event.preventDefault();
        bodyInput.setRangeText(`\n${item[1]}${next}${item[3]} `, cursor, cursor, "end");
        bodyInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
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
        const nextNumber = root.querySelector<HTMLElement>("[data-od-next]");
        if (nextNumber) nextNumber.textContent = this.numberLabel(d);
        const body = root.querySelector<HTMLElement>("[data-od-print-body]");
        if (body) body.textContent = officialBodyText(d.data);
        const dateMirror = root.querySelector<HTMLElement>("[data-od-date]");
        if (dateMirror) dateMirror.textContent = d.data.date.replace(/-/g, ". ") + ".";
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
