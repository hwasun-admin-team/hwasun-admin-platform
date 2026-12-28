import { seoulToday } from "./directory-presentation";
import { educationSearchText } from "./education-order";
import { escapeText as esc } from "./practical-workspace";
import { createDutySearch } from "./shared-duty-search";
import { FlexAccessError, type FlexCommand, type FlexItem, type FlexSnapshot } from "./journal-flex-model";
import { correctionNote, correctionPicker, correctionTargets, markCorrection,
  readCorrection, writeCorrection, type CorrectionField } from "./journal-correction";
import "./journal-flex.css";

type Read = (command?: FlexCommand) => Promise<FlexSnapshot>;
const kinds: FlexItem["kind"][] = ["특강", "교육보조", "자원봉사"];
const labels = { draft: "임시저장", submitted: "검토 대기", returned: "보완 요청", reviewed: "검토 완료" };
// The activity kind is fixed for some authors. Only offer fields every author can edit.
const targets: readonly CorrectionField[] = ["title", "date", "time", "topic", "content"];
const forcedKind = (role: string) => role === "volunteer" ? "자원봉사" : role === "instructor" ? "특강" : null;
const byDate = (a: FlexItem, b: FlexItem) => b.date.localeCompare(a.date) || b.startTime.localeCompare(a.startTime);
const status = (row: FlexItem) => row.status === "draft" && row.date > seoulToday() ? "예정 · 임시저장" : labels[row.status];
const when = (row: FlexItem) => esc(`${row.date} · ${row.startTime}–${row.endTime}`);
const hint = (e: unknown) => e instanceof Error && e.message ? e.message : "연결을 확인하고 다시 시도해 주세요.";

// Rank only permitted display fields. Never use a search match as a record key.
function ranked<T>(rows: T[], query: string, fields: (row: T) => string[]) {
  const match = createDutySearch(query);
  if (!match) return rows;
  const key = educationSearchText(query);
  return rows.map(row => {
    const values = fields(row);
    const score = Math.min(...values.map(value => {
      const text = educationSearchText(value);
      return text === key ? 0 : text.startsWith(key) ? 1 : text.includes(key) ? 2 : match(value) ? 3 : Infinity;
    }));
    return { row, score: Number.isFinite(score) ? score : match(...values) ? 4 : Infinity };
  }).filter(entry => Number.isFinite(entry.score)).sort((a, b) => a.score - b.score).map(entry => entry.row);
}

type Fields = Pick<FlexItem, "kind" | "title" | "date" | "startTime" | "endTime" | "topic" | "content">;
const fields: (keyof Fields)[] = ["kind", "title", "date", "startTime", "endTime", "topic", "content"];
function initial(role: string, row?: FlexItem): Fields {
  return {
    kind: forcedKind(role) ?? row?.kind ?? "특강", title: row?.title ?? "", date: row?.date ?? seoulToday(),
    startTime: row?.startTime ?? "", endTime: row?.endTime ?? "", topic: row?.topic ?? "", content: row?.content ?? "",
  };
}

export class JournalFlex {
  private panel?: HTMLElement;
  private read!: Read;
  private data?: FlexSnapshot;
  private epoch = 0;
  private pending = false;
  private selected?: FlexItem;
  private newId = "";
  private original = initial("");
  private draft = initial("");
  private reason = "";
  private targets: CorrectionField[] = [];
  private query = "";
  get busy() { return this.pending; }
  get dirty() { return !!this.reason || !!this.targets.length || fields.some(field => this.original[field] !== this.draft[field]); }

  reset() {
    this.epoch++;
    this.panel?.replaceChildren();
    this.panel = undefined;
    this.data = this.selected = undefined;
    this.newId = this.reason = this.query = "";
    this.targets = [];
    this.original = this.draft = initial("");
    this.pending = false;
  }

