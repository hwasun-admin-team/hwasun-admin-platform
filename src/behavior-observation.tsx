import { EducationGoalLink } from "./education-support-plan";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  labels,
  places,
  types,
  typeOptions,
  selections,
  effects,
  observationDay,
  type ObservationFields,
} from "./behavior-observation-model";
import "./behavior-observation.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type ClassInfo = {
  id: string;
  learnerId: string;
  title: string;
  weekday: number;
  year: number;
  mode: string;
  dates?: string[];
  start: string;
  end: string;
  room: string;
  instructor: string;
};
type RecordView = {
  id: string;
  learnerId: string;
  name: string;
  staff: string;
  programId?: string;
  program?: string;
  journalId?: string;
  fromLesson?: boolean;
  number?: number;
  canEdit?: boolean;
  revision?: number;
  createdAt?: string;
  body: ObservationFields;
  history?: {
    at: string;
    staff: string;
    previous: { body: ObservationFields; revision: number };
  }[];
};
type Listing = {
  rows: RecordView[];
  learners: { id: string; name: string }[];
  classes: ClassInfo[];
  staffName: string;
  canPrint: boolean;
  teacher: boolean;
  canEdit: boolean;
};
type Context = {
  journals: { id: string; date: string; title: string }[];
  initial: { id: string; date: string; open: boolean }[];
};
type Props = {
  scope: Scope;
  active: () => boolean;
  learnerId?: string;
  lesson?: boolean;
  initialJournal?: string;
  openInitial?: (id: string) => void;
};
const value = (obj: ObservationFields, key: string) =>
  typeof obj[key] === "string" ? (obj[key] as string) : "";
const multi = (obj: ObservationFields, key: string) =>
  Array.isArray(obj[key]) ? (obj[key] as string[]) : [];
const lessonDate = (course: ClassInfo, date: string) =>
  course.mode === "specific_dates"
    ? course.dates?.includes(date)
    : Boolean(
        date &&
          Number(date.slice(0, 4)) === course.year &&
          new Date(date + "T12:00:00Z").getUTCDay() === course.weekday,
      );
