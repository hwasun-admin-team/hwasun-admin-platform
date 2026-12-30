import { AssessmentReferences } from "./assessment-materials";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  goalResults,
  evaluationTypes,
  changes,
  satisfaction,
  difficulties,
  intentions,
  plans,
  followReasons,
  followMethods,
  followStates,
  lifecycleKinds,
  evidenceTypes,
  fields,
  today,
  type EvaluationGoal,
} from "./education-review-model";
import "./education-review.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Access = { scope: Scope; active: () => boolean };
type Kind = "evaluation" | "teaching" | "follow" | "lifecycle";
type Source = {
  id: string;
  label: string;
  date: string;
  goal?: string;
  details?: string[];
  mark?: string;
};
type GoalNote = {
  change?: string;
  provided?: string;
  result?: string;
  evidence?: string;
  direction?: string;
};
type Body = Record<string, unknown>;
type Plan = {
  id: string;
  learnerId: string;
  semester: string;
  revision: number;
  goals: EvaluationGoal[];
  situation: string;
  from: string;
  to: string;
};
type Person = { id: string; name: string; number?: string };
type Row = {
  id: string;
  learnerId: string;
  kind: Kind;
  finalized: boolean;
  date: string;
  year?: string;
  semester?: string;
  planId?: string;
  type?: string;
  next?: string;
  state?: string;
  needsFollow?: string;
};
type Review = {
  id: string;
  learnerId: string;
  kind: Kind;
  revision: number;
  finalized: boolean;
  name: string;
  number?: string;
  staff: string;
  planId?: string;
  programId?: string;
  program?: string;
  body: Body;
  snapshot?: Pick<Plan, "goals" | "situation" | "revision" | "semester">;
  linkedRecord?: { date: string; label: string };
  history?: {
    at: string;
    event: string;
    previous?: { revision: number; body: Body };
  }[];
};
type Listing = {
  teacher: boolean;
  canEdit: boolean;
  canFollow: boolean;
  canPrint: boolean;
  staffName: string;
  learners: Person[];
  programs: { id: string; learnerId: string; name: string }[];
  plans: Plan[];
  rows: Row[];
};
type Context = {
  initial?: Record<string, string>;
  statuses: Record<string, string>;
  teaching: Source[];
  progress: { date: string; outcome: string; direction?: string }[];
  journals: Source[];
  linked: Source[];
  documents: Source[];
  attendance: Source[];
};
type Previous = {
  date: string;
  semester: string;
  year: string;
  direction?: string;
  plans?: string[];
  goals?: { title: string; result: string }[];
};
type Tab = Kind | "semester";
const tabs: [Tab, string][] = [
  ["evaluation", "개인별 교육지원 평가"],
  ["semester", "학기별 평가 현황"],
  ["follow", "사후관리"],
  ["lifecycle", "교육 종결 및 재등록 관리"],
];
const titles: Record<Kind, string> = {
  evaluation: "개인별 교육지원 평가서",
  teaching: "담당 과목 교육 평가서",
  follow: "사후관리 기록지",
  lifecycle: "교육 종결·재등록 기록지",
};
const goalLabels: Record<keyof GoalNote, string> = {
  change: "현재 확인된 변화",
  provided: "제공된 지원내용",
  result: "평가 결과",
  evidence: "평가 근거",
  direction: "향후 지원 방향",
};
const answer = (b: Body, key: string) =>
  typeof b[key] === "string" ? (b[key] as string) : "";
const selected = (b: Body, key: string) =>
  Array.isArray(b[key]) ? (b[key] as string[]) : [];
