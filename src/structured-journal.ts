import type { OpsProgram } from "./operations-types";
import { escapeText as esc } from "./practical-workspace";
import { programVenue } from "./curriculum-presentation";
import "./structured-journal.css";

export type JournalProgram = { id: string; data: OpsProgram };
export type JournalContext = { key: string; preview: boolean; programs: JournalProgram[]; canManagePhotos: boolean };
type Content = { topic: string; content: string; notes: string; photos: [string, string] };
export type JournalField = "topic" | "content" | "notes";
export const journalLimits = { topic: { lines: 1, columns: 40, maximum: 40 }, content: { lines: 4, columns: 42, maximum: 168 }, notes: { lines: 2, columns: 42, maximum: 84 } };
export function journalTextFits(text: string, field: JournalField): boolean {
  const limits = journalLimits[field];
  return Array.from(text).length <= limits.maximum && text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(Array.from(line).length / limits.columns)), 0) <= limits.lines;
}
const empty = (): Content => ({ topic: "", content: "", notes: "", photos: ["", ""] });
/** Fixed form layout and in-memory drafts only. No authority, attendance or cloud save is inferred. */
export class StructuredJournal {
  private root: HTMLElement | null = null;
  private context: JournalContext = { key: "", preview: true, programs: [], canManagePhotos: false };
  private selected = "";
  private pages = new Map<string, Content[][]>();
  private page = 0;
  private generation = 0;
  private observer: ResizeObserver | null = null;
  constructor(private readonly getContext: () => JournalContext) { window.addEventListener("afterprint", () => { delete document.body.dataset.sjPrint; }); }
  get hasPendingWork() { return [...this.pages.values()].some(pages => pages.some(pair => pair.some(c => c.topic || c.content || c.notes || c.photos.some(Boolean)))); }
  clear() { delete document.body.dataset.sjPrint; this.generation++; for (const pages of this.pages.values()) for (const pair of pages) for (const c of pair) for (const url of c.photos) if (url) URL.revokeObjectURL(url); this.pages.clear(); this.selected = ""; this.page = 0; this.observer?.disconnect(); this.root?.replaceChildren(); this.root = null; }
  private drafts(): Content[][] { let pages = this.pages.get(this.selected); if (!pages) { pages = [[empty(), empty()]]; this.pages.set(this.selected, pages); } return pages; }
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
  private sessionSheet(c: Content, n: number): string {
    const p = this.program()?.data;
    return `<article class="sj-session" aria-label="${n}강 교육일지"><header class="sj-form-heading"><h3>교 육 일 지</h3><div>결재<br>교육팀장　│　교육원장<br><span>확인 전　│　확인 전</span></div></header><dl class="sj-meta"><dt>프로그램명</dt><dd>${esc(p?.title || "과목 선택 전")}</dd><dt>장소</dt><dd>화순장애인평생교육원</dd><dt>강사명</dt><dd>${esc(p?.instructorName || "강사 연결 전")}</dd><dt>강의실</dt><dd>${esc(p ? programVenue(p) : "과목 선택 전")}</dd><dt>교육일자</dt><dd>확정 일정 연결 전</dd><dt>교육시간</dt><dd>${p ? `${esc(p.startTime)}~${esc(p.endTime)}` : "편성 연결 전"}</dd><dt>출석인원</dt><dd>출결 연결 전</dd><dt>요일·회차</dt><dd>${p ? ["", "월", "화", "수", "목", "금"][p.weekday] + "요일 · " : ""}${n}강</dd></dl><div class="sj-topic"><b>교육주제</b><span data-sj-preview="${n}:topic">${esc(c.topic)}</span></div><div class="sj-photo-label">교 육 사 진</div><div class="sj-photos">${c.photos.map((url, i) => `<div class="sj-photo" data-sj-photo="${n}:${i}">${url ? `<img src="${esc(url)}" alt="${n}강 교육사진 ${i + 1}">` : `<span>사진 ${i + 1}<br>80 × 40 mm</span>`}</div>`).join("")}</div><div class="sj-writing"><b>교육내용</b><div data-sj-preview="${n}:content">${esc(c.content)}</div><b>특이사항</b><div data-sj-preview="${n}:notes">${esc(c.notes)}</div></div><footer>화순장애인평생교육원 · 교육일지 양식 미리보기</footer></article>`;
  }
  private sheet(pair: Content[], index: number): string { return `<section class="sj-a4" aria-label="${index * 2 + 1}·${index * 2 + 2}강 A4 양식">${pair.map((c, i) => this.sessionSheet(c, index * 2 + i + 1)).join("")}</section>`; }
  private cover(): string {
    const p = this.program()?.data;
    return `<section class="sj-a4 sj-cover"><h2>교육일지 취합 표지</h2><dl><dt>프로그램명</dt><dd>${esc(p?.title || "과목 선택 전")}</dd><dt>강사명</dt><dd>${esc(p?.instructorName || "강사 연결 전")}</dd><dt>강의기간</dt><dd>확정 일정 연결 전</dd><dt>강의횟수</dt><dd>확정 출강 대조 전</dd><dt>강사비 지급차수</dt><dd>지급 건 연결 전</dd><dt>포함 회차</dt><dd>1~${this.drafts().length * 2}강 양식</dd></dl><h3>목차</h3><ol>${this.drafts().map((_, i) => `<li>${i * 2 + 1}강 · ${i * 2 + 2}강 교육일지</li>`).join("")}</ol><p>양식 확인용 · 실제 제출·지급 증빙 확정 전</p></section>`;
  }
  private render() {
    if (!this.root) return;
    this.observer?.disconnect();
    const p = this.program(), pair = p ? this.drafts()[this.page] : null;
    this.root.innerHTML = `<header class="sj-heading"><div><p class="eyebrow">교육운영 / 교육일지</p><h1>교육일지</h1><p>과목 편성은 고정하고, 강사는 주제·교육내용·특이사항만 작성하는 양식입니다.</p></div></header><p class="sj-status" role="status" aria-live="polite">양식 미리보기 · 입력과 사진은 이 창에만 임시 반영됩니다. 브라우저를 새로고침하면 사라지며 서버 자동저장·제출은 아직 연결되지 않았습니다.</p><div class="sj-screen"><div class="sj-controls"><label>과목<select id="sj-program"><option value="">과목 선택</option>${this.context.programs.filter(p => p.data.active).map(p => `<option value="${esc(p.id)}" ${this.selected === p.id ? "selected" : ""}>${esc(p.data.title)} · ${["", "월", "화", "수", "목", "금"][p.data.weekday]} ${esc(p.data.startTime)}</option>`).join("")}</select></label>${p ? `<label>작성할 두 강<select id="sj-page">${this.drafts().map((_, i) => `<option value="${i}" ${i === this.page ? "selected" : ""}>${i * 2 + 1}강 · ${i * 2 + 2}강</option>`).join("")}</select></label><button type="button" id="sj-add">다음 두 강 양식 추가</button>` : ""}</div>${!this.context.programs.length ? '<p>계정·담당 과목을 확인한 뒤 양식을 열 수 있습니다.</p>' : ""}${p && pair ? `<p class="sj-lock-note">자동 연결: 프로그램명·강사·요일·시간·강의실. 날짜·출석인원·수업계획 주제는 확정 원장 연결 후 반영합니다. 강사는 이 항목과 사진을 변경할 수 없도록 설계합니다.</p><div class="sj-editors">${pair.map((c, i) => { const n = this.page * 2 + i + 1; return `<fieldset><legend>${n}강 작성</legend>${(["topic", "content", "notes"] as const).map(field => `<label>${{ topic: "주제", content: "교육내용", notes: "특이사항" }[field]}<textarea data-sj-field="${field}" data-sj-session="${i}" rows="${journalLimits[field].lines}" maxlength="${journalLimits[field].maximum}" spellcheck="false">${esc(c[field])}</textarea><small>${journalLimits[field].maximum}자 · 최대 ${journalLimits[field].lines}줄 · 서식 없는 붙여넣기 가능</small></label>`).join("")}${this.context.canManagePhotos ? `<div class="sj-photo-controls">${[0, 1].map(slot => `<label>교육 담당자 사진 ${slot + 1}<input type="file" accept="image/jpeg,image/png,image/webp" data-sj-photo-input="${i}:${slot}"></label>`).join("")}</div>` : '<p>사진은 교육 담당자가 등록합니다.</p>'}</fieldset>`; }).join("")}</div><div class="sj-submit-actions"><button type="button" disabled>교육일지 제출 · 서버 연결 준비</button><button type="button" disabled>관리자 확인 요청 · 서버 연결 준비</button></div><div class="sj-print-actions"><button type="button" data-sj-print="single">현재 A4 인쇄·PDF 저장</button><button type="button" data-sj-print="bundle">표지·목차 포함 인쇄</button><button type="button" data-sj-print="six">6쪽 모아찍기</button></div><p class="sj-print-note">양식 확인용 출력입니다. 1강·2강이 A4 한 장에 들어가며 각 강의 사진 2칸은 각각 80×40mm입니다. PDF는 인쇄창에서 ‘PDF로 저장’을 선택하세요.</p><div class="sj-preview-viewport">${this.sheet(pair, this.page)}</div>` : '<p>과목을 선택하면 1강·2강 고정 양식을 확인할 수 있습니다. 예정 일자·출석·실제 수업은 임의 생성하지 않습니다.</p>'}</div><div class="sj-output" aria-hidden="true"></div>`;
    this.bind();
    const viewport = this.root.querySelector<HTMLElement>(".sj-preview-viewport");
    if (viewport) { this.observer = new ResizeObserver(() => viewport.style.setProperty("--sj-scale", String(viewport.clientWidth / (190 * 96 / 25.4)))); this.observer.observe(viewport); }
  }
  private bind() {
    if (!this.root) return;
    this.root.querySelector<HTMLSelectElement>("#sj-program")!.onchange = e => { this.generation++; this.selected = (e.target as HTMLSelectElement).value; this.page = 0; this.render(); };
    const pages = this.root.querySelector<HTMLSelectElement>("#sj-page"); if (pages) pages.onchange = () => { this.generation++; this.page = Number(pages.value); this.render(); };
    const add = this.root.querySelector<HTMLButtonElement>("#sj-add"); if (add) add.onclick = () => { if (this.drafts().length >= 20) { this.status("양식 미리보기는 최대 40강까지 열 수 있습니다."); return; } this.drafts().push([empty(), empty()]); this.page = this.drafts().length - 1; this.render(); };
    this.root.querySelectorAll<HTMLTextAreaElement>("[data-sj-field]").forEach(input => { input.oninput = () => {
      const field = input.dataset.sjField as JournalField, i = Number(input.dataset.sjSession), draft = this.drafts()[this.page][i], text = input.value.normalize("NFC");
      if (!journalTextFits(text, field)) { input.value = draft[field]; this.status("A4 고정 칸의 줄 수를 초과했습니다. 입력을 줄여 주세요. 이전 입력은 보존했습니다."); return; }
      draft[field] = text;
      const preview = this.root!.querySelector<HTMLElement>(`[data-sj-preview="${this.page * 2 + i + 1}:${field}"]`); if (preview) preview.textContent = text;
      this.status("이 창에 임시 반영했습니다 · 서버 자동저장 전 · 창을 닫기 전 PDF로 보관하세요.");
    }; });
    this.root.querySelectorAll<HTMLInputElement>("[data-sj-photo-input]").forEach(input => { input.onchange = async () => {
      const file = input.files?.[0]; if (!file || !this.context.canManagePhotos) return;
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) { this.status("사진은 JPG·PNG·WebP, 파일당 10MB 이하만 열 수 있습니다."); return; }
      const [i, slot] = input.dataset.sjPhotoInput!.split(":").map(Number), draft = this.drafts()[this.page][i], token = this.generation, url = URL.createObjectURL(file);
      const image = new Image(); image.src = url;
      try { await image.decode(); if (token !== this.generation || !this.root?.isConnected) { URL.revokeObjectURL(url); return; } if (draft.photos[slot]) URL.revokeObjectURL(draft.photos[slot]); draft.photos[slot] = url; this.render(); this.status("사진을 이 창에 임시 반영했습니다 · 원본 비율 유지 · 서버 업로드 전"); } catch { URL.revokeObjectURL(url); this.status("사진을 열지 못했습니다. 기존 사진을 유지했습니다."); }
    }; });
    this.root.querySelectorAll<HTMLButtonElement>("[data-sj-print]").forEach(button => { button.onclick = () => {
      const mode = button.dataset.sjPrint!, output = this.root!.querySelector<HTMLElement>(".sj-output")!, pages = this.drafts();
      const sheets = mode === "single" ? [this.sheet(pages[this.page], this.page)] : [this.cover(), ...pages.map((pair, i) => this.sheet(pair, i))];
      output.innerHTML = mode === "six" ? Array.from({ length: Math.ceil(sheets.length / 6) }, (_, i) => `<div class="sj-six-page">${sheets.slice(i * 6, i * 6 + 6).map(sheet => `<div class="sj-six-cell">${sheet}</div>`).join("")}</div>`).join("") : sheets.join("");
      document.body.dataset.sjPrint = mode; window.print();
    }; });
  }
}
