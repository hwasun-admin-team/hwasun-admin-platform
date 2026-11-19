import {
  annualKind,
  formatHrDate,
  hrEscape as esc,
  leaveDays,
  leaveKinds,
  monthlyUsage,
  seoulDate,
  usedDays,
  type HrSnapshot,
  type Leave,
  type LeaveKind,
  type Profile,
  type Trip,
  type TripPerson,
} from "./hr-model";
import { HrCloudError, type HrRepository, type HrScope } from "./hr-repository";
import { calculateSettlement, evidenceGroups, newSettlement, readEvidencePhoto, settlementContext, validateSettlement, type EvidenceGroup, type SettlementDraft, type Fare } from "./travel-settlement-model";
import { renderSettlementBody, renderSettlementPrint, renderSettlementReport } from "./travel-settlement-sheet";
import "./travel-settlement.css";

import "./hr-workspace.css";
type LeaveDraft = {
  kind: LeaveKind;
  start: string;
  end: string;
  otherReason: string;
};
type TripDraft = {
  people: TripPerson[];
  content: string;
  destination: string;
  start: string;
  end: string;
  notes: string;
};
type SettingsForm = "profile" | "grant" | "role";
type SettingsDraft = Record<string, string | boolean>;
const blankProfile: Profile = {
  userId: "",
  name: "",
  department: "",
  position: "",
  hireDate: "",
  phone: "",
  revision: 0,
};
const statusName = {
  submitted: "결재 대기",
  approved: "승인",
  rejected: "반려",
};
const input = (name: string, value: string, type = "text", extra = "") =>
  `<input name="${name}" type="${type}" value="${esc(value)}" ${extra}>`;