const notes = (b: Body) => (b.goals ?? {}) as Record<string, GoalNote>;
const yesNo = ["예", "아니요", "미확인"];
async function call<T>(
  { scope, active }: Access,
  action: string,
  id?: string,
  data: Record<string, unknown> = {},
) {
  const res = await scope.client.rpc("portal_education_review_manage", {
    p_project: scope.projectId,
    p_action: action,
    p_id: id ?? null,
    p_data: data,
  });
  if (!active()) throw Error("접근 범위가 변경됐습니다.");
  if (res.error)
    throw Error(
      res.error.code === "42501"
        ? "담당 학습자와 평가·사후관리 권한을 확인해 주세요."
        : res.error.code === "P0001"
          ? res.error.message
          : "평가 및 사후관리 요청을 처리하지 못했습니다.",
    );
  return res.data as T;
}
export function PreviousEducationReview({
  scope,
  active,
  learnerId,
}: Access & { learnerId: string }) {
  const [items, setItems] = useState<Previous[]>();
  const [error, setError] = useState("");
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open || items) return;
        void call<Previous[]>({ scope, active }, "previous", undefined, {
          learnerId,
        })
          .then(setItems)
          .catch((e) => setError(e.message));
      }}
    >
      <summary>이전 평가의 다음 학기 지원 방향</summary>
      {error && <p role="status">{error}</p>}
      {items?.map((r, i) => (
        <p key={i}>
          {r.date} · {r.year} {r.semester} · {r.direction || "지원 방향 미기록"}{" "}
          {r.plans?.join(" · ")}
          {r.goals?.map((g, index) => (
            <span key={index}>
              {" "}
              · {g.title} ({g.result})
            </span>
          ))}
        </p>
      ))}
      {items?.length === 0 && <p>확정된 이전 평가가 없습니다.</p>}
    </details>
  );
}
function Printable({
  record,
  sections,
  title,
}: {
  record: Review;
  sections: string[];
  title?: string;
}) {
  const b = record.body;
  return (
    <article className="er-paper">
      <h1>화순장애인평생교육원 {title || titles[record.kind]}</h1>
      <p>
        {record.name} {record.number && <>· 등록번호 {record.number}</>} ·{" "}
        {answer(b, "date")} · 담당자 {record.staff} ·{" "}
        {record.finalized ? "확정" : "작성 중"}
      </p>
      {answer(b, "year") && (
        <p>
          {answer(b, "year")}년 {answer(b, "semester")} · {answer(b, "type")} ·{" "}
          {answer(b, "from")} ~ {answer(b, "to")}
        </p>
      )}
      {record.program && <p>교육프로그램 · {record.program}</p>}
      {record.linkedRecord && (
        <p>
          {record.kind === "follow" ? "관련 상담일지" : "마지막 교육지원 평가"}{" "}
          · {record.linkedRecord.date} · {record.linkedRecord.label}
        </p>
      )}
      {sections.includes("goals") && record.snapshot && (
        <>
          <h3>교육지원 목표 평가</h3>
          <p>계획 수립 당시 · {record.snapshot.situation}</p>
          {record.snapshot.goals.map((g) => (
            <section key={g.id} className="er-goal">
              <h4>{g.title}</h4>
              <p>계획한 지원방법 · {g.support}</p>
              {Object.entries(notes(b)[g.id] ?? {}).map(
                ([key, value]) =>
                  value && (
                    <p key={key}>
                      {goalLabels[key as keyof GoalNote]} · {value}
                    </p>
                  ),
              )}
            </section>
          ))}
        </>
      )}
      {sections.includes("summary") && (
        <dl>
          {(record.kind === "evaluation"
            ? [
                "changes",
                "positive",
                "overall",
                "barriers",
                "effective",
                "direction",
                "plans",
                "needsFollow",
              ]
            : record.kind === "teaching"
              ? [
                  "courseReview",
                  "staffSupport",
                  "evaluationNote",
                  "teachingDirection",
                ]
              : record.kind === "follow"
                ? [
                    "reasons",
                    "reason",
                    "support",
                    "progress",
                    "next",
                    "followState",
                    "closed",
                    "methods",
                  ]
                : [
                    "type",
                    "reason",
                    "voice",
                    "future",
                    "referral",
                    "needsFollow",
                    "applyStatus",
                  ]
          ).map((key) => {
            const value = answer(b, key) || selected(b, key).join(" · ");
            return value ? (
              <div key={key}>
                <dt>{fields[key]}</dt>
                <dd>{value}</dd>
              </div>
            ) : null;
          })}
        </dl>
      )}
      {sections.includes("voice") && record.kind === "evaluation" && (
        <dl>
          {[
            "respondent",
            "enjoyment",
            "favorite",
            "difficulty",
            "selfChange",
            "intention",
            "additional",
          ].map((k) => {
            const text = answer(b, k) || selected(b, k).join(" · ");
            return text ? (
              <div key={k}>
                <dt>{fields[k]}</dt>
                <dd>{text}</dd>
              </div>
            ) : null;
          })}
        </dl>
      )}
    </article>
  );
}