  render(panel: HTMLElement, read: Read): void {
    if (this.panel === panel && panel.querySelector(".journal-flex")) return;
    if (this.panel !== panel) this.panel?.replaceChildren();
    this.panel = panel;
    this.read = read;
    this.pending = false;
    panel.innerHTML = '<section class="journal-flex"><p role="status">특강·활동 일지를 불러오고 있습니다.</p></section>';
    void this.load(false);
  }

  private async load(discard: boolean) {
    const panel = this.panel!, token = ++this.epoch;
    try {
      const data = await this.read();
      if (token !== this.epoch || !panel.isConnected) return;
      const same = data.actorId === this.data?.actorId && data.projectId === this.data?.projectId && data.role === this.data?.role;
      this.data = data;
      if (!same) this.query = "";
      const current = same && this.selected ? this.rows().find(row => row.id === this.selected!.id) : undefined;
      if (same && !discard && this.dirty && (!this.selected || current) &&
          (this.selected && !this.selected.mine ? data.canReview : data.canWrite)) {
        // Keep the original revision for an in-progress edit across a shell redraw.
        this.draw();
        return;
      }
      this.choose(current, false);
    } catch (error) {
      if (token !== this.epoch || !panel.isConnected) return;
      if (error instanceof FlexAccessError) { this.denied(panel); return; }
      if (panel.querySelector("[data-flex-message]")) {
        this.lock(false);
        this.message(hint(error), true);
      } else {
        panel.innerHTML = `<section class="journal-flex"><p role="alert">${esc(hint(error))}</p>
          <button type="button" data-flex-refresh>다시 불러오기</button></section>`;
        panel.querySelector("button")!.onclick = () => void this.load(false);
      }
    }
  }

  private denied(panel: HTMLElement) {
    this.reset();
    this.panel = panel;
    panel.innerHTML = '<section class="journal-flex"><p role="alert">특강·활동 일지 접근 권한이 바뀌었습니다. 로그인 계정과 메뉴 권한을 확인해 주세요.</p>' +
      '<button type="button" data-flex-refresh>권한 다시 확인</button></section>';
    const retry = panel.querySelector("button")!;
    retry.onclick = () => { retry.disabled = true; void this.load(false); };
    retry.focus();
  }

  private rows() {
    return this.data!.items.filter(row => row.mine === true || (this.data!.canReview && row.mine === false && (row.status === "submitted" || row.status === "reviewed")));
  }

  private choose(item?: FlexItem, focus = true) {
    this.selected = item;
    this.newId = !item && this.data!.canWrite ? crypto.randomUUID() : "";
    this.original = initial(this.data!.role, item);
    this.draft = { ...this.original };
    this.reason = "";
    this.targets = [];
    this.pending = false;
    this.draw();
    if (focus) {
      const target = this.panel!.querySelector<HTMLElement>("[data-flex-heading]");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
    }
  }

  private get editable() {
    const row = this.selected;
    return !!this.data?.canWrite && (!row || row.mine && (row.status === "draft" || row.status === "returned"));
  }

  private get reviewable() {
    const row = this.selected;
    return !!this.data?.canReview && row?.mine === false && row.status === "submitted";
  }

  private leave() {
    return !this.busy && (!this.dirty || window.confirm("저장하지 않은 입력 내용이 사라집니다. 계속할까요?"));
  }

  private message(text: string, error = false) {
    const message = this.panel!.querySelector<HTMLElement>("[data-flex-message]")!;
    message.setAttribute("role", error ? "alert" : "status");
    message.textContent = text;
    if (text && !this.pending) message.scrollIntoView({ block: "nearest" });
  }

  private lock(busy: boolean) {
    this.pending = busy;
    const body = this.panel!.querySelector<HTMLElement>(".jf-body")!;
    body.inert = busy;
    body.setAttribute("aria-busy", String(busy));
  }

