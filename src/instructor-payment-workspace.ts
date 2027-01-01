import type {
  DocumentCloudRepository,
  DocumentRecord,
} from "./document-cloud-repository";
import { instructorLedgerView } from "./instructor-ledger-view";
import {
  documentKinds,
  paymentLines,
  paymentTotals,
  type Contract,
  type Session,
  type VaultFile,
  type VaultRecord,
  type VaultScope,
} from "./instructor-payment-model";
import {
  InstructorVaultRepository,
  type VaultCommand,
} from "./instructor-vault-repository";
import { createPaymentPDF, type PaymentSheet } from "./instructor-payment-pdf";
import { instructorPaymentView } from "./instructor-documents";
import type { PeopleSnapshot } from "./people-types";
import type { OpsSnapshot } from "./operations-types";
import { seoulToday } from "./directory-presentation";
import { educationProgramTitle } from "./education-order";
import "./instructor-payment-workspace.css";
type Context = {
  key: string;
  scope: VaultScope | null;
  people: PeopleSnapshot | null;
  operations: OpsSnapshot | null;
};
const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const money = (n: number) => n.toLocaleString("ko-KR");
export class InstructorPaymentWorkspace {
  private root: HTMLElement | null = null;
  private key = "";
  private records: VaultRecord[] = [];
  private libraryDocuments: DocumentRecord[] = [];
  private person = "";
  private requestedInstructor = "";
  private year = 2026;
  private semester = 2;
  private tab = "ledger";
  private previewProgram = "";
  private previewIncomeType: "business" | "other" | undefined;
  private message = "";
  private busy = false;
  private connected = false;
  private pending: { requestId: string; command: VaultCommand } | null = null;
  private upload: {
    file: File;
    record: VaultRecord | null;
    reserve: VaultCommand;
    requestId: string;
    commitId: string;
  } | null = null;
  private generation = 0;
  private from = "";
  private to = "";
  private label = "";
  private acknowledged = false;
  private allInstructors = false;
  private dirty = false;
  constructor(
    private repository: InstructorVaultRepository | null,
    private context: () => Context,
    private library: Pick<
      DocumentCloudRepository,
      "list" | "load"
    > | null = null,
  ) {}
  get hasPendingWork() {
    return this.dirty || this.busy || !!this.pending || !!this.upload;
  }
  clear() {
    this.root?.replaceChildren();
    this.dirty = false;
    this.generation++;
    this.records = [];
    this.libraryDocuments = [];
    this.person = "";
    this.requestedInstructor = "";
    this.root = null;
    this.pending = null;
    this.upload = null;
    this.connected = false;
    this.busy = false;
    this.key = "";
    this.message = "";
  }
  refreshContext() {
    const c = this.context();
    if (c.key !== this.key || !c.scope) {
      this.clear();
      this.key = c.key;
      return;
    }
    if (!this.dirty) this.paint();
  }
  leave() {
    if (this.hasPendingWork) {
      this.message = "진행 중이거나 결과 미확인인 요청을 먼저 확인하세요.";
      this.paint();
      return false;
    }
    this.root = null;
    return true;
  }
  view() {
    return '<div id="instructor-payment-workspace"></div>';
  }
  mount(root: HTMLElement, query?: URLSearchParams) {
    this.root = root;
    const c = this.context();
    if (c.key !== this.key) {
      this.clear();
      this.root = root;
      this.key = c.key;
    }
    const requested = query?.get("paymentInstructor") ?? "";
    if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requested)) {
      this.requestedInstructor = requested;
      this.person = requested;
      this.tab = "contract";
      const year = Number(query?.get("paymentYear"));
      const semester = Number(query?.get("paymentSemester"));
      if (Number.isInteger(year) && year >= 2000 && year <= 2200 && (semester === 1 || semester === 2)) {
        this.year = year;
        this.semester = semester;
      }
    } else {
      this.requestedInstructor = "";
    }
    this.paint();
  }
  private scopedRecords(personId = this.person) {
    return this.records.filter(
      (r) =>
        r.instructor_id === personId &&
        r.data.year === this.year &&
        r.data.semester === this.semester,
    );
  }
  private contract(personId = this.person) {
    const rows = this.scopedRecords(personId).filter(
      (r) => r.kind === "contract",
    );
    return rows.length === 1 ? rows[0] : undefined;
  }
  private files() {
    return this.scopedRecords().filter((r) => r.kind === "file");
  }
  private field(label: string, name: string, value: unknown, type = "text") {
    return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" required></label>`;
  }
  private async action(fn: (scope: VaultScope) => Promise<void>) {
    const c = this.context(),
      g = this.generation;
    if (this.busy || !c.scope || !this.repository) return;
    this.busy = true;
    this.paint();
    try {
      await fn(c.scope);
    } catch (e) {
      if (g === this.generation)
        this.message = e instanceof Error ? e.message : "처리 실패";
    } finally {
      if (g === this.generation) {
        this.busy = false;
        this.paint();
      }
    }
  }
  private async refresh() {
    await this.action(async (scope) => {
      const g = this.generation;
      const rows = await this.repository!.read(scope);
      if (g !== this.generation) return;
      this.records = rows;
      this.connected = true;
      this.message = "보호 원장을 확인했습니다.";
    });
  }
  private async save(command: VaultCommand) {
    this.dirty = false;
    if (!this.pending)
      this.pending = { requestId: crypto.randomUUID(), command };
    await this.retry();
  }
  private async retry() {
    if (!this.pending) return;
    await this.action(async (scope) => {
      const pending = this.pending!,
        g = this.generation;
      const row = await this.repository!.execute(
        scope,
        pending.requestId,
        pending.command,
      );
      if (g !== this.generation) return;
      this.records = this.records.filter((r) => r.id !== row.id).concat(row);
      this.pending = null;
      this.message = "서버 저장 확인 완료";
    });
  }
  private paint() {
    if (!this.root?.isConnected) return;
    if (this.dirty) {
      const status = this.root.querySelector("[role=status]");
      if (status) status.textContent = this.message;
      return;
    }
    const c = this.context();
    if (!c.scope) {
      this.root.innerHTML =
        instructorPaymentView() +
        '<p role="status">로그인과 강사 업무 권한을 확인하세요.</p>';
      return;
    }
    const instructors =
      c.people?.people.filter(
        (p) => p.kind === "instructor" && p.data.engagementType === "external",
      ) || [];
    if (this.requestedInstructor) {
      this.person = instructors.find(person => person.id === this.requestedInstructor)?.id ?? "";
    } else if (this.person && !instructors.some((p) => p.id === this.person))
      this.person = "";
    if (!this.requestedInstructor && !this.person && instructors.length) this.person = instructors[0].id;
    const current = this.contract(),
      contract = current?.data as Contract | undefined,
      assigned = new Set(
        c.people?.assignments
          .filter((a) => a.instructorId === this.person)
          .map((a) => a.programId),
      ),
      programs =
        c.operations?.programs.filter(
          (p) =>
            assigned.has(p.id) &&
            p.data.academicYear === this.year &&
            p.data.semester === this.semester,
        ) || [];
    const records = this.scopedRecords(),
      sessions = records.filter((r) => r.kind === "session"),
      files = this.files(),
      locked = this.busy || !!this.pending || !!this.upload;
    this.root.innerHTML = `<section class="ip-workspace"><header><h1>강사 계약·지급 서류</h1><p>등록 강사·수업 연결 → 계약·증빙 검토 → 실제 출강·교육일지 → 지급자료 일괄 생성</p></header><p class="id-notice">계약 단가·실제 출강·공제액을 확인한 후 출력합니다. 미등록 값을 추정하지 않으며 문서 생성은 지급 승인·송금이 아닙니다.</p><p role="status">${esc(this.message || "보호 원장 새로고침으로 서버 적용 및 전용 접근권한을 확인하세요.")}</p><div class="ip-filters"><label>강사<select id="ip-person" ${locked ? "disabled" : ""}>${this.requestedInstructor && !this.person && instructors.length ? '<option value="" selected>요청한 외부강사 확인 전</option>' : ""}${instructors.map((p) => `<option value="${p.id}" ${p.id === this.person ? "selected" : ""}>${esc(p.data.name)}</option>`).join("") || '<option value="">강사 원장 연결 전</option>'}</select></label><label>학년도<input id="ip-year" type="number" min="2000" max="2200" value="${this.year}" ${locked ? "disabled" : ""}></label><label>학기<select id="ip-semester" ${locked ? "disabled" : ""}><option value="1" ${this.semester === 1 ? "selected" : ""}>1학기</option><option value="2" ${this.semester === 2 ? "selected" : ""}>2학기</option></select></label><button id="ip-refresh" ${locked ? "disabled" : ""}>보호 원장 새로고침</button></div>${this.upload ? '<button id="ip-upload-retry">보관 중인 같은 파일로 업로드 결과 재확인</button>' : ""}${this.pending ? '<button id="ip-retry">같은 요청으로 결과 재확인</button><p>입력 변경·새 요청은 기존 결과 확인 후 가능합니다. 충돌이면 원장을 다시 읽고 대조하세요.</p><button id="ip-compare">원장 다시 읽고 대조</button>' : ""}<nav class="ip-tabs">${[
      ["contract", "학기 계약"],
      ["ledger", "외부강사현황 대장"],
      ["payledger", "전체 지급대장"],
      ["form", "과목별 A4 서식"],

      ["files", "필수서류·교육일지"],
      ["sessions", "출강 기록"],
      ["print", "지급자료·출력"],
    ]
      .map(
        ([id, label]) =>
          `<button data-ip-tab="${id}" aria-pressed="${this.tab === id}">${label}</button>`,
      )
      .join(
        "",
      )}</nav>${this.tab === "files" ? this.journalPanel(programs) : ""}${["ledger", "payledger", "form"].includes(this.tab) ? instructorLedgerView(this.tab, c.people, c.operations, this.records, this.year, this.semester, this.previewProgram, this.previewIncomeType) : ""}<fieldset style="${["ledger", "payledger", "form"].includes(this.tab) ? "display:none" : ""}" ${!this.connected || locked || !this.person ? "disabled" : ""}><legend>${this.connected ? "서버 연결 확인" : "서버 연결 확인 전 · 입력/파일 저장 잠금"}</legend>
 ${this.tab === "contract" ? `<form id="ip-contract"><div class="ip-grid">${this.field("계약 시작일", "start", contract?.start || "", "date")}${this.field("계약 종료일", "end", contract?.end || "", "date")}${this.field("최초 60분 단가(원)", "firstRate", contract?.firstRate ?? "", "number")}${this.field("초과 60분 단가(원)", "extraRate", contract?.extraRate ?? "", "number")}${this.field("지급은행", "bank", contract?.bank || "")}${this.field("계좌번호", "account", contract?.account || "")}${this.field("예금주", "holder", contract?.holder || "")}<label>공제 유형<select name="incomeType"><option value="business" ${(contract?.incomeType || "business") === "business" ? "selected" : ""}>사업소득 3.3% (기본)</option><option value="other" ${contract?.incomeType === "other" ? "selected" : ""}>기타소득 8.8%</option></select></label>${this.field("기타소득 동일 과정 전체 지급액(사업소득은 0)", "otherCaseGross", contract?.otherCaseGross || 0, "number")}<label>공제 계산<select name="taxMode"><option value="automatic" ${contract?.taxMode !== "manual" ? "selected" : ""}>선택 유형으로 자동 계산</option><option value="manual" ${contract?.taxMode === "manual" ? "selected" : ""}>검토한 세액 직접 입력</option></select></label><label>계약 상태<select name="state"><option value="draft">초안</option><option value="active" ${contract?.state === "active" ? "selected" : ""}>서명·조건 확인 후 유효</option><option value="ended" ${contract?.state === "ended" ? "selected" : ""}>종료</option></select></label></div><fieldset><legend>불변 ID로 연결된 담당 과목</legend>${programs.map((p) => `<label class="ip-inline"><input type="checkbox" name="programId" value="${p.id}" ${contract?.programIds.includes(p.id) ? "checked" : ""}>${esc(educationProgramTitle(p.data.title))}</label>`).join("") || "<p>강사 명부에서 담당 프로그램을 먼저 연결하세요.</p>"}</fieldset><p>원본 계약과 은행·계좌·예금주를 확인하세요. 학기 계약은 현재 강사당 한 건을 편집하며 다른 조건의 추가 계약은 후속 분리 관리가 필요합니다.</p><button type="submit">계약 서버 저장</button><button type="button" data-ip-discard>미저장 입력 취소</button></form>` : ""}
 ${
   this.tab === "files"
     ? `<div class="id-documents">${Object.entries(documentKinds)
         .filter(([kind]) => kind !== "journal")
         .map(
           ([kind, title]) =>
             `<article><h3>${title}</h3>${
               files
                 .filter((f) => (f.data as VaultFile).category === kind)
                 .map((f) => {
                   const d = f.data as VaultFile;
                   return `<p>${esc(d.filename)} · ${d.state === "pending" ? "업로드 결과 확인 전" : d.review === "accepted" ? "확인 완료" : d.review === "revision" ? "보완 요청" : "검토 대기"}</p><p>${esc(d.reason || "")}</p><button type="button" data-ip-open="${f.id}" ${d.state !== "committed" ? "disabled" : ""}>원본 받기</button><button type="button" data-ip-accept="${f.id}" ${d.state !== "committed" ? "disabled" : ""}>확인 완료</button><button type="button" data-ip-revise="${f.id}" ${d.state !== "committed" ? "disabled" : ""}>보완 요청</button>`;
                 })
                 .join("") || "<p>미제출</p>"
             }<label>새 버전 제출<input type="file" data-ip-file="${kind}" accept=".pdf,.hwp,.hwpx,.png,.jpg,.jpeg"></label></article>`,
         )
         .join(
           "",
         )}</div><p>원본은 덮어쓰지 않고 새 버전으로 보관합니다. 기타소득은 동일 과정 전체 지급액으로 과세최저한을 확인합니다. 교육일지는 위 서버 문서 연결에서 과목·문서 버전을 연결합니다. 동일 파일의 재제출은 받지 않습니다. 합본에는 저장된 PDF를 사용합니다.</p>`
     : ""
 }
 ${
   this.tab === "sessions"
     ? `<form id="ip-session"><div class="ip-grid"><label>담당 과목<select name="programId" required>${programs.map((p) => `<option value="${p.id}">${esc(educationProgramTitle(p.data.title))}</option>`).join("")}</select></label>${this.field("실제 출강일", "date", "", "date")}${this.field("휴게 제외 실제 인정시간(분)", "minutes", "", "number")}${this.field("수동 모드 소득세(자동이면 0)", "incomeTax", 0, "number")}${this.field("수동 모드 지방소득세(자동이면 0)", "localTax", 0, "number")}${this.field("강의내용", "content", "")}<label>검토 완료 교육일지<select name="journalFileId" required><option value="">선택하세요</option>${files
         .filter(
           (f) =>
             (f.data as VaultFile).category === "journal" &&
             (f.data as VaultFile).review === "accepted",
         )
         .map(
           (f) =>
             `<option value="${f.id}">${esc((f.data as VaultFile).filename)}</option>`,
         )
         .join(
           "",
         )}</select></label></div><label class="admin-check-action"><input name="confirmed" type="checkbox" required>시간표 예정이 아닌 실제 출강과 교육일지를 확인했습니다.</label><button type="submit">출강 서버 저장</button><button type="button" data-ip-discard>미저장 입력 취소</button></form><p>같은 강사·과목·날짜는 중복 등록하지 않습니다. 정정할 항목을 선택해 저장하면 버전이 증가합니다.</p><table><thead><tr><th>과목</th><th>출강일</th><th>인정시간</th><th>정정</th></tr></thead><tbody>${sessions
         .map((r) => {
           const d = r.data as Session;
           return `<tr><td>${esc(educationProgramTitle(programs.find((p) => p.id === d.programId)?.data.title || "연결 확인 필요"))}</td><td>${d.date}</td><td>${d.minutes}분</td><td><button type="button" data-ip-edit="${r.id}">정정</button></td></tr>`;
         })
         .join("")}</tbody></table>`
     : ""
 }
 ${this.tab === "print" ? `<div class="ip-grid">${this.field("지급 대상 시작일", "from", this.from, "date")}${this.field("지급 대상 종료일", "to", this.to, "date")}${this.field("지급 차수/제목", "label", this.label)}</div><div class="ip-output-options"><label class="admin-check-action"><input id="ip-basis" type="checkbox" ${this.acknowledged ? "checked" : ""}>계약과 대조해 회차별 최초 60분·초과시간의 분 단위 비례 계산, 금액별 원 단위 반올림, 선택한 소득 유형의 자동 공제 또는 수동 확인 세액 적용을 확인했습니다.</label><label class="admin-check-action"><input id="ip-all" type="checkbox" ${this.allInstructors ? "checked" : ""}>이번 학기 담당 수업이 연결된 전체 강사의 서류를 일괄 생성</label></div><div class="ip-output-actions"><button id="ip-preview" type="button">지급자료 미리보기</button><button id="ip-course-pdf" type="button">과목별 A4 한 장씩 받기</button><button id="ip-pdf" type="button">검토 후 A4 합본 PDF 생성</button></div><div id="ip-preview-result"></div><p>집행요청 공문 초안 → 전체 지급내역 → 강좌별 지급내역서·강의확인서 → 강사출강부 → 확인된 교육일지 원본 순으로 만듭니다. 서명란은 비워 둡니다. 민감증빙 5종은 합본에 자동 포함하지 않습니다.</p><p>기지급 원장 연결 전입니다. 중복 지급 여부와 결재를 별도 확인한 뒤 집행하세요.</p>` : ""}</fieldset></section>`;
    this.bind();
  }
  private journalPanel(programs: OpsSnapshot["programs"]): string {
    return `<section class="ip-server-journals"><h2>교육일지 · 서버 문서 연동</h2><p>교육일지 작업실의 저장 문서와 버전을 과목에 연결합니다. 이 창의 미저장 초안은 연결 대상이 아닙니다.</p><button id="ip-journals-refresh" type="button" ${this.busy || !this.library ? "disabled" : ""}>서버 교육일지 문서 불러오기</button><button type="button" data-go="교육일지 작업실">교육일지 작업실 열기</button><form id="ip-journal-link"><div class="ip-grid"><label>연결 과목<select name="programId" required>${programs.map((p) => `<option value="${p.id}">${esc(educationProgramTitle(p.data.title))}</option>`).join("")}</select></label><label>서버 저장 문서<select name="documentId" required><option value="">문서를 선택하세요</option>${this.libraryDocuments.map((d) => `<option value="${d.id}">${esc(d.filename)} · v${d.revision}</option>`).join("")}</select></label><button type="submit" ${!this.connected || this.busy ? "disabled" : ""}>해당 버전 연결</button></div></form><p>연결 후 검토를 완료해야 출강에 사용할 수 있습니다. PDF 외 형식은 서버에 PDF 검토본을 저장한 뒤 연결하세요.</p><div>${this.files()
      .filter((f) => (f.data as VaultFile).category === "journal")
      .map(
        (f) =>
          `<p>${esc((f.data as VaultFile).filename)} · ${(f.data as VaultFile).review === "accepted" ? "확인 완료" : "검토 대기"} <button type="button" data-ip-open="${f.id}">서버 원본 받기</button><button type="button" data-ip-accept="${f.id}" ${!this.connected ? "disabled" : ""}>연결 일지 확인 완료</button></p>`,
      )
      .join("")}</div></section>`;
  }
  private async journalBytes(scope: VaultScope, record: VaultRecord) {
    const d = record.data as VaultFile;
    if (d.source !== "document-library")
      return this.repository!.download(scope, record);
    if (!this.library || !d.sourceDocumentId || !d.sourceVersionId)
      throw Error("서버 교육일지 연결 정보를 확인하세요.");
    const result = await this.library.load(
      scope,
      d.sourceDocumentId,
      d.sourceVersionId,
    );
    if (
      result.document.id !== d.sourceDocumentId ||
      result.version.id !== d.sourceVersionId ||
      result.version.mime !== "application/pdf"
    )
      throw Error("연결한 교육일지 PDF 원본을 확인하세요.");
    return result.bytes;
  }
  private bind() {
    const root = this.root!;
    root
      .querySelector<HTMLButtonElement>("#il-batch-output")
      ?.addEventListener("click", () => {
        this.allInstructors = true;
        this.tab = "print";
        this.paint();
        root.querySelector<HTMLInputElement>("[name=from]")?.focus();
      });
    root
      .querySelector<HTMLButtonElement>("#ip-journals-refresh")
      ?.addEventListener(
        "click",
        () =>
          void this.action(async (scope) => {
            if (!this.library)
              throw Error("교육일지 서버 보관함 연결을 확인하세요.");
            const g = this.generation,
              rows = await this.library.list(scope);
            if (g !== this.generation) return;
            this.libraryDocuments = rows;
            this.message =
              "접근 가능한 서버 문서를 확인했습니다. 해당 과목의 교육일지를 직접 선택하세요.";
          }),
      );
    const journalForm = root.querySelector<HTMLFormElement>("#ip-journal-link");
    if (journalForm)
      journalForm.onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(journalForm),
          doc = this.libraryDocuments.find((d) => d.id === f.get("documentId"));
        if (!doc) return;
        void this.save({
          type: "linkJournal",
          id: crypto.randomUUID(),
          kind: "file",
          instructorId: this.person,
          expectedRevision: 0,
          data: {
            year: this.year,
            semester: this.semester,
            programId: String(f.get("programId")),
            documentId: doc.id,
            versionId: doc.currentVersionId,
          },
        });
      };
    root
      .querySelector<HTMLSelectElement>("#il-income-type")
      ?.addEventListener("change", (e) => {
        this.previewIncomeType = (e.target as HTMLSelectElement).value as
          | "business"
          | "other";
        this.paint();
      });
    root
      .querySelector<HTMLSelectElement>("#il-program")
      ?.addEventListener("change", (e) => {
        this.previewProgram = (e.target as HTMLSelectElement).value;
        this.paint();
      });
    root.querySelectorAll<HTMLButtonElement>("[data-il-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          this.requestedInstructor = "";
          this.person = b.dataset.ilEdit!;
          this.tab = "contract";
          this.paint();
        }),
    );
    root.querySelectorAll("form").forEach((form) =>
      form.addEventListener("input", () => {
        this.dirty = true;
      }),
    );
    root.querySelectorAll<HTMLButtonElement>("[data-ip-discard]").forEach(
      (b) =>
        (b.onclick = () => {
          this.dirty = false;
          this.message = "미저장 입력을 취소했습니다.";
          this.paint();
        }),
    );
    root
      .querySelector<HTMLButtonElement>("#ip-upload-retry")
      ?.addEventListener("click", () => {
        if (this.upload)
          void this.uploadFile(
            this.upload.file,
            (this.upload.reserve.data as VaultFile).category,
          );
      });
    root
      .querySelector<HTMLButtonElement>("#ip-refresh")
      ?.addEventListener("click", () => void this.refresh());
    root
      .querySelector<HTMLButtonElement>("#ip-retry")
      ?.addEventListener("click", () => void this.retry());
    root
      .querySelector<HTMLButtonElement>("#ip-compare")
      ?.addEventListener("click", () => {
        this.pending = null;
        void this.refresh();
      });
    for (const id of ["person", "year", "semester"])
      root
        .querySelector<HTMLInputElement | HTMLSelectElement>("#ip-" + id)
        ?.addEventListener("change", (e) => {
          const value = (e.target as HTMLInputElement).value;
          if (this.dirty) {
            (e.target as HTMLInputElement).value =
              id === "person"
                ? this.person
                : String(id === "year" ? this.year : this.semester);
            this.message = "입력 저장 또는 취소 후 대상을 변경하세요.";
            this.paint();
            return;
          }
          if (id === "person") { this.requestedInstructor = ""; this.person = value; }
          else if (id === "year") this.year = Number(value);
          else this.semester = Number(value);
          this.paint();
        });
    root.querySelectorAll<HTMLButtonElement>("[data-ip-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          if (this.dirty) {
            this.message = "현재 입력을 저장하거나 취소한 후 탭을 이동하세요.";
            this.paint();
            return;
          }
          this.tab = b.dataset.ipTab!;
          this.paint();
        }),
    );
    const contract = root.querySelector<HTMLFormElement>("#ip-contract");
    if (contract)
      contract.onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(contract),
          old = this.contract(),
          data: Contract = {
            year: this.year,
            semester: this.semester,
            start: String(f.get("start")),
            end: String(f.get("end")),
            programIds: f.getAll("programId").map(String),
            firstRate: Number(f.get("firstRate")),
            extraRate: Number(f.get("extraRate")),
            bank: String(f.get("bank")),
            account: String(f.get("account")),
            holder: String(f.get("holder")),
            state: String(f.get("state")) as Contract["state"],
            incomeType: String(f.get("incomeType")) as Contract["incomeType"],
            otherCaseGross: Number(f.get("otherCaseGross")),
            taxMode: String(f.get("taxMode")) as Contract["taxMode"],
          };
        if (
          !data.programIds.length ||
          data.start > data.end ||
          !Number.isSafeInteger(data.firstRate) ||
          data.firstRate < 0 ||
          !Number.isSafeInteger(data.extraRate) ||
          data.extraRate < 0
        ) {
          this.message = "기간·과목·단가를 확인하세요.";
          this.paint();
          return;
        }
        void this.save({
          type: "save",
          kind: "contract",
          id: old?.id || crypto.randomUUID(),
          instructorId: this.person,
          expectedRevision: old?.revision || 0,
          data,
        });
      };
    const form = root.querySelector<HTMLFormElement>("#ip-session");
    if (form)
      form.onsubmit = (e) => {
        e.preventDefault();
        const f = new FormData(form),
          old = this.records.find((r) => r.id === form.dataset.edit),
          data: Session = {
            year: this.year,
            semester: this.semester,
            programId: String(f.get("programId")),
            date: String(f.get("date")),
            minutes: Number(f.get("minutes")),
            incomeTax: Number(f.get("incomeTax")),
            localTax: Number(f.get("localTax")),
            content: String(f.get("content")),
            journalFileId: String(f.get("journalFileId")),
            confirmed: f.get("confirmed") === "on",
          };
        void this.save({
          type: "save",
          kind: "session",
          id: old?.id || crypto.randomUUID(),
          instructorId: this.person,
          expectedRevision: old?.revision || 0,
          data,
        });
      };
    root.querySelectorAll<HTMLButtonElement>("[data-ip-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          const r = this.records.find((r) => r.id === b.dataset.ipEdit)!;
          const d = r.data as Session;
          if (!form) return;
          form.dataset.edit = r.id;
          Object.entries(d).forEach(([key, value]) => {
            const input = form.elements.namedItem(key);
            if (input instanceof HTMLInputElement) {
              if (input.type === "checkbox") input.checked = !!value;
              else input.value = String(value);
            } else if (input instanceof HTMLSelectElement)
              input.value = String(value);
          });
          form.scrollIntoView({ block: "nearest" });
        }),
    );
    root.querySelectorAll<HTMLInputElement>("[data-ip-file]").forEach(
      (input) =>
        (input.onchange = () => {
          const file = input.files?.[0];
          if (file)
            void this.uploadFile(
              file,
              input.dataset.ipFile as VaultFile["category"],
            );
        }),
    );
    for (const kind of ["accept", "revise", "open"])
      root
        .querySelectorAll<HTMLButtonElement>("[data-ip-" + kind + "]")
        .forEach(
          (b) =>
            (b.onclick = () => {
              const id = b.getAttribute("data-ip-" + kind)!,
                r = this.records.find((r) => r.id === id)!;
              if (kind === "open") {
                void this.action(async (scope) => {
                  const g = this.generation;
                  const bytes =
                    (r.data as VaultFile).source === "document-library"
                      ? await this.journalBytes(scope, r)
                      : await this.repository!.download(scope, r);
                  const current = this.context();
                  if (
                    g !== this.generation ||
                    current.key !== this.key ||
                    current.scope?.userId !== scope.userId ||
                    current.scope?.projectId !== scope.projectId
                  )
                    return;
                  this.download(
                    bytes,
                    (r.data as VaultFile).filename,
                    (r.data as VaultFile).mime,
                  );
                });
                return;
              }
              const reason =
                kind === "revise"
                  ? window.prompt("보완이 필요한 내용을 입력하세요.") || ""
                  : "";
              if (kind === "revise" && !reason.trim()) return;
              void this.save({
                type: "review",
                id: r.id,
                instructorId: r.instructor_id,
                kind: "file",
                expectedRevision: r.revision,
                data: {
                  review: kind === "accept" ? "accepted" : "revision",
                  reason,
                },
              });
            }),
        );
    for (const name of ["from", "to", "label"])
      root
        .querySelector<HTMLInputElement>('[name="' + name + '"]')
        ?.addEventListener("input", (e) => {
          const v = (e.target as HTMLInputElement).value;
          if (name === "from") this.from = v;
          else if (name === "to") this.to = v;
          else this.label = v;
        });
    root
      .querySelector<HTMLInputElement>("#ip-basis")
      ?.addEventListener(
        "change",
        (e) => (this.acknowledged = (e.target as HTMLInputElement).checked),
      );
    root
      .querySelector<HTMLInputElement>("#ip-all")
      ?.addEventListener(
        "change",
        (e) => (this.allInstructors = (e.target as HTMLInputElement).checked),
      );
    root
      .querySelector<HTMLButtonElement>("#ip-preview")
      ?.addEventListener("click", () => {
        try {
          const sheets = this.outputSheets(),
            t = paymentTotals(sheets.flatMap((s) => s.lines));
          root.querySelector("#ip-preview-result")!.innerHTML =
            `<h2>지급자료 미리보기</h2><p>${sheets.length}개 강좌 · 총액 ${money(t.gross)}원 / 공제 ${money(t.tax)}원 / 실지급 ${money(t.net)}원</p><table><thead><tr><th>강사·과목</th><th>회차</th><th>실지급액</th></tr></thead><tbody>${sheets.map((s) => `<tr><td>${esc(s.instructorName)} · ${esc(s.programTitle)}</td><td>${s.lines.length}</td><td>${money(paymentTotals(s.lines).net)}원</td></tr>`).join("")}</tbody></table>`;
        } catch (e) {
          root.querySelector("#ip-preview-result")!.textContent =
            e instanceof Error ? e.message : "확인 필요";
        }
      });
    root
      .querySelectorAll<HTMLButtonElement>("#ip-pdf,#ip-course-pdf")
      .forEach((button) =>
        button.addEventListener(
          "click",
          () =>
            void this.action(async (scope) => {
              const g = this.generation,
                sheets = this.outputSheets(),
                ids = [
                  ...new Set(
                    sheets.flatMap((s) => s.lines.map((l) => l.journalFileId)),
                  ),
                ],
                journals: Uint8Array[] = [];
              const courseOnly = button.id === "ip-course-pdf";
              for (const id of courseOnly ? [] : ids) {
                const record = this.records.find((r) => r.id === id)!;
                if ((record.data as VaultFile).mime !== "application/pdf")
                  throw Error("합본 교육일지는 PDF 검토본이 필요합니다.");
                journals.push(await this.journalBytes(scope, record));
              }
              const bytes = await createPaymentPDF(
                sheets,
                journals,
                `${this.year}년 ${this.semester}학기 ${this.label}`,
                seoulToday(),
                courseOnly,
              );
              if (g !== this.generation || this.context().key !== this.key)
                return;
              this.download(
                bytes,
                "강사비-지급자료-" + seoulToday() + ".pdf",
                "application/pdf",
              );
              this.message =
                "서명란이 비어 있는 A4 지급자료를 생성했습니다. 집행 승인·지급 기록은 별도입니다.";
            }),
        ),
      );
  }
  private sheets(personId = this.person): PaymentSheet[] {
    const c = this.context(),
      records = this.scopedRecords(personId),
      contractRecord = this.contract(personId),
      contract = contractRecord?.data as Contract | undefined;
    if (
      !this.from ||
      !this.to ||
      this.from > this.to ||
      !this.label.trim() ||
      !this.acknowledged
    )
      throw Error("지급 기간·차수와 계산 기준 확인이 필요합니다.");
    if (
      !contract ||
      contract.state !== "active" ||
      !contract.bank.trim() ||
      !contract.account.trim() ||
      !contract.holder.trim()
    )
      throw Error("유효 계약과 지급계좌 확인이 필요합니다.");
    for (const kind of ["contract", "consent", "identity", "bank", "residence"])
      if (
        !records.some(
          (r) =>
            r.kind === "file" &&
            (r.data as VaultFile).category === kind &&
            (r.data as VaultFile).state === "committed" &&
            (r.data as VaultFile).review === "accepted",
        )
      )
        throw Error("기본 5종 서류 확인 완료 후 생성할 수 있습니다.");
    const person = c.people?.people.find(
      (p) =>
        p.id === personId &&
        p.kind === "instructor" &&
        p.data.engagementType === "external",
    );
    if (!person) throw Error("현재 강사 명부 확인이 필요합니다.");
    const sessions = records.filter(
      (r) =>
        r.kind === "session" &&
        (r.data as Session).date >= this.from &&
        (r.data as Session).date <= this.to,
    );
    if (!sessions.length) throw Error("지급 기간의 실제 출강이 없습니다.");
    const result: PaymentSheet[] = [];
    for (const programId of [
      ...new Set(sessions.map((r) => (r.data as Session).programId)),
    ]) {
      const program = c.operations?.programs.find((p) => p.id === programId),
        assigned = c.people?.assignments.some(
          (a) => a.programId === programId && a.instructorId === personId,
        );
      if (!program || !assigned)
        throw Error("현재 담당 과목 연결을 확인하세요.");
      const rows = sessions
        .filter((r) => (r.data as Session).programId === programId)
        .sort((a, b) =>
          (a.data as Session).date.localeCompare((b.data as Session).date),
        );
      for (const r of rows) {
        const d = r.data as Session;
        if (
          !records.some(
            (f) =>
              f.id === d.journalFileId &&
              f.kind === "file" &&
              (f.data as VaultFile).category === "journal" &&
              (!(f.data as VaultFile).programId ||
                (f.data as VaultFile).programId === programId) &&
              (f.data as VaultFile).state === "committed" &&
              (f.data as VaultFile).review === "accepted",
          )
        )
          throw Error("각 출강의 교육일지 검토가 필요합니다.");
      }
      result.push({
        instructorId: person.id,
        instructorName: person.data.name,
        birthDate: person.data.birthDate,
        phone: person.data.phone,
        address: person.data.address,
        programId,
        programTitle: educationProgramTitle(program.data.title),
        contract,
        lines: paymentLines(
          contract,
          rows.map((r) => r.data as Session),
          rows.map((r) => r.id),
        ),
      });
    }
    return result;
  }
  private outputSheets(): PaymentSheet[] {
    if (!this.allInstructors) return this.sheets();
    const c = this.context(),
      programs = new Set(
        c.operations?.programs
          .filter(
            (p) =>
              p.data.academicYear === this.year &&
              p.data.semester === this.semester,
          )
          .map((p) => p.id),
      );
    const ids = [
      ...new Set(
        c.people?.assignments
          .filter(
            (a) =>
              a.instructorId &&
              programs.has(a.programId) &&
              c.people?.people.some(
                (p) =>
                  p.id === a.instructorId &&
                  p.data.engagementType === "external",
              ),
          )
          .map((a) => a.instructorId!),
      ),
    ];
    if (!ids.length) throw Error("이번 학기 담당 강사가 없습니다.");
    return ids.flatMap((id) => {
      try {
        return this.sheets(id);
      } catch (e) {
        const name =
          c.people?.people.find((p) => p.id === id)?.data.name || "연결 확인";
        throw Error(
          name + ": " + (e instanceof Error ? e.message : "자료 확인 필요"),
        );
      }
    });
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
  private async uploadFile(file: File, category: VaultFile["category"]) {
    await this.action(async (scope) => {
      const g = this.generation;
      if (!this.upload) {
        const ext = file.name.split(".").at(-1)?.toLowerCase(),
          mime = (
            {
              pdf: "application/pdf",
              png: "image/png",
              jpg: "image/jpeg",
              jpeg: "image/jpeg",
              hwp: "application/x-hwp",
              hwpx: "application/vnd.hancom.hwpx",
            } as Record<string, string>
          )[ext || ""];
        if (!mime || file.size < 1 || file.size > 20 * 1024 * 1024)
          throw Error("PDF·HWP·HWPX·PNG·JPG, 20MB 이하 파일을 선택하세요.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (g !== this.generation) return;
        const magic = (...v: number[]) => v.every((n, i) => bytes[i] === n);
        if (
          (ext === "pdf" &&
            !new TextDecoder().decode(bytes.slice(0, 8)).startsWith("%PDF-")) ||
          (ext === "png" && !magic(137, 80, 78, 71)) ||
          ((ext === "jpg" || ext === "jpeg") && !magic(255, 216, 255)) ||
          (ext === "hwp" && !magic(208, 207, 17, 224)) ||
          (ext === "hwpx" && !magic(80, 75, 3, 4))
        )
          throw Error("확장자와 실제 파일 형식이 다릅니다.");
        const hash = [
          ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        ]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        if (g !== this.generation) return;
        this.upload = {
          file,
          record: null,
          requestId: crypto.randomUUID(),
          commitId: crypto.randomUUID(),
          reserve: {
            type: "reserve",
            id: crypto.randomUUID(),
            instructorId: this.person,
            kind: "file",
            expectedRevision: 0,
            data: {
              year: this.year,
              semester: this.semester,
              category,
              filename: file.name,
              mime,
              size: file.size,
              sha256: hash,
            },
          },
        };
      }
      const pending = this.upload!;
      if (!pending.record)
        pending.record = await this.repository!.execute(
          scope,
          pending.requestId,
          pending.reserve,
        );
      if (g !== this.generation) return;
      await this.repository!.uploadBytes(scope, pending.record, pending.file);
      if (g !== this.generation) return;
      const saved = await this.repository!.execute(scope, pending.commitId, {
        type: "commit",
        id: pending.record.id,
        instructorId: pending.record.instructor_id,
        kind: "file",
        expectedRevision: pending.record.revision,
        data: {},
      });
      if (g !== this.generation) return;
      this.records = this.records
        .filter((r) => r.id !== saved.id)
        .concat(saved);
      this.upload = null;
      this.message = "파일 보호 저장 완료 · 검토 대기";
    });
  }
}