function Editor({
  row,
  listing,
  context,
  onChange,
  onSave,
  close,
  busy,
}: {
  row: Review;
  listing: Listing;
  context?: Context;
  onChange: (r: Review) => void;
  onSave: (final: boolean) => void;
  close: () => void;
  busy: boolean;
}) {
  const b = row.body;
  const courses = listing.programs.filter((p) => p.learnerId === row.learnerId);
  const set = (key: string, val: unknown) => {
    const body = { ...b, [key]: val };
    if (key === "from" || key === "to")
      body.evidenceIds = selected(b, "evidenceIds").filter(
        (id) => !id.startsWith("attendance:"),
      );
    onChange({ ...row, body });
  };
  const updateGoal = (id: string, key: keyof GoalNote, val: string) =>
    set("goals", { ...notes(b), [id]: { ...notes(b)[id], [key]: val } });
  const input = (key: string, type = "text", label = fields[key]) => (
    <label key={key}>
      {label}
      <input
        type={type}
        maxLength={100}
        value={answer(b, key)}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const note = (key: string, label = fields[key]) => (
    <label key={key}>
      {label}
      <textarea
        rows={2}
        maxLength={2000}
        value={answer(b, key)}
        onChange={(e) => set(key, e.target.value)}
      />
    </label>
  );
  const select = (
    key: string,
    options: readonly string[],
    label = fields[key],
  ) => (
    <label key={key}>
      {label}
      <select value={answer(b, key)} onChange={(e) => set(key, e.target.value)}>
        <option value="">선택</option>
        {options.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </label>
  );
  function check(key: string, options: readonly string[], label = fields[key]) {
    const values = selected(b, key);
    return (
      <fieldset className="er-options">
        <legend>{label}</legend>
        {options.map((x) => (
          <label key={x}>
            <input
              type="checkbox"
              checked={values.includes(x)}
              onChange={(e) =>
                set(
                  key,
                  e.target.checked
                    ? [...values, x]
                    : values.filter((y) => y !== x),
                )
              }
            />
            {x}
          </label>
        ))}
      </fieldset>
    );
  }
  const bodyChoices = selected(b, "evidenceIds");
  const evidence = [
    ...(context?.linked ?? []),
    ...(context?.teaching ?? []).map((s) => ({
      ...s,
      label: "담당 강사 평가 · " + s.label,
    })),
    ...(context?.attendance ?? []).map((x) => ({
      ...x,
      label: x.label + " · 출석",
    })),
    ...(context?.documents ?? []).map((x) => ({
      ...x,
      label: "교육일지·결과물 · " + x.label,
    })),
  ];
  const distinctEvidence = [
    ...new Map(evidence.map((e) => [e.id, e])).values(),
  ];
  return (
    <section className="counsel-panel er-editor">
      <header>
        <h3>{titles[row.kind]} 작성</h3>
        <p>
          {row.name} · {row.number || "등록번호 미기록"} · 담당자 {row.staff}
        </p>
      </header>
      <fieldset disabled={busy}>
        <div className="er-grid">
          {input(
            "date",
            "date",
            row.kind === "follow"
              ? "사후관리 시작일"
              : row.kind === "lifecycle"
                ? "종료·중단·재등록일"
                : "평가일",
          )}
          {(row.kind === "evaluation" || row.kind === "teaching") && (
            <>
              {input("year", "number")}
              {input("semester")}
              {input("from", "date")}
              {input("to", "date")}
              {select("type", evaluationTypes)}
            </>
          )}
          {row.kind === "teaching" && (
            <label>
              담당 과목
              <select
                value={row.programId ?? ""}
                disabled={Boolean(row.revision)}
                onChange={(e) =>
                  onChange({ ...row, programId: e.target.value })
                }
              >
                <option value="">선택</option>
                {courses.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {row.kind === "evaluation" && (
          <>
            <p>
              현재 수강과목 ·{" "}
              {courses.map((c) => c.name).join(" · ") ||
                "조회할 수 있는 배정 없음"}
            </p>
            <p className="er-callout">
              계획 수립 당시의 상황 · {row.snapshot?.situation}
            </p>
            {row.snapshot?.goals.map((g) => {
              const entry = notes(b)[g.id] ?? {};
              return (
                <fieldset key={g.id} className="er-goal">
                  <legend>{g.area}</legend>
                  <h4>{g.title}</h4>
                  <p>지원방법 · {g.support}</p>
                  <div className="er-grid">
                    {(
                      ["change", "provided", "evidence", "direction"] as const
                    ).map((key) => (
                      <label key={key}>
                        {goalLabels[key]}
                        <textarea
                          rows={2}
                          maxLength={2000}
                          value={entry[key] ?? ""}
                          onChange={(e) =>
                            updateGoal(g.id, key, e.target.value)
                          }
                        />
                      </label>
                    ))}
                  </div>
                  <div
                    className="er-options"
                    role="group"
                    aria-label={g.title + " 평가 결과"}
                  >
                    {goalResults.map((status) => (
                      <button
                        key={status}
                        aria-pressed={entry.result === status}
                        onClick={() => updateGoal(g.id, "result", status)}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                </fieldset>
              );
            })}
            <details open>
              <summary>연계 기록 및 평가 근거</summary>
              {context?.linked.map((s, i) => (
                <p key={s.id + i}>
                  {s.date} · {s.label} · {s.goal}
                  {s.details?.length ? <> · {s.details.join(" · ")}</> : null}
                </p>
              ))}
              {context?.teaching?.map((s) => (
                <p key={s.id}>
                  {s.date} · 담당 강사 평가 · {s.label} ·{" "}
                  {s.details?.filter(Boolean).join(" · ")}
                </p>
              ))}
              {context?.progress.map((p, i) => (
                <p key={i}>
                  {p.date} · 중간점검 · {p.outcome}
                  {p.direction && <> · {p.direction}</>}
                </p>
              ))}
              {context?.initial && (
                <p>
                  초기상담 ·{" "}
                  {[
                    context.initial.date,
                    context.initial.strengths,
                    context.initial.goal,
                    context.initial.support,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {context && (
                <p>
                  확정 출석기록 · 출석{" "}
                  {
                    context.attendance.filter((a) => a.mark === "present")
                      .length
                  }
                  회 · 결석{" "}
                  {context.attendance.filter((a) => a.mark === "absent").length}
                  회
                </p>
              )}
              <div className="er-options">
                {distinctEvidence.map((s) => (
                  <label key={s.id}>
                    <input
                      type="checkbox"
                      checked={bodyChoices.includes(s.id)}
                      onChange={(e) =>
                        set(
                          "evidenceIds",
                          e.target.checked
                            ? [...bodyChoices, s.id]
                            : bodyChoices.filter((x) => x !== s.id),
                        )
                      }
                    />
                    {s.date} · {s.label}
                  </label>
                ))}
              </div>
              {check("evidenceTypes", evidenceTypes, "추가 근거 유형")}
              {note("evidenceNote", "추가 근거 메모")}
            </details>
            <details>
              <summary>긍정적인 변화</summary>
              {check("changes", changes)}
              {note("positive")}
            </details>
            <details>
              <summary>학습자 본인의 의견 및 만족도</summary>
              {select("respondent", [
                "학습자 본인",
                "가족 대리 응답",
                "지원인 대리 응답",
                "응답하지 않음",
              ])}
              {select("enjoyment", satisfaction)}
              <label>
                가장 즐거웠던 활동
                <textarea
                  rows={2}
                  value={answer(b, "favorite")}
                  onChange={(e) => set("favorite", e.target.value)}
                />
              </label>
              <div className="wait-tools">
                {courses.map((c) => (
                  <button key={c.id} onClick={() => set("favorite", c.name)}>
                    {c.name}
                  </button>
                ))}
              </div>
              {check("difficulty", difficulties)}
              {note("selfChange")}
              {select("intention", intentions)}
              {note("additional")}
            </details>
            <h4>담당자 종합평가</h4>
            <div className="er-grid">
              {["overall", "barriers", "effective", "direction"].map((k) =>
                note(k),
              )}
            </div>
            <details>
              <summary>향후 지원계획</summary>
              {check("plans", plans)}
              {select("needsFollow", yesNo)}
            </details>
          </>
        )}
        {row.kind === "teaching" && (
          <div className="er-grid">
            {[
              "courseReview",
              "staffSupport",
              "evaluationNote",
              "teachingDirection",
            ].map((k) => note(k))}
          </div>
        )}
        {row.kind === "follow" && (
          <>
            {check("reasons", followReasons, "사후관리 대상 사유")}
            {note("reason", "구체적인 사후관리 사유")}
            {note("support")}
            {note("progress")}
            {check("methods", followMethods)}
            <div className="er-grid">
              {input("next", "date")}
              {select("followState", followStates)}
              {select("closed", yesNo)}
            </div>
            <label>
              관련 상담일지
              <select
                value={answer(b, "journalId")}
                onChange={(e) => set("journalId", e.target.value)}
              >
                <option value="">연결 안 함</option>
                {context?.journals.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.date} · {j.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {row.kind === "lifecycle" && (
          <>
            <label>
              교육 상태
              <select
                value={answer(b, "type")}
                onChange={(e) =>
                  onChange({
                    ...row,
                    body: { ...b, type: e.target.value, applyStatus: "" },
                  })
                }
              >
                <option value="">선택</option>
                {lifecycleKinds.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            {Object.keys(context?.statuses ?? {}).length > 0 &&
              select(
                "applyStatus",
                Object.entries(context?.statuses ?? {})
                  .filter(
                    ([, mode]) =>
                      mode ===
                      (answer(b, "type") === "재등록" ? "active" : "inactive"),
                  )
                  .map(([key]) => key),
                "확정 시 통합카드 학적에도 반영할 상태 (선택)",
              )}
            {note("reason", "종료·중단·재등록 사유")}
            {note("voice")}
            {select("future", yesNo)}
            {select("referral", yesNo)}
            {select("needsFollow", yesNo)}
            <label>
              관련 마지막 교육지원 평가
              <select
                value={answer(b, "lastEvaluation")}
                onChange={(e) => set("lastEvaluation", e.target.value)}
              >
                <option value="">연결 안 함</option>
                {listing.rows
                  .filter(
                    (r) =>
                      r.learnerId === row.learnerId &&
                      r.kind === "evaluation" &&
                      r.finalized,
                  )
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.date} · {r.type}
                    </option>
                  ))}
              </select>
            </label>
          </>
        )}
        <div className="wait-tools">
          <button onClick={close}>닫기</button>
          <button onClick={() => onSave(false)}>임시저장</button>
          {row.kind !== "follow" && (
            <button className="primary" onClick={() => onSave(true)}>
              {row.kind === "lifecycle" ? "이력 확정" : "평가 확정"}
            </button>
          )}
        </div>
      </fieldset>
    </section>
  );
}

export function EducationReview({
  scope,
  active,
  learnerId,
}: Access & { learnerId?: string }) {
  const access = { scope, active };
  const [list, setList] = useState<Listing>();
  const [learner, setLearner] = useState(learnerId ?? "");
  const [tab, setTab] = useState<Tab>("evaluation");
  const [row, setRow] = useState<Review>();
  const [editing, edit] = useState(false);
  const [planId, setPlan] = useState("");
  const [context, setContext] = useState<Context>();
  const [year, setYear] = useState(today().slice(0, 4));
  const [semester, setSemester] = useState("1학기");
  const [print, setPrint] = useState<Review[]>();
  const [printTitle, setPrintTitle] = useState<string>();
  const [sections, setSections] = useState(["goals", "summary", "voice"]);
  const [message, tell] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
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
  const reload = async () =>
    setList(await call<Listing>(access, "list", undefined, { learnerId }));
  useEffect(() => {
    void run(reload);
  }, []);
  const from = row && answer(row.body, "from");
  const to = row && answer(row.body, "to");
  useEffect(() => {
    setContext(undefined);
    if (
      !row ||
      list?.teacher ||
      !["evaluation", "follow", "lifecycle"].includes(row.kind)
    )
      return;
    let current = true;
    void call<Context>(access, "context", undefined, {
      learnerId: row.learnerId,
      planId: row.planId,
      from,
      to,
    }).then(
      (x) => {
        if (current) setContext(x);
      },
      (e) => {
        if (current && active()) tell(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [row?.id, row?.planId, row?.kind, from, to, list?.teacher]);
  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(undefined);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [print]);
  const currentTab = list?.teacher ? "teaching" : tab;
  const applicable = list?.plans.filter((p) => p.learnerId === learner) ?? [];
  const plan = applicable.find((p) => p.id === planId) ?? applicable[0];
  const person = list?.learners.find((p) => p.id === learner);
  const visible =
    list?.rows.filter(
      (r) => (!learner || r.learnerId === learner) && r.kind === currentTab,
    ) ?? [];
  function begin() {
    if (!person || !list || currentTab === "semester") return;
    const chosen = currentTab === "evaluation" ? plan : undefined;
    if (currentTab === "evaluation" && !chosen) return;
    const body: Body = {
      date: today(),
      year,
      semester,
      type: "수시평가",
      from: chosen?.from ?? today(),
      to: chosen?.to ?? today(),
      goals: {},
    };
    if (currentTab === "follow")
      Object.assign(body, { followState: "사후관리 예정" });
    if (currentTab === "lifecycle" || currentTab === "follow") body.type = "";
    if (currentTab !== "evaluation") delete body.goals;
    setRow({
      id: crypto.randomUUID(),
      learnerId: person.id,
      kind: currentTab,
      revision: 0,
      finalized: false,
      name: person.name,
      number: person.number,
      staff: list.staffName,
      planId: chosen?.id,
      snapshot: chosen,
      body,
    });
    edit(true);
  }
  async function open(id: string) {
    const record = await call<Review>(access, "open", id);
    setRow(record);
    setLearner(record.learnerId);
    edit(false);
  }
  function save(finalized: boolean) {
    if (!row) return;
    void run(async () => {
      await call(access, "save", row.id, {
        learnerId: row.learnerId,
        kind: row.kind,
        planId: row.planId,
        planRevision: row.snapshot?.revision,
        programId: row.programId,
        revision: row.revision,
        finalized,
        body: row.body,
      });
      await open(row.id);
      await reload();
      tell(finalized ? "기록을 확정했습니다." : "기록을 저장했습니다.");
    });
  }
  const matchSemester = (text: string) =>
    text === semester ||
    text === year + "년 " + semester ||
    text === year + " " + semester;
  const printOptions = (
    <div className="er-options" aria-label="출력 항목">
      {[
        ["goals", "목표별 평가"],
        ["summary", "평가 및 지원 기록"],
        ["voice", "학습자 의견"],
      ].map(([key, label]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={sections.includes(key)}
            onChange={(e) =>
              setSections(
                e.target.checked
                  ? [...sections, key]
                  : sections.filter((x) => x !== key),
              )
            }
          />
          {label}
        </label>
      ))}
    </div>
  );
  return (
    <section className="education-review">
      <h3>{list?.teacher ? "담당 과목 교육 평가" : "평가 및 사후관리"}</h3>
      {message && <p role="status">{message}</p>}
      {busy && <p role="status">처리 중…</p>}
      {list && (
        <>
          {!list.teacher && (
            <nav className="wait-tools" aria-label="평가 업무">
              {tabs
                .filter(([k]) => k !== "follow" || list.canFollow)
                .map(([key, label]) => (
                  <button
                    key={key}
                    disabled={busy}
                    aria-pressed={currentTab === key}
                    onClick={() => {
                      setTab(key);
                      setRow(undefined);
                      edit(false);
                    }}
                  >
                    {label}
                  </button>
                ))}
            </nav>
          )}
          {!row && (
            <section className="counsel-panel er-editor">
              {!learnerId && (
                <label>
                  학습자
                  <select
                    value={learner}
                    onChange={(e) => {
                      setLearner(e.target.value);
                      setPlan("");
                    }}
                  >
                    <option value="">전체</option>
                    {list.learners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.number && <>· {p.number}</>}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {currentTab !== "semester" &&
                currentTab === "evaluation" &&
                person && (
                  <label>
                    교육지원계획
                    <select
                      value={plan?.id ?? ""}
                      onChange={(e) => setPlan(e.target.value)}
                    >
                      {!applicable.length && (
                        <option value="">작성된 교육지원계획 없음</option>
                      )}
                      {applicable.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.semester} · {p.from} ~ {p.to}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              {currentTab !== "semester" && list.canEdit && person && (
                <button
                  className="primary"
                  disabled={busy || (currentTab === "evaluation" && !plan)}
                  onClick={begin}
                >
                  새 기록 작성
                </button>
              )}
              {currentTab !== "semester" && (
                <>
                  <div className="er-table">
                    <table>
                      <thead>
                        <tr>
                          {[
                            "학습자",
                            "기록일",
                            "구분",
                            "진행 상태",
                            "다음 연락",
                            "상세",
                          ].map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((r) => (
                          <tr key={r.id}>
                            <td>
                              {
                                list.learners.find((p) => p.id === r.learnerId)
                                  ?.name
                              }
                            </td>
                            <td>{r.date}</td>
                            <td>{r.type || titles[r.kind]}</td>
                            <td>
                              {r.state || (r.finalized ? "확정" : "작성 중")}
                            </td>
                            <td>{r.next || "—"}</td>
                            <td>
                              <button
                                disabled={busy}
                                onClick={() => void run(() => open(r.id))}
                              >
                                보기
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!visible.length && <p>작성된 기록이 없습니다.</p>}
                </>
              )}
              {currentTab === "semester" && (
                <>
                  <div className="er-grid">
                    <label>
                      평가 연도
                      <input
                        value={year}
                        onChange={(e) => setYear(e.target.value)}
                      />
                    </label>
                    <label>
                      평가 학기
                      <input
                        value={semester}
                        onChange={(e) => setSemester(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="er-table">
                    <table>
                      <thead>
                        <tr>
                          {[
                            "평가 대상 학습자",
                            "평가 상태",
                            "다음 학기 계획",
                            "사후관리 필요",
                          ].map((x) => (
                            <th key={x}>{x}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {list.learners
                          .filter((p) => !learner || p.id === learner)
                          .filter(
                            (p) =>
                              list.plans.some(
                                (g) =>
                                  g.learnerId === p.id &&
                                  g.from.startsWith(year) &&
                                  matchSemester(g.semester),
                              ) ||
                              list.rows.some(
                                (r) =>
                                  r.learnerId === p.id &&
                                  r.kind === "evaluation" &&
                                  r.year === year &&
                                  r.semester === semester,
                              ),
                          )
                          .map((p) => {
                            const records = list.rows.filter(
                              (r) =>
                                r.learnerId === p.id &&
                                r.kind === "evaluation" &&
                                r.year === year &&
                                r.semester === semester,
                            );
                            const newest =
                              records.find((r) => r.finalized) ?? records[0];
                            const current = list.plans.filter(
                              (g) =>
                                g.learnerId === p.id &&
                                g.from.startsWith(year) &&
                                matchSemester(g.semester),
                            );
                            const end = current
                              .map((g) => g.to)
                              .sort()
                              .at(-1);
                            const nextTerm =
                              semester === "1학기"
                                ? "2학기"
                                : semester === "2학기"
                                  ? "1학기"
                                  : "";
                            const nextYear =
                              semester === "2학기"
                                ? String(Number(year) + 1)
                                : year;
                            const next =
                              end &&
                              nextTerm &&
                              list.plans.some(
                                (g) =>
                                  g.learnerId === p.id &&
                                  g.from > end &&
                                  g.from.startsWith(nextYear) &&
                                  [
                                    nextTerm,
                                    nextYear + "년 " + nextTerm,
                                    nextYear + " " + nextTerm,
                                  ].includes(g.semester),
                              );
                            return (
                              <tr key={p.id}>
                                <td>{p.name}</td>
                                <td>
                                  {newest?.finalized
                                    ? "평가 완료"
                                    : newest
                                      ? "평가 작성 중"
                                      : "평가 미작성"}
                                </td>
                                <td>
                                  {next
                                    ? "수립"
                                    : end && nextTerm
                                      ? "미수립"
                                      : "미확인"}
                                </td>
                                <td>{newest?.needsFollow || "미확인"}</td>
                              </tr>
                            );
                          })}
                      </tbody>
                    </table>
                  </div>
                  {list.canPrint && (
                    <>
                      {printOptions}
                      <button
                        disabled={busy || !sections.length}
                        onClick={() =>
                          void run(async () => {
                            const results = await call<Review[]>(
                              access,
                              "semester_print",
                              undefined,
                              { year, semester, learnerId: learner },
                            );
                            if (results.length) {
                              setPrintTitle("학기별 종합평가서");
                              setPrint(results);
                            } else tell("확정된 학기 평가가 없습니다.");
                          })
                        }
                      >
                        학기별 종합평가서 A4 출력
                      </button>
                    </>
                  )}
                </>
              )}
            </section>
          )}
          {row && editing && (
            <Editor
              row={row}
              listing={list}
              context={context}
              onChange={setRow}
              onSave={save}
              close={() => setRow(undefined)}
              busy={busy}
            />
          )}
          {row && !editing && (
            <section className="counsel-panel er-editor">
              <Printable
                record={row}
                sections={["goals", "summary", "voice"]}
              />
              {!list.teacher && (
                <AssessmentReferences
                  key={row.id}
                  scope={scope}
                  active={active}
                  kind="review"
                  id={row.id}
                />
              )}
              {row.kind === "evaluation" && (
                <>
                  <PreviousEducationReview
                    scope={scope}
                    active={active}
                    learnerId={row.learnerId}
                  />
                  {context?.linked
                    .filter((s) =>
                      selected(row.body, "evidenceIds").includes(s.id),
                    )
                    .map((s, i) => (
                      <p key={s.id + i}>
                        {s.date} · {s.label} · {s.goal}
                      </p>
                    ))}
                </>
              )}
              {!!row.history?.length && (
                <details>
                  <summary>평가 수정 및 확정 이력</summary>
                  {row.history.map((h, i) => (
                    <details key={i}>
                      <summary>
                        {h.at.slice(0, 16).replace("T", " ")} ·{" "}
                        {h.event === "finalize" ? "확정" : "수정 전 기록"}
                      </summary>
                      {h.previous && (
                        <Printable
                          record={{ ...row, body: h.previous.body }}
                          sections={["goals", "summary", "voice"]}
                        />
                      )}
                    </details>
                  ))}
                </details>
              )}
              <div className="wait-tools">
                <button onClick={() => setRow(undefined)}>목록</button>
                {list.canEdit && !row.finalized && (
                  <button onClick={() => edit(true)}>수정</button>
                )}
              </div>
              {list.canPrint && (
                <>
                  {row.kind === "evaluation" && printOptions}
                  <button
                    disabled={
                      busy || (row.kind === "evaluation" && !sections.length)
                    }
                    onClick={() =>
                      void run(async () => {
                        setPrintTitle(undefined);
                        setPrint([await call<Review>(access, "print", row.id)]);
                      })
                    }
                  >
                    A4 출력
                  </button>
                </>
              )}
            </section>
          )}
        </>
      )}
      {print &&
        createPortal(
          <div className="er-print">
            {print.map((record) => (
              <Printable
                key={record.id}
                record={record}
                sections={record.kind === "evaluation" ? sections : ["summary"]}
                title={printTitle}
              />
            ))}
          </div>,
          document.body,
        )}
    </section>
  );
}
export function mountEducationReview(
  host: HTMLElement,
  getScope: () => Scope | null,
) {
  const scope = getScope();
  if (!scope) {
    host.textContent = "담당 직원 또는 강사 계정으로 접속해 주세요.";
    return;
  }
  const root = createRoot(host);
  let closed = false;
  const active = () =>
    !closed &&
    host.isConnected &&
    scope.userId === getScope()?.userId &&
    scope.projectId === getScope()?.projectId;
  root.render(<EducationReview scope={scope} active={active} />);
  const observer = new MutationObserver(() => {
    if (!active()) close();
  });
  observer.observe(document.body, { subtree: true, childList: true });
  function close() {
    if (closed) return;
    closed = true;
    observer.disconnect();
    root.unmount();
  }
  return close;
}