  private editor() {
    const row = this.selected;
    if (!row && !this.editable) return '<p data-flex-heading tabindex="-1">목록에서 일지를 선택하세요.</p>';
    const title = row ? esc(row.title) : "새 일지 작성";
    const header = `<div class="jf-line"><h3 data-flex-heading tabindex="-1"${this.editable ? "" : ' data-correct-area="title"'}>${title}</h3>
      ${row ? `<span class="jw-badge" data-state="${esc(row.status)}">${status(row)}</span>` : ""}</div>`;
    const reason = row?.status === "returned" ? correctionNote(row.reason) : "";
    if (!this.editable && row) return `${header}
      <div class="jf-sub"><p>${esc(row.author)} · ${esc(row.kind)}</p>
        <div class="jf-when"><span data-correct-area="date">${esc(row.date)}</span>
        <span data-correct-area="time">${esc(row.startTime)}–${esc(row.endTime)}</span></div></div>
      ${reason}<div data-correct-area="topic"><strong>교육주제</strong><p class="jf-text">${esc(row.topic) || "—"}</p></div>
      <div data-correct-area="content"><strong>교육 내용 및 특이사항</strong><p class="jf-text">${esc(row.content) || "—"}</p></div>
      ${this.reviewable ? `<div class="jf-actions"><button type="button" data-flex-action="review" class="jw-primary">검토 완료</button>
        <button type="button" data-flex-return aria-expanded="false" aria-controls="jf-reason">보완 요청</button></div>
        <div hidden id="jf-reason">
          ${correctionPicker(targets, this.targets)}
          <label>보완 메모<textarea name="reason" maxlength="500" rows="3" aria-describedby="jf-reason-hint"
            placeholder="예) 활동 내용을 한 줄 더 적어 주세요.">${esc(this.reason)}</textarea></label>
          <small id="jf-reason-hint" data-flex-reason-hint aria-live="polite"></small>
          <button type="button" data-flex-action="return" class="jw-primary" disabled>보완 요청 보내기</button></div>` : ""}`;
    const d = this.draft;
    const fixed = forcedKind(this.data!.role);
    return `${header}${reason}
      <div class="jf-pair"><label>활동 구분<select name="kind" ${fixed ? "disabled" : ""}>
        ${(fixed ? [fixed] : kinds).map(kind => `<option${d.kind === kind ? " selected" : ""}>${kind}</option>`).join("")}
      </select></label><label data-correct-area="date">수업일<input type="date" name="date" required value="${esc(d.date)}"></label></div>
      <div><label data-correct-area="title">수업명<input name="title" type="text" required maxlength="100" autocomplete="off" placeholder="수업명 직접 입력" value="${esc(d.title)}"></label>
        <div data-flex-titles></div></div>
      <div class="jf-pair" data-correct-area="time"><label>시작 시각<input name="startTime" type="time" required value="${esc(d.startTime)}"></label>
        <label>종료 시각<input name="endTime" type="time" required value="${esc(d.endTime)}"></label></div>
      <div data-flex-duplicate></div>
      <label data-correct-area="topic">교육주제<input type="text" name="topic" maxlength="40" value="${esc(d.topic)}" placeholder="최대 40자"></label>
      <label data-correct-area="content">교육 내용 및 특이사항<textarea name="content" rows="5" maxlength="252" placeholder="최대 252자">${esc(d.content)}</textarea></label>
      <small data-flex-hint></small>
      <div class="jf-actions"><button type="button" data-flex-action="save">임시저장</button>
        <button type="button" data-flex-action="save_submit" class="jw-primary">${row?.status === "returned" ? "수정하고 다시 제출" : "저장하고 제출"}</button></div>`;
  }

  private myProgress(data: FlexSnapshot) {
    // Reviewers also see other people's submissions in the list.
    const mine = data.items.filter(item => item.mine);
    if (!mine.length) return "";
    const submitted = mine.filter(item => item.status === "submitted" || item.status === "reviewed").length;
    return `<section class="jf-progress" aria-label="내 활동 일지 현황">
      <strong>내 활동 일지</strong>
      <span>제출 <b>${submitted}건</b></span>
      <span>작성 중 <b>${mine.filter(item => item.status === "draft").length}건</b></span>
      <span>보완 요청 <b>${mine.filter(item => item.status === "returned").length}건</b></span>
    </section>`;
  }