export class HrWorkspace {
  private host: HTMLElement | null = null;
  private scope: HrScope | null = null;
  private generation = 0;
  private snapshot: HrSnapshot | null = null;
  private busy = false;
  private suspended = false;
  private message = "로그인 후 계정별 인사정보와 권한을 확인합니다.";
  private error = false;
  private mode: "leave" | "trip" = "leave";
  private tab = "신청서";
  private selected = "";
  private employee = "";
  private year = Number(seoulDate().slice(0, 4));
  private leaveDraft: LeaveDraft = this.newLeave();
  private trip: TripDraft = this.newTrip();
  private settlement = newSettlement();
  private settlementDirty = false;
  private replacingPhoto: { group: EvidenceGroup; id: string } | null = null;
  private files: File[] = [];
  private tripExtraRow = true;
  private tripEligible = true;
  private settingsDrafts: Partial<Record<SettingsForm, SettingsDraft>> = {};
  private profileDraftRevision: number | null = null;
  private filters = { dept: "", position: "" };
  private reviewNote = "";
  private pending: { id: string; command: Record<string, unknown> } | null =
    null;
  constructor(private repository: HrRepository | null) {}
  matches(mode: "leave" | "trip") {
    return this.mode === mode;
  }
  get mounted() {
    return !!this.host?.isConnected;
  }
  get hasPendingWork() {
    return (
      this.busy ||
      this.pending !== null ||
      this.settlementDirty ||
      this.leaveDraft.kind !== "annual" ||
      !!this.leaveDraft.start ||
      !!this.leaveDraft.end ||
      !!this.leaveDraft.otherReason ||
      this.trip.people.length > 0 ||
      Object.values(this.trip).some(
        (value) => typeof value === "string" && !!value,
      ) ||
      this.files.length > 0 ||
      Object.keys(this.settingsDrafts).length > 0 ||
      !!this.reviewNote
    );
  }
  private newLeave(): LeaveDraft {
    return { kind: "annual", start: "", end: "", otherReason: "" };
  }
  private newTrip(): TripDraft {
    return {
      people: [],
      content: "",
      destination: "",
      start: "",
      end: "",
      notes: "",
    };
  }
  view() {
    return '<section id="hr-workspace" class="hr-workspace" aria-label="연차·출장 업무"></section>';
  }
  clearPrivate() {
    this.generation++;
    this.scope = null;
    this.snapshot = null;
    this.busy = false;
    this.suspended = false;
    this.resetDrafts();
    this.tab = "신청서";
    this.year = Number(seoulDate().slice(0, 4));
    this.error = false;
    this.message = "로그인 후 계정별 인사정보와 권한을 확인합니다.";
    this.draw();
  }
  private resetDrafts() {
    this.leaveDraft = this.newLeave();
    this.trip = this.newTrip();
    this.tripExtraRow = true;
    this.tripEligible = true;
    this.settlement = newSettlement();
    this.settlementDirty = false;
    this.replacingPhoto = null;
    this.files = [];
    this.pending = null;
    this.selected = "";
    this.employee = "";
    this.settingsDrafts = {};
    this.profileDraftRevision = null;
    this.filters = { dept: "", position: "" };
    this.reviewNote = "";
  }
  suspend() {
    if (!this.scope) return;
    this.generation++;
    this.snapshot = null;
    this.busy = false;
    this.suspended = true;
    this.message =
      "출장 자료의 접근 권한을 다시 확인합니다. 작성 중인 내용은 이 창에 보존합니다.";
    this.draw();
  }
  leave(): boolean {
    if (this.busy) {
      this.message = "요청을 확인 중입니다. 완료된 뒤 이동해 주세요.";
      this.draw();
      return false;
    }
    if (
      this.hasPendingWork &&
      !window.confirm(
        "이 창에 미저장 작성 내용 또는 결과가 미확인된 요청이 있습니다. 내용을 닫고 이동할까요?",
      )
    )
      return false;
    this.generation++;
    this.resetDrafts();
    this.snapshot = null;
    this.suspended = !!this.scope;
    this.host = null;
    return true;
  }
  connect(scope: HrScope) {
    if (
      this.scope?.userId === scope.userId &&
      this.scope.projectId === scope.projectId
    ) {
      if (this.suspended && this.mounted && !this.busy) void this.refresh();
      return;
    }
    this.clearPrivate();
    this.scope = { ...scope };
    if (this.mounted) void this.refresh();
  }
  mount(host: HTMLElement, mode: "leave" | "trip") {
    const changed = this.mode !== mode;
    if (changed) {
      this.mode = mode;
      this.tab = "신청서";
      this.selected = "";
    }
    this.host = host;
    this.draw();
    if (this.scope && !this.snapshot && !this.busy) void this.refresh();
  }
  private acceptSnapshot(snapshot: HrSnapshot, message: string) {
    this.snapshot = snapshot;
    this.message = message;
    const selected = this.trip.people;
    this.trip.people = selected.flatMap(person => {
      const current = snapshot.directory.find(candidate => candidate.userId === person.userId);
      return current ? [{ ...current, eligible: person.eligible }] : [];
    });
    if (this.trip.people.length !== selected.length) {
      this.tripExtraRow = true;
      this.message += " 선택할 수 없게 된 출장 직원이 있습니다. 제출 전 명단을 다시 확인하세요.";
    }
  }
  private async refresh() {
    if (!this.scope || !this.repository || this.busy) return;
    const token = ++this.generation,
      scope = { ...this.scope };
    this.snapshot = null;
    this.suspended = true;
    this.busy = true;
    this.draw();
    try {
      const s = await this.repository.read(scope);
      if (token !== this.generation) return;
      this.acceptSnapshot(s, "현재 계정의 업무 자료를 불러왔습니다.");
      this.suspended = false;
      if (!s.hr) {
        this.settingsDrafts = {};
        this.profileDraftRevision = null;
      }
      this.error = false;
    } catch (e) {
      if (token !== this.generation) return;
      this.snapshot = null;
      this.suspended = true;
      this.error = true;
      this.message = (e as Error).message;
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.draw();
      }
    }
  }
  private async execute(command: Record<string, unknown>): Promise<boolean> {
    if (
      !this.scope ||
      !this.repository ||
      this.busy ||
      this.suspended ||
      !this.snapshot
    )
      return false;
    const token = this.generation,
      scope = { ...this.scope };
    if (
      this.pending &&
      JSON.stringify(this.pending.command) !== JSON.stringify(command)
    ) {
      this.message = "이전 저장 결과를 먼저 같은 요청으로 확인하세요.";
      this.draw();
      return false;
    }
    this.pending ??= {
      id: crypto.randomUUID(),
      command: structuredClone(command),
    };
    this.busy = true;
    this.draw();
    let committed = false;
    try {
      await this.repository.command(
        scope,
        this.pending.id,
        this.pending.command,
      );
      if (token !== this.generation) return false;
      this.pending = null;
      committed = true;
      this.savedDraft(command);
      const snapshot = await this.repository.read(scope);
      if (token !== this.generation) return false;
      this.acceptSnapshot(snapshot, "저장했습니다.");
      this.error = false;
      return true;
    } catch (e) {
      if (token !== this.generation) return false;
      this.error = true;
      this.message = committed
        ? "서버 저장은 확인했습니다. 최신 목록은 새로고침으로 확인하세요."
        : (e as Error).message;
      if (committed) {
        this.snapshot = null;
        this.suspended = true;
      }
      if (e instanceof HrCloudError && e.denied) {
        this.snapshot = null;
        this.suspended = true;
      }
      if (!committed && e instanceof HrCloudError && !e.uncertain)
        this.pending = null;
      return committed;
    } finally {
      if (token === this.generation) {
        this.busy = false;
        this.draw();
      }
    }
  }
  private savedDraft(command: Record<string, unknown>) {
    if (command.type === "trip") {
      this.trip = this.newTrip();
      this.files = [];
      this.tab = "결재요청";
    } else if (command.type === "leave") {
      this.leaveDraft = this.newLeave();
      this.tab = "신청·결재 목록";
    } else if (["profile", "grant", "role"].includes(String(command.type))) {
      delete this.settingsDrafts[command.type as SettingsForm];
      if (command.type === "profile") {
        this.employee = String(command.userId);
        this.profileDraftRevision = null;
      }
    } else if (command.type === "review") this.reviewNote = "";
  }
  private profile() {
    return (
      this.snapshot?.profiles.find((p) => p.userId === this.scope?.userId) ??
      blankProfile
    );
  }
  private draftLeave(): Leave {
    const p = this.profile(),
      d = this.leaveDraft;
    const days = leaveDays(d.start, d.end, d.kind);
    return {
      id: "draft",
      userId: p.userId,
      profile: p,
      ...d,
      days,
      charge: annualKind(d.kind) ? days : 0,
      status: "submitted",
      createdDate: seoulDate(),
      revision: 0,
      reviewNote: "",
    };
  }
  private draftTrip(): Trip {
    if (
      !this.trip.people.length ||
      !this.trip.content.trim() ||
      !this.trip.destination.trim() ||
      !this.trip.start ||
      !this.trip.end ||
      this.trip.end <= this.trip.start
    )
      throw new Error("직원·출장내용·출장지·기간을 모두 입력하세요.");
    return {
      ...this.trip,
      id: "draft",
      userId: this.scope?.userId ?? "",
      createdDate: seoulDate(),
      attachments: this.files.map((f, i) => ({
        id: String(i),
        name: f.name,
        size: f.size,
      })),
    };
  }
  private currentLeave() {
    return this.snapshot?.leaves.find((l) => l.id === this.selected);
  }
  private currentTrip() {
    return this.snapshot?.trips.find((l) => l.id === this.selected);
  }
  private auto(value: string) {
    return value
      ? esc(value)
      : '<span class="hr-subtitle">인사정보 등록 후 자동 입력</span>';
  }
  private tripPeriod(start: string, end: string) {
    const placeholder = `${seoulDate().slice(0, 4)}.00.00.(요일) 00:00`;
    return [start, end].map(value => formatHrDate(value).replace(/\. /g, ".") || placeholder).join(" ~ ");
  }
  private range(start: string, end: string, disabled: boolean) {
    return `<div class="hr-range">${input("start", start, "datetime-local", `aria-label="${this.mode === "leave" ? "연차" : "출장"} 시작 일시" required ${disabled ? "disabled" : ""}`)}<span>~</span>${input("end", end, "datetime-local", `aria-label="${this.mode === "leave" ? "연차" : "출장"} 종료 일시" required ${disabled ? "disabled" : ""}`)}</div><output class="hr-formatted" data-hr-period>${esc(this.mode === "trip" ? this.tripPeriod(start, end) : formatHrDate(start) + " ~ " + formatHrDate(end))}</output>`;
  }
  private leavePaper(item?: Leave) {
    const d = item ?? this.leaveDraft,
      p = item?.profile ?? this.profile(),
      year = Number(d.start.slice(0, 4)) || this.year;
    const grant = this.snapshot?.grants.find(
      (g) => g.userId === p.userId && g.year === year,
    );
    let days = 0;
    try {
      days = item?.days ?? leaveDays(d.start, d.end, d.kind);
    } catch {}
    const draft = item
      ? item.status === "submitted"
        ? item
        : undefined
      : d.start && d.end
        ? { start: d.start, end: d.end, charge: annualKind(d.kind) ? days : 0 }
        : undefined;
    const months = monthlyUsage(
        this.snapshot?.leaves ?? [],
        p.userId,
        year,
        draft,
      ),
      sum = months.reduce((a, b) => a + b, 0);
    return `<article class="hr-paper"><table class="hr-approval"><thead><tr><th>신청자</th><th>부원장</th><th>교육원장</th></tr></thead><tbody><tr><td>${esc(p.name)}</td><td colspan="2">${item ? statusName[item.status] : ""}</td></tr></tbody></table><h2>연차 사용 신청서</h2><table><colgroup><col style="width:13%"><col style="width:21%"><col style="width:13%"><col style="width:20%"><col style="width:13%"><col style="width:20%"></colgroup><tbody><tr><th>소속</th><td>${this.auto(p.department)}</td><th>직위</th><td>${this.auto(p.position)}</td><th>성명</th><td>${this.auto(p.name)}</td></tr><tr><th>입사일</th><td>${this.auto(p.hireDate.replaceAll("-", ". "))}</td><th>총 연차</th><td data-hr-total>${grant ? `${grant.days}일` : "미등록"}</td><th>잔여 연차</th><td data-hr-balance>${grant ? `${grant.days - sum}일` : "미등록"}</td></tr><tr><th>연차구분</th><td colspan="5"><div class="hr-checks">${Object.entries(
      leaveKinds,
    )
      .map(
        ([k, v]) =>
          `<label><input type="radio" name="kind" value="${k}" ${d.kind === k ? "checked" : ""} ${item ? "disabled" : ""}>${esc(v)}</label>`,
      )
      .join(
        "",
      )}${input("otherReason", d.otherReason, "text", `aria-label="기타 사유" maxlength="1000" placeholder="기타 사유 입력" ${item ? "disabled" : ""}`)}</div></td></tr><tr><th>연차일시</th><td colspan="5">${item ? `${esc(formatHrDate(item.start))} ~ ${esc(formatHrDate(item.end))}` : this.range(d.start, d.end, false)}</td></tr><tr><th>신청일수</th><td colspan="5"><output data-hr-days>${days}일</output><span class="hr-formatted">평일 기준 · 1일 8시간 · 병가·경조휴가·기타는 연차 미차감</span></td></tr><tr><th>연차사유</th><td colspan="5" class="hr-reason">개인사유</td></tr></tbody></table><p class="hr-subtitle">월별 연차 사용 현황 (연차 1 · 반차 0.5 · 반반차 0.25 · 시차 0.125)<br>※ 연차 사용 합계는 승인된 사용량에 당일 신청하는 연차를 포함합니다.</p><div class="hr-table-scroll"><table class="hr-months"><thead><tr>${months.map((_, i) => `<th>${i + 1}월</th>`).join("")}<th>사용 합계</th></tr></thead><tbody><tr data-hr-months>${[...months, sum].map((v) => `<td>${v}</td>`).join("")}</tr></tbody></table></div><table><tr><th>긴급 연락처<br>(본인 휴대폰)</th><td>${this.auto(p.phone)}</td></tr></table><p class="hr-reason">위와 같이 연차를 신청합니다.</p><p class="hr-signature">${esc(formatHrDate(item?.createdDate ?? seoulDate()))}<br>신청인: ${esc(p.name)}</p><h3>화순장애인평생교육원장 귀하</h3></article>`;
  }
  private leaveList() {
    const items = this.snapshot?.leaves ?? [];
    return `<div class="hr-table-scroll"><table class="hr-ledger"><thead><tr><th>성명</th><th>연차일시</th><th>구분</th><th>신청일수</th><th>상태</th><th>신청서</th></tr></thead><tbody>${items.map((l) => `<tr><td>${esc(l.profile.name)}</td><td>${esc(formatHrDate(l.start))}<br>~ ${esc(formatHrDate(l.end))}</td><td>${esc(leaveKinds[l.kind])}</td><td>${l.days}일</td><td>${statusName[l.status]}</td><td><button data-open="${l.id}">열기</button></td></tr>`).join("") || '<tr><td colspan="6">등록된 연차 신청서가 없습니다.</td></tr>'}</tbody></table></div>`;
  }
  private leaveLedger() {
    const s = this.snapshot,
      p =
        s?.profiles.find(
          (p) => p.userId === (this.employee || this.scope?.userId),
        ) ?? this.profile();
    const grant = s?.grants.find(
      (g) => g.userId === p.userId && g.year === this.year,
    );
    const leaves = (s?.leaves ?? [])
      .filter(
        (l) =>
          l.userId === p.userId &&
          l.status === "approved" &&
          Number(l.start.slice(0, 4)) === this.year,
      )
      .sort((a, b) => a.start.localeCompare(b.start));
    let balance = grant?.days ?? 0;
    return `<div class="hr-fields"><label>연도${input("year", String(this.year), "number", 'min="2000" max="2200"')}</label>${s?.hr ? `<label>직원<select name="ledgerEmployee">${s.profiles.map((v) => `<option value="${v.userId}" ${v.userId === p.userId ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>` : ""}</div><div class="hr-meta"><span>성명 <strong>${esc(p.name) || "미등록"}</strong></span><span>입사일 <strong>${esc(p.hireDate) || "미등록"}</strong></span><span>발생일수 <strong>${grant ? grant.days + "일" : "미등록"}</strong></span></div><div class="hr-table-scroll"><table class="hr-ledger"><thead><tr><th>연차 사용일</th><th>구분</th><th>사용 일수</th><th>잔여 일수</th></tr></thead><tbody>${
      leaves
        .map((l) => {
          balance -= l.charge;
          return `<tr><td>${esc(formatHrDate(l.start))}<br>~ ${esc(formatHrDate(l.end))}</td><td>${esc(leaveKinds[l.kind])}</td><td>${l.days}일${!l.charge ? " (연차 미차감)" : ""}</td><td>${grant ? balance + "일" : "미등록"}</td></tr>`;
        })
        .join("") ||
      '<tr><td colspan="4">승인된 사용 내역이 없습니다.</td></tr>'
    }</tbody><tfoot><tr><th colspan="2">총 합계 (연차 차감)</th><td>${usedDays(leaves, p.userId, this.year)}일</td><td>${grant ? balance + "일" : "미등록"}</td></tr></tfoot></table></div>`;
  }
  private tripPaper(item?: Trip) {
    const d = item ?? this.trip;
    return `<article class="hr-paper"><h2>출장 신청서</h2><div class="hr-table-scroll"><table><thead><tr>${["소속", "직위", "성명", "출장내용", "출장기간", "출장지", "여비지급 대상여부"].map((t) => `<th>${t}</th>`).join("")}</tr></thead><tbody>${d.people.map((p) => `<tr><td>${esc(p.department)}</td><td>${esc(p.position)}</td><td>${esc(p.name)}</td><td>${esc(d.content)}</td><td>${esc(formatHrDate(d.start))}<br>~<br>${esc(formatHrDate(d.end))}</td><td>${esc(d.destination)}</td><td>${p.eligible ? "예" : "아니오"}</td></tr>`).join("") || '<tr><td colspan="7">아래에서 출장 직원을 선택하세요.</td></tr>'}<tr><th colspan="2">이동사항 및<br>출장비고</th><td colspan="5">${esc(d.notes)}</td></tr></tbody></table></div><p class="hr-signature">신청일: ${esc(formatHrDate(item?.createdDate ?? seoulDate()))}</p></article>`;
  }
  private tripForm() {
    const d = this.trip,
      dir = this.snapshot?.directory ?? [];
    const candidates = dir.filter(person => !d.people.some(chosen => chosen.userId === person.userId));
    const notices = [...(this.snapshot?.tripDirectoryNotices ?? [])];
    if (this.snapshot && !dir.length && !notices.length)
      notices.push(this.snapshot.hr ? "선택할 직원이 없습니다. 직원 명부의 재직 상태·계정 연결과 출장 인사정보 등록을 확인하세요." : "선택할 직원이 없습니다. 인사 담당자에게 출장 인사정보 등록을 요청하세요.");
    if (this.snapshot && !this.profile().userId)
      notices.push("본인 계정의 출장 인사정보를 등록해야 결재를 올릴 수 있습니다. 인사 담당자에게 등록을 요청하세요.");
    const rows = [...d.people, ...(!d.people.length || this.tripExtraRow ? [null] : [])];
    return `<article class="hr-paper hr-trip-editor"><h2>출장 신청서</h2>
      ${notices.map(notice => `<p class="hr-subtitle">${esc(notice)}</p>`).join("")}
      ${this.snapshot?.hr || this.snapshot?.coordinator ? '<button type="button" data-tab="인사 설정">출장 인사정보 관리</button>' : ""}
      <div class="hr-trip-table-layout"><div class="hr-table-scroll" tabindex="0" role="region" aria-label="출장 신청서 입력 표"><table>
        <colgroup><col><col><col><col class="hr-trip-detail"><col class="hr-trip-period"><col class="hr-trip-detail"><col><col class="hr-trip-control-column"></colgroup>
        <thead><tr><th scope="col">소속</th><th scope="col">직위</th>
          ${["성명", "출장내용", "출장기간", "출장지", "여비 지급 대상 여부"].map(label => `<th scope="col">${label}</th>`).join("")}<th class="hr-trip-control-cell"><button type="button" data-action="add-trip-person" ${candidates.length && d.people.length < 30 && !this.tripExtraRow ? "" : "disabled"}>＋ 행 추가</button></th></tr></thead>
        <tbody>${rows.map((person, i) => `<tr><td>${esc(person?.department || "—")}</td><td>${esc(person?.position || "—")}</td>
          <td>${person ? `<span>${esc(person.name)}</span>` :
            `<select name="person" aria-label="성명" ${candidates.length ? "" : "disabled"}><option value="">${!this.snapshot ? "로그인 후 선택" : candidates.length ? "성명 선택" : "선택 가능 직원 없음"}</option>${candidates.map(p =>
              `<option value="${esc(p.userId)}">${esc(p.name)} · ${esc(p.department)} · ${esc(p.position)}</option>`).join("")}</select>`}</td>
          ${i === 0 ? `<td rowspan="${rows.length}"><textarea name="content" aria-label="출장내용" required maxlength="2000">${esc(d.content)}</textarea></td>
            <td rowspan="${rows.length}">${this.range(d.start, d.end, false)}</td>
            <td rowspan="${rows.length}"><textarea name="destination" aria-label="출장지" required maxlength="1000">${esc(d.destination)}</textarea></td>` : ""}
          ${i === 0 ? `<td rowspan="${rows.length}"><select aria-label="여비 지급 대상 여부" data-trip-eligible><option value="true" ${this.tripEligible ? "selected" : ""}>예</option><option value="false" ${!this.tripEligible ? "selected" : ""}>아니오</option></select></td>` : ""}<td class="hr-trip-control-cell">${person ? `<button type="button" data-remove-person="${i}" aria-label="${i+1}번째 직원 행 삭제">행 삭제</button>` : ""}</td></tr>`).join("")}
          <tr><th scope="row" colspan="2">이동사항 및 출장비고</th><td colspan="5"><textarea name="notes" aria-label="이동사항 및 출장비고" maxlength="4000">${esc(d.notes)}</textarea></td><td class="hr-trip-control-cell"></td></tr>
        </tbody></table></div></div><p class="hr-signature">신청일: ${esc(formatHrDate(seoulDate()))}</p></article><div class="hr-attachments"><h3>첨부파일</h3><p>PDF 최대 5개 · 개별 10MB · 합계 20MB. 신청서 뒤에 첨부 원본 페이지를 합쳐 내려받습니다.</p><input type="file" name="attachments" accept="application/pdf,.pdf" multiple aria-label="출장 첨부 PDF 등록">${this.files.map((f, i) => `<div class="hr-attachment"><span>${esc(f.name)} (${(f.size / 1024).toFixed(0)}KB)</span><button type="button" data-remove-file="${i}">삭제</button></div>`).join("")}</div>`;
  }
  private tripLedger() {
    if (!this.snapshot?.admin) return `<section class="hr-empty-panel"><h2>출장 관리대장</h2><p>행정 담당자의 권한을 확인한 뒤 전체 출장 내역을 관리할 수 있습니다.</p><button type="button" data-tab="결재요청">내 결재요청 보기</button></section>`;
    const trips = this.snapshot?.trips ?? [];
    return `<div class="hr-table-scroll"><table class="hr-ledger"><thead><tr><th>근태일자</th><th>직급</th><th>사원명</th><th>일수</th><th>적요</th><th>신청서</th></tr></thead><tbody>${
      [...trips]
        .sort((a, b) => a.start.localeCompare(b.start))
        .flatMap((t) =>
          t.people.map(
            (p) =>
              `<tr><td>${esc(formatHrDate(t.start))}<br>~ ${esc(formatHrDate(t.end))}</td><td>${esc(p.position)}</td><td>${esc(p.name)}</td><td>${Math.round((+new Date(t.end.slice(0, 10) + "T00:00Z") - +new Date(t.start.slice(0, 10) + "T00:00Z")) / 86400000) + 1}</td><td>${esc(t.content)}<br>${esc(t.destination)}</td><td><button data-open="${t.id}">열기</button></td></tr>`,
          ),
        )
        .join("") ||
      '<tr><td colspan="6">행정팀에 보낸 출장 신청서가 없습니다.</td></tr>'
    }</tbody></table></div>`;
  }
  private tripRequests() {
    const requests = (this.snapshot?.trips ?? []).filter(trip => trip.userId === this.scope?.userId)
      .slice().sort((a, b) => b.createdDate.localeCompare(a.createdDate) || b.start.localeCompare(a.start));
    return `<section class="hr-request-list"><h2>결재요청</h2><p>제출한 출장 신청서를 확인합니다. 저장한 신청서는 행정 담당자에게 공유됩니다. 승인·반려 처리는 아직 연결되지 않았습니다.</p>
      <div class="hr-table-scroll"><table class="hr-ledger"><thead><tr><th>신청일</th><th>출장내용·출장지</th><th>출장기간</th><th>출장 직원</th><th>신청서</th></tr></thead>
      <tbody>${requests.map(trip => `<tr><td>${esc(formatHrDate(trip.createdDate))}</td><td>${esc(trip.content)}<br>${esc(trip.destination)}</td><td>${esc(formatHrDate(trip.start))}<br>~ ${esc(formatHrDate(trip.end))}</td><td>${trip.people.map(person => esc(person.name)).join(", ")}</td><td><button type="button" data-open="${esc(trip.id)}">신청서 보기</button></td></tr>`).join("") || '<tr><td colspan="5">제출한 출장 신청서가 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  private settlementView() {
    const context = settlementContext(this.settlement, this.snapshot?.trips ?? [], this.scope?.userId ?? "", !!this.snapshot?.admin);
    return `<section class="settlement-workspace"><header class="settlement-workspace-header"><div><h2>여비 신청</h2><p>기관 여비정산신청서 · 2026. 4. 1. 서식</p></div><button type="button" data-action="settlement-print" ${!context.trip || !context.person ? "disabled" : ""}>정산서·붙임 인쇄 / PDF 저장</button></header>
    <p class="settlement-draft-notice">작성 내용과 사진은 현재 창에서만 보관됩니다. 정산서와 붙임을 인쇄하거나 PDF로 저장하세요. 서버 접수·결재 저장은 아직 연결되지 않았습니다.</p>
    <div class="settlement-picker"><label>연결할 출장<select data-settlement-trip><option value="">${context.trips.length ? "제출한 출장 선택" : "여비 지급 대상인 출장 없음"}</option>${context.trips.map(trip => `<option value="${esc(trip.id)}"${trip.id === this.settlement.tripId ? " selected" : ""}>${esc(trip.destination)} · ${esc(formatHrDate(trip.start))}</option>`).join("")}</select></label>
    <label>신청 직원<select data-settlement-person><option value="">직원 선택</option>${context.people.map(person => `<option value="${esc(person.userId)}"${person.userId === this.settlement.personId ? " selected" : ""}>${esc(person.name)}</option>`).join("")}</select></label></div>
    <p class="settlement-draft-notice">단가·연비와 계산식은 제공한 기관 양식 기준입니다. 일비·식비 단가는 수정할 수 있습니다. 사진은 JPG·PNG·WebP, 한 장 10MB·전체 20MB, 붙임별 최대 6장입니다.</p>
    <p class="settlement-error" data-settlement-error role="status"></p><form data-form="settlement"><div class="settlement-scroll">${renderSettlementBody(this.settlement, context)}</div></form></section>`;
  }
  private bindSettlement() {
    const host = this.host!;
    const form = host.querySelector<HTMLFormElement>('[data-form="settlement"]');
    if (!form) return;
    const context = () => settlementContext(this.settlement, this.snapshot?.trips ?? [], this.scope?.userId ?? "", !!this.snapshot?.admin);
    host.querySelector<HTMLSelectElement>("[data-settlement-trip]")!.onchange = event => {
      if (this.busy || this.suspended) return;
      const field = event.target as HTMLSelectElement;
      if (this.settlementDirty && !window.confirm("작성 중인 정산 내역과 사진을 닫고 다른 출장을 선택할까요?")) { field.value = this.settlement.tripId; return; }
      const trip = context().trips.find(trip => trip.id === field.value);
      const people = trip?.people.filter(person => person.eligible && (this.snapshot?.admin || person.userId === this.scope?.userId)) ?? [];
      const person = people.find(person => person.userId === this.scope?.userId) ?? (people.length === 1 ? people[0] : undefined);
      this.settlement = newSettlement(trip, person); this.settlementDirty = !!trip; this.replacingPhoto = null; this.draw();
    };
    host.querySelector<HTMLSelectElement>("[data-settlement-person]")!.onchange = event => {
      if (this.busy || this.suspended) return;
      const field = event.target as HTMLSelectElement;
      if (this.settlementDirty && this.settlement.personId && !window.confirm("작성 중인 정산 내역과 사진을 닫고 신청 직원을 바꿀까요?")) { field.value = this.settlement.personId; return; }
      const current = context();
      this.settlement = newSettlement(current.trip, current.people.find(person => person.userId === field.value));
      this.settlementDirty = !!current.trip; this.replacingPhoto = null; this.draw();
    };
    form.oninput = event => {
      if (this.busy || this.suspended) return;
      const field = event.target as HTMLInputElement, key = field.dataset.settlement;
      if (!key) return;
      if (key.startsWith("fare.")) {
        const [, index, name] = key.split(".");
        if (!this.settlement.fares[Number(index)] || !["date","transport","from","to","grade","payment","amount"].includes(name)) return;
        this.settlement.fares[Number(index)][name as keyof Fare] = field.value;
        const report = host.querySelector('[data-settlement-page="report"]');
        if (report) report.outerHTML = renderSettlementReport(this.settlement, context());
      } else if (typeof this.settlement[key as keyof SettlementDraft] === "string") {
        (this.settlement as unknown as Record<string,string>)[key] = field.value;
      } else return;
      this.settlementDirty = true;
      const error = host.querySelector<HTMLElement>("[data-settlement-error]")!;
      try {
        const amounts = calculateSettlement(this.settlement);
        error.textContent = "";
        host.querySelectorAll<HTMLOutputElement>("[data-settlement-total]").forEach(output => { output.textContent = amounts[output.dataset.settlementTotal as keyof typeof amounts].toLocaleString("ko-KR"); });
      } catch (e) {
        error.textContent = (e as Error).message;
        host.querySelectorAll("[data-settlement-total]").forEach(output => { output.textContent = "—"; });
      }
    };
    host.querySelectorAll<HTMLButtonElement>("[data-add-photo], [data-replace-photo]").forEach(button => {
      button.onclick = () => {
        if (this.busy || this.suspended) return;
        const [group, id] = (button.dataset.replacePhoto ?? button.dataset.addPhoto!).split(":") as [EvidenceGroup, string | undefined];
        this.replacingPhoto = id ? { group, id } : null;
        const picker = host.querySelector<HTMLInputElement>(`[data-evidence-input="${group}"]`)!;
        picker.multiple = !id; picker.value = ""; picker.click();
      };
    });
    host.querySelectorAll<HTMLInputElement>("[data-evidence-input]").forEach(picker => {
      picker.onchange = () => void this.protect(async () => {
        if (this.busy || this.suspended) return;
        const files = Array.from(picker.files ?? []); if (!files.length) return;
        const token = this.generation, draft = this.settlement, group = picker.dataset.evidenceInput as EvidenceGroup;
        const replace = this.replacingPhoto?.group === group ? this.replacingPhoto.id : "";
        const old = replace ? draft.photos[group].find(photo => photo.id === replace) : undefined;
        if (draft.photos[group].length + files.length - (old ? 1 : 0) > 6) throw new Error("붙임별 사진은 최대 6장입니다.");
        if (Object.values(draft.photos).flat().reduce((sum, photo) => sum + photo.size, 0) - (old?.size ?? 0) + files.reduce((sum, file) => sum + file.size, 0) > 20 * 1024 * 1024) throw new Error("전체 증빙 사진은 20MB 이내로 선택하세요.");
        this.busy = true; this.draw();
        try {
          const photos = await Promise.all(files.map(readEvidencePhoto));
          if (token !== this.generation || draft !== this.settlement || this.suspended) return;
          if (old) draft.photos[group].splice(draft.photos[group].indexOf(old), 1, photos[0]);
          else draft.photos[group].push(...photos);
          this.settlementDirty = true; this.replacingPhoto = null;
        } finally { if (token === this.generation) { this.busy = false; this.draw(); } }
      });
    });
    host.querySelectorAll<HTMLButtonElement>("[data-remove-photo]").forEach(button => {
      button.onclick = () => {
        if (this.busy || this.suspended) return;
        const [group,id] = button.dataset.removePhoto!.split(":") as [EvidenceGroup,string];
        this.settlement.photos[group] = this.settlement.photos[group].filter(photo => photo.id !== id);
        this.settlementDirty = true; this.draw();
      };
    });
  }
  private settings() {
    const s = this.snapshot;
    if (!s?.hr)
      return s?.coordinator
        ? '<p>최초 인사관리 권한을 초기화한 뒤 직원의 계정번호와 인사정보를 등록합니다.</p><button data-action="bootstrap">인사·행정 담당 초기화</button>'
        : "<p>인사관리자만 직원 정보와 담당 권한을 관리할 수 있습니다.</p>";
    const profile =
      s.profiles.find((p) => p.userId === this.employee) ?? blankProfile;
    const draft = this.settingsDrafts.profile ?? profile;
    const field = (key: string) =>
      String((draft as unknown as SettingsDraft)[key] ?? "");
    const grant = this.settingsDrafts.grant ?? {
      userId: "",
      year: String(this.year),
      days: "",
    };
    const role = this.settingsDrafts.role ?? {
      userId: "",
      hr: false,
      admin: false,
    };
    return `<h2>계정별 인사정보</h2><p>${this.mode === "trip" ? "출장 신청서의 직원 선택에 사용할 인사정보를 기존 로그인 계정번호로 연결합니다. 연차 신청과 결재는 연차·복무 메뉴에서 관리합니다." : "로그인 계정번호로 연결합니다. 직원은 연차 신청서에서 본인 정보를 자동으로 사용합니다."}</p><label>등록 직원<select name="settingsEmployee"><option value="">새 계정 연결</option>${s.profiles.map((v) => `<option value="${v.userId}" ${v.userId === profile.userId ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label><form data-form="profile"><div class="hr-fields">${[
      ["userId", "계정번호"],
      ["name", "성명"],
      ["department", "소속"],
      ["position", "직위"],
      ["hireDate", "입사일"],
      ["phone", "본인 휴대폰"],
    ]
      .map(
        ([key, label]) =>
          `<label>${label}${input(key, field(key), key === "hireDate" ? "date" : "text", `required maxlength="${key === "userId" ? 36 : 120}" ${key === "userId" && profile.userId ? "readonly" : ""}`)}</label>`,
      )
      .join(
        "",
      )}</div><button type="submit">인사정보 저장</button></form>${this.mode === "leave" ? `<h2>연도별 발생 연차</h2><p>해당 연도 1월에 한 번 등록하고 고정됩니다. 신청 중·승인된 사용량은 서버에서 함께 검증합니다.</p><form data-form="grant"><div class="hr-fields"><label>직원<select name="userId" required><option value="">선택</option>${s.profiles.map((v) => `<option value="${v.userId}" ${v.userId === grant.userId ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label><label>연도${input("year", String(grant.year), "number", 'required min="2000" max="2200"')}</label><label>발생일수${input("days", String(grant.days), "number", 'required min="0" max="366" step="0.125"')}</label></div><button type="submit">총 연차 확정</button></form>` : ""}<h2>인사·행정 담당 권한</h2><form data-form="role"><div class="hr-fields"><label>계정번호${input("userId", String(role.userId), "text", "required")}</label><label><input type="checkbox" name="hr" ${role.hr ? "checked" : ""}> 인사관리자</label><label><input type="checkbox" name="admin" ${role.admin ? "checked" : ""}> 행정팀 출장 담당</label></div><button type="submit">담당 권한 저장</button></form><ul>${s.roles.map((r) => `<li>${esc(s.directory.find((p) => p.userId === r.userId)?.name ?? r.userId)} · ${r.hr ? "인사관리자 " : ""}${r.admin ? "행정팀 출장 담당" : ""}</li>`).join("")}</ul>`;
  }
  private draw() {
    if (!this.mounted) return;
    if (this.suspended && this.scope) {
      this.host!.innerHTML = `<header class="hr-heading"><h1>${this.mode === "trip" ? "출장 관리" : "연차·복무"}</h1><button data-action="refresh" ${this.busy ? "disabled" : ""}>접근·기록 다시 확인</button></header><section class="hr-notice ${this.error ? "hr-error" : ""}" aria-busy="${this.busy}"><h2>인사·출장 자료 접근 재확인</h2><p>현재 계정과 프로젝트 권한을 확인하는 동안 직원 정보·신청서·작성 내용을 화면에서 닫습니다. 작성 중인 내용은 이 창에 보존하며 자동 제출하지 않습니다.</p><p role="status">${esc(this.message)}</p></section>`;
      this.bind();
      return;
    }
    const s = this.snapshot,
      item = this.mode === "leave" ? this.currentLeave() : undefined,
      trip = this.mode === "trip" ? this.currentTrip() : undefined;
    const tabs =
      this.mode === "leave"
        ? ["신청서", "신청·결재 목록", "연차 사용 내역 관리대장", "인사 설정"]
        : ["신청서", "결재요청", "출장 관리대장", "여비 신청"];
    const readOnly = !!item || !!trip;
    let content = "";
    if (this.selected) {
      content =
        this.mode === "leave" && item
          ? this.leavePaper(item)
          : trip
            ? this.tripPaper(trip)
            : "<p>신청서를 다시 선택하세요.</p>";
      if (item?.reviewNote)
        content += `<p class="hr-notice">처리 의견: ${esc(item.reviewNote)}</p>`;
      if (trip)
        content += `<section class="hr-attachments"><h3>첨부파일</h3>${trip.attachments.map((f) => `<div class="hr-attachment"><span>${esc(f.name)}</span><button data-download="${f.id}">PDF 내려받기</button></div>`).join("") || "<p>첨부 없음</p>"}</section>`;
      content += `<div class="hr-actions"><button data-action="back">목록으로</button><button data-action="pdf">PDF 인쇄${trip ? " · 첨부 포함" : ""}</button>${item && s?.hr && item.status === "submitted" ? '<button data-action="approve" class="hr-primary">승인</button><button data-action="reject">반려</button>' : ""}</div>${item && s?.hr && item.status === "submitted" ? `<label>처리 의견 (반려 시 필수)<textarea name="reviewNote" maxlength="1000">${esc(this.reviewNote)}</textarea></label>` : ""}`;
    } else if (this.tab === "신청서") {
      content = `<form data-form="${this.mode}">${this.mode === "leave" ? this.leavePaper() : this.tripForm()}<div class="hr-actions"><button type="button" data-action="pdf">PDF 인쇄${this.mode === "trip" ? " · 첨부 포함" : ""}</button><button type="submit" class="hr-primary" ${!s || !this.profile().userId ? "disabled" : ""}>결재 올리기</button></div></form>`;
    } else if (this.tab === "신청·결재 목록") content = this.leaveList();
    else if (this.tab === "연차 사용 내역 관리대장")
      content = this.leaveLedger();
    else if (this.tab === "출장 관리대장") content = this.tripLedger();
    else if (this.mode === "trip" && this.tab === "결재요청") content = this.tripRequests();
    else if (this.mode === "trip" && this.tab === "여비 신청") content = this.settlementView();
    else content = this.settings();
    this.host!.innerHTML = `<header class="hr-heading"><div><p>인사·강사 / ${this.mode === "leave" ? "연차·복무" : "출장·여비"}</p><h1>${this.mode === "leave" ? "연차·복무" : "출장 관리"}</h1></div><button data-action="refresh" ${!this.scope || this.busy ? "disabled" : ""}>새로고침</button></header><p class="hr-notice ${this.error ? "hr-error" : ""}" role="status">${esc(this.message)}${!this.repository ? " 로컬 미리보기는 DB 미연결 상태이며 신청·결재를 전송하지 않습니다." : ""}</p><nav class="hr-tabs" role="tablist" aria-label="업무 보기">${tabs.map((t) => `<button role="tab" aria-selected="${this.tab === t && !readOnly}" data-tab="${t}" ${this.busy ? "disabled" : ""}>${t}</button>`).join("")}</nav>${s ? `<p class="hr-subtitle">${this.mode === "leave" ? `${s.hr ? "인사관리자 · 전 직원 연차 조회" : "본인 연차만 조회"} · ` : ""}${s.admin ? "행정팀 · 전체 출장 조회" : "작성·참여한 출장 조회"}</p>` : ""}<fieldset ${this.busy || this.pending ? "disabled" : ""} style="border:0;padding:0;margin:0">${content}</fieldset>${this.pending ? `<p class="hr-notice">저장 결과 미확인 · 원래 요청을 다시 확인하세요.</p><button data-action="retry" ${this.busy ? "disabled" : ""}>같은 요청으로 결과 확인</button>` : ""}`;
    this.bind();
  }
  private async protect(action: () => Promise<void>) {
    const token = this.generation;
    try {
      await action();
    } catch (e) {
      if (token === this.generation) {
        this.message = (e as Error).message;
        this.error = true;
        this.draw();
      }
    }
  }
  private bind() {
    const host = this.host!;
    this.bindSettlement();
    host.querySelectorAll("thead th").forEach((th) => {
      th.setAttribute("scope", "col");
      th.setAttribute("role", "columnheader");
    });
    host.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          this.tab = b.dataset.tab!;
          this.selected = "";
          this.draw();
        }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-open]").forEach(
      (b) =>
        (b.onclick = () => {
          this.selected = b.dataset.open!;
          this.draw();
        }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-action]").forEach(
      (b) =>
        (b.onclick = () =>
          void this.protect(async () => {
            switch (b.dataset.action) {
              case "refresh":
                await this.refresh();
                break;
              case "add-trip-person":
                if (this.busy || this.suspended || this.trip.people.length >= 30) return;
                this.tripExtraRow = true;
                this.draw();
                this.host?.querySelector<HTMLSelectElement>('[name="person"]')?.focus();
                break;
              case "bootstrap":
                await this.execute({ type: "bootstrap" });
                break;
              case "back":
                this.selected = "";
                this.tab =
                  this.mode === "leave" ? "신청·결재 목록" : this.tab === "출장 관리대장" ? "출장 관리대장" : "결재요청";
                this.draw();
                break;
              case "retry":
                if (this.pending) {
                  const type = this.pending.command.type;
                  if (await this.execute(this.pending.command)) {
                    if (type === "leave") {
                      this.leaveDraft = this.newLeave();
                      this.tab = "신청·결재 목록";
                    }
                    if (type === "trip") {
                      this.trip = this.newTrip();
                      this.files = [];
                      this.tab = "결재요청";
                    }
                    this.draw();
                  }
                }
                break;
              case "pdf":
                await this.pdf();
                break;
              case "settlement-print": {
                if (this.busy || this.suspended) return;
                const context = validateSettlement(this.settlement, this.snapshot?.trips ?? [], this.scope?.userId ?? "", !!this.snapshot?.admin);
                const popup = window.open("", "_blank");
                if (!popup) throw new Error("인쇄 창을 열 수 없습니다. 팝업 허용 후 다시 눌러 주세요.");
                popup.opener = null;
                popup.document.open(); popup.document.write(renderSettlementPrint(this.settlement, context)); popup.document.close();
                popup.document.querySelector("#settlement-print")?.addEventListener("click", () => popup.print());
                break;
              }
              case "approve":
              case "reject": {
                const l = this.currentLeave();
                if (l) {
                  const note =
                    host.querySelector<HTMLTextAreaElement>(
                      "[name=reviewNote]",
                    )!.value;
                  if (b.dataset.action === "reject" && !note.trim())
                    throw new Error("반려 사유를 입력하세요.");
                  await this.execute({
                    type: "review",
                    id: l.id,
                    expectedRevision: l.revision,
                    status:
                      b.dataset.action === "approve" ? "approved" : "rejected",
                    note,
                  });
                }
                break;
              }
            }
          })),
    );
    host.querySelectorAll<HTMLFormElement>("form").forEach(
      (form) =>
        (form.onsubmit = (e) => {
          e.preventDefault();
          if (this.busy || this.suspended || this.pending) return;
          void this.protect(async () => {
            const data = new FormData(form),
              type = form.dataset.form;
            const values: Record<string, string> = {};
            data.forEach((v, k) => {
              if (typeof v === "string") values[k] = v;
            });
            if (type === "leave") {
              const d = this.draftLeave();
              if (!d.profile.userId)
                throw new Error("인사정보 등록을 먼저 요청하세요.");
              if (
                await this.execute({ type: "leave", data: this.leaveDraft })
              ) {
                this.leaveDraft = this.newLeave();
                this.tab = "신청·결재 목록";
                this.draw();
              }
            } else if (type === "trip") {
              if (!this.profile().userId) throw new Error("본인 계정의 출장 인사정보 등록을 요청하세요.");
              this.draftTrip();
              const token = this.generation;
              this.busy = true;
              this.draw();
              try {
                const attachments = await Promise.all(
                  this.files.map(async (f) => ({
                    id: crypto.randomUUID(),
                    name: f.name,
                    base64: await this.base64(f),
                  })),
                );
                if (token !== this.generation) return;
                this.busy = false;
                await this.execute({
                  type: "trip",
                  data: this.trip,
                  attachments,
                });
              } finally {
                if (token === this.generation) {
                  this.busy = false;
                  this.draw();
                }
              }
            } else if (type === "profile") {
              const { userId, ...profile } = values;
              const old = this.snapshot?.profiles.find(
                (p) => p.userId === userId,
              );
              await this.execute({
                type: "profile",
                userId,
                data: profile,
                expectedRevision:
                  this.profileDraftRevision ?? old?.revision ?? 0,
              });
            } else if (type === "grant")
              await this.execute({
                type: "grant",
                userId: values.userId,
                year: Number(values.year),
                days: Number(values.days),
              });
            else if (type === "role")
              await this.execute({
                type: "role",
                userId: values.userId,
                hr: data.has("hr"),
                admin: data.has("admin"),
              });
          });
        }),
    );
    host
      .querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >("[name]")
      .forEach((field) => {
        const name = field.name;
        const form = field.closest<HTMLFormElement>("form");
        const formType = form?.dataset.form;
        if (form && ["profile", "grant", "role"].includes(formType ?? "")) {
          const capture = () => {
            if (formType === "profile" && !this.settingsDrafts.profile)
              this.profileDraftRevision =
                this.snapshot?.profiles.find((p) => p.userId === this.employee)
                  ?.revision ?? 0;
            const draft: SettingsDraft = {};
            form
              .querySelectorAll<HTMLInputElement | HTMLSelectElement>("[name]")
              .forEach((control) => {
                draft[control.name] =
                  control instanceof HTMLInputElement &&
                  control.type === "checkbox"
                    ? control.checked
                    : control.value;
              });
            this.settingsDrafts[formType as SettingsForm] = draft;
          };
          field.addEventListener("input", capture);
          field.addEventListener("change", capture);
          return;
        }
        if (name === "reviewNote")
          field.addEventListener("input", () => {
            this.reviewNote = field.value;
          });
        if (name === "person")
          field.onchange = () => {
            const person = this.snapshot?.directory.find(p => p.userId === field.value);
            if (!person || this.trip.people.length >= 30 || this.trip.people.some(p => p.userId === person.userId)) return;
            this.trip.people.push({ ...person, eligible: this.tripEligible });
            this.tripExtraRow = false;
            this.draw();
            this.host?.querySelector<HTMLButtonElement>('[data-action="add-trip-person"]')?.focus();
          };
        if (
          [
            "start",
            "end",
            "kind",
            "otherReason",
            "content",
            "destination",
            "notes",
          ].includes(name)
        )
          field.addEventListener("input", () => {
            if (this.selected) return;
            const d = this.mode === "leave" ? this.leaveDraft : this.trip;
            (d as unknown as Record<string, string>)[name] = field.value;
            this.updatePreview();
          });
        if (name === "year")
          field.onchange = () => {
            this.year = Number(field.value);
            this.draw();
          };
        if (name === "ledgerEmployee" || name === "settingsEmployee")
          field.onchange = () => {
            if (
              name === "settingsEmployee" &&
              this.settingsDrafts.profile &&
              !window.confirm("미저장 인사정보를 닫고 다른 직원을 선택할까요?")
            ) {
              field.value = this.employee;
              return;
            }
            if (name === "settingsEmployee") {
              delete this.settingsDrafts.profile;
              this.profileDraftRevision = null;
            }
            this.employee = field.value;
            this.draw();
          };
        if (name === "dept" || name === "position")
          field.onchange = () => {
            this.filters[name] = field.value;
            this.draw();
            this.host?.querySelector<HTMLSelectElement>(`[name="${name}"]`)?.focus();
          };
        if (name === "attachments")
          field.onchange = () =>
            void this.protect(async () => {
              const picked = [
                ...this.files,
                ...Array.from((field as HTMLInputElement).files ?? []),
              ];
              if (
                picked.length > 5 ||
                picked.some((f) => f.size > 10485760) ||
                picked.reduce((a, f) => a + f.size, 0) > 20971520
              )
                throw new Error(
                  "PDF 최대 5개 · 개별 10MB · 합계 20MB로 등록하세요.",
                );
              const token = this.generation;
              for (const f of picked) {
                if (
                  !f.name.toLowerCase().endsWith(".pdf") ||
                  new TextDecoder().decode(
                    await f.slice(0, 5).arrayBuffer(),
                  ) !== "%PDF-"
                )
                  throw new Error("PDF 파일만 첨부할 수 있습니다.");
              }
              if (token !== this.generation) return;
              this.files = picked;
              this.draw();
            });
      });
    const eligible = host.querySelector<HTMLSelectElement>("[data-trip-eligible]");
    if (eligible) eligible.onchange = () => {
      this.tripEligible = eligible.value === "true";
      this.trip.people.forEach(person => { person.eligible = this.tripEligible; });
      this.updatePreview();
    };
    host.querySelectorAll<HTMLButtonElement>("[data-remove-person]").forEach(
      (b) =>
        (b.onclick = () => {
          this.trip.people.splice(Number(b.dataset.removePerson), 1);
          this.draw();
        }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-remove-file]").forEach(
      (b) =>
        (b.onclick = () => {
          this.files.splice(Number(b.dataset.removeFile), 1);
          this.draw();
        }),
    );
    host.querySelectorAll<HTMLButtonElement>("[data-download]").forEach(
      (b) =>
        (b.onclick = () =>
          void this.protect(async () => {
            const token = this.generation,
              t = this.currentTrip();
            if (t && this.scope && this.repository) {
              const f = await this.repository.attachment(
                { ...this.scope },
                t.id,
                b.dataset.download!,
              );
              const { downloadPDF, decodePDF } = await import("./hr-pdf");
              if (token === this.generation)
                downloadPDF(decodePDF(f.base64), f.name);
            }
          })),
    );
  }
  private updatePreview() {
    if (this.mode === "trip") {
      const period = this.host?.querySelector("[data-hr-period]");
      if (period) period.textContent = this.tripPeriod(this.trip.start, this.trip.end);
      return;
    }
    const d = this.leaveDraft;
    let days = 0;
    try {
      days = leaveDays(d.start, d.end, d.kind);
    } catch {}
    const out = this.host?.querySelector("[data-hr-days]");
    if (out) out.textContent = `${days}일`;
    const period = this.host?.querySelector("[data-hr-period]");
    if (period)
      period.textContent = `${formatHrDate(d.start)} ~ ${formatHrDate(d.end)}`;
    const year = Number(d.start.slice(0, 4)) || this.year,
      profile = this.profile(),
      months = monthlyUsage(this.snapshot?.leaves ?? [], profile.userId, year, {
        start: d.start,
        end: d.end,
        charge: annualKind(d.kind) ? days : 0,
      }),
      sum = months.reduce((a, b) => a + b, 0);
    const row = this.host?.querySelector("[data-hr-months]");
    if (row)
      row.innerHTML = [...months, sum].map((v) => `<td>${v}</td>`).join("");
    const balance = this.host?.querySelector("[data-hr-balance]"),
      grant = this.snapshot?.grants.find(
        (g) => g.userId === profile.userId && g.year === year,
      );
    if (balance)
      balance.textContent = grant ? `${grant.days - sum}일` : "미등록";
    const total = this.host?.querySelector("[data-hr-total]");
    if (total) total.textContent = grant ? `${grant.days}일` : "미등록";
  }
  private async base64(f: File) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(binary);
  }
  private async pdf() {
    const token = this.generation;
    const { decodePDF, downloadPDF, leavePDF, tripPDF } = await import(
      "./hr-pdf"
    );
    if (token !== this.generation || this.suspended) return;
    if (this.mode === "leave") {
      const l = this.currentLeave() ?? this.draftLeave();
      const bytes = await leavePDF(
        l,
        this.snapshot?.leaves ?? [],
        this.snapshot?.grants.find(
          (g) =>
            g.userId === l.userId && g.year === Number(l.start.slice(0, 4)),
        ),
      );
      if (token === this.generation) downloadPDF(bytes, "연차 사용 신청서.pdf");
    } else {
      const saved = this.currentTrip(),
        t = saved ?? this.draftTrip();
      const scope = this.scope ? { ...this.scope } : null;
      const attachments =
        saved && scope && this.repository
          ? await Promise.all(
              t.attachments.map(async (f) =>
                decodePDF(
                  (await this.repository!.attachment(scope, t.id, f.id)).base64,
                ),
              ),
            )
          : await Promise.all(
              this.files.map(
                async (f) => new Uint8Array(await f.arrayBuffer()),
              ),
            );
      if (token !== this.generation) return;
      const bytes = await tripPDF(t, attachments);
      if (token === this.generation)
        downloadPDF(bytes, "출장 신청서 및 첨부.pdf");
    }
  }
}
