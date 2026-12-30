import { AssessmentReferences } from "./assessment-materials";
import { PreviousEducationReview } from "./education-review";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./education-support-plan.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Access = { scope: Scope; active: () => boolean };
type Goal = { id: string; area: string; title: string; support: string };
type Plan = {
  id: string;
  learner_id: string;
  staff_id: string;
  semester: string;
  starts_on: string;
  ends_on: string;
  review_on?: string;
  situation: string;
  goals: Goal[];
  revision: number;
};
type Progress = {
  id: number;
  date: string;
  outcome: string;
  note?: string;
  direction?: string;
  staff: string;
};
type Detail = {
  plan: Plan;
  name: string;
  staff: string;
  progress: Progress[];
  history: { before: Plan; at: string; staff: string; previousStaff: string }[];
  links: { date: string; goal: string; label: string; details: string[] }[];
  attendance: { date: string; program: string; mark: string }[] | null;
};
type Listing = {
  canEdit: boolean;
  canPrint: boolean;
  learners: { id: string; name: string }[];
  plans: {
    id: string;
    name: string;
    learnerId: string;
    semester: string;
    start: string;
    end: string;
    review?: string;
  }[];
};
type Reference = {
  staff: { id: string; name: string }[];
  initial: Record<string, string | string[]>;
  journals: { id: string; date: string; label: string }[];
  observations: { id: string; date: string; label: string }[];
};
const examples: Record<string, string[]> = {
  "교육 참여 및 규칙적인 생활": [
    "교육원에 꾸준히 나오기",
    "아침에 일어나 외출 준비하기",
    "나에게 맞는 생활리듬 만들기",
    "새로운 활동에 참여하기",
  ],
  "일상생활 및 자기관리": [
    "개인위생 관리하기",
    "깨끗한 옷차림으로 교육원 방문하기",
    "내 물건을 정리하기",
  ],
  "정서적 안정": ["내 기분을 표현하기", "교육활동을 통해 성취감 느끼기"],
  "사회적 관계": [
    "다른 학습자에게 먼저 인사하기",
    "함께 하고 싶은 활동을 이야기하기",
  ],
  "의사소통 및 자기결정": [
    "도움이 필요할 때 도움 요청하기",
    "휴식이 필요할 때 의사 표현하기",
    "듣고 싶은 수업을 직접 선택하기",
  ],
  "기초문해 및 수리": [
    "내가 자주 보는 안내문 읽기",
    "장보기에서 가격 비교하기",
  ],
  "디지털 활용": ["스마트폰에서 필요한 연락처 찾아보기"],
  "신체활동 및 건강": [
    "내가 즐길 수 있는 신체활동 찾아보기",
    "몸이 불편할 때 알리기",
  ],
  "문화 및 여가": ["즐거운 취미생활 경험하기"],
  "직업역량 및 지역사회 참여": [
    "관심 있는 직업체험에 참여하기",
    "가보고 싶은 지역 시설 함께 이용하기",
  ],
  "기타 개별 목표": ["나에게 의미 있는 변화를 한 가지 정하기"],
};
const outcomes = [
  "긍정적인 변화가 확인됨",
  "현재 상태를 안정적으로 유지함",
  "지속적인 지원이 필요함",
  "지원방법 조정이 필요함",
  "목표 변경이 필요함",
  "현재 평가하기 어려움",
];
const referenceLabels: Record<string, string> = {
  strengths: "강점",
  interests: "흥미",
  needs: "교육 욕구",
  daily: "일상생활 지원",
  social: "정서 및 사회적 관계",
  support: "교육 참여 지원방법",
};
const newGoal = (): Goal => ({
  id: crypto.randomUUID(),
  area: "",
  title: "",
  support: "",
});
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(),
  );