  private draw() {
    const panel = this.panel!, data = this.data!;
    panel.innerHTML = `<section class="journal-flex" aria-label="특강·활동 일지">
      <div class="jf-line"><h2>특강·활동 일지</h2>
        <button type="button" data-flex-refresh>새로고침</button></div>
      <p class="jf-sub">특강·교육보조·자원봉사는 사진 없이 기록해요. 정규 수업과 따로 집계해요.</p>
      ${this.myProgress(data)}
      <p data-flex-message role="status"></p>
      <div class="jf-body">
        <form data-flex-form class="jw-card jf-editor" autocomplete="off">${this.editor()}</form>
        <aside class="jw-card jf-library" aria-label="일지 목록">
          <div class="jf-line"><h3>일지 목록</h3>
            ${data.canWrite ? '<button type="button" data-flex-new>새 일지 작성</button>' : ""}</div>
          <div class="jf-search"><label>일지 찾기<input type="search" autocomplete="off" maxlength="100" value="${esc(this.query)}"
            placeholder="${data.canReview ? "수업명, 날짜, 작성자" : "수업명, 날짜"}"></label>
            <button type="button" data-flex-clear>검색 지우기</button></div>
          <div data-flex-lists></div>
        </aside>
      </div>
    </section>`;
    const form = panel.querySelector<HTMLFormElement>("[data-flex-form]")!;
    form.onsubmit = e => e.preventDefault();
    if (this.selected?.status === "returned") markCorrection(form, readCorrection(this.selected.reason).fields);
    const reason = form.querySelector<HTMLTextAreaElement>("[name=reason]");
    if (reason) {
      const box = form.querySelector<HTMLElement>("#jf-reason")!;
      const toggle = form.querySelector<HTMLButtonElement>("[data-flex-return]")!;
      const send = form.querySelector<HTMLButtonElement>("[data-flex-action=return]")!;
      const review = form.querySelector<HTMLButtonElement>("[data-flex-action=review]")!;
      const hint = box.querySelector<HTMLElement>("[data-flex-reason-hint]")!;
      const validate = (event?: Event) => {
        if (event?.target !== reason) {
          this.targets = correctionTargets(box);
          markCorrection(form, this.targets);
        }
        this.reason = reason.value;
        const problem = this.correctionProblem();
        hint.textContent = problem;
        send.disabled = !!problem;
      };
      const expand = (open: boolean) => {
        box.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        toggle.textContent = open ? "보완 요청 취소" : "보완 요청";
        review.disabled = open;
        if (open) validate();
        else {
          this.targets = [];
          this.reason = reason.value = "";
          box.querySelectorAll<HTMLInputElement>("[data-correction-field]").forEach(field => field.checked = false);
          markCorrection(form, []);
          send.disabled = true;
        }
      };
      expand(this.dirty);
      toggle.onclick = () => {
        if (!box.hidden && !this.leave()) return;
        expand(box.hidden);
        if (!box.hidden) box.querySelector<HTMLInputElement>("[data-correction-field]")?.focus();
      };
      box.oninput = validate;
    }
    if (this.editable) {
      const edit = (event: Event) => {
        const field = event.target as HTMLInputElement;
        const key = field.name as keyof Fields;
        if (!fields.includes(key)) return;
        if (key === "kind") this.draft.kind = forcedKind(data.role) ?? (field.value as FlexItem["kind"]);
        else this.draft[key] = field.value;
        if (key === "title" && !(event as InputEvent).isComposing) this.suggest(form);
        this.validate(form);
      };
      form.oninput = edit;
      form.addEventListener("compositionend", edit);
      this.suggest(form);
      this.validate(form);
    }
    const search = panel.querySelector<HTMLInputElement>("[type=search]")!;
    const find = () => { this.query = search.value; this.lists(); };
    search.oninput = e => { if (!(e as InputEvent).isComposing) find(); };
    search.addEventListener("compositionend", find);
    panel.querySelector<HTMLElement>(".journal-flex")!.onclick = event => {
      const button = (event.target as Element).closest("button");
      if (!button || button.disabled || this.busy || panel !== this.panel) return;
      const { flexOpen, flexExisting, flexAction, flexNew, flexRefresh, flexClear, flexTitle } = button.dataset;
      if (flexClear !== undefined) { search.value = ""; find(); search.focus(); return; }
      if (flexTitle !== undefined) {
        const title = form.querySelector<HTMLInputElement>("[name=title]")!;
        title.value = this.draft.title = flexTitle;
        this.suggest(form);
        this.validate(form);
        title.focus();
        return;
      }
      if (flexAction) { void this.command(flexAction as FlexCommand["type"], form); return; }
      if (flexRefresh !== undefined) {
        if (this.leave()) { this.lock(true); this.message("다시 불러오고 있습니다."); void this.load(true); }
        return;
      }
      if (flexNew !== undefined && data.canWrite && this.leave()) { this.choose(); return; }
      const id = flexOpen ?? flexExisting;
      if (!id) return;
      if (id === this.selected?.id) { form.querySelector<HTMLElement>("[data-flex-heading]")?.focus(); return; }
      const row = this.rows().find(r => r.id === id);
      if (row && this.leave()) this.choose(row);
    };
    this.lists();
  }

