import { correctionTargets, markCorrection, readCorrection, writeCorrection, type CorrectionField } from "./journal-correction";
import { escapeText as esc } from "./practical-workspace";
import { journalLimits, journalTextFits } from "./structured-journal";
import { bindJournalGuide } from "./journal-manager-guide";
import { JournalFlex } from "./journal-flex";
import { journalFlexRead } from "./journal-flex-model";
import { JournalPlanner, suggestedSession } from "./journal-planner";
import { JournalReport } from "./journal-report";
import { JournalAdmin } from "./journal-admin";
import { hasJournalLink, removeJournalLink, resolveJournalLink } from "./journal-link";
import { JournalRepository, JournalError, journalPhoto, type JournalScope } from "./journal-repository";
import { weeklyJournal } from "./journal-model";
import { seoulToday } from "./directory-presentation";
import type { JournalCommand, JournalRecord, JournalSnapshot } from "./journal-model";
import { journalDue, journalTimeline, journalEditor, journalResume, journalStamp } from "./journal-editor";
import { journalPaper, type PaperEntry, type PaperMode } from "./journal-paper";
import "./journal-workspace.css";

type Mode = "edit" | "status" | "instructors" | "week" | "mine" | "report" | "flex";
type Photo = { path: string | null; blob?: Blob; url?: string };
const emptyPhoto = ():Photo => ({ path:null });
const errorText = (e:unknown) => e instanceof JournalError ? e.message : "연결을 확인하고 다시 시도해 주세요.";
const labels = { save:"임시저장", save_submit:"저장·제출", submit:"제출", return:"보완 요청", review:"검토 완료", approve:"최종 승인" };