async function request<T>(
  { scope, active }: Access,
  action: string,
  id?: string,
  data: Record<string, unknown> = {},
): Promise<T> {
  const response = await scope.client.rpc("portal_education_support_manage", {
    p_project: scope.projectId,
    p_action: action,
    p_id: id ?? null,
    p_data: data,
  });
  if (!active()) throw Error("접근 범위가 변경됐습니다.");
  if (response.error)
    throw Error(
      response.error.code === "42501"
        ? "담당 학습자와 교육지원계획 권한을 확인해 주세요."
        : response.error.code === "P0001"
          ? response.error.message
          : "교육지원계획을 처리하지 못했습니다.",
    );
  return response.data as T;
}
function PlanContent({
  plan,
  name,
  staff,
}: {
  plan: Plan;
  name: string;
  staff: string;
}) {
  return (
    <>
      <header>
        <h3>
          {name} · {plan.semester}
        </h3>
        <p>
          적용 기간 {plan.starts_on} ~ {plan.ends_on}　담당 직원 {staff}　점검
          예정일 {plan.review_on || "미정"}
        </p>
      </header>
      <h4>현재 상황 및 지원 필요사항</h4>
      <p className="esp-text">{plan.situation}</p>
      {plan.goals.map((g) => (
        <section className="esp-goal" key={g.id}>
          <h4>{g.area}</h4>
          <p className="esp-text">
            <strong>목표</strong> {g.title}
          </p>
          <p className="esp-text">
            <strong>지원방법</strong> {g.support}
          </p>
        </section>
      ))}
    </>
  );
}
function ProgressView({ rows }: { rows: Progress[] }) {
  return (
    <>
      {rows.map((entry) => (
        <article className="esp-goal" key={entry.id}>
          <strong>
            {entry.date} · {entry.outcome}
          </strong>
          <small>　{entry.staff}</small>
          {entry.note && <p className="esp-text">{entry.note}</p>}
          {entry.direction && (
            <p className="esp-text">
              <strong>향후 지원</strong> {entry.direction}
            </p>
          )}
        </article>
      ))}
    </>
  );
}