  private lists() {
    const all = this.rows().sort(byDate);
    const results = ranked(all, this.query, r => [r.title, r.date, r.kind, r.author]);
    const section = (key: "mine" | "submitted" | "reviewed") => {
      const mine = key === "mine";
      const items = results.filter(row => mine ? row.mine : !row.mine && row.status === key);
      const title = mine ? "내 일지" : labels[key];
      const empty = this.query ? "검색 결과가 없습니다." : mine ? "아직 작성한 일지가 없습니다."
        : key === "submitted" ? "검토할 일지가 없습니다." : "검토 완료한 일지가 없습니다.";
      return `<section class="jf-list" aria-label="${title}">
        <h4 aria-live="polite">${title} <span>${items.length}건</span></h4>
        <div>${items.length ? items.map(row => `<button type="button" data-flex-open="${esc(row.id)}" ${row.id === this.selected?.id ? 'aria-current="true"' : ""}>
          <span class="jf-line"><strong>${esc(row.title)}</strong><span class="jw-badge" data-state="${esc(row.status)}">${status(row)}</span></span>
          <small>${mine ? "" : esc(row.author) + " · "}${esc(row.kind)} · ${when(row)}</small>
        </button>`).join("") : `<small>${empty}</small>`}</div></section>`;
    };
    this.panel!.querySelector("[data-flex-lists]")!.innerHTML = (this.data!.canReview ? section("submitted") : "") +
      (this.data!.canWrite || all.some(row => row.mine) ? section("mine") : "") +
      (this.data!.canReview ? section("reviewed") : "");
  }

  private suggest(form: HTMLFormElement) {
    const titles = [...new Set(this.data!.items.filter(r => r.mine).sort(byDate).map(row => row.title))];
    if (!titles.length) return;
    const hits = ranked(titles, this.draft.title, title => [title]);
    const host = form.querySelector<HTMLElement>("[data-flex-titles]")!;
    host.innerHTML = `<small role="status">내가 쓴 수업명 ${hits.length}개</small>
      ${hits.slice(0, 4).map(title => `<button type="button" data-flex-title="${esc(title)}">${esc(title)}</button>`).join("")}`;
  }

  private duplicate() {
    const d = this.draft;
    return this.data!.items.find(row => row.mine && row.id !== this.selected?.id &&
      educationSearchText(row.title) === educationSearchText(d.title) && row.date === d.date && row.startTime === d.startTime);
  }

