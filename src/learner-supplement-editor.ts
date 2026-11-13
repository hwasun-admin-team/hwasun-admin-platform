import {
  parseLearnerSupplement,
  matchLearnerSupplement,
  type LearnerSupplement,
} from "./learner-supplement";
import { validatePeopleValues } from "./people-model";
import type { PeoplePort, PersonRecord, PeopleCommand } from "./people-types";
import { escapeText as esc } from "./practical-workspace";
type Row = { input: LearnerSupplement; person: PersonRecord | null };
export class LearnerSupplementEditor {
  private text = "";
  private rows: Row[] = [];
  private busy = false;
  private scope = "";
  private generation = 0;
  private message = "";
  private pending: { command: PeopleCommand; requestId: string } | null = null;
  constructor(
    private people: PeoplePort,
    private allowed: () => boolean,
    private deleted: (id: string) => boolean,
    private repaint: () => void,
  ) {}
  clear() {
    this.generation++;
    this.text = "";
    this.rows = [];
    this.pending = null;
    this.busy = false;
    this.message = "";
    this.scope = "";
  }
  get hasPending() {
    return !!this.text || this.busy || !!this.pending;
  }
  get saving() {
    return this.busy;
  }
  view() {
    const s = this.people.state();
    if (!this.allowed() || s.phase !== "ready" || !s.snapshot) {
      this.clear();
      return "";
    }
    if (this.scope && this.scope !== s.snapshot.projectId) this.clear();
    this.scope = s.snapshot.projectId;
    return `<details class="pw-card" ${this.rows.length || this.message ? "open" : ""}><summary>교육생 장애정보 표 대조·보완</summary><p>성명·생년월일이 모두 일치하는 기존 명부만 보완합니다. 기존 연락처·배정·재원 상태는 유지하고, 만나이·연령대는 자동 계산합니다.</p><label>교육생 보완 표<textarea id="pw-supplement-text" rows="5" ${this.busy || this.pending ? "disabled" : ""} placeholder="성명·성별·생년월일·장애유형·장애정도 (탭 구분 또는 표)">${esc(this.text)}</textarea></label><button id="pw-supplement-check" ${this.busy || this.pending ? "disabled" : ""}>기존 명부와 대조</button><p role="status">${esc(this.message)}</p>${this.rows.length ? `<p>일치 ${this.rows.filter((r) => r.person).length}명 / 확인 필요 ${this.rows.filter((r) => !r.person).length}명</p><div class="pw-table-scroll"><table><thead><tr><th>성명</th><th>생년월일</th><th>장애유형</th><th>장애정도</th><th>대조</th></tr></thead><tbody>${this.rows.map((r) => `<tr><th>${esc(r.input.name)}</th><td>${esc(r.input.birthDate)}</td><td>${esc(r.input.disability)}</td><td>${esc(r.input.severity)}</td><td>${r.person ? "성명·생년월일 일치" : "확인 필요"}</td></tr>`).join("")}</tbody></table></div><button id="pw-supplement-save" ${this.busy || this.pending || !this.rows.some((r) => r.person) ? "disabled" : ""}>일치한 명부 보완 저장</button>` : ""}${this.pending ? '<button id="pw-supplement-retry">같은 보완 저장 요청 확인</button>' : ""}</details>`;
  }
  bind(root: HTMLElement) {
    root
      .querySelector<HTMLTextAreaElement>("#pw-supplement-text")
      ?.addEventListener("input", (e) => {
        if (!this.busy && !this.pending) {
          this.text = (e.target as HTMLTextAreaElement).value;
          this.rows = [];
        }
      });
    root
      .querySelector("#pw-supplement-check")
      ?.addEventListener("click", () => {
        if (!this.allowed() || this.busy || this.pending) return;
        try {
          this.rows = parseLearnerSupplement(this.text).map((input) => ({
            input,
            person: structuredClone(
              matchLearnerSupplement(
                input,
                this.people
                  .state()
                  .snapshot!.people.filter((p) => !this.deleted(p.id)),
              ),
            ),
          }));
          this.message = "대조 후 일치한 기록만 저장할 수 있습니다.";
        } catch (e) {
          this.rows = [];
          this.message = e instanceof Error ? e.message : "표를 확인하세요.";
        }
        this.repaint();
      });
    root.querySelector("#pw-supplement-save")?.addEventListener("click", () => {
      void this.save();
    });
    root
      .querySelector("#pw-supplement-retry")
      ?.addEventListener("click", () => {
        void this.retry();
      });
  }
  private current(token: number) {
    return (
      token === this.generation &&
      this.allowed() &&
      this.people.state().phase === "ready" &&
      this.people.state().snapshot?.projectId === this.scope
    );
  }
  private async send(command: PeopleCommand, token: number) {
    if (!this.current(token)) return false;
    const intent = {
      command: structuredClone(command),
      requestId: crypto.randomUUID(),
    };
    this.pending = intent;
    const ok = await this.people.execute(intent.command, intent.requestId);
    if (!this.current(token)) return false;
    if (ok || this.people.state().mutationOutcome !== "uncertain")
      this.pending = null;
    return ok;
  }
  private async retry() {
    if (!this.pending || this.busy || !this.allowed()) return;
    const token = this.generation;
    this.busy = true;
    const intent = this.pending;
    try {
      const ok = await this.people.execute(intent.command, intent.requestId);
      if (!this.current(token)) return;
      if (ok || this.people.state().mutationOutcome !== "uncertain")
        this.pending = null;
      this.message = ok
        ? "같은 저장 요청을 확인했습니다."
        : this.people.state().message;
      if (ok) {
        this.rows = [];
        this.message =
          "같은 저장 요청을 확인했습니다. 남은 표를 다시 대조하세요.";
      }
    } finally {
      if (this.current(token)) {
        this.busy = false;
        this.repaint();
      }
    }
  }
  private async save() {
    if (
      !this.allowed() ||
      this.busy ||
      this.pending ||
      this.people.state().busy
    )
      return;
    const token = this.generation;
    this.busy = true;
    let count = 0;
    this.message = "보완 저장 중입니다.";
    this.repaint();
    try {
      const ids: Record<string, string> = {};
      for (const label of ["장애유형", "장애정도"]) {
        if (!this.current(token)) return;
        const fields = this.people
          .state()
          .snapshot!.fields.filter(
            (f) =>
              f.data.kind === "learner" &&
              f.data.active &&
              f.data.label.replace(/\s/g, "") === label,
          );
        if (fields.length > 1 || fields.some((f) => f.data.type !== "text"))
          throw Error("장애정보 항목의 중복·형식을 확인하세요.");
        if (fields.length) ids[label] = fields[0].id;
        else {
          const id = crypto.randomUUID();
          if (
            !(await this.send(
              {
                type: "saveField",
                id,
                expectedRevision: 0,
                data: {
                  kind: "learner",
                  label,
                  type: "text",
                  choices: [],
                  active: true,
                },
              },
              token,
            ))
          )
            return;
          ids[label] = id;
        }
      }
      for (const row of [...this.rows].filter((r) => r.person)) {
        if (!this.current(token)) return;
        const old = row.person!,
          person = this.people
            .state()
            .snapshot!.people.find((p) => p.id === old.id);
        if (
          !person ||
          this.deleted(person.id) ||
          person.revision !== old.revision ||
          person.baseRevision !== old.baseRevision
        )
          throw Error(
            "대조 후 변경된 명부가 있습니다. 남은 표를 다시 대조하세요.",
          );
        const data = structuredClone(person.data);
        data.gender = row.input.gender;
        data.extraValues[ids["장애유형"]] = row.input.disability;
        data.extraValues[ids["장애정도"]] = row.input.severity;
        validatePeopleValues(
          data,
          this.people.state().snapshot!.fields,
          "learner",
        );
        if (
          !(await this.send(
            {
              type: "savePerson",
              id: person.id,
              kind: "learner",
              expectedRevision: person.revision,
              expectedBaseRevision: person.baseRevision,
              data,
            },
            token,
          ))
        )
          return;
        count++;
        this.rows = this.rows.filter((r) => r.person?.id !== person.id);
      }
      this.text = "";
      this.message = `${count}명 보완 저장을 서버에서 확인했습니다.${this.rows.length ? " 미일치 기록은 확인이 필요합니다." : ""}`;
    } catch (e) {
      if (this.current(token))
        this.message =
          e instanceof Error ? e.message : "저장 결과를 확인하세요.";
    } finally {
      if (this.current(token)) {
        this.busy = false;
        if (this.pending)
          this.message = "저장 결과 미확인 · 같은 요청을 확인한 뒤 계속하세요.";
        else if (this.people.state().mutationOutcome !== "saved")
          this.message = this.people.state().message || this.message;
        this.repaint();
      }
    }
  }
}