export function EducationSupportPlan({
  scope,
  active,
  learnerId,
}: Access & { learnerId?: string }) {
  const access = { scope, active };
  const [listing, setList] = useState<Listing>();
  const [learner, setLearner] = useState(learnerId ?? "");
  const [detail, setDetail] = useState<Detail>();
  const [draft, setDraft] = useState<Plan>();
  const [ref, setRef] = useState<Reference>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [print, setPrint] = useState<Detail>();
  const lock = useRef(false);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice("");
    try {
      await action();
    } catch (error) {
      if (active()) setNotice((error as Error).message);
    } finally {
      lock.current = false;
      if (active()) setBusy(false);
    }
  }
  const refresh = async () =>
    setList(await request<Listing>(access, "list", undefined, { learnerId }));
  const open = async (id: string) => {
    const item = await request<Detail>(access, "open", id);
    setLearner(item.plan.learner_id);
    setDetail(item);
    setDraft(undefined);
  };
  useEffect(() => {
    void run(refresh);
  }, []);
  useEffect(() => {
    setRef(undefined);
    if (!learner) return;
    let current = true;
    void request<Reference>(access, "reference", undefined, {
      learnerId: learner,
    }).then(
      (x) => {
        if (current) setRef(x);
      },
      (e) => {
        if (current && active()) setNotice(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [learner]);
  useEffect(() => {
    if (!print) return;
    const after = () => setPrint(undefined);
    window.addEventListener("afterprint", after, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", after);
  }, [print]);
  const learnerName =
    listing?.learners.find((p) => p.id === learner)?.name ?? "";
  const staffName =
    ref?.staff.find((p) => p.id === draft?.staff_id)?.name ??
    detail?.staff ??
    "";
  function begin() {
    setDetail(undefined);
    setDraft({
      id: crypto.randomUUID(),
      learner_id: learner,
      staff_id: scope.userId,
      semester: "",
      starts_on: "",
      ends_on: "",
      situation: "",
      goals: [newGoal()],
      revision: 0,
    });
  }
  function save() {
    if (!draft) return;
    void run(async () => {
      await request(access, "save", draft.id, {
        learnerId: draft.learner_id,
        revision: draft.revision,
        staffId: draft.staff_id,
        semester: draft.semester,
        start: draft.starts_on,
        end: draft.ends_on,
        review: draft.review_on,
        situation: draft.situation,
        goals: draft.goals,
      });
      await open(draft.id);
      await refresh();
      setNotice("교육지원계획을 저장했습니다.");
    });
  }
  function goalChange(id: string, changes: Partial<Goal>) {
    if (draft)
      setDraft({
        ...draft,
        goals: draft.goals.map((g) => (g.id === id ? { ...g, ...changes } : g)),
      });
  }
  return (
    <section className="esp">
      {notice && <p role="status">{notice}</p>}
      {busy && <p role="status">처리 중…</p>}
      {listing && !draft && (
        <section className="counsel-panel">
          <div className="esp-head">
            <h3>개인별 교육지원계획</h3>
            {listing.canEdit && learner && (
              <button className="primary" disabled={busy} onClick={begin}>
                새 계획 작성
              </button>
            )}
          </div>
          {!learnerId && (
            <label>
              학습자
              <select
                disabled={busy}
                value={learner}
                onChange={(e) => {
                  setLearner(e.target.value);
                  setDetail(undefined);
                }}
              >
                <option value="">학습자 선택</option>
                {listing.learners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="wait-tools">
            {listing.plans
              .filter((p) => !learner || p.learnerId === learner)
              .map((p) => (
                <button
                  key={p.id}
                  disabled={busy}
                  aria-pressed={detail?.plan.id === p.id}
                  onClick={() => void run(() => open(p.id))}
                >
                  {p.name} · {p.semester} · {p.start}
                </button>
              ))}
          </div>
          {learner && !listing.plans.some((p) => p.learnerId === learner) && (
            <p>작성된 계획이 없습니다.</p>
          )}
        </section>
      )}
      {draft && (
        <form
          className="counsel-panel esp-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <fieldset disabled={busy}>
            <h3>
              {learnerName} ·{" "}
              {draft.revision ? "계획 수정" : "교육지원계획 작성"}
            </h3>
            <div className="esp-grid">
              <label>
                적용 학기
                <input
                  required
                  maxLength={80}
                  placeholder="예: 2027년 1학기"
                  value={draft.semester}
                  onChange={(e) =>
                    setDraft({ ...draft, semester: e.target.value })
                  }
                />
              </label>
              <label>
                담당 직원
                <select
                  value={draft.staff_id}
                  onChange={(e) =>
                    setDraft({ ...draft, staff_id: e.target.value })
                  }
                >
                  {!ref?.staff.some((p) => p.id === draft.staff_id) && (
                    <option value={draft.staff_id}>
                      {detail?.staff || "로그인한 직원"}
                    </option>
                  )}
                  {ref?.staff.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                기간 시작
                <input
                  type="date"
                  required
                  value={draft.starts_on}
                  onChange={(e) =>
                    setDraft({ ...draft, starts_on: e.target.value })
                  }
                />
              </label>
              <label>
                기간 종료
                <input
                  type="date"
                  required
                  min={draft.starts_on}
                  value={draft.ends_on}
                  onChange={(e) =>
                    setDraft({ ...draft, ends_on: e.target.value })
                  }
                />
              </label>
            </div>
            <label>
              현재 어떤 상황이며 어떤 도움이 필요한가요?
              <textarea
                required
                maxLength={2000}
                rows={3}
                value={draft.situation}
                onChange={(e) =>
                  setDraft({ ...draft, situation: e.target.value })
                }
              />
            </label>
            {ref && Object.keys(ref.initial).length > 0 && (
              <details>
                <summary>초기상담 및 사정 참고</summary>
                <dl>
                  {Object.entries(ref.initial).map(([key, value]) => (
                    <div key={key}>
                      <dt>{referenceLabels[key]}</dt>
                      <dd>
                        {Array.isArray(value) ? value.join(" · ") : value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
            <PreviousEducationReview
              scope={scope}
              active={active}
              learnerId={draft.learner_id}
            />
            {draft.goals.map((g, i) => (
              <fieldset className="esp-goal" key={g.id}>
                <legend>목표 {i + 1}</legend>
                <label>
                  목표 영역
                  <select
                    required
                    value={g.area}
                    onChange={(e) => goalChange(g.id, { area: e.target.value })}
                  >
                    <option value="">목표 영역 선택</option>
                    {Object.keys(examples).map((area) => (
                      <option key={area}>{area}</option>
                    ))}
                  </select>
                </label>
                {!!examples[g.area]?.length && (
                  <div className="wait-tools" aria-label="목표 문장 예시">
                    {examples[g.area].map((example) => (
                      <button
                        type="button"
                        key={example}
                        onClick={() => goalChange(g.id, { title: example })}
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                )}
                <label>
                  학습자가 이루고 싶은 변화는 무엇인가요?
                  <textarea
                    required
                    maxLength={500}
                    rows={2}
                    value={g.title}
                    onChange={(e) =>
                      goalChange(g.id, { title: e.target.value })
                    }
                  />
                </label>
                <label>
                  교육원에서는 어떻게 지원할까요?
                  <textarea
                    required
                    maxLength={1000}
                    rows={2}
                    value={g.support}
                    onChange={(e) =>
                      goalChange(g.id, { support: e.target.value })
                    }
                  />
                </label>
                {draft.goals.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        goals: draft.goals.filter((x) => x.id !== g.id),
                      })
                    }
                  >
                    목표 {i + 1} 제외
                  </button>
                )}
              </fieldset>
            ))}
            <button
              type="button"
              onClick={() =>
                setDraft({ ...draft, goals: [...draft.goals, newGoal()] })
              }
            >
              + 목표 추가
            </button>
            <label>
              점검 예정일
              <input
                type="date"
                value={draft.review_on || ""}
                onChange={(e) =>
                  setDraft({ ...draft, review_on: e.target.value })
                }
              />
            </label>
            <div className="wait-tools">
              <button type="button" onClick={() => setDraft(undefined)}>
                취소
              </button>
              <button className="primary">계획 저장</button>
            </div>
            <details>
              <summary>A4 계획서 미리보기</summary>
              <PlanContent plan={draft} name={learnerName} staff={staffName} />
            </details>
          </fieldset>
        </form>
      )}
      {detail && !draft && (
        <section className="counsel-panel esp-detail">
          <PlanContent
            plan={detail.plan}
            name={detail.name}
            staff={detail.staff}
          />
          <div className="wait-tools">
            {listing?.canEdit && (
              <button disabled={busy} onClick={() => setDraft(detail.plan)}>
                계획 수정
              </button>
            )}
            {listing?.canPrint && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    setPrint(
                      await request<Detail>(access, "print", detail.plan.id),
                    ),
                  )
                }
              >
                A4 출력
              </button>
            )}
          </div>
          <h4>경과 및 평가</h4>
          <AssessmentReferences
            key={detail.plan.id}
            scope={scope}
            active={active}
            kind="plan"
            id={detail.plan.id}
          />
          <ProgressView rows={detail.progress} />
          {listing?.canEdit && (
            <form
              className="esp-form"
              key={detail.plan.id}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const formData = new FormData(form);
                const values = {
                  date: formData.get("date"),
                  outcome: formData.get("outcome"),
                  note: formData.get("note"),
                  direction: formData.get("direction"),
                };
                void run(async () => {
                  await request(access, "progress", detail.plan.id, values);
                  form.reset();
                  await open(detail.plan.id);
                  setNotice("경과를 기록했습니다.");
                });
              }}
            >
              <fieldset disabled={busy}>
                <div className="esp-grid">
                  <label>
                    경과 점검일
                    <input
                      name="date"
                      type="date"
                      defaultValue={today()}
                      required
                    />
                  </label>
                  <label>
                    평가
                    <select name="outcome" required>
                      <option value="">평가 선택</option>
                      {outcomes.map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  경과 기록
                  <textarea name="note" rows={2} maxLength={1500} />
                </label>
                <label>
                  향후 지원 방향
                  <textarea name="direction" rows={2} maxLength={1500} />
                </label>
                <button>경과 추가</button>
              </fieldset>
            </form>
          )}
          <details open>
            <summary>연결된 상담·관찰 기록</summary>
            {detail.links.map((link, i) => (
              <p key={i}>
                {link.date} · {link.label} · {link.goal}
                {link.details.length > 0 && <> — {link.details.join(" · ")}</>}
              </p>
            ))}
            {!detail.links.length && <p>연결된 기록이 없습니다.</p>}
            {listing?.canEdit && ref && (
              <form
                className="esp-grid"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const values = new FormData(form);
                  const [kind, sourceId] = String(values.get("source")).split(
                    ":",
                  );
                  void run(async () => {
                    await request(access, "link", detail.plan.id, {
                      kind,
                      sourceId,
                      goalId: values.get("goal"),
                    });
                    form.reset();
                    await open(detail.plan.id);
                    setNotice("기록을 목표에 연결했습니다.");
                  });
                }}
              >
                <label>
                  연결할 목표
                  <select required name="goal">
                    {detail.plan.goals.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  상담·관찰 기록
                  <select required name="source">
                    <option value="">기록 선택</option>
                    {ref.journals.map((j) => (
                      <option key={j.id} value={"journal:" + j.id}>
                        {j.date} · 상담일지 · {j.label}
                      </option>
                    ))}
                    {ref.observations.map((o) => (
                      <option key={o.id} value={"observation:" + o.id}>
                        {o.date} · 행동관찰일지 · {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <button disabled={busy}>목표에 연결</button>
              </form>
            )}
          </details>
          <details>
            <summary>적용 기간의 확정 출석 기록</summary>
            {detail.attendance === null ? (
              <p>출석 조회 권한이 필요합니다.</p>
            ) : !detail.attendance.length ? (
              <p>확정된 기록이 없습니다.</p>
            ) : (
              <ul>
                {detail.attendance.map((a, i) => (
                  <li key={i}>
                    {a.date} · {a.program} ·{" "}
                    {a.mark === "present"
                      ? "출석"
                      : a.mark === "absent"
                        ? "결석"
                        : a.mark}
                  </li>
                ))}
              </ul>
            )}
          </details>
          {detail.history.length > 0 && (
            <details>
              <summary>계획 변경 이력</summary>
              {detail.history.map((h) => (
                <details key={h.before.revision}>
                  <summary>
                    버전 {h.before.revision} · {h.at.slice(0, 10)} · {h.staff}
                  </summary>
                  <PlanContent
                    plan={h.before}
                    name={detail.name}
                    staff={h.previousStaff}
                  />
                </details>
              ))}
            </details>
          )}
        </section>
      )}
      {print &&
        createPortal(
          <article className="esp-print">
            <h1>화순장애인평생교육원 개인별 교육지원계획</h1>
            <PlanContent
              plan={print.plan}
              name={print.name}
              staff={print.staff}
            />
            {print.progress.length > 0 && (
              <section>
                <h4>최근 경과 및 향후 지원</h4>
                <ProgressView rows={print.progress.slice(0, 2)} />
              </section>
            )}
          </article>,
          document.body,
        )}
    </section>
  );
}

type GoalChoice = {
  planId: string;
  goalId: string;
  title: string;
  semester: string;
};
export function EducationGoalLink({
  scope,
  active,
  learnerId,
  kind,
  sourceId,
}: Access & {
  learnerId: string;
  kind: "journal" | "observation";
  sourceId: string;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{
    canEdit: boolean;
    goals: GoalChoice[];
    links: GoalChoice[];
  }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const access = { scope, active };
  const refresh = () =>
    request<{ canEdit: boolean; goals: GoalChoice[]; links: GoalChoice[] }>(
      access,
      "choices",
      undefined,
      { learnerId, kind, sourceId },
    );
  useEffect(() => {
    if (!open) return;
    let current = true;
    void refresh().then(
      (result) => {
        if (current) setData(result);
      },
      (error) => {
        if (current && active()) setMessage(error.message);
      },
    );
    return () => {
      current = false;
    };
  }, [open, learnerId, sourceId]);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>개인별 교육지원 목표 연결</summary>
      {message && <p role="status">{message}</p>}
      {data?.links.map((link) => (
        <p key={link.planId + link.goalId}>
          {link.semester} · {link.title}
        </p>
      ))}
      {data?.canEdit && data.goals.length > 0 && (
        <form
          className="esp-grid"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            const [plan, goal] = String(
              new FormData(e.currentTarget).get("goal"),
            ).split(":");
            setBusy(true);
            setMessage("");
            void request(access, "link", plan, { goalId: goal, kind, sourceId })
              .then(refresh)
              .then((result) => {
                setData(result);
                setMessage("목표에 연결했습니다.");
              })
              .catch((error) => {
                if (active()) setMessage(error.message);
              })
              .finally(() => setBusy(false));
          }}
        >
          <label>
            관련 교육지원 목표
            <select name="goal" required>
              <option value="">목표 선택</option>
              {data.goals.map((g) => (
                <option
                  key={g.planId + g.goalId}
                  value={g.planId + ":" + g.goalId}
                >
                  {g.semester} · {g.title}
                </option>
              ))}
            </select>
          </label>
          <button disabled={busy}>목표에 연결</button>
        </form>
      )}
      {data && !data.goals.length && (
        <p>이 학습자에게 작성된 교육지원 목표가 없습니다.</p>
      )}
    </details>
  );
}

export function mountEducationSupportPlan(
  host: HTMLElement,
  getScope: () => Scope | null,
) {
  const scope = getScope();
  if (!scope) {
    host.textContent = "담당 직원 계정으로 접속해 주세요.";
    return;
  }
  const root = createRoot(host);
  let closed = false;
  const active = () =>
    !closed &&
    host.isConnected &&
    scope.userId === getScope()?.userId &&
    scope.projectId === getScope()?.projectId;
  root.render(<EducationSupportPlan scope={scope} active={active} />);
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
