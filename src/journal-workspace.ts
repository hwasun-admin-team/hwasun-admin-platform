import { escapeText as esc } from "./practical-workspace";
import { journalLimits, journalTextFits } from "./structured-journal";
import { JournalAdmin } from "./journal-admin";
import { JournalRepository, JournalError, journalPhoto, type JournalScope } from "./journal-repository";
import type { JournalCommand, JournalRecord, JournalSnapshot } from "./journal-model";
import { journalDue, journalTimeline, journalEditor, journalResume, journalStamp } from "./journal-editor";
import { journalPaper, type PaperEntry, type PaperMode } from "./journal-paper";
import "./journal-workspace.css";

type Mode = "edit" | "status" | "instructors";
type Photo = { path: string | null; blob?: Blob; url?: string };
const emptyPhoto = ():Photo => ({ path:null });
const errorText = (e:unknown) => e instanceof JournalError ? e.message : "연결을 확인하고 다시 시도해 주세요.";
const labels = { save:"저장", submit:"제출", return:"보완 요청", review:"검토 완료", approve:"최종 승인" };

export class JournalWorkspace {
  private root: HTMLElement | null = null;
  private repository!: JournalRepository;
  private data: JournalSnapshot | null = null;
  private mode: Mode = "edit";
  private admin = new JournalAdmin();
  private selected = "";
  private n = 1;
  private topic = "";
  private content = "";
  private reason = "";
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
  get hasPendingWork() { return !!(this.dirty || this.reason || this.pending || this.busy); }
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
    this.reason = this.topic = this.content = this.busy = "";
    this.dirty = this.conflict = this.photoFailure = false;
    delete document.body.dataset.sjPrint;
    this.epoch++;
  }
  clear() {
    this.release();
    this.admin.clear();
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
    if (this.busy) { this.message(this.busy); return false; }
    return !this.hasPendingWork || window.confirm("저장하지 않은 내용과 사진은 사라집니다. 저장하지 않고 이동할까요?");
  }
  mount(root: HTMLElement, scope: JournalScope, preview?:()=>void) {
    const prior = this.repository?.scope;
    if (prior?.userId!==scope.userId || prior.projectId!==scope.projectId || prior.instructorId!==scope.instructorId) this.clear();
    this.root = root;
    this.suspended = false;
    this.repository = new JournalRepository(scope);
    void this.load(preview);
  }
  private async load(preview?:()=>void, discard = false) {
    const token = ++this.epoch, root = this.root!;
    root.hidden = false;
    root.innerHTML = '<h1>교육일지</h1><p role="status">담당 수업을 확인하고 있습니다.</p>';
    try {
      const data = await this.repository.read();
      if (!this.live(token)) return;
      const old = this.program, row = data.programs.find(p=>p.id===this.selected);
      const keep = !discard && this.hasPendingWork && row && old && old.instructorId===row.instructorId;
      if (keep) {
        const latest = data.journals.find(r=>r.programId===this.selected && r.session===this.n);
        if (old.revision !== row.revision || old.assignmentRevision !== row.assignmentRevision ||
          this.record()?.revision !== latest?.revision || !row.canWrite && this.dirty) this.conflict = true;
      }
      this.data = data;
      if (!data.canManage) { this.mode = "edit"; this.admin.clear(); }
      if (keep) { this.render(); void this.fetchPhotos(); return; }
      const start = row ? {id:row.id,n:this.n} : journalResume(data);
      this.open(start?.id || data.programs[0]?.id || "", start?.n || 1, this.mode);
    } catch (e) {
      if (!this.live(token)) return;
      if (preview && !this.data && e instanceof JournalError && e.kind==="missing") { this.clear(); preview(); return; }
      this.loadError(e);
    }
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
  private open(id:string, n:number, mode:Mode="edit") {
    this.release();
    this.selected = id;
    this.mode = mode;
    const rows = this.program && this.data ? journalTimeline(this.data,this.program) : [];
    this.n = rows.some(row=>row.n===n) ? n : 1;
    const record = this.record();
    this.topic = record?.topic || "";
    this.content = record?.content || "";
    this.photos = [{path:record?.photos[0]||null},{path:record?.photos[1]||null}];
    this.render();
    if (mode==="edit" && this.program) void this.fetchPhotos();
  }
  private paperEntry = (n:number):PaperEntry => {
    const r = this.record(n);
    const photo = (slot:number) => {
      const file = n===this.n ? this.photos[slot] : undefined;
      return file?.url || this.urls.get((file ? file.path : r?.photos[slot]) || "") || "";
    };
    return { sessionDate:r?.sessionDate, topic:n===this.n ? this.topic : r?.topic || "", content:n===this.n ? this.content : r?.content || "",
      notes:r?.notes || "", photos:[photo(0),photo(1)] };
  };
  private async download(paths:string[], token:number) {
    const queue = [...new Set(paths)].filter(path=>!this.urls.has(path));
    await Promise.all(Array.from({length:Math.min(queue.length,4)},async()=>{
      while (queue.length && this.live(token)) {
        const path = queue.shift()!;
        const file = await this.repository.download(path);
        if (this.live(token)) this.urls.set(path,URL.createObjectURL(file));
      }
    }));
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
  private update(message="") {
    const root = this.root!, r = this.record();
    const saved = r ? this.n + "강 " + ({draft:"저장 완료",submitted:"제출 완료",returned:"보완 중",reviewed:"검토 완료",approved:"승인 완료"})[r.status] + " · " + journalStamp(r.updatedAt) : "";
    const needsPhoto = this.photos.some(p=>!!p.path && !p.url && !this.urls.has(p.path));
    const incomplete = !this.topic.trim() || !this.content.trim();
    const waiting = this.conflict || !!this.busy;
    root.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(button=>{
      const action = button.dataset.action;
      button.disabled = waiting || (action==="save" ? !this.dirty :
        needsPhoto || (action==="submit" ? this.dirty || !r || incomplete : action==="return" && !this.reason.trim()));
      if (action==="submit") button.classList.toggle("jw-primary",!button.disabled);
      if (action==="save") button.classList.toggle("jw-primary",!button.disabled);
    });
    const retry = root.querySelector<HTMLButtonElement>("[data-photo-retry]");
    if (retry) retry.hidden = !this.photoFailure;
    const canEdit = !!root.querySelector("[data-action=save]");
    const status = this.conflict ? "다른 곳에서 변경되었습니다. 글을 복사한 뒤 새로 불러오세요." :
      this.busy || message || (this.photoFailure ? "사진을 불러오지 못했습니다. 다시 시도해 주세요." :
      this.dirty ? "저장하지 않은 변경 사항" : saved || (canEdit ? "한 강씩 저장하고 나중에 이어 쓸 수 있어요." : "열람 전용"));
    this.message(status, this.conflict || this.photoFailure || this.dirty && !this.busy);
  }
  private render(message="") {
    const data = this.data!, root = this.root!;
    this.observer?.disconnect();
    const tabs = [["edit","작성·검토"],["status","제출 현황"],["instructors","강사 명부"]];
    root.innerHTML = `<div class="jw-frame">
      <header class="jw-top"><h1>교육일지</h1><button data-refresh>새로 불러오기</button></header>
      ${data.canManage?`<nav class="jw-tabs" aria-label="교육일지 업무">${tabs.map(([id,name])=>`<button data-mode="${id}" aria-pressed="${id===this.mode}">${name}</button>`).join("")}</nav>`:""}
      <div data-jw-view></div></div><div class="sj-output" aria-hidden="true"></div>`;
    const view = root.querySelector<HTMLElement>("[data-jw-view]")!;
    root.querySelector<HTMLButtonElement>("[data-refresh]")!.onclick = () => { if (this.canLeave()) void this.load(undefined,true); };
    root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach(b => b.onclick = () => {
      const mode = b.dataset.mode as Mode;
      if (this.mode !== mode && this.canLeave()) this.open(this.selected,this.n,mode);
    });
    if (this.mode !== "edit") {
      this.admin.mount(view,this.mode,data,(id,n)=>this.open(id,n),this.go,this.allowed);
      return;
    }
    const p = this.program;
    if (!p) {
      view.innerHTML = `<section class="jw-card"><h2>배정된 수업이 없습니다</h2><p>${data.canManage?"강사 명부에서 담당 수업을 확인해 주세요.":"교육팀에 계정과 담당 수업 연결을 요청해 주세요."}</p></section>`;
      return;
    }
    view.innerHTML = journalEditor(data,p,this.n,this.paperEntry(this.n),[this.photos[0].path,this.photos[1].path],this.reason);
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
    const programs = view.querySelector<HTMLSelectElement>("#sj-program")!;
    programs.onchange = () => {
      if (!this.canLeave()) { programs.value = this.selected; return; }
      const row = this.data!.programs.find(p=>p.id===programs.value)!;
      const next = journalResume({...this.data!,programs:[row]});
      this.open(programs.value,next?.n || 1);
    };
    const sessions = view.querySelector<HTMLSelectElement>("#jw-session")!;
    sessions.onchange = () => { if (this.canLeave()) this.open(this.selected,Number(sessions.value)); else sessions.value = String(this.n); };
    view.querySelectorAll<HTMLButtonElement>("[data-session],[data-step]").forEach(b=> b.onclick = () => {
      if (this.canLeave()) this.open(this.selected,Number(b.dataset.session) || this.n+Number(b.dataset.step));
    });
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
      view.querySelector<HTMLButtonElement>("[data-return]")!.onclick=()=>{box.hidden=!box.hidden; if (!box.hidden) reason.focus();};
      reason.oninput=()=>{this.reason=reason.value; this.update();};
    }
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
    if ((type==="save" || type==="submit") && (!p.canWrite || !journalDue(p,this.n))) return;
    if (type!=="save" && !window.confirm(`${p.data.title} ${this.n}강을 ${labels[type]}할까요?${type==="submit"?" 제출 후에는 보완 요청을 받아야 수정할 수 있습니다.":""}`)) return;
    this.lock(labels[type]+" 중입니다.");
    try {
      const base = {programId:p.id,instructorId:p.instructorId,session:this.n,expectedRevision:r?.revision || 0,
        assignmentRevision:p.assignmentRevision,programRevision:p.revision};
      let command:JournalCommand;
      if (type==="save") {
        for (const photo of this.photos) {
          if (photo.blob && !photo.path) photo.path = await this.repository.upload(p.id,p.instructorId,this.n,photo.blob);
          if (!this.live(token)) return;
        }
        command = {...base,type,topic:this.topic,content:this.content,photos:[this.photos[0].path,this.photos[1].path]};
      } else if (type==="return") command = {...base,type,reason:this.reason.trim()};
      else command = {...base,type};
      if (JSON.stringify(this.pending?.command)!==JSON.stringify(command)) this.pending = {id:crypto.randomUUID(),command};
      const snapshot = await this.repository.write(command,this.pending!.id);
      if (!this.live(token)) return;
      this.data = snapshot;
      const saved = this.record();
      if (!saved || saved.revision <= base.expectedRevision) throw new JournalError("conflict","저장 결과를 다시 확인해 주세요.");
      this.lock("");
      this.open(this.selected,this.n);
      this.message(`${this.n}강 ${labels[type]} 완료 · ${journalStamp(saved.updatedAt)}`);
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
