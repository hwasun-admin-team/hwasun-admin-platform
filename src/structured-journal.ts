import {plannedProgramSessions} from "./program-session-plan";
import { educationProgramTitle } from "./education-order";
import { seoulToday } from "./directory-presentation";
import institutionLogo from "./assets/institution-logo.png";
import type { OpsProgram } from "./operations-types";
import { escapeText as esc } from "./practical-workspace";
import { compareEducationPrograms } from "./education-order";
import { programVenue } from "./curriculum-presentation";
import "./structured-journal.css";

export type JournalProgram = { id: string; data: OpsProgram };
export type JournalContext = { key: string; preview: boolean; programs: JournalProgram[]; canManagePhotos: boolean; canPrint?: boolean };
type Content = { topic: string; content: string; notes: string; photos: [string, string] };
export type JournalField = "topic" | "content" | "notes";
export const journalLimits = { topic: { lines: 1, columns: 40, maximum: 40 }, content: { lines: 6, columns: 42, maximum: 252 }, notes: { lines: 2, columns: 42, maximum: 84 } };
export function journalTextFits(text: string, field: JournalField): boolean {
  const limits = journalLimits[field];
  return Array.from(text).length <= limits.maximum && text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(Array.from(line).length / limits.columns)), 0) <= limits.lines;
}
const empty = (): Content => ({ topic: "", content: "", notes: "", photos: ["", ""] });
export function journalLecture(c: Content, n: number, p: OpsProgram | undefined, date: string | undefined, editable: boolean, photos: boolean, attendance?: number, printed = false): string {
    const editor = (field: JournalField, label: string) => printed ? `<span class="sj-printed-field">${esc(c[field])}</span>` : `<textarea aria-label="${n}강 ${label}" data-sj-field="${field}" data-sj-session="${(n - 1) % 2}" rows="${journalLimits[field].lines}" ${!editable?"disabled":""} maxlength="${journalLimits[field].maximum}" spellcheck="false">${esc(c[field])}</textarea>`;
    const dateLabel = date ? `${date.replace(/-/g, ". ")}. (${["일", "월", "화", "수", "목", "금", "토"][new Date(date + "T12:00:00+09:00").getUTCDay()]})` : "확정 일정 연결 전";
    const hours = p ? [{start:"10:00",end:"10:40"},{start:"10:50",end:"11:30"},{start:"13:30",end:"14:10"},{start:"14:20",end:"15:00"},{start:"15:10",end:"15:50"}].filter(t => p.startTime < t.end && p.endTime > t.start).length : 0;
    return `<article class="sj-session" aria-label="${n}강 교육일지"><header class="sj-form-heading"><h3>교 육 일 지</h3><table class="sj-approval" aria-label="수기 결재"><tbody><tr><th rowspan="2">결<br>재</th><th>교육팀장</th><th>교육원장</th></tr><tr><td></td><td></td></tr></tbody></table></header><dl class="sj-meta"><dt>프로그램명</dt><dd>${esc(educationProgramTitle(p?.title || "과목 선택 전"))}</dd><dt>장소</dt><dd>화순장애인평생교육원</dd><dt>강사명</dt><dd>${esc(p?.instructorName || "강사 연결 전")}</dd><dt>강의실</dt><dd>${esc(p ? programVenue(p) : "과목 선택 전")}</dd><dt>교육일자</dt><dd>${esc(dateLabel)}</dd><dt>교육시간</dt><dd>${p ? `${esc(p.startTime)}~${esc(p.endTime)}${hours ? ` (${hours}교시)` : ""}` : "편성 연결 전"}</dd><dt>출석인원</dt><dd class="sj-attendance">${attendance === undefined ? "출결 연결 전" : attendance+"명"} (*명단: 출석부로 갈음함)</dd></dl><div class="sj-topic"><b>교육주제</b><strong>${n}강 :</strong>${editor("topic", "교육주제")}</div><div class="sj-photo-label">교 육 사 진</div><div class="sj-photos">${c.photos.map((url, i) => `<label class="sj-photo" data-sj-photo="${n}:${i}">${url ? `<img src="${esc(url)}" alt="${n}강 교육사진 ${i + 1}">` : `<span>사진 ${i + 1}<br>80 × 40 mm</span>`}${photos && editable ? `<input aria-label="${n}강 교육사진 ${i + 1}" type="file" accept="image/jpeg,image/png,image/webp" data-sj-photo-input="${(n - 1) % 2}:${i}">` : ""}</label>`).join("")}</div><div class="sj-writing"><b>교육 내용 및<br>특이사항</b><div>${editor("content", "교육 내용 및 특이사항")}${c.notes ? `<p>${esc(c.notes)}</p>` : ""}<img class="sj-logo" src="${institutionLogo}" alt="화순장애인평생교육원"></div></div></article>`;
  }

