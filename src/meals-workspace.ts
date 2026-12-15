import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import {
  newMealState,
  emptyMealDay,
  mealWeeks,
  mealTotals,
  parseMealState,
  type MealState,
  type MealTab,
  type MealDestination,
  validMealMonth,
  isMealsArchive,
  mealFormLabels as labels,
  type MealDay,
} from "./meals-model";
import { mealsPDF, readMealsPDFArchive } from "./meals-pdf";
import type {
  SupabaseFoundationRepository,
  FoundationScope,
  FoundationItem,
} from "./foundation-cloud-repository";
import type { PeopleSnapshot } from "./people-types";
import { seoulToday } from "./directory-presentation";
import "./meals-workspace.css";
type Repo = Pick<
  SupabaseFoundationRepository,
  "list" | "uploadNew" | "download"
>;
type Context = {
  key: string;
  scope: FoundationScope | null;
  canSave: boolean;
  people: PeopleSnapshot | null;
};
type Media = {
  id: string;
  name: string;
  mime: string;
  bytes: Uint8Array;
  preview: Uint8Array;
  url: string;
  server?: { id: string; versionId: string };
};
const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export class MealsWorkspace {
  private root: HTMLElement | null = null;
  private key = "";
  private states = new Map<string, MealState>();
  private month = seoulToday().slice(0, 7);
  private tab: MealTab = "applications";
  private selected = "";
  private media = new Map<string, Media>();
  private unsaved = new Set<string>();
  private get dirty() {
    return this.unsaved.size > 0;
  }
  private set dirty(value: boolean) {
    const key = this.month + "/" + this.tab;
    if (value) this.unsaved.add(key);
    else this.unsaved.delete(key);
  }
  private busy = false;
  private message = "";
  private generation = 0;
  private archives: FoundationItem[] = [];
  private saveIntent: {
    tab: MealTab;
    month: string;
    file: File;
    requestId: string;
  } | null = null;
  constructor(
    private repository: Repo | null,
    private context: () => Context,
  ) {
    window.addEventListener(
      "afterprint",
      () => delete document.body.dataset.mealsPrint,
    );
  }
  get hasPendingWork() {
    return this.dirty || this.busy || !!this.saveIntent;
  }
  get entryMonth() {
    return this.key === this.context().key ? this.month : seoulToday().slice(0, 7);
  }

  /** Reuse the existing editor and archive. A shortcut must not replace a draft
   * or pre-load the contents of a saved record. */
  async openMonth(month: string, target: MealDestination): Promise<boolean> {
    const current = this.context();
    if (!this.root?.isConnected || this.hasPendingWork || !current.scope || this.key !== current.key ||
        !validMealMonth(month) || (target !== "archive" && !Object.hasOwn(labels, target))) return false;
    this.switchMonth(month);
    this.message = "";
    if (target === "archive") {
      this.archives = [];
      await this.list();
    } else {
      this.tab = target;
      this.paint();
    }
    if (!this.root?.isConnected || this.key !== current.key || this.context().key !== current.key) return false;
    const destination = this.root.querySelector<HTMLElement>(target === "archive"
      ? this.archives.length ? ".ml-archives h2" : ".ml-status"
      : '[data-ml-tab][aria-pressed="true"]');
    if (destination) {
      if (target === "archive") destination.tabIndex = -1;
      destination.focus({ preventScroll: true });
      destination.scrollIntoView({ block: "nearest" });
    }
    return true;
  }

  private switchMonth(month: string) {
    if (month === this.month) return;
    this.month = month;
    this.selected = "";
    this.archives = [];
    this.message = "";
  }
  private get state() {
    if (!this.states.has(this.month)) {
      const s = newMealState(this.month);
      s.asOf = seoulToday();
      this.states.set(this.month, s);
    }
    return this.states.get(this.month)!;
  }
  clear() {
    this.generation++;
    this.root?.replaceChildren();
    this.root = null;
    for (const m of this.media.values()) URL.revokeObjectURL(m.url);
    this.media.clear();
    this.states.clear();
    this.unsaved.clear();
    this.archives = [];
    this.month = seoulToday().slice(0, 7);
    this.tab = "applications";
    this.selected = "";
    this.key = "";
    this.dirty = false;
    this.busy = false;
    this.saveIntent = null;
    this.message = "";
    delete document.body.dataset.mealsPrint;
  }
  refreshContext() {
    const c = this.context();
    if (c.key !== this.key || !c.scope) {
      this.clear();
      this.key = c.key;
      return;
    }
    if (this.dirty) return;
    // A roster refresh may complete just after opening a form or archive.
    // Keep focus within that same view, without retaining any field values.
    const active = document.activeElement;
    const focus = active instanceof HTMLElement && this.root?.contains(active)
      ? active.matches("[data-ml-tab]") ? '[data-ml-tab][aria-pressed="true"]'
        : active.matches(".ml-archives h2") ? ".ml-archives h2"
        : active.matches(".ml-status") ? ".ml-status"
        : active.id ? "#" + CSS.escape(active.id) : ""
      : "";
    this.paint();
    const target = focus ? this.root?.querySelector<HTMLElement>(focus) : null;
    if (target) {
      if (target.matches(".ml-archives h2, .ml-status")) target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  }
  leave() {
    if (this.busy || this.saveIntent) {
      this.status("저장 결과를 확인한 뒤 이동하세요.");
      return false;
    }
    if (this.dirty) {
      this.status(
        "미저장 입력이 있습니다. 서버 보관 또는 편집 묶음 받기 후 이동하세요.",
      );
      return false;
    }
    this.root = null;
    return true;
  }
  view() {
    return '<div id="meals-workspace"></div>';
  }
  mount(root: HTMLElement) {
    const c = this.context();
    if (c.key !== this.key) {
      this.clear();
      this.key = c.key;
    }
    this.root = root;
    this.paint();
  }
  private status(message: string) {
    this.message = message;
    const out = this.root?.querySelector("[role=status]");
    if (out) out.textContent = message;
  }
  private day(date = this.selected) {
    if (!this.state.days[date]) this.state.days[date] = emptyMealDay();
    return this.state.days[date];
  }
  private change() {
    this.dirty = true;
    this.status("이 창의 편집 중 · 서버 보관 전");
    this.refreshPreview();
  }
  private paint() {
    if (!this.root?.isConnected) return;
    const c = this.context(),
      s = this.state,
      days = mealWeeks(s.month, s.serviceDays).flat().filter(Boolean);
    if (!days.includes(this.selected)) this.selected = days[0] || "";
    const d = s.days[this.selected] || emptyMealDay();
    const learners =
      c.people?.people
        .filter(
          (p) =>
            p.kind === "learner" && !s.applicants.some((r) => r.id === p.id),
        )
        .sort((a, b) => a.data.name.localeCompare(b.data.name, "ko")) || [];
    this.root.innerHTML = `<section class="ml-workspace">${this.saveIntent ? `<button type="button" id="ml-save-retry" ${this.busy ? "disabled" : ""}>같은 보관 요청 재확인</button>` : ""}<fieldset class="ml-transaction" ${this.busy || this.saveIntent ? "disabled" : ""}><header><h1>급간식 기록</h1><p>신청 현황 · 날짜별 급식 사진 · 사진/수기 식단표를 입력하고 출력·보관합니다.</p></header><nav class="ml-tabs">${Object.entries(
      labels,
    )
      .map(
        ([id, label]) =>
          `<button type="button" data-ml-tab="${id}" aria-pressed="${this.tab === id}">${label}</button>`,
      )
      .join(
        "",
      )}</nav><div class="ml-toolbar"><label>대상 월<input id="ml-month" type="month" value="${s.month}" ${this.busy ? "disabled" : ""}></label><label>출력 이미지 맞춤<select id="ml-fit"><option value="contain" ${s.fit === "contain" ? "selected" : ""}>전체 보이게</option><option value="cover" ${s.fit === "cover" ? "selected" : ""}>칸 채우기</option></select></label><button id="ml-print">현재 서식 A4 인쇄</button><button id="ml-pdf">A4 PDF 받기</button><button id="ml-save" ${!c.scope || !c.canSave || this.busy ? "disabled" : ""}>${this.saveIntent ? "같은 보관 요청 재확인" : "서버 보관"}</button><button id="ml-list" ${!c.scope || this.busy ? "disabled" : ""}>서버 보관함</button></div><p class="ml-status" role="status">${esc(this.message || "입력은 이 창의 초안입니다. 서버 보관 성공을 확인한 자료만 보관 완료로 표시합니다.")}</p><details class="ml-settings"><summary>운영 요일·학기·편집 묶음</summary><div class="ml-toolbar"><label>학년도<input id="ml-year" type="number" min="2000" max="2200" value="${s.academicYear}"></label><label>학기<select id="ml-semester"><option value="1" ${s.semester === 1 ? "selected" : ""}>1학기</option><option value="2" ${s.semester === 2 ? "selected" : ""}>2학기</option></select></label><label>현황 기준일<input id="ml-asof" type="date" value="${s.asOf}"></label></div><div class="ml-weekdays">사진·식단표 운영 요일 ${[1, 2, 3, 4, 5].map((day) => `<label><input type="checkbox" data-ml-weekday="${day}" ${s.serviceDays.includes(day) ? "checked" : ""}>${["", "월", "화", "수", "목", "금"][day]}</label>`).join("")}</div><button id="ml-backup">편집 묶음 ZIP 받기</button><label>편집 묶음 불러오기<input id="ml-restore" type="file" accept=".zip"></label><p>기본 사진·식단표는 참고 서식처럼 월~목이며 금요일은 필요할 때 추가합니다. 신청 현황은 월~금을 표시합니다. 휴일은 날짜를 선택해 직접 표시합니다.</p></details>${this.archives.length ? `<section class="ml-archives"><h2>현재 월 서버 보관본</h2>${this.archives.map((a) => `<div><span>${esc(a.metadata.title)} · ${esc(a.updatedAt.slice(0, 10))}</span><button data-ml-load="${a.id}">불러오기</button></div>`).join("")}</section>` : ""}<div class="ml-layout"><aside class="ml-editor">${this.tab === "applications" ? `<h2>신청 교육생</h2><label>행정망 교육생 명부<select id="ml-learner"><option value="">교육생 선택</option>${learners.map((p) => `<option value="${p.id}">${esc(p.data.name)}</option>`).join("")}</select></label><button id="ml-add-person">선택 교육생 추가</button><p>기존/신규 구분과 동의 여부는 직접 확인합니다. 출석 기록을 식사 신청이나 실제 제공으로 자동 처리하지 않습니다.</p><label>명부 미연결 교육생 이름<input id="ml-manual-name" maxlength="80"></label><button id="ml-add-manual">이름 직접 추가</button><p>요일·동의·비고는 오른쪽 현황표에서 수정합니다. 비고는 40자 이내입니다.</p>` : `<h2>${this.tab === "photos" ? "급식 사진" : "식단표"} 입력</h2><label>날짜<select id="ml-date">${days.map((date) => `<option value="${date}" ${date === this.selected ? "selected" : ""}>${date}</option>`).join("")}</select></label><label class="ml-inline"><input id="ml-closed" type="checkbox" ${d.closed ? "checked" : ""}>휴일·미제공</label><label>안내/비고<input id="ml-day-note" maxlength="80" value="${esc(d.note)}" placeholder="예: 대체공휴일"></label>${this.tab === "photos" ? `<label>급식 사진 1<input type="file" id="ml-photo-0" accept="image/jpeg,image/png,image/webp"></label><label>급식 사진 2 (선택)<input type="file" id="ml-photo-1" accept="image/jpeg,image/png,image/webp"></label><button id="ml-remove-photos">이 날짜 사진 비우기</button><p>식사·배식 사진 등 최대 2장을 날짜 칸 안에 자동 배치합니다. 원본은 별도로 보존합니다.</p>` : `<label>입력 방식<select id="ml-menu-mode"><option value="photo" ${d.menuMode === "photo" ? "selected" : ""}>사진 (기본)</option><option value="text" ${d.menuMode === "text" ? "selected" : ""}>수기 입력</option><option value="both" ${d.menuMode === "both" ? "selected" : ""}>사진 + 수기 함께</option></select></label><label>식단표 사진<input type="file" id="ml-menu-photo" accept="image/jpeg,image/png,image/webp"></label><label>수기 식단<textarea id="ml-menu-text" rows="7" maxlength="220" placeholder="한 줄에 메뉴 하나씩">${esc(d.menuText)}</textarea></label><button id="ml-remove-menu">식단표 사진 비우기</button><p>사진이 없는 날은 수기로 입력하며 같은 달에 사진·수기 날짜를 섞어 사용할 수 있습니다.</p>`}`}</aside><div class="ml-preview">${this.preview()}</div></div></fieldset></section>`;
    this.bind();
  }
  private preview() {
    const s = this.state;
    if (this.tab === "applications") {
      const sorted = s.applicants
          .slice()
          .sort(
            (a, b) =>
              ({ existing: 0, new: 1, unconfirmed: 2 })[a.group] -
                { existing: 0, new: 1, unconfirmed: 2 }[b.group] ||
              a.name.localeCompare(b.name, "ko"),
          ),
        chunks = Math.max(1, Math.ceil(sorted.length / 32));
      return Array.from(
        { length: chunks },
        (_, part) =>
          `<article class="ml-paper"><h2>${s.academicYear}년 ${s.semester}학기 급간식 신청 현황</h2><p class="ml-asof">${esc(s.asOf)} 기준</p><table class="ml-applications"><thead><tr><th>구분</th><th>연번</th><th>성명</th>${["월", "화", "수", "목", "금"].map((d) => `<th>${d}</th>`).join("")}<th>동의서</th><th>비고</th><th class="ml-no-print">관리</th></tr></thead><tbody>${
            sorted
              .slice(part * 32, (part + 1) * 32)
              .map(
                (r, i) =>
                  `<tr data-ml-row="${esc(r.id)}"><td><select data-ml-group aria-label="${esc(r.name)} 구분">${[
                    ["unconfirmed", "확인 전"],
                    ["existing", "기존"],
                    ["new", "신규"],
                  ]
                    .map(
                      ([v, label]) =>
                        `<option value="${v}" ${r.group === v ? "selected" : ""}>${label}</option>`,
                    )
                    .join(
                      "",
                    )}</select><span class="ml-only-print">${{ existing: "기존", new: "신규", unconfirmed: "확인 전" }[r.group]}</span></td><td>${part * 32 + i + 1}</td><th>${esc(r.name)}</th>${r.days.map((yes, day) => `<td><input type="checkbox" data-ml-apply-day="${day}" aria-label="${esc(r.name)} ${["월", "화", "수", "목", "금"][day]} 신청" ${yes ? "checked" : ""}><span class="ml-only-print">${yes ? "○" : ""}</span></td>`).join("")}<td><select data-ml-consent aria-label="${esc(r.name)} 동의서">${[
                    ["unconfirmed", "확인 전"],
                    ["yes", "○"],
                    ["no", "×"],
                  ]
                    .map(
                      ([v, label]) =>
                        `<option value="${v}" ${r.consent === v ? "selected" : ""}>${label}</option>`,
                    )
                    .join(
                      "",
                    )}</select><span class="ml-only-print">${{ yes: "○", no: "×", unconfirmed: "확인 전" }[r.consent]}</span></td><td><input data-ml-row-note maxlength="40" value="${esc(r.note)}" aria-label="${esc(r.name)} 비고"><span class="ml-only-print">${esc(r.note)}</span></td><td class="ml-no-print"><button data-ml-delete="${esc(r.id)}">삭제</button></td></tr>`,
              )
              .join("") ||
            '<tr><td colspan="11">교육생을 선택해 신청 현황에 추가하세요.</td></tr>'
          }</tbody><tfoot><tr><th colspan="3">${part === chunks - 1 ? "전체 합계" : "쪽 합계"}</th>${mealTotals(
            part === chunks - 1
              ? sorted
              : sorted.slice(part * 32, (part + 1) * 32),
          )
            .map((n) => `<td>${n}</td>`)
            .join(
              "",
            )}<td colspan="3">신청 기준 · 동의 별도 확인</td></tr></tfoot></table><footer>화순장애인평생교육원 · ${part + 1}/${chunks}쪽</footer></article>`,
      ).join("");
    }
    const weeks = mealWeeks(s.month, s.serviceDays);
    return `<article class="ml-paper"><h2>〈 ${Number(s.month.slice(5))}월 ${this.tab === "photos" ? "급식 사진" : "식단표"} 〉</h2><div class="ml-calendar" style="--ml-columns:${s.serviceDays.length};--ml-weeks:${weeks.length}">${s.serviceDays.map((d) => `<div class="ml-calendar-head">${["", "월", "화", "수", "목", "금"][d]}</div>`).join("")}${weeks
      .flatMap((week) =>
        week.map((date) => {
          const d = s.days[date] || emptyMealDay();
          return `<section class="ml-day ${date === this.selected ? "ml-selected" : ""}">${date ? `<button class="ml-day-number" data-ml-date="${date}" aria-label="${date} 편집">${Number(date.slice(-2))}</button><div class="ml-day-content">${d.closed ? `<p class="ml-closed-label">${esc(d.note || "미제공")}</p>` : this.tab === "photos" ? `<div class="ml-day-images">${d.photos.map((id) => this.image(id)).join("")}</div>` : `<div class="ml-menu-content ${d.menuMode === "both" ? "ml-both" : ""}">${d.menuMode !== "text" && d.menuImage ? this.image(d.menuImage) : ""}${d.menuMode !== "photo" ? `<p class="ml-menu-written">${esc(d.menuText)}</p>` : ""}</div>`}</div>${d.note && !d.closed ? `<small class="ml-day-caption">${esc(d.note)}</small>` : ""}` : ""}</section>`;
        }),
      )
      .join(
        "",
      )}</div><footer>화순장애인평생교육원 [직인생략]</footer></article>`;
  }
  private image(id: string) {
    const m = this.media.get(id);
    return m
      ? `<img src="${m.url}" alt="업로드된 ${this.tab === "photos" ? "급식 사진" : "식단표"}" style="object-fit:${this.state.fit}">`
      : "";
  }
  private refreshPreview() {
    const preview = this.root?.querySelector(".ml-preview");
    if (preview) {
      preview.innerHTML = this.preview();
      this.bindPreview();
    }
  }
  private bindPreview() {
    this.root?.querySelectorAll<HTMLButtonElement>("[data-ml-date]").forEach(
      (b) =>
        (b.onclick = () => {
          this.selected = b.dataset.mlDate!;
          this.paint();
        }),
    );
    this.root?.querySelectorAll<HTMLElement>("[data-ml-row]").forEach((tr) => {
      const r = this.state.applicants.find((r) => r.id === tr.dataset.mlRow)!;
      tr.querySelector<HTMLSelectElement>("[data-ml-group]")?.addEventListener(
        "change",
        (e) => {
          r.group = (e.target as HTMLSelectElement).value as typeof r.group;
          this.change();
        },
      );
      tr.querySelector<HTMLSelectElement>(
        "[data-ml-consent]",
      )?.addEventListener("change", (e) => {
        r.consent = (e.target as HTMLSelectElement).value as typeof r.consent;
        this.change();
      });
      tr.querySelectorAll<HTMLInputElement>("[data-ml-apply-day]").forEach(
        (input) =>
          (input.onchange = () => {
            r.days[Number(input.dataset.mlApplyDay)] = input.checked;
            this.change();
          }),
      );
      const note = tr.querySelector<HTMLInputElement>("[data-ml-row-note]");
      if (note)
        note.oninput = () => {
          r.note = note.value;
          this.dirty = true;
          const span = note.nextElementSibling;
          if (span) span.textContent = note.value;
          this.status("이 창의 편집 중 · 서버 보관 전");
        };
    });
    this.root?.querySelectorAll<HTMLButtonElement>("[data-ml-delete]").forEach(
      (b) =>
        (b.onclick = () => {
          this.state.applicants = this.state.applicants.filter(
            (r) => r.id !== b.dataset.mlDelete,
          );
          this.dirty = true;
          this.paint();
        }),
    );
  }
  private bind() {
    const root = this.root!;
    root
      .querySelector<HTMLButtonElement>("#ml-save-retry")
      ?.addEventListener("click", () => void this.save());
    this.bindPreview();
    root.querySelectorAll<HTMLButtonElement>("[data-ml-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          if (this.busy || this.saveIntent) return;
          this.tab = b.dataset.mlTab as MealTab;
          this.paint();
          root.querySelector<HTMLButtonElement>('[data-ml-tab][aria-pressed="true"]')?.focus({ preventScroll: true });
        }),
    );
    const month = root.querySelector<HTMLInputElement>("#ml-month")!;
    month.onchange = () => {
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)) {
        this.switchMonth(month.value);
        this.paint();
      }
    };
    root.querySelector<HTMLSelectElement>("#ml-fit")!.onchange = (e) => {
      this.state.fit = (e.target as HTMLSelectElement)
        .value as MealState["fit"];
      this.change();
    };
    for (const [id, key] of [
      ["ml-year", "academicYear"],
      ["ml-semester", "semester"],
      ["ml-asof", "asOf"],
    ] as const)
      root.querySelector<HTMLInputElement | HTMLSelectElement>(
        "#" + id,
      )!.onchange = (e) => {
        const value = (e.target as HTMLInputElement).value;
        if (key === "asOf") this.state.asOf = value;
        else if (key === "semester")
          this.state.semester = Number(value) as 1 | 2;
        else this.state.academicYear = Number(value);
        this.change();
      };
    root.querySelectorAll<HTMLInputElement>("[data-ml-weekday]").forEach(
      (input) =>
        (input.onchange = () => {
          const days = Array.from(
            root.querySelectorAll<HTMLInputElement>(
              "[data-ml-weekday]:checked",
            ),
          ).map((i) => Number(i.dataset.mlWeekday));
          if (!days.length) {
            input.checked = true;
            this.status("운영 요일을 하나 이상 선택하세요.");
            return;
          }
          this.state.serviceDays = days;
          this.change();
          this.paint();
        }),
    );
    root
      .querySelector<HTMLButtonElement>("#ml-add-person")
      ?.addEventListener("click", () => {
        const id = root.querySelector<HTMLSelectElement>("#ml-learner")!.value,
          p = this.context().people?.people.find(
            (p) => p.id === id && p.kind === "learner",
          );
        if (p) this.addPerson(p.id, p.data.name);
      });
    root
      .querySelector<HTMLButtonElement>("#ml-add-manual")
      ?.addEventListener("click", () => {
        const name = root
          .querySelector<HTMLInputElement>("#ml-manual-name")!
          .value.trim();
        if (name) this.addPerson("manual-" + crypto.randomUUID(), name);
      });
    root
      .querySelector<HTMLSelectElement>("#ml-date")
      ?.addEventListener("change", (e) => {
        this.selected = (e.target as HTMLSelectElement).value;
        this.paint();
      });
    root
      .querySelector<HTMLInputElement>("#ml-closed")
      ?.addEventListener("change", (e) => {
        this.day().closed = (e.target as HTMLInputElement).checked;
        this.change();
      });
    root
      .querySelector<HTMLInputElement>("#ml-day-note")
      ?.addEventListener("input", (e) => {
        this.day().note = (e.target as HTMLInputElement).value;
        this.change();
      });
    root
      .querySelector<HTMLSelectElement>("#ml-menu-mode")
      ?.addEventListener("change", (e) => {
        this.day().menuMode = (e.target as HTMLSelectElement)
          .value as MealDay["menuMode"];
        this.change();
      });
    root
      .querySelector<HTMLTextAreaElement>("#ml-menu-text")
      ?.addEventListener("input", (e) => {
        this.day().menuText = (e.target as HTMLTextAreaElement).value;
        if (this.day().menuMode === "photo" && this.day().menuText.trim()) {
          this.day().menuMode = this.day().menuImage ? "both" : "text";
          const mode = root.querySelector<HTMLSelectElement>("#ml-menu-mode");
          if (mode) mode.value = this.day().menuMode;
        }
        this.change();
      });
    for (const [id, slot] of [
      ["ml-photo-0", 0],
      ["ml-photo-1", 1],
      ["ml-menu-photo", 2],
    ] as const) {
      root
        .querySelector<HTMLInputElement>("#" + id)
        ?.addEventListener("change", (e) => {
          const file = (e.target as HTMLInputElement).files?.[0];
          if (file) void this.addImage(file, slot);
        });
    }
    root
      .querySelector<HTMLButtonElement>("#ml-remove-photos")
      ?.addEventListener("click", () => {
        this.day().photos = [];
        this.change();
      });
    root
      .querySelector<HTMLButtonElement>("#ml-remove-menu")
      ?.addEventListener("click", () => {
        this.day().menuImage = "";
        this.change();
      });
    root.querySelector<HTMLButtonElement>("#ml-print")!.onclick = () => {
      document.body.dataset.mealsPrint = this.tab;
      window.print();
    };
    root.querySelector<HTMLButtonElement>("#ml-pdf")!.onclick = () =>
      void this.task(async () => {
        const generation=this.generation,bytes=await this.pdf();if(generation!==this.generation)return;
        this.download(
          bytes,
          this.month + "-" + labels[this.tab] + ".pdf",
          "application/pdf",
        );
      });
    root.querySelector<HTMLButtonElement>("#ml-save")!.onclick = () =>
      void this.save();
    root.querySelector<HTMLButtonElement>("#ml-list")!.onclick = () =>
      void this.list();
    root.querySelector<HTMLButtonElement>("#ml-backup")!.onclick = () =>
      this.backup();
    root.querySelector<HTMLInputElement>("#ml-restore")!.onchange = (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (f) void this.restoreZIP(f);
    };
    root
      .querySelectorAll<HTMLButtonElement>("[data-ml-load]")
      .forEach((b) => (b.onclick = () => void this.load(b.dataset.mlLoad!)));
  }
  private addPerson(id: string, name: string) {
    if (this.state.applicants.some((r) => r.id === id)) return;
    this.state.applicants.push({
      id,
      name,
      group: "unconfirmed",
      days: [false, false, false, false, false],
      consent: "unconfirmed",
      note: "",
    });
    this.dirty = true;
    this.paint();
  }
  private async task(fn: () => Promise<void>) {
    if (this.busy) return;
    const g = this.generation;
    this.busy = true;
    this.paint();
    try {
      await fn();
    } catch (e) {
      if (g === this.generation)
        this.message = e instanceof Error ? e.message : "처리 오류";
    } finally {
      if (g === this.generation) {
        this.busy = false;
        this.paint();
      }
    }
  }
  private async imageMedia(
    bytes: Uint8Array,
    name: string,
    mime: string,
    id = crypto.randomUUID(),
  ): Promise<Media> {
    const starts = (...v: number[]) => v.every((n, i) => bytes[i] === n);
    if (
      (mime === "image/png" && !starts(137, 80, 78, 71)) ||
      (mime === "image/jpeg" && !starts(255, 216, 255)) ||
      (mime === "image/webp" &&
        !(
          starts(82, 73, 70, 70) &&
          new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
        ))
    )
      throw Error("사진 확장자와 실제 형식이 다릅니다.");
    const blob = new Blob([new Uint8Array(bytes).buffer], { type: mime }),
      bitmap = await createImageBitmap(blob);
    if (bitmap.width * bitmap.height > 50000000) {
      bitmap.close();
      throw Error("사진 해상도가 너무 큽니다. 5천만 화소 이하로 줄여 주세요.");
    }
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height)),
      canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const preview = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(Error("사진 변환 실패"))),
        "image/jpeg",
        0.85,
      ),
    );
    return {
      id,
      name,
      mime,
      bytes,
      preview: new Uint8Array(await preview.arrayBuffer()),
      url: URL.createObjectURL(blob),
    };
  }
  private async addImage(file: File, slot: number) {
    const date = this.selected,
      month = this.month;
    await this.task(async () => {
      const g = this.generation,
        mime = (
          {
            jpg: "image/jpeg",
            jpeg: "image/jpeg",
            png: "image/png",
            webp: "image/webp",
          } as Record<string, string>
        )[file.name.split(".").at(-1)?.toLowerCase() || ""];
      if (!mime || file.size < 1 || file.size > 20 * 1024 * 1024)
        throw Error("PNG·JPG·WebP 사진을 20MB 이하로 선택하세요.");
      if (
        [...this.media.values()].reduce((a, m) => a + m.bytes.length, 0) +
          file.size >
        100 * 1024 * 1024
      )
        throw Error("이 창의 사진 원본 합계는 100MB 이내로 관리하세요.");
      const media = await this.imageMedia(
        new Uint8Array(await file.arrayBuffer()),
        file.name,
        mime,
      );
      if (g !== this.generation) {
        URL.revokeObjectURL(media.url);
        return;
      }
      this.media.set(media.id, media);
      const s = this.states.get(month)!;
      if (!s.days[date]) s.days[date] = emptyMealDay();
      if (slot === 2) s.days[date].menuImage = media.id;
      else {
        s.days[date].photos[slot] = media.id;
      }
      this.dirty = true;
      this.message =
        date + " 사진을 칸에 맞췄습니다. 원본은 아직 서버 보관 전입니다.";
    });
  }
  private ids(state = this.state, tab = this.tab) {
    return [
      ...new Set(
        Object.values(state.days).flatMap((d) =>
          tab === "photos"
            ? d.photos.filter(Boolean)
            : tab === "menu" && d.menuImage
              ? [d.menuImage]
              : [],
        ),
      ),
    ];
  }
  private archiveState(tab = this.tab) {
    const s = structuredClone(this.state);
    if (tab === "applications") s.days = {};
    else {
      s.applicants = [];
      for (const d of Object.values(s.days)) {
        if (tab === "photos") {
          d.menuImage = "";
          d.menuText = "";
        } else d.photos = [];
      }
    }
    return s;
  }
  private async pdf(archive?: object) {
    return mealsPDF(
      this.state,
      this.tab,
      this.ids().map((id) => {
        const m = this.media.get(id);
        if (!m) throw Error("연결 사진 원본을 확인하세요.");
        return { id: m.id, preview: m.preview, mime: m.mime };
      }),
      archive,
    );
  }
  private download(bytes: Uint8Array, name: string, mime: string) {
    const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes).buffer], { type: mime }),
      ),
      a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  private async save() {
    await this.task(async () => {
      const c = this.context(),
        g = this.generation;
      if (!this.repository || !c.scope || !c.canSave)
        throw Error("현재 기관의 자료 보관 권한을 확인하세요.");
      if (!this.saveIntent) {
        for (const id of this.ids()) {
          const m = this.media.get(id)!;
          if (!m.server) {
            const item = await this.repository.uploadNew(
              c.scope,
              new File([new Uint8Array(m.bytes).buffer], m.name, {
                type: m.mime,
              }),
              {
                bundleId: "operations",
                title: this.month + " 급간식 원본 사진",
                documentKind: "evidence",
                visibility: "operators",
                referenceLocation: "meals/media/" + m.id,
              },
              id,
            );
            if (g !== this.generation) return;
            m.server = { id: item.id, versionId: item.currentVersionId };
          }
        }
        const archive = {
          kind: "hwasun-meals-1",
          projectId: c.scope.projectId,
          tab: this.tab,
          state: this.archiveState(),
          media: this.ids().map((id) => {
            const m = this.media.get(id)!;
            return {
              id: m.id,
              name: m.name,
              mime: m.mime,
              itemId: m.server!.id,
              versionId: m.server!.versionId,
            };
          }),
        };
        const bytes = await this.pdf(archive);
        if (g !== this.generation) return;
        if (bytes.length > 20 * 1024 * 1024)
          throw Error(
            "보관 PDF가 20MB를 넘습니다. 사진 크기를 줄여 주세요. 원본 사진 보관은 완료된 항목을 재사용합니다.",
          );
        this.saveIntent = {
          tab: this.tab,
          month: this.month,
          requestId: crypto.randomUUID(),
          file: new File(
            [new Uint8Array(bytes).buffer],
            this.month + "-" + labels[this.tab] + "-보관본.pdf",
            { type: "application/pdf" },
          ),
        };
      }
      const intent = this.saveIntent;
      const item = await this.repository.uploadNew(
        c.scope,
        intent.file,
        {
          bundleId: "operations",
          title: intent.month + " " + labels[intent.tab] + " 보관본",
          documentKind:
            intent.tab === "applications" ? "personalRecord" : "evidence",
          visibility: "operators",
          referenceLocation: "meals/v1/" + intent.month + "/" + intent.tab,
        },
        intent.requestId,
      );
      if (g !== this.generation) return;
      this.archives = [item, ...this.archives.filter((a) => a.id !== item.id)];
      this.saveIntent = null;
      this.dirty = false;
      this.message = "서버 보관 완료 · " + item.metadata.title;
    });
  }
  private async list() {
    await this.task(async () => {
      const c = this.context(),
        g = this.generation;
      if (!this.repository || !c.scope)
        throw Error("로그인과 자료 보관 권한을 확인하세요.");
      const result = await this.repository.list(c.scope);
      if (g !== this.generation) return;
      this.archives = result.items.filter(item =>
        item.projectId === c.scope?.projectId && isMealsArchive(this.month, item.metadata),
      );
      this.message = this.archives.length
        ? this.archives.length + "개 보관본을 확인했습니다."
        : "선택한 달에 열 수 있는 급간식 보관본이 없습니다. 편집 중인 초안은 그대로입니다.";
    });
  }
  private async load(id: string) {
    if (this.dirty) {
      this.status(
        "현재 입력을 서버 보관하거나 편집 묶음으로 받은 뒤 불러오세요.",
      );
      return;
    }
    await this.task(async () => {
      const c = this.context(),
        g = this.generation,
        item = this.archives.find((a) => a.id === id);
      if (!this.repository || !c.scope || !item) return;
      const result = await this.repository.download(
        c.scope,
        id,
        item.currentVersionId,
      );
      if (g !== this.generation) return;
      const archive = await readMealsPDFArchive(result.bytes);
      if (
        archive.kind !== "hwasun-meals-1" ||
        archive.projectId !== c.scope.projectId ||
        !["applications", "photos", "menu"].includes(archive.tab) ||
        !Array.isArray(archive.media) ||
        archive.media.length > 100
      )
        throw Error("현재 기관의 급간식 보관본인지 확인하세요.");
      const s = parseMealState(archive.state);
      if (s.month !== this.month || !isMealsArchive(s.month, result.item.metadata) ||
          result.item.metadata.referenceLocation !== "meals/v1/" + s.month + "/" + archive.tab)
        throw Error("보관본의 대상 월과 양식이 일치하지 않습니다. 목록을 다시 확인하세요.");
      const loaded = new Map<string, Media>();
      for (const entry of archive.media) {
        if (
          typeof entry.id !== "string" ||
          !entry.id ||
          typeof entry.itemId !== "string" ||
          typeof entry.versionId !== "string" ||
          typeof entry.name !== "string" ||
          !["image/png", "image/jpeg", "image/webp"].includes(entry.mime)
        )
          throw Error("원본 사진 연결 정보가 잘못되었습니다.");
        const image = await this.repository.download(
          c.scope,
          entry.itemId,
          entry.versionId,
        );
        if (g !== this.generation) return;
        if (image.item.projectId !== c.scope.projectId)
          throw Error("기관이 다른 사진입니다.");
        const m = await this.imageMedia(
          image.bytes,
          entry.name,
          entry.mime,
          entry.id,
        );
        m.server = { id: image.item.id, versionId: image.version.id };
        loaded.set(m.id, m);
      }
      if (g !== this.generation) {
        for (const m of loaded.values()) URL.revokeObjectURL(m.url);
        return;
      }
      for (const [key, m] of loaded) {
        const old = this.media.get(key);
        if (old) URL.revokeObjectURL(old.url);
        this.media.set(key, m);
      }
      this.mergeArchive(s, archive.tab);
      this.message =
        "서버 보관본을 불러왔습니다. 원본·이전 보관본은 유지됩니다.";
    });
  }
  private mergeArchive(s: MealState, tab: MealTab) {
    this.month = s.month;
    const target = this.states.get(s.month) || newMealState(s.month);
    target.academicYear = s.academicYear;
    target.semester = s.semester;
    target.asOf = s.asOf;
    target.serviceDays = s.serviceDays;
    target.fit = s.fit;
    if (tab === "applications") target.applicants = s.applicants;
    else
      for (const [date, day] of Object.entries(s.days)) {
        const current = target.days[date] || emptyMealDay();
        if (tab === "photos") current.photos = day.photos;
        else {
          current.menuImage = day.menuImage;
          current.menuText = day.menuText;
          current.menuMode = day.menuMode;
        }
        current.closed = day.closed;
        current.note = day.note;
        target.days[date] = current;
      }
    this.states.set(s.month, target);
    this.tab = tab;
    this.dirty = false;
  }
  private backup() {
    try {
      parseMealState(this.state);
      const used = [
          ...new Set(
            Object.values(this.state.days).flatMap((d) =>
              [...d.photos, d.menuImage].filter(Boolean),
            ),
          ),
        ],
        manifest = {
          kind: "hwasun-meals-local-1",
          projectId: this.context().scope?.projectId || "",
          state: this.state,
          media: used.map((id) => {
            const m = this.media.get(id);
            if (!m) throw Error("사진 원본 연결을 확인하세요.");
            return {
              id: m.id,
              name: m.name,
              mime: m.mime,
              path: "images/" + id,
            };
          }),
        },
        files: Record<string, Uint8Array> = {
          "manifest.json": strToU8(JSON.stringify(manifest)),
        };
      for (const id of used) files["images/" + id] = this.media.get(id)!.bytes;
      this.download(
        zipSync(files, { level: 1 }),
        this.month + "-급간식-편집묶음.zip",
        "application/zip",
      );
      for (const key of this.unsaved)
        if (key.startsWith(this.month + "/")) this.unsaved.delete(key);
      this.status(
        "사진 원본과 편집 묶음을 파일로 제공했습니다. 서버 보관과 구분합니다.",
      );
    } catch (e) {
      this.status(e instanceof Error ? e.message : "보관 파일 생성 실패");
    }
  }
  private async restoreZIP(file: File) {
    if (this.dirty) {
      this.status("현재 입력을 보관한 뒤 불러오세요.");
      return;
    }
    await this.task(async () => {
      const g = this.generation,
        c = this.context();
      if (!c.scope) throw Error("로그인과 기관을 확인한 뒤 불러오세요.");
      if (file.size > 100 * 1024 * 1024)
        throw Error("편집 묶음은 100MB 이하로 선택하세요.");
      let total = 0,
        count = 0;
      const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
        filter: (entry) => {
          total += entry.originalSize;
          count++;
          if (
            total > 100 * 1024 * 1024 ||
            count > 200 ||
            !/^(manifest\.json|images\/[a-zA-Z0-9-]+)$/.test(entry.name)
          )
            throw Error("급간식 편집 묶음 크기·경로를 확인하세요.");
          return true;
        },
      });
      const v = JSON.parse(
        strFromU8(files["manifest.json"] || new Uint8Array()),
      );
      if (
        v.kind !== "hwasun-meals-local-1" ||
        v.projectId !== c.scope.projectId ||
        !Array.isArray(v.media) ||
        v.media.length > 100
      )
        throw Error("현재 기관의 편집 묶음인지 확인하세요.");
      const s = parseMealState(v.state),
        loaded: Media[] = [];
      for (const entry of v.media) {
        if (
          typeof entry.id !== "string" ||
          entry.path !== "images/" + entry.id ||
          !files[entry.path] ||
          !["image/png", "image/jpeg", "image/webp"].includes(entry.mime)
        )
          throw Error("편집 사진 원본을 확인하세요.");
        loaded.push(
          await this.imageMedia(
            files[entry.path],
            entry.name,
            entry.mime,
            entry.id,
          ),
        );
      }
      if (g !== this.generation) {
        loaded.forEach((m) => URL.revokeObjectURL(m.url));
        return;
      }
      loaded.forEach((m) => {
        const old = this.media.get(m.id);
        if (old) URL.revokeObjectURL(old.url);
        this.media.set(m.id, m);
      });
      this.states.set(s.month, s);
      this.month = s.month;
      this.dirty = true;
      this.message = "편집 묶음을 불러왔습니다. 서버 보관은 별도로 확인하세요.";
    });
  }
}