export class JournalWorkspace {
  private root: HTMLElement | null = null;
  private repository!: JournalRepository;
  private data: JournalSnapshot | null = null;
  private mode: Mode = "edit";
  private admin = new JournalAdmin();
  private planner = new JournalPlanner();
  private report = new JournalReport();
  private flex = new JournalFlex();
  get flexOnly() { return !!this.repository?.scope.flexOnly; }
  private selected = "";
  private n = 1;
  private lessonDate = "";
  private topic = "";
  private content = "";
  private reason = "";
  private targets: CorrectionField[] = [];
  private confirmation = "";
  private photos: [Photo,Photo] = [emptyPhoto(),emptyPhoto()];
  private urls = new Map<string,string>();
  private dirty = false;
  private busy = "";
  private conflict = false;
  private photoFailure = false;
  private pending?: { id:string; command:JournalCommand };
  private observer?: ResizeObserver;
  private epoch = 0;
  private suspended = false;
  constructor(private readonly go:(page:string)=>void, private readonly allowed:(page:string)=>boolean) {}
  get mounted() { return !this.suspended && !!this.root?.isConnected; }
  get overviewOnly() { return !!this.repository?.scope.overviewOnly; }
  get hasPendingWork() { return !!(this.dirty || this.reason || this.targets.length || this.pending || this.busy || this.flex.dirty || this.flex.busy); }
  private get program() { return this.data?.programs.find(p => p.id === this.selected); }
  private record(n=this.n) { return this.data?.journals.find(r => r.programId===this.selected && r.session===n); }
  private live(token:number) { return this.mounted && this.epoch===token && this.allowed("교육일지 작업실"); }
  private release() {
    this.observer?.disconnect();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    for (const file of this.photos) if (file.url) URL.revokeObjectURL(file.url);
    this.urls.clear();
    this.photos = [emptyPhoto(),emptyPhoto()];
    this.pending = undefined;
    this.lessonDate = "";
    this.targets = [];
    this.confirmation = this.reason = this.topic = this.content = this.busy = "";
    this.dirty = this.conflict = this.photoFailure = false;
    delete document.body.dataset.sjPrint;
    this.epoch++;
  }
  clear() {
    this.release();
    this.admin.clear();
    this.planner.reset(); this.report.reset(); this.flex.reset();
    this.data = null;
    this.root?.replaceChildren();
    this.root = null;
    this.mode = "edit";
    this.selected = "";
    this.n = 1;
  }
  suspend() {
    this.suspended = true;
    if (this.root) this.root.hidden = true;
    this.epoch++;
    this.busy = "";
  }
  canLeave() {
    if (this.flex.busy) return false;
    if (this.flex.dirty) return window.confirm("저장하지 않은 특강·활동 일지가 있습니다. 저장하지 않고 이동할까요?");
    if (this.busy) { this.message(this.busy); return false; }
    if (this.reason || this.targets.length) return window.confirm("보완 요청을 보내지 않고 이동할까요? 선택한 항목과 메모가 사라집니다.");
    return !this.hasPendingWork || window.confirm("저장하지 않은 내용과 사진은 사라집니다. 저장하지 않고 이동할까요?");
  }
  mount(root: HTMLElement, scope: JournalScope, preview?:()=>void) {
    const prior = this.repository?.scope;
    if (prior?.userId!==scope.userId || prior.projectId!==scope.projectId || prior.instructorId!==scope.instructorId || prior.overviewOnly!==scope.overviewOnly || prior.flexOnly!==scope.flexOnly) this.clear();
    this.root = root;
    this.suspended = false;
    this.repository = new JournalRepository(scope);
    void this.load(preview);
  }
  private async load(preview?:()=>void, discard = false) {
    const token = ++this.epoch, root = this.root!;
    root.hidden = false;
    if (this.flexOnly) {
      // No regular snapshot, course list, roster, attachments or report for support-only accounts.
      const { projectId, userId } = this.repository.scope;
      this.removeLessonAddress();
      this.data = { projectId, actorId:userId, canManage:false, canReview:false, programs:[], instructors:[], journals:[] };
      this.mode = "flex";
      this.render();
      return;
    }
    root.innerHTML = '<h1>교육일지</h1><p role="status">담당 수업을 확인하고 있습니다.</p>';
    try {
      const data = await this.repository.read();
      if (!this.live(token)) return;
      if (data.overviewOnly) {
        this.release();
        this.data = data;
        this.selected = "";
        if (this.mode!=="report") this.mode = "status";
        this.removeLessonAddress();
        this.render();
        return;
      }
      const old = this.program, row = data.programs.find(p=>p.id===this.selected);
      const keep = !discard && this.hasPendingWork && row && old && old.instructorId===row.instructorId;
      if (keep) {
        const latest = data.journals.find(r=>r.programId===this.selected && r.session===this.n);
        if (old.revision !== row.revision || old.assignmentRevision !== row.assignmentRevision ||
          this.record()?.revision !== latest?.revision || !row.canWrite && this.dirty) this.conflict = true;
      }
      if (!data.canManage) {
        if (!this.data || !["week","mine","edit","flex"].includes(this.mode) || this.mode==="edit" && !row) this.mode = "week";
        this.admin.clear();
      }
      this.data = data;
      if (keep) { this.render(); if (this.mode==="edit") void this.fetchPhotos(); return; }
      const target = resolveJournalLink(new URLSearchParams(window.location.search), data);
      if (target === null) { this.unavailableLink(preview); return; }
      if (target) {
        this.open(target.programId, target.session);
        this.focusLesson();
        return;
      }
      const start = row ? {id:row.id,n:this.n} : journalResume(data);
      this.open(start?.id || data.programs[0]?.id || "", start?.n || 1, this.mode);
    } catch (e) {
      if (!this.live(token)) return;
      if (e instanceof JournalError && (e.kind==="denied" || e.kind==="missing") &&
          hasJournalLink(new URLSearchParams(window.location.search))) {
        this.unavailableLink(preview);
        return;
      }
      if (preview && !this.data && e instanceof JournalError && e.kind==="missing") { this.clear(); preview(); return; }
      this.loadError(e);
    }
  }
  private removeLessonAddress() {
    const url = new URL(window.location.href);
    if (!hasJournalLink(url.searchParams)) return;
    removeJournalLink(url.searchParams);
    history.replaceState(history.state, "", url.href);
  }
  private unavailableLink(preview?:()=>void) {
    const root = this.root!, showStatus = this.data?.canManage;
    this.clear();
    this.root = root;
    root.innerHTML = '<div class="jw-frame"><h1>교육일지</h1><section class="jw-card">' +
      '<div class="jw-title"><h2 tabindex="-1">알림의 교육일지를 열 수 없습니다</h2></div>' +
      '<p role="alert">수업 배정이 바뀌었거나 현재 계정으로 볼 수 없는 일지입니다.</p>' +
      '<div><button type="button" class="jw-primary">교육일지 목록으로</button></div></section></div>';
    root.querySelector("button")!.onclick = () => {
      this.removeLessonAddress();
      if (showStatus) this.mode = "status";
      void this.load(preview);
    };
    this.focusLesson();
  }
  private loadError(e:unknown) {
    const root = this.root!;
    if (e instanceof JournalError && e.kind==="denied") {
      this.clear();
      this.root = root;
    }
    root.innerHTML = `<h1>교육일지</h1><p role="alert">${esc(errorText(e))}</p><button type="button">다시 불러오기</button>`;
    root.querySelector("button")!.onclick = () => void this.load();
  }
  private open(id:string, n:number, mode:Mode="edit", confirmation="", proposedDate="") {
    if (this.mode==="flex" && mode!=="flex") this.flex.reset();
    this.release();
    if (this.selected && (mode !== "edit" || this.selected !== id || this.n !== n)) this.removeLessonAddress();
    this.confirmation = confirmation;
    this.selected = id;
    this.mode = mode;
    const rows = this.program && this.data ? journalTimeline(this.data,this.program) : [];
    this.n = rows.some(row=>row.n===n) ? n : 1;
    const record = this.record();
    if (this.program && weeklyJournal(this.program)) {
      const previous = this.record(this.n-1)?.sessionDate;
      let suggested = proposedDate;
      if (!suggested && previous) {
        const next = new Date(previous+"T00:00:00Z");
        next.setUTCDate(next.getUTCDate()+7);
        suggested = next.toISOString().slice(0,10);
      }
      this.lessonDate = record?.sessionDate || suggested;
    }
    this.topic = record?.topic || "";
    this.content = record?.content || "";
    this.photos = [{path:record?.photos[0]||null},{path:record?.photos[1]||null}];
    this.render();
    if (mode==="edit" && this.program) void this.fetchPhotos();
  }
  private navigateLesson(id:string, n:number, proposedDate="") {
    if (!this.canLeave()) return;
    this.open(id,n,"edit","",proposedDate);
    this.focusLesson();
  }
  private focusLesson() {
    const title = this.root?.querySelector<HTMLElement>(".jw-title h2");
    title?.focus({preventScroll:true});
    title?.scrollIntoView({block:"start"});
  }
  private paperEntry = (n:number):PaperEntry => {
    const r = this.record(n);
    const photo = (slot:number) => {
      const file = n===this.n ? this.photos[slot] : undefined;
      return file?.url || this.urls.get((file ? file.path : r?.photos[slot]) || "") || "";
    };
    return { sessionDate:n===this.n && this.program && weeklyJournal(this.program) ? this.lessonDate || null : r?.sessionDate, topic:n===this.n ? this.topic : r?.topic || "", content:n===this.n ? this.content : r?.content || "",
      notes:r?.notes || "", photos:[photo(0),photo(1)] };
  };
  private async download(paths:string[], token:number) {
    const queue = [...new Set(paths)].filter(path=>!this.urls.has(path));
    let failed = false;
    await Promise.all(Array.from({length:Math.min(queue.length,4)},async()=>{
      while (queue.length && this.live(token)) {
        const path = queue.shift()!;
        try {
          const file = await this.repository.download(path);
          if (this.live(token)) this.urls.set(path,URL.createObjectURL(file));
        } catch { failed = true; }
      }
    }));
    if (failed) throw new JournalError("offline","사진을 모두 불러오지 못했습니다.");
  }
  private async fetchPhotos() {
    const token = this.epoch;
    const pair = this.n % 2 ? this.n+1 : this.n-1;
    const paths = [...this.photos.map(file=>file.path), ...this.record(pair)?.photos || []].filter((v):v is string=>!!v);
    if (!paths.length) return;
    try {
      await this.download(paths,token);
      if (!this.live(token)) return;
      this.photoFailure = false;
    } catch {
      if (!this.live(token)) return;
      this.photoFailure = true;
    }
    this.renderPhotos();
    this.update();
  }
  private renderPhotos() {
    const nodes = this.root!.querySelectorAll<HTMLElement>(".jw-photo");
    const {photos} = this.paperEntry(this.n);
    nodes.forEach((label,i)=>{
      if (photos[i] && !label.querySelector("img")) {
        const img = new Image(); img.alt = "교육사진 "+(i+1); img.src = photos[i];
        label.querySelector("input")?.setAttribute("aria-label", "교육사진 "+(i+1)+" 교체");
        label.querySelector("span")?.replaceWith(img);
      } else if (this.photoFailure && this.photos[i].path && !photos[i]) {
        const span = label.querySelector("span"); if (span) span.textContent = "사진 불러오기 실패";
      }
    });
    this.preview();
  }
  private preview() {
    const target = this.root?.querySelector<HTMLElement>(".sj-preview-viewport");
    if (target && this.program) target.innerHTML = journalPaper(this.program,this.n,this.paperEntry);
  }
  private message(text:string, warning=false) {
    const node = this.root?.querySelector<HTMLElement>("[data-jw-message]");
    if (node) { node.textContent = text; node.classList.toggle("jw-warning",warning); }
  }
  private checkDate() {
    const p = this.program, root = this.root;
    const input = root?.querySelector<HTMLInputElement>("[data-lesson-date]");
    if (!root || !input || !p) return true;
    const day = this.lessonDate;
    const other = this.data?.journals.find(j=>j.programId===p.id && j.instructorId===p.instructorId &&
      j.session!==this.n && !!day && j.sessionDate===day);
    const jump = root.querySelector<HTMLButtonElement>("[data-open-duplicate]")!;
    jump.hidden = !other;
    jump.onclick = other ? ()=>this.navigateLesson(p.id,other.session) : null;
    const issue = !day ? "수업한 날짜를 선택하세요." : day>seoulToday() ? "수업일이 되면 저장할 수 있습니다." :
      other ? `같은 날짜에 ${other.session}강이 있습니다. 날짜를 바꾸거나 기존 일지를 열어 주세요.` : "";
    const help = root.querySelector<HTMLElement>("#jw-date-help")!;
    help.textContent = issue || (new Date(day+"T00:00:00Z").getUTCDay()!==p.data.weekday ?
      "정규 요일과 다릅니다. 보강일인지 확인하세요." : "휴강이나 보강이 있었다면 날짜를 수정하세요.");
    help.classList.toggle("jw-warning",!!issue);
    input.setAttribute("aria-invalid",String(!!issue));
    return !issue;
  }
  private update(message="") {
    const root = this.root!, r = this.record();
    const saved = r ? this.n + "강 " + ({draft:"저장 완료",submitted:"제출 완료",returned:this.data?.canManage?"보완 요청 보냄":"보완 요청 도착",reviewed:"검토 완료",approved:"승인 완료"})[r.status] + " · " + journalStamp(r.updatedAt) : "";
    const needsPhoto = this.photos.some(p=>!!p.path && !p.url && !this.urls.has(p.path));
    const incomplete = !this.topic.trim() || !this.content.trim();
    const waiting = this.conflict || !!this.busy || !this.checkDate();
    const writingReason = !!root.querySelector(".jw-reason:not([hidden])");
    const combined = !!root.querySelector("[data-action=save_submit]");
    const validMemo = this.targets.length > 0 && !!this.reason.trim() && writeCorrection(this.targets,this.reason).length <= 500;
    const help = root.querySelector<HTMLElement>("#jw-return-help");
    if (help && writingReason) help.textContent = !this.targets.length ? "고칠 항목을 선택해 주세요." :
      !this.reason.trim() ? "어떻게 고치면 좋을지 메모를 남겨 주세요." :
      validMemo ? `${this.targets.length}곳 선택 · 메모 ${this.reason.length} / 440자` : "메모를 조금 줄여 주세요.";
    const hint = root.querySelector<HTMLElement>("[data-submit-hint]");
    if (hint) {
      const fields = [!this.topic.trim() && "교육주제", !this.content.trim() && "교육 내용"].filter(Boolean);
      const text = !combined && !root.querySelector("[data-action=submit]") || this.busy || this.conflict ? "" :
        needsPhoto ? (this.photoFailure ? "사진을 다시 불러온 뒤 제출해 주세요." : "사진을 확인하고 있습니다.") :
        incomplete ? `${fields.join(", ")} 입력 후 제출할 수 있어요.` :
        combined ? "저장과 동시에 이 강의가 제출돼요. 제출 후에는 보완 요청을 받아야 수정할 수 있어요." :
        this.dirty ? "먼저 임시저장한 뒤 제출해 주세요." : "";
      hint.textContent = text;
      hint.hidden = !text;
    }
    root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button=>{
      const action = button.dataset.action;
      if (action==="save" && combined) button.hidden = !incomplete;
      button.disabled = waiting || (writingReason && (action==="review" || action==="approve")) ||
        (action==="save" ? !this.dirty || combined && !incomplete :
        needsPhoto || (action==="save_submit" ? incomplete : action==="submit" ? this.dirty || !r || incomplete :
          action==="return" && (!writingReason || !validMemo)));
      if (action==="submit" || action==="save") button.classList.toggle("jw-primary",!button.disabled);
    });
    const retry = root.querySelector<HTMLButtonElement>("[data-photo-retry]");
    if (retry) retry.hidden = !this.photoFailure;
    const canEdit = !!root.querySelector("[data-action=save]");
    const receipt = this.confirmation || saved;
    const status = this.conflict ? "다른 곳에서 변경되었습니다. 글을 복사한 뒤 새로 불러오세요." :
      this.busy || message || (this.photoFailure ? [this.dirty ? "저장하지 않은 변경 사항" : receipt,
        needsPhoto ? "이 강의 사진을 불러오지 못했습니다." : "다른 강의 인쇄용 사진을 불러오지 못했습니다."].filter(Boolean).join(" · ") :
      this.dirty ? "저장하지 않은 변경 사항" : receipt || (canEdit ? "한 강씩 작성해 주세요." : "열람 전용"));
    this.message(status, this.conflict || this.photoFailure || this.dirty && !this.busy);
  }
  private async assignManager(instructor: string, manager: string | null, revision: number) {
    const token = this.epoch, data = this.data;
    if (!this.live(token) || this.mode !== "instructors" || !data?.canAssignManagers || this.busy ||
        !data.instructors.some(i => i.id === instructor && (i.managerRevision ?? 0) === revision) ||
        (manager !== null && !data.managers?.some(m => m.id === manager)))
      throw new Error("명부를 다시 불러온 뒤 담당자를 확인해 주세요.");
    this.busy = "담당자를 저장하고 있습니다.";
    try {
      const result = await this.repository.assignManager(instructor,manager,revision);
      if (!this.live(token)) return;
      this.data = result;
      this.render();
      window.dispatchEvent(new Event("journal-status-changed"));
    } catch (error) {
      if (this.live(token)) throw new Error(errorText(error));
    } finally {
      if (this.epoch === token) this.busy = "";
    }
  }
  private render(message="") {
    const data = this.data!, root = this.root!;
    this.observer?.disconnect();
    const role = this.flexOnly ? "flex" : data.overviewOnly ? "overview" : data.canManage ? "manager" : "teacher";
    const tab = (id: Mode, name: string) => {
      // The regular editor and activity log are shared. Administrative views
      // remain subject to their original snapshot and assignment permissions.
      const restricted = id === "status" || id === "report" || id === "instructors";
      return `<button type="button" data-mode="${id}" aria-pressed="${id===this.mode}"${restricted ? " data-admin-only" : ""}>${name}</button>`;
    };
    const editable = data.programs.some(p => p.canWrite);
    const editor = editable ? data.canReview ? "일지 작성·검토" : "일지 작성" : data.canReview ? "일지 검토" : "일지 보기";
    const writing = data.canManage ? tab("edit", editor) :
      tab("week","내 시간표") + tab("mine","내 일지 목록") + (this.mode === "edit" ? tab("edit",editor) : "");
    const general = data.overviewOnly ? "" : `<div class="jw-writing">${writing}${tab("flex","특강·활동 일지")}</div>`;
    const management = data.canManage || data.overviewOnly ? `
      <div class="jw-management" role="group" aria-label="관리자 전용">
        <span class="jw-admin-label" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
            <path d="M12 2 3.5 5.5V11c0 5 3.8 8.8 8.5 11 4.7-2.2 8.5-6 8.5-11V5.5L12 2Z"/><path d="m8.5 11.5 2.4 2.4 4.8-5"/>
          </svg>관리자
        </span>
        ${tab("status","전체 제출 현황")}${tab("report","교육 통계·인쇄")}
        ${data.overviewOnly ? "" : tab("instructors", data.canAssignManagers ? "강사별 담당자" : "강사 명부")}
      </div>` : "";
    root.innerHTML = `<div class="jw-frame">
      <header class="jw-top"><h1>교육일지</h1>
        <button type="button" data-journal-guide aria-haspopup="dialog">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9"><circle cx="12" cy="12" r="9.5"/><path d="M9 9a3 3 0 0 1 6 .2c0 2.1-3 2.3-3 4.3M12 17h.01"/></svg>교육일지 사용법</button>
        ${this.mode==="flex" ? "" : '<button type="button" data-refresh><svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"><path d="M20 10a8 8 0 1 0-.8 6M20 4v6h-6"/></svg>새로고침</button>'}</header>
      ${this.flexOnly ? "" : `<nav class="jw-tabs" aria-label="교육일지 업무">${general}${management}</nav>`}
      <div data-jw-view></div></div><div class="sj-output" aria-hidden="true"></div>`;
    const view = root.querySelector<HTMLElement>("[data-jw-view]")!;
    bindJournalGuide(root,role,data);
    const refresh = root.querySelector<HTMLButtonElement>("[data-refresh]");
    if (refresh) refresh.onclick = () => { if (this.canLeave()) void this.load(undefined,true); };
    root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(b => b.onclick = () => {
      const mode = b.dataset.mode as Mode;
      if (this.mode !== mode && this.canLeave()) {
        this.open(this.selected,this.n,mode);
        const current = root.querySelector<HTMLButtonElement>(".jw-tabs [aria-pressed=true]");
        current?.focus({preventScroll:true});
        current?.scrollIntoView({block:"nearest"});
      }
    });
    if (this.mode==="flex") {
      const token = this.epoch;
      this.flex.render(view, async command => {
        if (!this.live(token) || this.mode!=="flex") throw new Error("교육일지를 다시 열어 주세요.");
        const result = await journalFlexRead(this.repository.scope,command);
        if (!this.live(token)) throw new Error("세션이 변경되었습니다.");
        return result;
      });
      return;
    }
    if (this.mode==="week" || this.mode==="mine") {
      this.planner.render(view,this.mode,data,(id,n,day?:string)=>this.navigateLesson(id,n,day),() => {
        this.open(this.selected,this.n,"mine");
        root.querySelector<HTMLSelectElement>("[data-jp-filter]")?.focus();
      });
      return;
    }
    if (this.mode==="report") {
      this.report.render(view,data);
      return;
    }
    if (this.mode !== "edit") {
      this.admin.mount(view,this.mode,data,(id,n,request?:boolean)=>{
        this.navigateLesson(id,n);
        if (request && this.selected===id && this.n===n) {
          root.querySelector<HTMLButtonElement>("[data-return][aria-expanded=false]")?.click();
        }
      },this.go,this.allowed,
        data.canAssignManagers ? (id,manager,revision)=>this.assignManager(id,manager,revision) : undefined);
      return;
    }
    const p = this.program;
    if (!p) {
      view.innerHTML = `<section class="jw-card"><h2>배정된 수업이 없습니다</h2><p>${data.canManage?"강사에게 수업이 배정됐는지 확인해 주세요.":"교육팀에 계정과 담당 수업 연결을 요청해 주세요."}</p></section>`;
      return;
    }
    view.innerHTML = journalEditor(data,p,this.n,this.paperEntry(this.n),[this.photos[0].path,this.photos[1].path],this.reason,this.targets);
    const viewport = view.querySelector<HTMLElement>(".sj-preview-viewport")!;
    this.observer = new ResizeObserver(()=>viewport.style.setProperty("--sj-scale",String(viewport.clientWidth/(190*96/25.4))));
    this.observer.observe(viewport);
    this.preview();
    const retry = document.createElement("button");
    retry.dataset.photoRetry=""; retry.textContent="사진 다시 불러오기"; retry.onclick=()=>void this.fetchPhotos();
    view.querySelector(".jw-footer")!.append(retry);
    this.bind(view);
    this.update(message);
  }
  private bind(view:HTMLElement) {
    const date = view.querySelector<HTMLInputElement>("[data-lesson-date]");
    if (date) date.oninput = () => {
      this.lessonDate = date.value;
      this.dirty = true;
      this.update(); this.preview();
    };
    const programs = view.querySelector<HTMLSelectElement>("#sj-program")!;
    programs.onchange = () => {
      if (!this.canLeave()) { programs.value = this.selected; return; }
      const row = this.data!.programs.find(p=>p.id===programs.value)!;
      const data = this.data!;
      const next = data.canManage ? journalResume({...data,programs:[row]})?.n : suggestedSession(data, row.id);
      this.open(programs.value,next || 1);
    };
    const sessions = view.querySelector<HTMLSelectElement>("#jw-session")!;
    sessions.onchange = () => { if (this.canLeave()) this.open(this.selected,Number(sessions.value)); else sessions.value = String(this.n); };
    view.querySelectorAll<HTMLButtonElement>("[data-session],[data-step]").forEach(b=> b.onclick = () => {
      if (this.canLeave()) this.open(this.selected,Number(b.dataset.session) || this.n+Number(b.dataset.step));
    });
    const pair = view.querySelector<HTMLButtonElement>("[data-pair-go]");
    if (pair) pair.onclick = () => this.navigateLesson(this.selected,Number(pair.dataset.pairGo));
    const correction = view.querySelector<HTMLButtonElement>("[data-correction]");
    if (correction) correction.onclick = () => this.navigateLesson(correction.dataset.correction!,Number(correction.dataset.lesson));
    const back = view.querySelector<HTMLButtonElement>("[data-back-status]");
    if (back) back.onclick = () => {
      if (!this.canLeave()) return;
      this.open(this.selected,this.n,"status");
      const search = this.root?.querySelector<HTMLInputElement>(".journal-admin input[type=search]");
      search?.focus({preventScroll:true});
      this.root?.querySelector(".jw-tabs")?.scrollIntoView({block:"start"});
    };
    view.querySelectorAll<HTMLTextAreaElement>("[data-sj-field]").forEach(input=>{
      input.oninput = (e) => {
        if (input.readOnly || (e as InputEvent).isComposing) return;
        const key = input.dataset.sjField as "topic" | "content";
        const next = input.value.normalize("NFC").replace(/\t/g," ");
        if (!journalTextFits(next,key)) {
          input.value = this[key];
          this.message(`A4 양식은 ${journalLimits[key].lines}줄, ${journalLimits[key].maximum}자까지 들어갑니다. 이전 입력을 유지했습니다.`,true);
          return;
        }
        this[key] = next;
        view.querySelector(`[data-count="${key}"]`)!.textContent = Array.from(next).length+" / "+journalLimits[key].maximum;
        this.dirty = true;
        this.update(); this.preview();
      };
      input.addEventListener("compositionend", () => input.dispatchEvent(new Event("input")));
    });
    view.querySelectorAll<HTMLInputElement>("[data-photo]").forEach(input=>input.onchange=()=>{
      const file = input.files?.[0]; input.value = "";
      if (file) void this.changePhoto(Number(input.dataset.photo),file);
    });
    view.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach(b=>b.onclick=()=>void this.changePhoto(Number(b.dataset.remove)));
    view.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(b=>b.onclick=()=>void this.command(b.dataset.action as JournalCommand["type"]));
    const reason = view.querySelector<HTMLTextAreaElement>(".jw-reason textarea");
    if (reason) {
      const box = view.querySelector<HTMLElement>(".jw-reason")!;
      const toggle = view.querySelector<HTMLButtonElement>("[data-return]")!;
      const inputs = Array.from(box.querySelectorAll<HTMLInputElement>("[data-correction-field]"));
      const selectFields = () => {
        this.targets = correctionTargets(box);
        markCorrection(view, this.targets);
        this.update();
      };
      inputs.forEach(input => input.onchange = selectFields);
      toggle.onclick=()=>{
        if (!box.hidden && (reason.value.trim() || this.targets.length) &&
            !window.confirm("선택한 항목과 메모를 지우고 보완 요청을 취소할까요?")) return;
        box.hidden = !box.hidden;
        toggle.setAttribute("aria-expanded",String(!box.hidden));
        toggle.textContent = box.hidden ? "보완 요청" : "보완 요청 취소";
        if (box.hidden) {
          this.reason = reason.value = "";
          inputs.forEach(input => input.checked = false);
          selectFields();
          toggle.focus();
        } else {
          this.update();
          inputs[0]?.focus({preventScroll:true});
          box.scrollIntoView({block:"center"});
        }
      };
      reason.oninput=()=>{this.reason=reason.value; this.update();};
    }
    const record = this.record();
    markCorrection(view,record?.status === "returned" ? readCorrection(record.reason).fields : this.targets);
    view.querySelectorAll<HTMLButtonElement>("[data-sj-print]").forEach(b=>b.onclick=()=>void this.print(b.dataset.sjPrint as PaperMode));
  }
  private lock(busy:string) {
    this.busy = busy;
    const frame = this.root?.querySelector<HTMLElement>(".jw-frame");
    if (frame) frame.inert = !!busy;
    if (busy) this.message(busy);
  }
  private async changePhoto(i:number,file?:File) {
    if (this.busy || !this.live(this.epoch)) return;
    const token = this.epoch;
    this.lock("사진을 준비하고 있습니다.");
    try {
      const blob = file ? await journalPhoto(file) : null;
      if (!this.live(token)) return;
      const old = this.photos[i];
      if (old.url) URL.revokeObjectURL(old.url);
      this.photos[i] = blob ? {path:null,blob,url:URL.createObjectURL(blob)} : emptyPhoto();
      this.dirty = true;
      this.lock(""); this.render();
      this.root?.querySelector<HTMLInputElement>(`[data-photo="${i}"]`)?.focus({preventScroll:true});
    } catch (e) {
      if (!this.live(token)) return;
      this.lock("");
      this.message(e instanceof JournalError ? e.message : "사진을 열지 못했습니다. 기존 사진을 유지했습니다.",true);
    }
  }
  private async command(type:JournalCommand["type"]) {
    const token = this.epoch, p = this.program, r = this.record();
    if (!p?.instructorId || !this.live(token) || this.busy || this.conflict) return;
    const writing = type==="save" || type==="save_submit";
    if (type==="save_submit" && (!this.topic.trim() || !this.content.trim() || this.data?.canManage)) return;
    if (type==="return" && (!this.targets.length || !this.reason.trim() || writeCorrection(this.targets,this.reason).length>500)) return;
    if ((writing || type==="submit") && (!p.canWrite || !journalDue(p,this.n) || !this.checkDate())) return;
    if (writing && weeklyJournal(p) && (!r || r.sessionDate!==this.lessonDate) && !this.pending &&
        (new Date(this.lessonDate+"T00:00:00Z").getUTCDay()!==p.data.weekday ||
        Number(this.lessonDate.slice(0,4))!==p.data.academicYear) &&
        !window.confirm(`정규 요일 또는 연도와 다릅니다. ${p.data.title} ${this.n}강을 ${this.lessonDate} 수업으로 ${type==="save_submit"?"저장하고 제출":"임시저장"}할까요?`)) return;
    if ((type==="review" || type==="approve") && this.root?.querySelector(".jw-reason:not([hidden])")) return;
    if (type==="save" && r && !this.pending &&
        !window.confirm(`${p.data.title} · ${this.n}강 (${r.sessionDate || "일정 미정"})에 저장된 글과 사진을 현재 내용으로 바꿀까요?${weeklyJournal(p)?" 저장할 수업일은 "+this.lessonDate+"입니다.":""}`)) return;
    if (!writing && !window.confirm(`${p.data.title} ${this.n}강을 ${labels[type]}할까요?${type==="submit"?" 이 강의만 제출되며, 보완 요청을 받아야 수정할 수 있습니다.":""}`)) return;
    this.lock(labels[type]+" 중입니다.");
    try {
      const base = {programId:p.id,instructorId:p.instructorId,session:this.n,expectedRevision:r?.revision || 0,
        assignmentRevision:p.assignmentRevision,programRevision:p.revision};
      let command:JournalCommand;
      if (writing) {
        for (const photo of this.photos) {
          if (photo.blob && !photo.path) photo.path = await this.repository.upload(p.id,p.instructorId,this.n,photo.blob);
          if (!this.live(token)) return;
        }
        command = {...base,type,...(weeklyJournal(p)?{sessionDate:this.lessonDate}:{}),topic:this.topic,content:this.content,photos:[this.photos[0].path,this.photos[1].path]};
      } else if (type==="return") command = {...base,type,reason:writeCorrection(this.targets,this.reason)};
      else command = {...base,type};
      if (JSON.stringify(this.pending?.command)!==JSON.stringify(command)) this.pending = {id:crypto.randomUUID(),command};
      const snapshot = await this.repository.write(command,this.pending!.id);
      if (!this.live(token)) return;
      this.data = snapshot;
      const saved = this.record();
      if (!saved || saved.revision <= base.expectedRevision ||
          type==="save_submit" && !["submitted","reviewed","approved","returned"].includes(saved.status)) throw new JournalError("conflict","저장 결과를 다시 확인해 주세요.");
      this.lock("");
      if (type !== "save") window.dispatchEvent(new Event("journal-status-changed"));
      const result = type==="return" ? "보완 요청 보냄" : type==="review" ? "검토 완료" :
        type==="save_submit" && saved.status==="returned" ? "보완 요청 도착" :
        type==="save_submit" && r?.status==="returned" ? "다시 제출 완료" : labels[type]+" 완료";
      this.open(this.selected,this.n,"edit",`${this.n}강 ${result} · ${journalStamp(saved.updatedAt)}`);
    } catch (e) {
      if (!this.live(token)) return;
      this.lock("");
      if (e instanceof JournalError && e.kind==="denied") { this.loadError(e); return; }
      this.conflict = e instanceof JournalError && e.kind==="conflict";
      if (e instanceof JournalError && e.kind!=="offline") this.pending = undefined;
      this.update();
      this.message(errorText(e),true);
    }
  }
  private async print(mode:PaperMode) {
    const p = this.program, token = this.epoch;
    if (!p || !this.data?.canManage || this.busy || !this.live(token)) return;
    if (this.dirty || this.pending) { this.message("먼저 변경한 내용을 저장해 주세요.",true); return; }
    this.lock("인쇄할 사진을 확인하고 있습니다.");
    const target = this.root!.querySelector<HTMLElement>(".sj-output")!;
    try {
      const records = this.data.journals.filter(r=>r.programId===p.id && (mode!=="single" || Math.ceil(r.session/2)===Math.ceil(this.n/2)));
      await this.download(records.flatMap(r=>r.photos).filter((s):s is string=>!!s),token);
      if (!this.live(token)) return;
      target.innerHTML = journalPaper(p,this.n,this.paperEntry,mode,records.map(r=>r.session));
      await Promise.all(Array.from(target.querySelectorAll("img"),img=>img.decode()));
      if (!this.live(token)) return;
      document.body.dataset.sjPrint=mode; window.print();
      this.message("인쇄 창을 닫았습니다.");
    } catch {
      if (this.live(token)) this.message("사진을 모두 확인하지 못해 인쇄를 중단했습니다. 다시 시도해 주세요.",true);
    } finally {
      if (this.live(token)) {
        delete document.body.dataset.sjPrint;
        target.replaceChildren();
        this.lock("");
      }
    }
  }
}