/** Fixed form layout and in-memory drafts only. No authority, attendance or cloud save is inferred. */
export class StructuredJournal {
  private root: HTMLElement | null = null;
  private context: JournalContext = { key: "", preview: true, programs: [], canManagePhotos: false };
  private selected = "";
  private weekday = "";
  private instructor = "";
  private grouping = "weekday";
  private pages = new Map<string, Content[][]>();
  private page = 0;
  private completed = new Map<string, Set<number>>();
  private generation = 0;
  private observer: ResizeObserver | null = null;
  constructor(private readonly getContext: () => JournalContext) { window.addEventListener("afterprint", () => { delete document.body.dataset.sjPrint; }); }
  get hasPendingWork() { return [...this.pages.values()].some(pages => pages.some(pair => pair.some(c => c.topic || c.content || c.notes || c.photos.some(Boolean)))); }
  clear() { delete document.body.dataset.sjPrint; this.generation++; for (const pages of this.pages.values()) for (const pair of pages) for (const c of pair) for (const url of c.photos) if (url) URL.revokeObjectURL(url); this.pages.clear(); this.completed.clear(); this.selected = ""; this.weekday = ""; this.instructor = ""; this.grouping = "weekday"; this.page = 0; this.observer?.disconnect(); this.root?.replaceChildren(); this.root = null; }
  private sessionCount() { return plannedProgramSessions(this.program()?.data||{notes:""}) || this.dates().length || 2; }
  private currentSession() { return Array.from({length:this.sessionCount()},(_,i)=>i+1).find(n=>!this.done(n)&&this.available(n)); }
  private drafts(): Content[][] { let pages = this.pages.get(this.selected); if (!pages) { pages = [[empty(), empty()]]; this.pages.set(this.selected, pages); } const length = Math.max(1, Math.ceil(this.sessionCount() / 2)); while (pages.length < length) pages.push([empty(), empty()]); return pages; }
  private dates() { return [...(this.program()?.data.sessionDates || [])].sort(); }
  private done(n: number) { return this.completed.get(this.selected)?.has(n) || false; }
  private available(n: number) { const dates=this.dates(); if(n<1||n>this.sessionCount())return false; const date = dates[n-1]; return (n === 1 || this.done(n-1)) && (!date ? dates.length===0 : date <= seoulToday()); }
  private sessionList() { const dates=this.dates(),current=this.currentSession();return `<section class="sj-session-list" aria-label="일자별 교육일지"><h2>학기별 교육일지 · 총 ${this.sessionCount()}강</h2><p>${dates.length?"확정 수업일 기준으로 전체 회차를 표시합니다.":plannedProgramSessions(this.program()?.data||{notes:""})!==null?"관리자가 학기 계획에 입력한 강의 수를 연결했습니다. 날짜는 별도 확정 전입니다.":"학기 계획 강의 수 미입력 · 현재 기본 양식만 표시합니다. 관리자가 교육과정의 학기 계획 강의 수를 입력하면 연결됩니다."} 앞 회차 작성 완료 후 수업일이 된 다음 회차를 작성할 수 있습니다. 입력과 완료 표시는 이 창의 초안입니다.</p><p class="sj-current-status">${current?`지금 작성할 일지: ${current}강`:"현재 작성할 미완료 회차가 없습니다."}</p><div>${Array.from({length:this.sessionCount()},(_,i)=>{const date=dates[i]||"",n=i+1;return `<button type="button" data-sj-open="${i}" ${!this.available(n)?"disabled":""} ${current===n?'aria-current="step"':""} aria-pressed="${this.page===Math.floor(i/2)}">${esc(date||"일자 미확정")} · ${n}강 <strong>${this.done(n)?"작성 완료(이 창)":date&&date>seoulToday()?"수업 예정":current===n?"지금 작성":"이전 강의 작성 대기"}</strong></button>`;}).join("")}</div></section>`; }
  private program(): JournalProgram | undefined { return this.context.programs.find(p => p.id === this.selected); }
  mount(root: HTMLElement) {
    const next = this.getContext();
    if (this.context.key !== next.key) this.clear();
    this.context = next; this.root = root; this.render();
  }
  refreshContext() {
    const next = this.getContext(), root = this.root;
    const changed = JSON.stringify(next) !== JSON.stringify(this.context);
    // Scope changes and denied access must purge drafts even on another screen.
    if (this.context.key !== next.key) this.clear();
    this.context = next;
    if (changed && root?.isConnected) { this.root = root; this.render(); }
  }
  private status(text: string) { const output = this.root?.querySelector<HTMLElement>(".sj-status"); if (output) output.textContent = text; }
  private sessionSheet(c: Content, n: number) { return journalLecture(c, n, this.program()?.data, this.dates()[n - 1], this.available(n), this.context.canManagePhotos); }
  private sheet(pair: Content[], index: number): string { return `<section class="sj-a4" aria-label="${index * 2 + 1}·${index * 2 + 2}강 A4 양식">${pair.filter((_,i)=>index*2+i+1<=this.sessionCount()).map((c, i) => this.sessionSheet(c, index * 2 + i + 1)).join("")}</section>`; }
  private cover(): string {
    const p = this.program()?.data;
    return `<section class="sj-a4 sj-cover"><dl><dt>프로그램명</dt><dd>${esc(educationProgramTitle(p?.title || "과목 선택 전"))}</dd><dt>강사명</dt><dd>${esc(p?.instructorName || "강사 연결 전")}</dd><dt>강의기간</dt><dd>확정 일정 연결 전</dd><dt>강의횟수</dt><dd>확정 출강 대조 전</dd><dt>강사비 지급차수</dt><dd>지급 건 연결 전</dd><dt>비 고</dt><dd>(1 ~ ${this.sessionCount()}강)</dd></dl></section>`;
  }
  private visiblePrograms(): JournalProgram[] { return this.context.programs.filter(p=>p.data.active&&(!this.weekday||p.data.weekday===Number(this.weekday))&&(!this.instructor||(p.data.instructorName||"강사 연결 전")===this.instructor)).sort(compareEducationPrograms); }
  private programChoices(): string {
    const rows=this.visiblePrograms();
    const groups=new Map<string,JournalProgram[]>();
    for(const p of rows){const key=this.grouping==="instructor"?(p.data.instructorName||"강사 연결 전"):["","월요일","화요일","수요일","목요일","금요일"][p.data.weekday];groups.set(key,[...(groups.get(key)||[]),p]);}
    const entries=[...groups];if(this.grouping==="instructor")entries.sort(([a],[b])=>a.localeCompare(b,"ko"));
    return entries.map(([label,programs])=>`<optgroup label="${esc(label)}">${programs.map(p=>`<option value="${esc(p.id)}" ${this.selected===p.id?"selected":""}>${esc(educationProgramTitle(p.data.title))} · ${["","월","화","수","목","금"][p.data.weekday]} ${esc(p.data.startTime)} · ${esc(p.data.instructorName||"강사 연결 전")}</option>`).join("")}</optgroup>`).join("");
  }
  private render() {
    if (!this.root) return;
    this.observer?.disconnect();
    const available=this.visiblePrograms();if(!available.some(p=>p.id===this.selected)){this.selected=available[0]?.id||"";this.page=0;this.generation++;}
    const p = this.program(), pair = p ? this.drafts()[this.page] : null;
    this.root.innerHTML = `<header class="sj-heading"><div><p class="eyebrow">교육운영 / 교육일지</p><h1>교육일지</h1><p>아래 인쇄 양식 안에서 교육주제와 교육 내용 및 특이사항을 직접 작성하세요.</p></div></header><p class="sj-status" role="status" aria-live="polite">양식 미리보기 · 입력과 사진은 이 창에만 임시 반영됩니다. 새로고침하면 사라지며 서버 자동저장·제출은 아직 연결되지 않았습니다.</p><div class="sj-screen">${p && this.context.canPrint ? `<div class="sj-print-actions"><button type="button" data-sj-print="single">현재 A4 인쇄·PDF 저장</button><button type="button" data-sj-print="bundle">표지·목차 포함 인쇄</button><button type="button" data-sj-print="six">6쪽 모아찍기</button></div>` : ""}<div class="sj-controls"><label>요일<select id="sj-weekday"><option value="">전체 요일</option>${["월","화","수","목","금"].map((d,i)=>`<option value="${i+1}" ${this.weekday===String(i+1)?"selected":""}>${d}요일</option>`).join("")}</select></label><label>강사<select id="sj-instructor"><option value="">전체 강사</option>${[...new Set(this.context.programs.filter(p=>p.data.active).map(p=>p.data.instructorName||"강사 연결 전"))].sort((a,b)=>a.localeCompare(b,"ko")).map(name=>`<option ${this.instructor===name?"selected":""}>${esc(name)}</option>`).join("")}</select></label><label>과목 묶음<select id="sj-grouping"><option value="weekday" ${this.grouping==="weekday"?"selected":""}>요일별</option><option value="instructor" ${this.grouping==="instructor"?"selected":""}>강사별</option></select></label><label>과목<select id="sj-program"><option value="">과목 선택</option>${this.programChoices()}</select></label></div>${!this.context.programs.length ? '<p>계정·담당 과목을 확인한 뒤 양식을 열 수 있습니다.</p>' : ""}${p && pair ? `<p class="sj-lock-note">자동 연결: 프로그램명·강사·요일·시간·강의실. 날짜·출석인원·수업계획 주제는 확정 원장 연결 후 반영합니다. 사진 칸을 누르면 허용된 담당자가 사진을 등록할 수 있습니다.</p><div class="sj-submit-actions"><button type="button" disabled>교육일지 제출 · 서버 연결 준비</button><button type="button" disabled>관리자 확인 요청 · 서버 연결 준비</button></div><p class="sj-print-note">양식 확인용 출력입니다. 1강·2강이 A4 한 장에 들어가며 각 강의 사진 2칸은 각각 80×40mm입니다. PDF는 인쇄창에서 ‘PDF로 저장’을 선택하세요.</p><div class="sj-preview-viewport">${this.sheet(pair, this.page)}</div><div class="sj-complete-actions">${pair.filter((_,i)=>this.page*2+i+1<=this.sessionCount()).map((c,i)=>{const n=this.page*2+i+1;return `<button type="button" data-sj-complete="${n}" ${!this.available(n)||this.done(n)?"disabled":""}>${n}강 작성 완료(이 창)</button>`;}).join("")}</div>${this.sessionList()}` : '<p>과목을 선택하면 1강·2강 고정 양식을 확인할 수 있습니다. 예정 일자·출석·실제 수업은 임의 생성하지 않습니다.</p>'}</div><div class="sj-output" aria-hidden="true"></div>`;
    this.bind();
    const viewport = this.root.querySelector<HTMLElement>(".sj-preview-viewport");
    if (viewport) { this.observer = new ResizeObserver(() => viewport.style.setProperty("--sj-scale", String(viewport.clientWidth / (190 * 96 / 25.4)))); this.observer.observe(viewport); }
  }
  private bind() {
    if (!this.root) return;
    for(const [id,key] of [["sj-weekday","weekday"],["sj-instructor","instructor"],["sj-grouping","grouping"]] as const){const input=this.root.querySelector<HTMLSelectElement>(`#${id}`)!;input.onchange=()=>{this[key]=input.value;if(key!=="grouping"){if(!this.visiblePrograms().length){if(key==="weekday")this.instructor="";else this.weekday="";}this.page=0;this.generation++;}this.render();};}
    this.root.querySelector<HTMLSelectElement>("#sj-program")!.onchange = e => { this.generation++; this.selected = (e.target as HTMLSelectElement).value; this.page = 0; this.render(); };
    this.root.querySelectorAll<HTMLButtonElement>("[data-sj-open]").forEach(button=>button.onclick=()=>{const i=Number(button.dataset.sjOpen);if(!this.available(i+1))return;this.generation++;this.page=Math.floor(i/2);this.render();this.root?.querySelector<HTMLTextAreaElement>(`[data-sj-field="topic"][data-sj-session="${i%2}"]`)?.focus();});
    this.root.querySelectorAll<HTMLButtonElement>("[data-sj-complete]").forEach(button=>button.onclick=()=>{const n=Number(button.dataset.sjComplete),c=this.drafts()[Math.floor((n-1)/2)][(n-1)%2];if(!this.available(n))return;if(!c.topic.trim()||!c.content.trim()){this.status("교육주제와 교육 내용을 작성해 주세요.");return;}const done=this.completed.get(this.selected)||new Set<number>();done.add(n);this.completed.set(this.selected,done);if(this.available(n+1)){this.page=Math.floor(n/2);while(this.drafts().length<=this.page)this.drafts().push([empty(),empty()]);}this.render();this.status("이 창에서 작성 완료했습니다. 서버 저장·제출 전이며 새로고침하면 사라집니다.");});
    this.root.querySelectorAll<HTMLTextAreaElement>("[data-sj-field]").forEach(input => { input.oninput = () => {
      const field = input.dataset.sjField as JournalField, i = Number(input.dataset.sjSession), draft = this.drafts()[this.page][i], text = input.value.normalize("NFC");
      if (!journalTextFits(text, field)) { input.value = draft[field]; this.status("A4 고정 칸의 줄 수를 초과했습니다. 입력을 줄여 주세요. 이전 입력은 보존했습니다."); return; }
      if (!this.available(this.page * 2 + i + 1)) return;
      draft[field] = text;
      const done=this.completed.get(this.selected); if(done?.has(this.page*2+i+1)){for(const n of done)if(n>=this.page*2+i+1)done.delete(n); this.root?.querySelectorAll<HTMLTextAreaElement>("[data-sj-field]").forEach(el=>{el.disabled=!this.available(this.page*2+Number(el.dataset.sjSession)+1);});}
      const preview = this.root!.querySelector<HTMLElement>(`[data-sj-preview="${this.page * 2 + i + 1}:${field}"]`); if (preview) preview.textContent = text;
      const list=this.root?.querySelector(".sj-session-list");if(list)list.outerHTML=this.sessionList();this.root?.querySelectorAll<HTMLButtonElement>("[data-sj-complete]").forEach(button=>{const n=Number(button.dataset.sjComplete);button.disabled=!this.available(n)||this.done(n);});this.bind();
      this.status("이 창에 임시 반영했습니다 · 서버 자동저장 전 · 창을 닫기 전 PDF로 보관하세요.");
    }; });
    this.root.querySelectorAll<HTMLInputElement>("[data-sj-photo-input]").forEach(input => { input.onchange = async () => {
      const file = input.files?.[0]; if (!file || !this.context.canManagePhotos) return;
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) { this.status("사진은 JPG·PNG·WebP, 파일당 10MB 이하만 열 수 있습니다."); return; }
      const [i, slot] = input.dataset.sjPhotoInput!.split(":").map(Number), draft = this.drafts()[this.page][i], token = this.generation, url = URL.createObjectURL(file);
      const image = new Image(); image.src = url;
      try { await image.decode(); if (token !== this.generation || !this.root?.isConnected) { URL.revokeObjectURL(url); return; } const canvas=document.createElement("canvas");canvas.width=960;canvas.height=480;const ctx=canvas.getContext("2d");if(!ctx)throw Error("사진 변환 실패");const scale=Math.max(960/image.naturalWidth,480/image.naturalHeight),w=image.naturalWidth*scale,h=image.naturalHeight*scale;ctx.fillStyle="#fff";ctx.fillRect(0,0,960,480);ctx.drawImage(image,(960-w)/2,(480-h)/2,w,h);const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("사진 변환 실패")),"image/jpeg",.7));if(token!==this.generation||!this.root?.isConnected){URL.revokeObjectURL(url);return;}const compressed=URL.createObjectURL(blob);URL.revokeObjectURL(url);if(draft.photos[slot])URL.revokeObjectURL(draft.photos[slot]);draft.photos[slot]=compressed; this.render(); this.status("사진을 80×40mm 비율로 자동 맞춤·압축했습니다 · 이 창에 임시 반영 · 서버 업로드 전"); } catch { URL.revokeObjectURL(url); this.status("사진을 열지 못했습니다. 기존 사진을 유지했습니다."); }
    }; });
    this.root.querySelectorAll<HTMLButtonElement>("[data-sj-print]").forEach(button => { button.onclick = () => {
      const latest=this.getContext();if(!latest.canPrint||latest.key!==this.context.key){this.refreshContext();this.status("관리자 인쇄 권한을 확인해 주세요.");return;}
      const mode = button.dataset.sjPrint!, output = this.root!.querySelector<HTMLElement>(".sj-output")!, pages = this.drafts();
      const sheets = mode === "single" ? [this.sheet(pages[this.page], this.page)] : [this.cover(), ...pages.slice(0,Math.ceil(this.sessionCount()/2)).map((pair, i) => this.sheet(pair, i))];
      output.innerHTML = mode === "six" ? Array.from({ length: Math.ceil(sheets.length / 6) }, (_, i) => `<div class="sj-six-page">${sheets.slice(i * 6, i * 6 + 6).map(sheet => `<div class="sj-six-cell">${sheet}</div>`).join("")}</div>`).join("") : sheets.join("");
      document.body.dataset.sjPrint = mode; window.print();
    }; });
  }
}
