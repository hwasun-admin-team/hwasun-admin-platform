import { MeetingStorage, meetingKey, FoundationCloudError, type MeetingConnection } from "./meeting-storage";
import type { FoundationItem } from "./foundation-cloud-repository";
import institutionLogo from "./assets/institution-logo.png";
import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { seoulToday } from "./directory-presentation";
import { escapeText as esc } from "./practical-workspace";
import "./meeting-workspace.css";
export type MeetingAgenda = {
  id: string;
  author: string;
  title: string;
  content: string;
  decision: string;
};
export type MeetingRecord = {
  id: string;
  round: number;
  date: string;
  time: string;
  place: string;
  purpose: string;
  participants: string;
  notes: string;
  agendas: MeetingAgenda[];
};
type Attachment = {
  id: string;
  name: string;
  type: string;
  role: "minutes" | "signatures" | "combined" | "photo" | "other";
  bytes: Uint8Array;
  url: string;
};
export function nextMonday(date: string, following = false) {
  const d = new Date(date + "T12:00:00Z"),
    delta = (8 - d.getUTCDay()) % 7;
  d.setUTCDate(d.getUTCDate() + (delta || following ? delta || 7 : 0));
  return d.toISOString().slice(0, 10);
}
export const meetingFileRole = (
  name: string,
  type: string,
): Attachment["role"] =>
  type.startsWith("image/") && /사진|photo/i.test(name)
    ? "photo"
    : /서명|sign/i.test(name)
      ? "signatures"
      : /회의록|minutes/i.test(name)
        ? "minutes"
        : type.startsWith("image/")
          ? "photo"
          : "other";