  private validate(form: HTMLFormElement) {
    const d = this.draft;
    const duplicate = this.duplicate();
    const duplicateBox = form.querySelector<HTMLElement>("[data-flex-duplicate]")!;
    duplicateBox.innerHTML = duplicate ? `<p role="alert">이 수업명과 시작 시각으로 작성한 일지가 있습니다.</p>
      <button type="button" data-flex-existing="${esc(duplicate.id)}">기존 일지 열기</button>` : "";
    const schedule = !d.title.trim() || !d.date || !d.startTime || !d.endTime ? "수업명과 수업일, 시작·종료 시각을 입력하세요."
      : d.endTime <= d.startTime ? "종료 시각은 시작 시각보다 늦어야 합니다." : "";
    const missing = this.submissionProblem();
    form.querySelector("[data-flex-hint]")!.textContent = schedule || (duplicate ? "" : missing);
    const draft = form.querySelector<HTMLButtonElement>("[data-flex-action=save]")!;
    const submit = form.querySelector<HTMLButtonElement>("[data-flex-action=save_submit]")!;
    draft.hidden = !missing;
    draft.disabled = !!schedule || !!duplicate || !this.dirty || !missing;
    submit.disabled = !!schedule || !!duplicate || !!missing;
  }

  private submissionProblem() {
    const d = this.draft;
    if (d.date > seoulToday()) return "예정된 활동은 임시저장하고 활동한 날부터 제출하세요.";
    if (!d.topic.trim() || !d.content.trim()) return "교육주제와 내용을 모두 쓰면 저장과 제출을 한 번에 할 수 있어요.";
    return "";
  }

  private correctionProblem() {
    if (!this.targets.length) return "보완할 부분을 한 곳 이상 선택하세요.";
    if (!this.reason.trim()) return "어떻게 고치면 좋을지 적어 주세요.";
    if (Array.from(writeCorrection(this.targets, this.reason)).length > 500) return "선택한 부분과 메모를 합해 500자까지 보낼 수 있어요. 메모를 줄여 주세요.";
    return "";
  }

  private async command(type: FlexCommand["type"], form: HTMLFormElement) {
    if (this.busy) return;
    const row = this.selected, d = this.draft;
    const writing = type === "save" || type === "save_submit";
    if (writing) {
      if (!this.editable || this.duplicate() || !form.reportValidity() || !d.title.trim() || d.endTime <= d.startTime) return;
      const incomplete = !!this.submissionProblem();
      if (type === "save_submit" ? incomplete : !this.dirty || !incomplete) return;
    } else {
      if (!this.reviewable || (type === "return" ? this.correctionProblem() : form.querySelector("#jf-reason:not([hidden])"))) return;
      const action = type === "return" ? "보완 요청을 보낼까요?" : "검토를 마칠까요?";
      if (!window.confirm(`${d.date} ${d.title} · ${action}`)) return;
    }
    const command: FlexCommand = { type, id: row?.id ?? this.newId, expectedRevision: row?.revision ?? 0 };
    if (writing) Object.assign(command, d, { title: d.title.trim() });
    if (type === "return") command.reason = writeCorrection(this.targets, this.reason);
    const token = ++this.epoch;
    this.lock(true);
    this.message("처리하고 있습니다.");
    try {
      const result = await this.read(command);
      if (token !== this.epoch || !this.panel?.isConnected) return;
      if (result.projectId !== this.data?.projectId || result.actorId !== this.data.actorId || result.role !== this.data.role) {
        this.denied(this.panel);
        return;
      }
      const saved = result.items.find(item => item.mine && item.id === command.id);
      if (writing && (!saved || saved.revision <= command.expectedRevision ||
          type === "save_submit" && saved.status !== "submitted")) {
        throw new Error("저장 결과를 확인하지 못했습니다. 입력 내용을 확인하고 다시 시도해 주세요.");
      }
      this.data = result;
      this.choose(saved, false);
      this.message(type === "return" ? "보완 요청을 보냈습니다." : type === "review" ? "검토를 완료했습니다." :
        type === "save_submit" ? "일지를 저장하고 제출했습니다." : "일지를 임시저장했습니다.");
    } catch (error) {
      if (token !== this.epoch || !this.panel?.isConnected) return;
      if (error instanceof FlexAccessError) { this.denied(this.panel); return; }
      this.lock(false);
      this.message(hint(error), true);
    }
  }
}