const tag = (option: string) => option.split(" / ").at(-1);
function Body({ data }: { data: ObservationFields }) {
  return (
    <dl className="observation-values">
      {Object.entries(labels).map(([key, label]) => {
        const text =
          key === "types"
            ? multi(data, key).map(tag).join(" · ")
            : multi(data, key).join(" · ") || value(data, key);
        return text ? (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{text}</dd>
          </div>
        ) : null;
      })}
    </dl>
  );
}
function Editor({
  record,
  listing,
  context,
  onChange,
  save,
  close,
  openInitial,
}: {
  record: RecordView;
  listing: Listing;
  context?: Context;
  onChange: (next: RecordView) => void;
  save: (status: string) => void;
  close: () => void;
  openInitial?: Props["openInitial"];
}) {
  const [step, setStep] = useState(0);
  const data = record.body;
  const full = value(data, "mode") === "상세 관찰";
  const course = listing.classes.find(
    (c) => c.learnerId === record.learnerId && c.id === record.programId,
  );
  function change(key: string, val: string | string[]) {
    onChange({ ...record, body: { ...data, [key]: val } });
  }
  function input(key: string, kind = "text") {
    return (
      <label key={key}>
        {labels[key]}
        <input
          type={kind}
          min={kind === "number" ? 0 : undefined}
          maxLength={3500}
          value={value(data, key)}
          onChange={(e) => change(key, e.target.value)}
        />
      </label>
    );
  }
  function note(key: string) {
    return (
      <label key={key}>
        {labels[key]}
        <textarea
          rows={3}
          maxLength={3500}
          value={value(data, key)}
          onChange={(e) => change(key, e.target.value)}
          placeholder={
            key === "situation" || key === "behavior"
              ? "실제로 확인한 내용을 기록해 주세요."
              : undefined
          }
        />
      </label>
    );
  }
  function select(key: string, options: string[]) {
    return (
      <label key={key}>
        {labels[key]}
        <select
          value={value(data, key)}
          onChange={(e) => change(key, e.target.value)}
        >
          <option value="">선택</option>
          {options.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      </label>
    );
  }
  function check(key: string, title: string, options: string[], prefix = "") {
    const chosen = multi(data, key);
    return (
      <fieldset className="observation-options">
        <legend>{title}</legend>
        {options.map((option) => {
          const id = prefix + option;
          return (
            <label key={id}>
              <input
                type="checkbox"
                checked={chosen.includes(id)}
                onChange={(e) =>
                  change(
                    key,
                    e.target.checked
                      ? [...chosen, id]
                      : chosen.filter((x) => x !== id),
                  )
                }
              />
              {option}
            </label>
          );
        })}
      </fieldset>
    );
  }
  const behavior = (
    <>
      <h4>학습자가 실제로 어떤 말이나 행동을 했나요?</h4>
      {note("behavior")}
      {full && (
        <>
          <details>
            <summary>객관적 기록 예시</summary>
            <p>
              성격이 예민함, 고집을 부림, 관심을 끌려고 행동함, 말을 듣지 않음과
              같은 해석은 담당 직원 의견과도 구분해 주세요.
            </p>
            <ul>
              <li>활동 변경 안내 후 약 2분간 자리에 앉아 참여하지 않았음.</li>
              <li>옆 학습자에게 큰 목소리로 세 차례 이야기함.</li>
              <li>준비된 활동지를 밀어놓고 쉬고 싶다고 표현함.</li>
              <li>강사의 시범을 본 후 스스로 과제를 시작하여 완료함.</li>
            </ul>
          </details>
          <div className="observation-fields">
            {input("occurred", "time")}
            {input("duration", "number")}
            {input("count", "number")}
          </div>
          {note("impact")}
          {note("evidence")}
        </>
      )}
    </>
  );
  const support = (
    <>
      <h4>어떤 도움을 제공했나요?</h4>
      {check("support", "제공한 지원", selections.support)}
      {note("supportNote")}
      <p>
        안전사고 등 긴급 상황에서는 교육원의 승인된 대응 절차를 따라 주세요.
      </p>
      <h4>도움을 제공한 후 학습자에게 어떤 변화가 있었나요?</h4>
      {check("reaction", "관찰된 반응", selections.reaction)}
      {note("reactionNote")}
      {select("effect", effects)}
      <p>이번에 확인한 변화만 기록해 주세요.</p>
    </>
  );
  return (
    <section className="counsel-panel observation-editor">
      <header className="journal-heading">
        <h3>{record.number ? "행동관찰일지 수정" : "행동관찰일지 작성"}</h3>
        <span>{value(data, "status")}</span>
      </header>
      <div className="wait-tools">
        {["간편 관찰", "상세 관찰"].map((mode) => (
          <button
            key={mode}
            aria-pressed={value(data, "mode") === mode}
            disabled={mode === "간편 관찰" && Boolean(record.revision && full)}
            onClick={() => {
              change("mode", mode);
              setStep(0);
            }}
          >
            {mode}
          </button>
        ))}
      </div>
      <div className="observation-fields">
        <label>
          학습자
          <select
            value={record.learnerId}
            disabled={Boolean(record.revision || listing.learners.length === 1)}
            onChange={(e) => {
              const learnerId = e.target.value;
              onChange({
                ...record,
                learnerId,
                name:
                  listing.learners.find((l) => l.id === learnerId)?.name ?? "",
                programId: "",
                journalId: "",
                body: {
                  mode: value(data, "mode"),
                  date: value(data, "date"),
                  status: "임시저장",
                },
              });
              setStep(0);
            }}
          >
            <option value="">학습자 선택</option>
            {listing.learners.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {input("date", "date")}
        <label>
          교육프로그램
          <select
            value={record.programId ?? ""}
            onChange={(e) => onChange({ ...record, programId: e.target.value })}
          >
            <option value="">과목 선택</option>
            {listing.classes
              .filter((c) => c.learnerId === record.learnerId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            {record.programId && !course && (
              <option value={record.programId}>
                {record.program || "이전 수강 과목"}
              </option>
            )}
          </select>
        </label>
        <p>
          관찰 담당자
          <br />
          <strong>{record.staff}</strong>
        </p>
        {course && (
          <p>
            담당 강사 · {course.instructor || "미등록"}
            <br />
            수업 장소 · {course.room || "미등록"}
            <br />
            시간표 · {course.start}–{course.end}
          </p>
        )}
        {full && (
          <>
            {input("start", "time")}
            {input("end", "time")}
            {select("place", places)}
            {input("activity")}
            {note("people")}
          </>
        )}
      </div>
      {record.fromLesson &&
        course &&
        !lessonDate(course, value(data, "date")) && (
          <p role="status">등록된 수업일을 선택해 주세요.</p>
        )}
      <details open={full}>
        <summary>관찰 유형</summary>
        {Object.entries(types).map(([group, options]) => (
          <div key={group}>{check("types", group, options, group + " / ")}</div>
        ))}
      </details>
      {!full && (
        <>
          {note("situation")}
          {behavior}
          {support}
          {select("needs", ["예", "아니요", "미확인"])}
        </>
      )}
      {full && (
        <>
          <nav className="observation-steps" aria-label="ABC 관찰 단계">
            {[
              "A. 선행상황",
              "B. 행동",
              "C. 이후 상황",
              "지원 및 반응",
              listing.teacher ? "추가 확인" : "종합기록 및 계획",
            ].map((label, index) => (
              <button
                key={label}
                aria-current={step === index ? "step" : undefined}
                onClick={() => setStep(index)}
              >
                {label}
              </button>
            ))}
          </nav>
          {step === 0 && (
            <>
              <h4>행동이 나타나기 전에 어떤 일이 있었나요?</h4>
              <p>행동 직전에 실제로 있었던 상황을 기록해 주세요.</p>
              {check("before", "행동 직전 상황", selections.before)}
              {note("situation")}
            </>
          )}
          {step === 1 && behavior}
          {step === 2 && (
            <>
              <h4>행동이 나타난 후 어떤 일이 있었나요?</h4>
              {check("after", "행동 직후 상황", selections.after)}
              {note("afterNote")}
              <p>직원이 제공한 지원은 다음 단계에 따로 기록합니다.</p>
            </>
          )}
          {step === 3 && support}
          {step === 4 && (
            <>
              <h4>확인한 사실과 추후 지원</h4>
              {["facts", "voice", "environment", "further"].map(note)}
              {select("needs", ["예", "아니요", "미확인"])}
              {!listing.teacher && (
                <>
                  {note("opinion")}
                  {check("plan", "추후 조치", selections.plan)}
                  <div className="observation-fields">
                    {input("followStaff")}
                    {input("due", "date")}
                    {select("completion", [
                      "예정",
                      "진행 중",
                      "완료",
                      "해당 없음",
                    ])}
                  </div>
                </>
              )}
            </>
          )}
          <div className="wait-tools">
            <button disabled={step === 0} onClick={() => setStep(step - 1)}>
              이전
            </button>
            <button disabled={step === 4} onClick={() => setStep(step + 1)}>
              다음
            </button>
          </div>
        </>
      )}
      {context && !listing.teacher && (
        <details>
          <summary>초기상담 및 상담일지 참고</summary>
          {context.initial.map((item) => (
            <p key={item.id}>
              초기상담 · {item.date || "날짜 미기록"}{" "}
              {item.open && openInitial && (
                <button onClick={() => openInitial(item.id)}>
                  초기상담 열기
                </button>
              )}
            </p>
          ))}
          <label>
            연결할 상담일지
            <select
              value={record.journalId ?? ""}
              onChange={(e) =>
                onChange({ ...record, journalId: e.target.value })
              }
            >
              <option value="">연결하지 않음</option>
              {context.journals.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.date} · {j.title || "상담일지"}
                </option>
              ))}
            </select>
          </label>
        </details>
      )}
      <div className="wait-tools">
        <button onClick={close}>목록</button>
        <button onClick={() => save("임시저장")}>임시저장</button>
        <button className="primary" onClick={() => save("작성 완료")}>
          관찰일지 저장
        </button>
      </div>
      <details>
        <summary>A4 양식 미리보기</summary>
        <div className="observation-preview">
          <h4>화순장애인평생교육원 {value(data, "mode")}일지</h4>
          <p>
            {record.name} · {course?.title} · {record.staff}
          </p>
          <Body data={data} />
        </div>
      </details>
    </section>
  );
}

export function BehaviorObservation({
  scope,
  active,
  learnerId,
  lesson,
  initialJournal,
  openInitial,
}: Props) {
  const [listing, setListing] = useState<Listing>();
  const [lessonChoice, setLessonChoice] = useState({
    date: observationDay(),
    program: "",
    learner: "",
  });
  const [record, setRecord] = useState<RecordView>();
  const [editing, edit] = useState(false);
  const [context, setContext] = useState<Context>();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [message, tell] = useState("");
  const [busy, setBusy] = useState(false);
  const [print, setPrint] = useState<RecordView[]>();
  const lock = useRef(false);
  async function rpc<T>(
    action: string,
    id?: string,
    data: Record<string, unknown> = {},
  ) {
    const response = await scope.client.rpc(
      "portal_behavior_observation_manage",
      {
        p_project: scope.projectId,
        p_action: action,
        p_id: id ?? null,
        p_data: data,
      },
    );
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    if (response.error)
      throw Error(
        response.error.code === "42501"
          ? "담당 학습자와 과목 권한을 확인해 주세요."
          : response.error.code === "P0001"
            ? response.error.message
            : "행동관찰 기록을 처리하지 못했습니다.",
      );
    return response.data as T;
  }
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    tell("");
    try {
      await action();
    } catch (error) {
      if (active()) tell((error as Error).message);
    } finally {
      lock.current = false;
      if (active()) setBusy(false);
    }
  }
  const refresh = async () =>
    setListing(await rpc<Listing>("list", undefined, { learnerId }));
  useEffect(() => {
    void run(refresh);
  }, []);
  const selectedLearner = record?.learnerId;
  useEffect(() => {
    setContext(undefined);
    if (!selectedLearner || listing?.teacher) return;
    let current = true;
    void rpc<Context>("context", undefined, {
      learnerId: selectedLearner,
    }).then(
      (c) => {
        if (current) setContext(c);
      },
      (error) => {
        if (current && active()) tell(error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [selectedLearner, listing?.teacher]);
  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(undefined);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [print]);
  const rows = (listing?.rows ?? []).filter((row) => {
    const data = row.body;
    return (
      row.name.includes(filters.name?.trim() ?? "") &&
      row.staff.includes(filters.staff?.trim() ?? "") &&
      (!filters.from || value(data, "date") >= filters.from) &&
      (!filters.to || value(data, "date") <= filters.to) &&
      (!filters.program || row.programId === filters.program) &&
      (!filters.type || multi(data, "types").includes(filters.type)) &&
      (!filters.support || multi(data, "support").includes(filters.support)) &&
      (!filters.reaction ||
        multi(data, "reaction").includes(filters.reaction)) &&
      (!filters.before || multi(data, "before").includes(filters.before)) &&
      (!filters.group ||
        multi(data, "types").some(
          (t) =>
            t.startsWith(filters.group + " / ") || tag(t) === filters.group,
        ))
    );
  });
  const programs = new Map<string, string>();
  for (const item of listing?.classes ?? []) programs.set(item.id, item.title);
  for (const item of listing?.rows ?? [])
    if (item.programId)
      programs.set(item.programId, item.program ?? "이전 과목");
  const lessonClasses = (listing?.classes ?? []).filter((course) =>
    lessonDate(course, lessonChoice.date),
  );
  const lessonLearners = (listing?.learners ?? []).filter((person) =>
    lessonClasses.some(
      (course) =>
        course.id === lessonChoice.program && course.learnerId === person.id,
    ),
  );
  function begin() {
    if (!listing) return;
    const learner =
      listing.learners.find(
        (p) => p.id === (lesson ? lessonChoice.learner : learnerId),
      ) ?? (listing.learners.length === 1 ? listing.learners[0] : undefined);
    setRecord({
      id: crypto.randomUUID(),
      learnerId: learner?.id ?? "",
      name: learner?.name ?? "",
      staff: listing.staffName,
      journalId: initialJournal,
      programId: lesson ? lessonChoice.program : undefined,
      fromLesson: Boolean(lesson || listing.teacher),
      body: {
        mode: "간편 관찰",
        date: lesson ? lessonChoice.date : observationDay(),
        status: "임시저장",
      },
    });
    edit(true);
  }
  function save(status: string) {
    if (!record) return;
    void run(async () => {
      const { room: _room, instructor: _instructor, ...body } = record.body;
      await rpc("save", record.id, {
        learnerId: record.learnerId,
        programId: record.programId,
        journalId: record.journalId,
        fromLesson: record.fromLesson,
        revision: record.revision ?? 0,
        body: { ...body, status },
      });
      setRecord(await rpc<RecordView>("open", record.id));
      edit(false);
      await refresh();
      tell("관찰일지를 저장했습니다.");
    });
  }
  function filter(key: string, label: string, kind = "text") {
    return (
      <label>
        {label}
        <input
          type={kind}
          value={filters[key] ?? ""}
          onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
        />
      </label>
    );
  }
  function pick(key: string, label: string, options: [string, string][]) {
    return (
      <label>
        {label}
        <select
          value={filters[key] ?? ""}
          onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
        >
          <option value="">전체</option>
          {options.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const pairs = (values: string[]): [string, string][] =>
    values.map((x) => [x, x]);
  return (
    <section className="wait-management observation">
      <div className="journal-heading">
        <h3>
          {lesson
            ? "교육일지에서 행동관찰 기록"
            : learnerId
              ? "학습자 행동관찰 이력"
              : "행동관찰 목록"}
        </h3>
        {listing?.canEdit &&
          listing.learners.length > 0 &&
          !editing &&
          !lesson && (
            <button className="primary" onClick={begin} disabled={busy}>
              신규 관찰일지 작성
            </button>
          )}
      </div>
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">처리 중…</p>}
      {lesson && listing?.canEdit && !record && (
        <section
          className="counsel-panel observation-fields"
          aria-label="관찰할 수업 선택"
        >
          <label>
            수업일
            <input
              type="date"
              value={lessonChoice.date}
              onChange={(e) =>
                setLessonChoice({
                  date: e.target.value,
                  program: "",
                  learner: "",
                })
              }
            />
          </label>
          <label>
            수업 프로그램
            <select
              value={lessonChoice.program}
              onChange={(e) =>
                setLessonChoice({
                  ...lessonChoice,
                  program: e.target.value,
                  learner: "",
                })
              }
            >
              <option value="">선택</option>
              {[...new Map(lessonClasses.map((c) => [c.id, c.title]))].map(
                ([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            수업 학습자
            <select
              value={lessonChoice.learner}
              onChange={(e) =>
                setLessonChoice({ ...lessonChoice, learner: e.target.value })
              }
            >
              <option value="">선택</option>
              {lessonLearners.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary"
            disabled={!lessonChoice.learner || busy}
            onClick={begin}
          >
            선택한 수업의 관찰일지 작성
          </button>
          {!lessonClasses.length && (
            <p>선택한 날짜에 조회할 수 있는 수업이 없습니다.</p>
          )}
        </section>
      )}
      {listing && !record && (
        <>
          {learnerId && listing.rows.length > 0 && (
            <div className="counsel-panel observation-summary">
              <p>최근 관찰일 · {value(listing.rows[0].body, "date")}</p>
              <p>
                긍정적인 변화 ·{" "}
                {[
                  ...new Set(
                    listing.rows.flatMap((r) =>
                      multi(r.body, "types")
                        .filter((t) => t.startsWith("긍정"))
                        .map(tag),
                    ),
                  ),
                ].join(" · ") || "기록 없음"}
              </p>
              <p>
                교육 지원 필요사항 ·{" "}
                {[
                  ...new Set(
                    listing.rows.flatMap((r) =>
                      multi(r.body, "types")
                        .filter((t) => t.startsWith("교육 참여"))
                        .map(tag),
                    ),
                  ),
                ].join(" · ") || "기록 없음"}
              </p>
              <p>
                도움이 된 것으로 관찰된 방법 ·{" "}
                {[
                  ...new Set(
                    listing.rows
                      .filter(
                        (r) =>
                          value(r.body, "effect") === "도움이 된 것으로 관찰됨",
                      )
                      .flatMap((r) => multi(r.body, "support")),
                  ),
                ].join(" · ") || "기록 없음"}
              </p>
              <p>
                추가 관찰 예정 ·{" "}
                {listing.rows
                  .filter(
                    (r) =>
                      value(r.body, "needs") === "예" &&
                      value(r.body, "completion") !== "완료",
                  )
                  .map((r) => value(r.body, "due") || "예정일 미정")
                  .join(" · ") || "기록 없음"}
              </p>
            </div>
          )}
          <section
            className="counsel-panel observation-fields"
            aria-label="관찰 검색 및 필터"
          >
            {filter("name", "성명")}
            {filter("from", "관찰 시작일", "date")}
            {filter("to", "관찰 종료일", "date")}
            {filter("staff", "담당자")}
            {pick("program", "교육프로그램", [...programs])}
            {pick(
              "type",
              "관찰 유형",
              typeOptions.map((t) => [t, t]),
            )}
            {pick(
              "group",
              "누적 관찰 분류",
              pairs([
                ...Object.keys(types),
                "정서적 불편감",
                "대인관계 갈등",
                "일상생활 및 개인위생 지원 필요",
                "반복적인 행동",
              ]),
            )}
            {pick("before", "반복 확인할 상황", pairs(selections.before))}
            {pick("support", "사용한 지원방법", pairs(selections.support))}
            {pick("reaction", "지원 이후 반응", pairs(selections.reaction))}
            <p>검색 결과 {rows.length}건의 관찰기록</p>
            <button onClick={() => setFilters({})}>검색 초기화</button>
          </section>
          <div className="observation-table">
            <table>
              <thead>
                <tr>
                  {[
                    "관찰일",
                    "학습자 성명",
                    "관찰 담당자",
                    "교육프로그램",
                    "관찰 유형",
                    "관찰 요약",
                    "지원 결과",
                    "추가 관찰",
                    "상세보기",
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{value(row.body, "date")}</td>
                    <td>{row.name}</td>
                    <td>{row.staff}</td>
                    <td>{row.program || "—"}</td>
                    <td>
                      {multi(row.body, "types").map(tag).join(" · ") || "—"}
                    </td>
                    <td>
                      {[
                        ...multi(row.body, "before").slice(0, 1),
                        ...multi(row.body, "reaction").slice(0, 1),
                      ].join(" · ") || value(row.body, "mode")}{" "}
                      · {value(row.body, "status")}
                    </td>
                    <td>{value(row.body, "effect") || "—"}</td>
                    <td>{value(row.body, "needs") || "—"}</td>
                    <td>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            setRecord(await rpc<RecordView>("open", row.id));
                            edit(false);
                          })
                        }
                      >
                        상세보기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <p>조건에 맞는 관찰기록이 없습니다.</p>}
          </div>
          {listing.canPrint && listing.learners.length > 0 && (
            <form
              className="counsel-panel observation-fields"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                void run(async () => {
                  const records = await rpc<RecordView[]>("period", undefined, {
                    learnerId: data.get("learner"),
                    from: data.get("from"),
                    to: data.get("to"),
                  });
                  if (records.length) setPrint(records);
                  else tell("해당 기간에 출력할 기록이 없습니다.");
                });
              }}
            >
              <label>
                출력 학습자
                <select name="learner" required>
                  {listing.learners.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                출력 시작일
                <input name="from" type="date" required />
              </label>
              <label>
                출력 종료일
                <input name="to" type="date" required />
              </label>
              <button disabled={busy}>기간별 A4 출력</button>
            </form>
          )}
        </>
      )}
      {record &&
        listing &&
        (editing ? (
          <fieldset className="observation-edit-wrap" disabled={busy}>
            <Editor
              record={record}
              listing={listing}
              context={context}
              onChange={setRecord}
              save={save}
              close={() => setRecord(undefined)}
              openInitial={openInitial}
            />
          </fieldset>
        ) : (
          <section className="counsel-panel">
            <h4>
              {record.name} · 관찰번호 {record.number}
            </h4>
            <p>
              {record.staff} · {record.program || "과목 미기록"}
            </p>
            <Body data={record.body} />
            {!listing.teacher && (
              <EducationGoalLink
                key={record.id}
                scope={scope}
                active={active}
                learnerId={record.learnerId}
                kind="observation"
                sourceId={record.id}
              />
            )}
            {context?.journals.find((j) => j.id === record.journalId) && (
              <p>
                연결된 상담일지 ·{" "}
                {context.journals.find((j) => j.id === record.journalId)?.date}
              </p>
            )}
            {!!record.history?.length && (
              <details>
                <summary>수정 이력</summary>
                {record.history.map((h) => (
                  <details key={h.previous.revision}>
                    <summary>
                      {h.at.slice(0, 10)} · {h.staff} · 버전{" "}
                      {h.previous.revision}
                    </summary>
                    <Body data={h.previous.body} />
                  </details>
                ))}
              </details>
            )}
            <div className="wait-tools">
              <button onClick={() => setRecord(undefined)}>목록</button>
              {record.canEdit && (
                <button onClick={() => edit(true)}>수정</button>
              )}
              {listing.canPrint && (
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(async () =>
                      setPrint([await rpc<RecordView>("print", record.id)]),
                    )
                  }
                >
                  개별 A4 출력
                </button>
              )}
            </div>
          </section>
        ))}
      {print &&
        createPortal(
          <section className="observation-print">
            {print.map((row) => (
              <article key={row.id}>
                <h1>화순장애인평생교육원 {value(row.body, "mode")}일지</h1>
                <p>
                  관찰번호 {row.number} · {row.name} ·{" "}
                  {row.program || "과목 미기록"}
                </p>
                <p>
                  작성 담당자 {row.staff} · 작성일 {row.createdAt?.slice(0, 10)}
                </p>
                <Body data={row.body} />
              </article>
            ))}
          </section>,
          document.body,
        )}
    </section>
  );
}

export function mountBehaviorObservation(
  host: HTMLElement,
  getScope: () => Scope | null,
  options: Pick<Props, "lesson" | "openInitial"> = {},
) {
  const scope = getScope();
  if (!scope) {
    host.textContent = "담당 직원 또는 강사 계정으로 접속해 주세요.";
    return;
  }
  const root = createRoot(host);
  let disposed = false;
  const active = () =>
    !disposed &&
    host.isConnected &&
    scope.userId === getScope()?.userId &&
    scope.projectId === getScope()?.projectId;
  root.render(
    <BehaviorObservation scope={scope} active={active} {...options} />,
  );
  const observer = new MutationObserver(() => {
    if (!active()) dispose();
  });
  observer.observe(document.body, { subtree: true, childList: true });
  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    root.unmount();
  }
  return dispose;
}