export function meetingTextPages(text: string) {
  const lines = text.split("\n").flatMap((line) => {
    const chars = Array.from(line);
    return chars.length
      ? Array.from({ length: Math.ceil(chars.length / 40) }, (_, i) =>
          chars.slice(i * 40, i * 40 + 40).join(""),
        )
      : [""];
  });
  return Array.from(
    { length: Math.max(1, Math.ceil(lines.length / 24)) },
    (_, i) => lines.slice(i * 24, i * 24 + 24).join("\n"),
  );
}
export function meetingParticipants(
  text: string,
): { name: string; position: string }[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const parts = line.split(/\t|[,，]/).map((s) => s.trim());
      const role =
        /^(?:교육원장|원장|부원장|교육팀장|행정팀장|팀장|평생교육사|사회복지사|교육사|직원|주임|대리|과장|담당자)$/;
      return role.test(parts[0]) && parts.length > 1
        ? { name: parts.slice(1).join(", "), position: parts[0] }
        : { name: parts[0] || "", position: parts.slice(1).join(", ") };
    });
}
const blank = (round = 1, date = nextMonday(seoulToday())): MeetingRecord => ({
  id: crypto.randomUUID(),
  round,
  date,
  time: "13:00",
  place: "화순장애인평생교육원 사무실",
  purpose: "주간회의",
  participants: "",
  notes: "",
  agendas: [],
});
const roles = {
  minutes: "회의록 스캔",
  signatures: "서명부 스캔",
  combined: "회의록·서명부 합본 스캔",
  photo: "회의사진",
  other: "분류 확인",
};
export class MeetingWorkspace {
  private root: HTMLElement | null = null;
  private records: MeetingRecord[] = [blank()];
  private selected = this.records[0].id;
  private files = new Map<string, Attachment[]>();
  private scope = "";
  private message = "";
  private busy = false;
  private generation = 0;
  private previewMode = "minutes";
  private participantRows = 4;
  private previewObserver: ResizeObserver | null = null;
  private dirtyIds = new Set<string>();
  private serverItems: FoundationItem[] = [];
  private loaded = new Map<string, FoundationItem>();
  private storage: MeetingStorage | null = null;
  private pendingSave: {id:string; key:string; bytes:Uint8Array; old:FoundationItem|null; requestId:string} | null = null;
  private readOnly = false;
  constructor(private getScope: () => string, private getConnection: () => MeetingConnection | null = () => null) {
    window.addEventListener(
      "afterprint",
      () => delete document.body.dataset.meetingPrint,
    );
  }
  get hasPendingWork() {
    return this.dirtyIds.size > 0 || this.busy || !!this.pendingSave;
  }
  clear() {
    this.previewObserver?.disconnect();
    this.generation++;
    for (const list of this.files.values())
      for (const f of list) URL.revokeObjectURL(f.url);
    this.records = [blank()];
    this.selected = this.records[0].id;
    this.files.clear();
    this.serverItems=[]; this.loaded.clear(); this.storage=null; this.pendingSave=null;
    this.dirtyIds.clear();
    this.busy = false;
    this.root = null;
    this.scope = "";
    delete document.body.dataset.meetingPrint;
  }
  private current() {
    return this.records.find((r) => r.id === this.selected)!;
  }
  private attachments() {
    return this.files.get(this.selected) || [];
  }
  view(readOnly: boolean | "page-only" = false) {
    const scope = this.getScope();
    const summaryOnly = readOnly === "page-only" || (readOnly && !this.getConnection());
    if ((this.scope && this.scope !== scope) || (summaryOnly && (this.storage || this.busy))) this.clear();
    this.scope = scope;
    this.readOnly = !!readOnly;
    if (summaryOnly) {
      return `<section class="mw-card" aria-label="회의 관리"><h1>회의 관리</h1><p>조회 전용 · 현재 창의 회의록 양식과 작성 내용을 확인합니다.</p>${this.records.map(record =>
        `<details><summary>${esc(record.date)} · ${record.round}차 ${esc(record.purpose)}</summary><p>${esc(record.time)} · ${esc(record.place)}</p><ul>${record.agendas.map(agenda => `<li><strong>${esc(agenda.title)}</strong><p>${esc(agenda.content)}</p><p>${esc(agenda.decision)}</p></li>`).join("")}</ul><p>${esc(record.notes)}</p></details>`
      ).join("")}</section>`;
    }
    return '<section id="meeting-workspace"></section>';
  }
  mount(root: HTMLElement) {
    this.root = root;
    this.render();
    if(this.getConnection() && !this.storage) void this.refreshServer();
  }
  private input(key: keyof MeetingRecord, label: string, type = "text") {
    const r = this.current();
    return `<label>${label}<input data-mw-field="${key}" type="${type}" value="${esc(String(r[key]))}" ${key === "round" ? 'min="1" max="999"' : ""}></label>`;
  }
  private render() {
    if (!this.root) return;
    const r = this.current(),
      files = this.attachments(),
      has = (role: string) =>
        files.some(
          (f) =>
            f.role === role ||
            (f.role === "combined" && ["minutes", "signatures"].includes(role)),
        );
    this.root.innerHTML = `<header><p class="eyebrow">기관운영 / 회의 관리</p><h1>주간회의</h1><p>직원 안건부터 회의록·서명부·회의사진까지, 회의 한 건으로 관리합니다.</p></header><p class="mw-notice">연도·회차별로 회의록·서명부·사진을 함께 서버에 보관합니다. 수정 후 회차 서버 저장을 누르고 저장 완료 안내를 확인하세요. 서버 보관은 첨부 포함 약 15MB까지이며, 미저장 입력은 현재 창에만 있습니다.</p><div class="mw-toolbar"><button id="mw-refresh" ${this.busy || this.pendingSave || !this.getConnection() ? "disabled" : ""}>서버 목록 새로고침</button><label>서버 보관 회차<select id="mw-server"><option value="">보관본 선택</option>${this.serverItems.map(item=>`<option value="${item.id}">${esc(item.metadata.title)} · 개정 ${item.revision}</option>`).join("")}</select></label><button id="mw-load" ${this.busy || this.pendingSave || !this.getConnection() ? "disabled" : ""}>선택 회차 불러오기</button><button id="mw-save" ${this.busy || this.readOnly || !this.getConnection()?.canWrite ? "disabled" : ""}>${this.pendingSave ? "같은 저장 요청 재확인" : "회차 서버 저장"}</button></div><p role="status">${esc(this.message || (this.getConnection() ? "미저장 입력은 현재 창에만 있습니다." : "로그인 후 기관 자료 보관 권한을 확인하세요."))}</p><fieldset class="mw-edit" ${this.busy || this.pendingSave || this.readOnly ? "disabled" : ""}><div class="mw-toolbar"><label>회의 선택<select id="mw-record">${this.records.map((m) => `<option value="${m.id}" ${m.id === r.id ? "selected" : ""}>${m.date} · ${m.round}차</option>`).join("")}</select></label><button id="mw-next">다음 회의 만들기</button><button id="mw-export" ${this.busy ? "disabled" : ""}>회의 한 묶음 내보내기</button><label class="mw-file-button">묶음 파일 다시 열기<input id="mw-import" type="file" accept=".zip"></label></div><div class="mw-live-layout"><div class="mw-editor-fields"><section class="mw-card mw-session"><div class="mw-grid mw-session-grid"><label>회의 차수<select data-mw-field="round">${Array.from({length:999},(_,i)=>`<option value="${i+1}" ${r.round===i+1?"selected":""}>${i+1}차</option>`).join("")}</select></label>${this.input("date", "회의일", "date")}</div></section><section class="mw-card"><div class="mw-toolbar"><h2>안건·회의 내용</h2><button id="mw-add">안건 추가</button></div>${r.agendas.map((a, i) => `<fieldset class="mw-agenda"><legend>안건 ${i + 1}</legend><div><label>안건 제목<input data-mw-agenda="${a.id}" data-key="title" value="${esc(a.title)}" maxlength="160"></label></div><label>공유 내용<textarea data-mw-agenda="${a.id}" data-key="content" rows="3" maxlength="3000">${esc(a.content)}</textarea></label><label>논의 결과·후속 조치<textarea data-mw-agenda="${a.id}" data-key="decision" rows="2" maxlength="1000">${esc(a.decision)}</textarea></label></fieldset>`).join("") || '<p class="mw-empty">안건 추가를 눌러 회의 내용을 작성하세요.</p>'}<label>비고<textarea data-mw-field="notes" rows="2">${esc(r.notes)}</textarea></label></section><section class="mw-card mw-defaults"><h2>기본 회의 정보</h2><p>${esc(r.time)} · ${esc(r.place)} · ${esc(r.purpose)}</p><details><summary>시간·장소·목적 수정</summary><div class="mw-grid">${this.input("time", "회의 시간", "time")}${this.input("place", "회의 장소")}${this.input("purpose", "회의 목적")}</div></details><p class="mw-people-summary">${meetingParticipants(r.participants).map(p=>`${esc(p.name)} · ${esc(p.position)}`).join(" / ") || "참석자를 한 번 등록하면 다음 회의에 이어 씁니다."}</p><details class="mw-people-settings"><summary>참석자 ${meetingParticipants(r.participants).length}명 · 추가·수정</summary><section class="mw-people-editor"><h3>참석자 · 성명 / 직위</h3><p>서명부와 같은 칸에 나누어 입력하세요. 오른쪽 A4 서명부에 즉시 반영됩니다.</p><div class="mw-people-grid">${this.peopleEditor()}</div><button type="button" id="mw-person-add">참석자 칸 추가</button><details><summary>기존 명단 붙여넣기</summary><label>직위, 성명 또는 성명과 직위(탭 구분)<textarea data-mw-field="participants" rows="4">${esc(r.participants)}</textarea></label></details></section></details><p>저장한 최근 회의의 기본 정보를 다음 회의에 이어 씁니다. 변경 사항은 회차 서버 저장 후 다음 접속에도 사용할 수 있습니다.</p></section></div><aside class="mw-live-preview"><h2>실시간 A4 출력 화면</h2><div class="mw-preview-tabs"><button type="button" data-mw-preview="minutes" aria-pressed="${this.previewMode === "minutes"}">회의록</button><button type="button" data-mw-preview="signatures" aria-pressed="${this.previewMode === "signatures"}">서명부</button></div><div class="mw-preview-frame"><div class="mw-preview">${this.papers(this.previewMode)}</div></div></aside></div><section class="mw-card"><h2>인쇄 → 서명·스캔 → 한 번에 보관</h2><ol class="mw-flow"><li>A4 회의록·서명부 함께 출력</li><li>서명 후 두 서류를 PDF 하나로 스캔</li><li>합본 PDF와 회의사진을 함께 선택</li><li>회의 한 묶음으로 내보내기</li></ol><div class="mw-toolbar"><button data-mw-print="all">회의록·서명부 A4 함께 인쇄</button><button data-mw-print="minutes">회의록 A4 인쇄</button><button data-mw-print="signatures">서명부 A4 인쇄</button><button data-mw-print="photo">회의사진 A4 인쇄</button></div><label class="mw-drop"><strong>스캔본·회의사진을 여기에 끌어놓으세요</strong><span>또는 눌러서 파일 선택 · PDF·JPG·PNG·WebP</span><input id="mw-files" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple></label><div class="mw-checks"><span>${has("minutes") ? "✓" : "○"} 회의록</span><span>${has("signatures") ? "✓" : "○"} 서명부</span><span>${has("photo") ? "✓" : "○"} 회의사진</span></div>${files
      .map(
        (f) =>
          `<div class="mw-attachment">${f.role === "photo" ? `<img src="${f.url}" alt="등록한 회의사진">` : ""}<span>${esc(f.name)}<small>${(f.bytes.length / 1024 / 1024).toFixed(2)}MB · 원본 유지</small></span><label>파일 분류<select data-mw-role="${f.id}">${Object.entries(
            roles,
          )
            .map(
              ([v, l]) =>
                `<option value="${v}" ${f.role === v ? "selected" : ""}>${l}</option>`,
            )
            .join(
              "",
            )}</select></label><button data-mw-remove="${f.id}">첨부 제외 · 저장 후 반영</button></div>`,
      )
      .join("")}</section></fieldset><div class="mw-print-output"></div>`;
    this.bind();
    this.observePreview();
  }
  private papers(mode: string) {
    const r = this.current(),
      people = meetingParticipants(r.participants),
      date = `${r.date.replaceAll("-", ". ")}. (${"일월화수목금토"[new Date(r.date + "T12:00:00Z").getUTCDay()] || ""}) ${r.time}`,
      title = `${r.date.slice(0, 4)}년 주간회의 서명부(${r.round}차)`;
    const content = r.agendas
      .map(
        (a, i) =>
          `${i + 1}. ${a.title}\n${a.content}${a.decision ? "\n논의 결과·후속 조치: " + a.decision : ""}`,
      )
      .join("\n\n");
    const chunks = meetingTextPages(
      content + (r.notes.length > 100 ? "\n\n비고: " + r.notes : ""),
    );
    const minutes = chunks
      .map(
        (text, i) =>
          `<article class="mw-paper mw-minutes"><header><h2>회 의 록${i ? " (계속)" : ""}</h2><table><tbody><tr><th>교육팀장</th><th>교육원장</th></tr><tr><td></td><td></td></tr></tbody></table></header><table class="mw-meta"><tbody><tr><th>회의일시</th><td data-mw-linked="date time">${esc(date)}</td><th>회의장소</th><td data-mw-linked="place">${esc(r.place)}</td></tr><tr><th>참석자</th><td colspan="3" data-mw-linked="participants">총 ${people.length}명 · ${esc(people.map((p) => p.name).join(", "))}</td></tr><tr><th>목적</th><td colspan="3" data-mw-linked="purpose">${esc(r.purpose)}</td></tr><tr><th>안건</th><td colspan="3">${esc(
            r.agendas
              .map((a, j) => `${j + 1}. ${a.title}`)
              .join(" / ")
              .slice(0, 180) +
              (r.agendas.map((a) => a.title).join("").length > 150
                ? " … 전체 안건은 본문 참조"
                : ""),
          )}</td></tr></tbody></table><section class="mw-minutes-body"><b>내 용</b><div data-mw-linked="agendas">${esc(text)}</div></section><div class="mw-notes"><b>비 고</b><span data-mw-linked="notes">${esc(r.notes.length > 100 ? "비고 내용은 본문 참조" : r.notes)}</span></div><footer><img class="mw-institution-logo" src="${institutionLogo}" alt="화순장애인평생교육원"><small>${r.round}차</small></footer></article>`,
      )
      .join("");
    const signatures = Array.from(
      { length: Math.max(1, Math.ceil(people.length / 8)) },
      (_, page) =>
        `<article class="mw-paper mw-signatures"><h2>${esc(title)}</h2><p>${esc(date)}</p><table><thead><tr><th>연번</th><th>성명</th><th>직위</th><th>서명</th><th>비고</th></tr></thead><tbody>${Array.from(
          { length: 8 },
          (_, i) => {
            const person = people[page * 8 + i] || { name: "", position: "" };
            return `<tr><td>${page * 8 + i + 1}</td><td data-mw-linked="participants">${esc(person.name || "")}</td><td data-mw-linked="participants">${esc(person.position || "")}</td><td></td><td></td></tr>`;
          },
        ).join(
          "",
        )}</tbody></table><footer><img class="mw-institution-logo" src="${institutionLogo}" alt="화순장애인평생교육원"></footer></article>`,
    ).join("");
    const photos = this.attachments().filter((f) => f.role === "photo");
    const photoPages = Array.from(
      { length: Math.max(1, Math.ceil(photos.length / 2)) },
      (_, i) =>
        `<article class="mw-paper mw-photo-paper"><h2>${r.round}차 주간회의 사진</h2><p>${esc(date)} · ${esc(r.place)}</p>${
          photos
            .slice(i * 2, i * 2 + 2)
            .map(
              (f) =>
                `<figure><img src="${f.url}" alt="회의사진"><figcaption>${esc(f.name)}</figcaption></figure>`,
            )
            .join("") || "<p>회의사진 등록 전</p>"
        }</article>`,
    ).join("");
    return mode === "minutes"
      ? minutes
      : mode === "signatures"
        ? signatures
        : mode === "photo"
          ? photoPages
          : minutes + signatures;
  }
  private peopleEditor(): string {
    const people = meetingParticipants(this.current().participants);
    return `<table><thead><tr><th>성명</th><th>직위</th></tr></thead><tbody>${Array.from({ length: Math.max(this.participantRows, people.length) }, (_, i) => `<tr><td><input data-mw-person="${i}" data-person-key="name" aria-label="참석자 ${i + 1} 성명" value="${esc(people[i]?.name || "")}" maxlength="80"></td><td><input data-mw-person="${i}" data-person-key="position" aria-label="참석자 ${i + 1} 직위" value="${esc(people[i]?.position || "")}" maxlength="80"></td></tr>`).join("")}</tbody></table>`;
  }
  private bindPeople() {
    this.root
      ?.querySelectorAll<HTMLInputElement>("[data-mw-person]")
      .forEach((input) => {
        input.oninput = () => {
          const rows = [
            ...new Set(
              Array.from(
                this.root!.querySelectorAll<HTMLElement>("[data-mw-person]"),
              ).map((el) => Number(el.dataset.mwPerson)),
            ),
          ]
            .map((i) => ({
              name: this.root!.querySelector<HTMLInputElement>(
                `[data-mw-person="${i}"][data-person-key="name"]`,
              )!.value,
              position: this.root!.querySelector<HTMLInputElement>(
                `[data-mw-person="${i}"][data-person-key="position"]`,
              )!.value,
            }))
            .filter((p) => p.name || p.position);
          this.current().participants = rows
            .map((p) => p.name + "\t" + p.position)
            .join("\n");
          const bulk = this.root!.querySelector<HTMLTextAreaElement>(
            '[data-mw-field="participants"]',
          );
          if (bulk) bulk.value = this.current().participants;
          this.dirtyIds.add(this.selected);
          this.previewMode = "signatures";
          this.updatePreview("participants");
        };
        input.onfocus = () => {
          this.previewMode = "signatures";
          this.updatePreview("participants");
        };
      });
  }
  private observePreview() {
    this.previewObserver?.disconnect();
    const frame = this.root?.querySelector<HTMLElement>(".mw-preview-frame");
    if (!frame) return;
    this.previewObserver = new ResizeObserver(() =>
      frame.style.setProperty(
        "--mw-preview-zoom",
        String(Math.min(1, frame.clientWidth / ((190 * 96) / 25.4))),
      ),
    );
    this.previewObserver.observe(frame);
  }
  private updatePreview(key = "") {
    const record=this.current();
    const peopleSummary=this.root?.querySelector<HTMLElement>(".mw-people-summary");
    if(peopleSummary) peopleSummary.textContent=meetingParticipants(record.participants).map(p=>p.name+" · "+p.position).join(" / ") || "참석자를 한 번 등록하면 다음 회의에 이어 씁니다.";
    const peopleToggle=this.root?.querySelector<HTMLElement>(".mw-people-settings > summary");
    if(peopleToggle) peopleToggle.textContent="참석자 "+meetingParticipants(record.participants).length+"명 · 추가·수정";
    const basicSummary=this.root?.querySelector<HTMLElement>(".mw-defaults > p");
    if(basicSummary) basicSummary.textContent=record.time+" · "+record.place+" · "+record.purpose;
    const preview = this.root?.querySelector<HTMLElement>(".mw-preview");
    if (!preview) return;
    preview.innerHTML = this.papers(this.previewMode);
    if (key)
      preview
        .querySelectorAll<HTMLElement>(`[data-mw-linked~="${key}"]`)
        .forEach((el) => el.classList.add("mw-linked-active"));
    this.root
      ?.querySelectorAll<HTMLButtonElement>("[data-mw-preview]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(b.dataset.mwPreview === this.previewMode),
        ),
      );
    const option = this.root?.querySelector<HTMLOptionElement>(
      `#mw-record option[value="${this.selected}"]`,
    );
    if (option)
      option.textContent =
        this.current().date + " · " + this.current().round + "차";
  }
  private validDate() {
    const date = this.current().date;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date + "T12:00:00Z")) ||
      new Date(date + "T12:00:00Z").toISOString().slice(0, 10) !== date
    ) {
      this.message = "회의일을 올바르게 선택하세요.";
      this.render();
      return false;
    }
    return true;
  }
  private bind() {
    const root = this.root!;
    root.querySelector<HTMLButtonElement>("#mw-refresh")!.onclick=()=>void this.refreshServer();
    root.querySelector<HTMLButtonElement>("#mw-save")!.onclick=()=>void this.saveServer();
    root.querySelector<HTMLButtonElement>("#mw-load")!.onclick=()=>{const item=this.serverItems.find(i=>i.id===root.querySelector<HTMLSelectElement>("#mw-server")!.value);if(item) void this.loadServer(item);};
    this.bindPeople();
    root.querySelectorAll<HTMLButtonElement>("[data-mw-preview]").forEach(
      (b) =>
        (b.onclick = () => {
          this.previewMode = b.dataset.mwPreview!;
          this.updatePreview();
        }),
    );
    root.querySelector<HTMLButtonElement>("#mw-person-add")!.onclick = () => {
      this.participantRows = Math.min(
        64,
        Math.max(
          this.participantRows,
          meetingParticipants(this.current().participants).length,
        ) + 1,
      );
      root.querySelector(".mw-people-grid")!.innerHTML = this.peopleEditor();
      this.bindPeople();
    };
    root
      .querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >("[data-mw-field]")
      .forEach(
        (el) =>
          (el.oninput = () => {
            const key = el.dataset.mwField as keyof MeetingRecord;
            if (key === "round") {
              const n = Number(el.value);
              if (!Number.isInteger(n) || n < 1 || n > 999) return;
              this.current().round = n;
            } else if (
              [
                "date",
                "time",
                "place",
                "purpose",
                "participants",
                "notes",
              ].includes(key)
            ) {
              (this.current() as unknown as Record<string, unknown>)[key] =
                el.value.slice(0, 5000);
            }
            this.dirtyIds.add(this.selected);
            if (key === "participants") {
              this.previewMode = "signatures";
              root.querySelector(".mw-people-grid")!.innerHTML =
                this.peopleEditor();
              this.bindPeople();
            }
            this.updatePreview(key);
          }),
      );
    root
      .querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >("[data-mw-agenda]")
      .forEach(
        (el) =>
          (el.oninput = () => {
            const a = this.current().agendas.find(
              (a) => a.id === el.dataset.mwAgenda,
            );
            if (a) {
              a[el.dataset.key as keyof Omit<MeetingAgenda, "id">] = el.value;
              this.dirtyIds.add(this.selected);
              this.previewMode = "minutes";
              this.updatePreview("agendas");
            }
          }),
      );
    root
      .querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >("[data-mw-field]")
      .forEach(
        (el) =>
          (el.onfocus = () => {
            const key = el.dataset.mwField!;
            this.previewMode =
              key === "participants" ? "signatures" : "minutes";
            this.updatePreview(key);
          }),
      );
    root.querySelector<HTMLSelectElement>("#mw-record")!.onchange = (e) => {
      this.selected = (e.target as HTMLSelectElement).value;
      this.render();
    };
    root.querySelector<HTMLButtonElement>("#mw-next")!.onclick = () => {
      if (!this.validDate()) return;
      const r = this.current(),
        date = nextMonday(r.date, true),
        year = date.slice(0, 4),
        round =
          Math.max(
            0,
            ...this.records
              .filter((m) => m.date.startsWith(year))
              .map((m) => m.round),
            ...this.serverItems.filter(item=>item.metadata.academicYear===Number(year)).map(item=>Number(item.metadata.referenceLocation!.split("-").at(-1))),
          ) + 1;
      const next = blank(round, date);
      next.participants = r.participants;
      next.time=r.time; next.place=r.place; next.purpose=r.purpose;
      this.records.push(next);
      this.selected = next.id;
      this.dirtyIds.add(this.selected);
      this.render();
    };
    root.querySelector<HTMLButtonElement>("#mw-add")!.onclick = () => {
      if (this.current().agendas.length >= 30) return;
      this.current().agendas.push({
        id: crypto.randomUUID(),
        author: "",
        title: "",
        content: "",
        decision: "",
      });
      this.dirtyIds.add(this.selected);
      this.render();
    };
    root.querySelectorAll<HTMLButtonElement>("[data-mw-print]").forEach(
      (b) =>
        (b.onclick = () => {
          if (!this.validDate()) return;
          root.querySelector(".mw-print-output")!.innerHTML = this.papers(
            b.dataset.mwPrint!,
          );
          document.body.dataset.meetingPrint = "true";
          window.print();
        }),
    );
    root.querySelector<HTMLInputElement>("#mw-files")!.onchange = (e) => {
      void this.addFiles(
        Array.from((e.target as HTMLInputElement).files || []),
      );
    };
    const drop = root.querySelector<HTMLElement>(".mw-drop")!;
    drop.ondragover = (e) => {e.preventDefault(); if(!this.readOnly && !this.busy && !this.pendingSave) {drop.classList.add("mw-dragging");if(e.dataTransfer)e.dataTransfer.dropEffect="copy";}};
    drop.ondragleave = (e) => {if(!drop.contains(e.relatedTarget as Node)) drop.classList.remove("mw-dragging");};
    drop.ondrop = (e) => {
      e.preventDefault();
      drop.classList.remove("mw-dragging");
      void this.addFiles(Array.from(e.dataTransfer?.files ?? []));
    };
    root.querySelectorAll<HTMLSelectElement>("[data-mw-role]").forEach(
      (el) =>
        (el.onchange = () => {
          const f = this.attachments().find((f) => f.id === el.dataset.mwRole);
          if (f) {
            f.role = el.value as Attachment["role"];
            this.dirtyIds.add(this.selected);
            this.render();
          }
        }),
    );
    root.querySelectorAll<HTMLButtonElement>("[data-mw-remove]").forEach(
      (b) =>
        (b.onclick = () => {
          const f = this.attachments().find((f) => f.id === b.dataset.mwRemove);
          if (f) {
            URL.revokeObjectURL(f.url);
            this.files.set(
              this.selected,
              this.attachments().filter((x) => x !== f),
            );
            this.dirtyIds.add(this.selected);
            this.render();
          }
        }),
    );
    root.querySelector<HTMLButtonElement>("#mw-export")!.onclick = () => {
      void this.export();
    };
    root.querySelector<HTMLInputElement>("#mw-import")!.onchange = (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) void this.import(file);
    };
  }
  private async addFiles(input: File[]) {
    if(this.readOnly || this.pendingSave) return;
    if (this.busy) return;
    const id = this.selected,
      token = this.generation,
      current = this.attachments();
    if (
      current.length + input.length > 30 ||
      input.some(
        (f) =>
          ![
            "application/pdf",
            "image/jpeg",
            "image/png",
            "image/webp",
          ].includes(f.type) || f.size > 30 * 1024 * 1024,
      ) ||
      current.reduce((n, f) => n + f.bytes.length, 0) +
        input.reduce((n, f) => n + f.size, 0) >
        100 * 1024 * 1024
    ) {
      this.message =
        "PDF·JPG·PNG·WebP, 파일당 30MB·회의당 30개/100MB 이내로 선택하세요.";
      this.render();
      return;
    }
    this.busy = true;
    try {
      const added = await Promise.all(
        input.map(async (f) => ({
          id: crypto.randomUUID(),
          name: f.name,
          type: f.type,
          role: meetingFileRole(f.name, f.type),
          bytes: new Uint8Array(await f.arrayBuffer()),
          url: URL.createObjectURL(f),
        })),
      );
      if (token !== this.generation) {
        added.forEach((f) => URL.revokeObjectURL(f.url));
        return;
      }
      this.files.set(id, [...current, ...added]);
      this.dirtyIds.add(id);
      this.message =
        "파일을 한 회의에 모았습니다. 합본 PDF는 ‘회의록·서명부 합본 스캔’으로 분류하세요.";
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.render();
      }
    }
  }
  private active(token: number, scope: string) { return token === this.generation && scope === this.getScope(); }
  private async refreshServer() {
    const connection=this.getConnection(); if(!connection || this.busy || this.pendingSave) return;
    const token=this.generation, scope=this.getScope(); this.busy=true; this.render();
    try {
      this.storage ??= new MeetingStorage(connection);
      const items=await this.storage.list();
      if(!this.active(token,scope)) return;
      this.serverItems=items;
      if(items.length && !this.readOnly && this.records.length===1 && !this.loaded.size && !this.dirtyIds.size && !this.attachments().length) {
        const bytes=await this.storage.load(items[0]);
        if(!this.active(token,scope)) return;
        await this.import(new File([bytes as BlobPart],"meeting.zip"),items[0]);
        if(!this.active(token,scope)) return;
        if(this.loaded.has(this.selected)) {this.message="최근 보관 회차를 불러왔습니다. 다음 회의 만들기를 누르면 참석자·시간·장소·목적을 이어 씁니다.";return;}
      }
      this.message=items.length ? "회차별 서버 목록을 불러왔습니다." : "보관된 회의가 없습니다. 회차를 확인한 뒤 저장하세요.";
    } catch(e) { if(this.active(token,scope)) this.message=e instanceof Error?e.message:"서버 목록을 확인하지 못했습니다."; }
    finally { if(this.active(token,scope)) {this.busy=false;this.render();} }
  }
  private async loadServer(item: FoundationItem) {
    if(this.busy || this.pendingSave || !this.getConnection()) return;
    const token=this.generation,scope=this.getScope();this.busy=true;this.render();
    try {
      this.storage ??= new MeetingStorage(this.getConnection()!);
      const bytes=await this.storage.load(item);
      if(!this.active(token,scope)) return;
      await this.import(new File([bytes as BlobPart],"meeting.zip"),item);
    } catch(e) { if(this.active(token,scope)) this.message=e instanceof Error?e.message:"보관본을 불러오지 못했습니다."; }
    finally { if(this.active(token,scope)) {this.busy=false;this.render();} }
  }
  private async saveServer() {
    const connection=this.getConnection();if(!connection?.canWrite || this.readOnly || this.busy) return;
    const token=this.generation,scope=this.getScope();
    try {
      if(!this.pendingSave) {
        const r=this.current(),key=meetingKey(r.date,r.round),old=this.loaded.get(r.id)??null;
        if(old && old.metadata.referenceLocation!=="meetings/archive/v1/"+key) throw Error("불러온 회의의 연도·회차는 바꿔 저장할 수 없습니다. 다음 회의를 만들거나 묶음 파일을 다시 열어 새 회차로 저장하세요.");
        if(!old && this.serverItems.some(i=>i.metadata.referenceLocation==="meetings/archive/v1/"+key)) throw Error("이미 보관된 회차입니다. 서버 보관본을 불러와 수정하세요.");
        this.pendingSave={id:r.id,key,bytes:this.bundle(),old,requestId:crypto.randomUUID()};
      }
      this.busy=true;this.render();this.storage ??= new MeetingStorage(connection);
      const pending=this.pendingSave,item=await this.storage.save(pending.key,pending.bytes,pending.old,pending.requestId);
      if(!this.active(token,scope)) return;
      this.loaded.set(pending.id,item);this.dirtyIds.delete(pending.id);
      this.serverItems=[item,...this.serverItems.filter(i=>i.id!==item.id)];this.pendingSave=null;
      this.message="회차별 서버 저장을 확인했습니다. 회의록·서명부·사진을 함께 보관했습니다.";
    } catch(e) {
      if(!this.active(token,scope)) return;
      if(!(e instanceof FoundationCloudError) || !e.mayHaveCommitted && ["access","conflict","contract"].includes(e.code)) this.pendingSave=null;
      this.message=e instanceof Error?e.message:"서버 저장 결과를 확인하지 못했습니다. 같은 요청으로 재확인하세요.";
    } finally { if(this.active(token,scope)) {this.busy=false;this.render();} }
  }
  private bundle() {
    const files = this.attachments(),
      data: Record<string, Uint8Array> = {};
    const attachments = files.map((f) => {
      const path = `files/${f.id}`;
      data[path] = f.bytes;
      return { path, id: f.id, name: f.name, type: f.type, role: f.role };
    });
    data["meeting.json"] = strToU8(
      JSON.stringify(
        { format: "hwasun-meeting-v1", meeting: this.current(), attachments },
        null,
        2,
      ),
    );
    return zipSync(data, { level: 0 });
  }
  private async export() {
    const bytes = this.bundle(),
      url = URL.createObjectURL(
        new Blob([bytes as BlobPart], { type: "application/zip" }),
      );
    const a = document.createElement("a");
    a.href = url;
    a.download = `주간회의_${this.current().date}_${this.current().round}차_한묶음.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.dirtyIds.delete(this.selected);
    this.message =
      "묶음 파일 다운로드를 요청했습니다. 기관의 보호된 보관 위치에 파일을 보관하세요. 서버 보관 완료는 아닙니다.";
    this.render();
  }
  private async import(file: File, serverItem?: FoundationItem) {
    if ((!serverItem && (this.busy || this.readOnly || this.pendingSave)) || file.size > 100 * 1024 * 1024) return;
    this.busy = true;
    const token = this.generation;
    try {
      let total = 0,
        count = 0;
      const all = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (f) => {
          total += f.originalSize;
          count++;
          if (total > 100 * 1024 * 1024 || count > 32)
            throw Error("묶음 크기 초과");
          return true;
        },
      });
      const raw = all["meeting.json"];
      if (!raw || raw.length > 500000)
        throw Error("회의 묶음 파일이 아닙니다.");
      const data = JSON.parse(strFromU8(raw)),
        m = data.meeting;
      if (
        data.format !== "hwasun-meeting-v1" ||
        !m ||
        !Number.isInteger(m.round) ||
        m.round < 1 ||
        m.round > 999 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(m.date) ||
        !/^\d{2}:\d{2}$/.test(m.time) ||
        !["place", "purpose", "participants", "notes"].every(
          (k) => typeof m[k] === "string" && m[k].length <= 5000,
        ) ||
        !Array.isArray(m.agendas) ||
        m.agendas.length > 30 ||
        !m.agendas.every((a: MeetingAgenda) =>
          ["author", "title", "content", "decision"].every(
            (k) =>
              typeof (a as unknown as Record<string, unknown>)[k] ===
                "string" &&
              String((a as unknown as Record<string, unknown>)[k]).length <=
                5000,
          ),
        ) ||
        !Array.isArray(data.attachments) ||
        data.attachments.length > 30
      )
        throw Error("회의 정보 형식을 확인하세요.");
      if(serverItem && meetingKey(m.date,m.round)!==serverItem.metadata.referenceLocation?.split("/").at(-1)) throw Error("보관 회차와 회의 내용이 다릅니다.");
      const parsed = data.attachments.map(
        (f: {
          path: string;
          name: string;
          type: string;
          role: Attachment["role"];
        }) => {
          if (
            !/^files\/[\w-]+$/.test(f.path) ||
            !all[f.path] ||
            typeof f.name !== "string" ||
            f.name.length > 255 ||
            !Object.hasOwn(roles, f.role) ||
            ![
              "application/pdf",
              "image/jpeg",
              "image/png",
              "image/webp",
            ].includes(f.type)
          )
            throw Error("첨부 형식 확인 필요");
          return {
            id: crypto.randomUUID(),
            name: f.name,
            type: f.type,
            role: f.role,
            bytes: all[f.path],
            url: "",
          };
        },
      );
      if (token !== this.generation) return;
      const record: MeetingRecord = {
        id: crypto.randomUUID(),
        round: m.round,
        date: m.date,
        time: m.time,
        place: m.place,
        purpose: m.purpose,
        participants: m.participants,
        notes: m.notes,
        agendas: m.agendas.map((a: MeetingAgenda) => ({
          id: crypto.randomUUID(),
          author: a.author,
          title: a.title,
          content: a.content,
          decision: a.decision,
        })),
      };
      parsed.forEach(
        (f: Attachment) =>
          (f.url = URL.createObjectURL(
            new Blob([f.bytes as BlobPart], { type: f.type }),
          )),
      );
      this.records.push(record);
      this.files.set(record.id, parsed);
      this.selected = record.id;
      this.message = serverItem ? "회차별 서버 보관본을 불러왔습니다." : "묶음 파일을 열었습니다. 서버 보관은 별도로 저장하세요.";
      if(serverItem) {this.loaded.set(record.id,serverItem);this.dirtyIds.delete(record.id);} else this.dirtyIds.add(record.id);
    } catch (e) {
      if (token === this.generation)
        this.message =
          e instanceof Error ? e.message : "묶음 파일을 확인하세요.";
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.render();
      }
    }
  }
}
