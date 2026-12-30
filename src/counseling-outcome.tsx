import { DeepAssessmentPrint } from "./counseling-deep-assessment";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./counseling-deep-assessment.css";

type Scope = { client: SupabaseClient; projectId: string };
type Fields = Record<string, string>;
type Section = "goals" | "synthesis" | "summary" | "result";
type Form = {
  revision: number;
  sections: Partial<Record<Section, Fields>>;
  status: string;
  approvedAt?: string;
  canEdit: boolean;
  canPrint: boolean;
  canApprove: boolean;
  learnerId?: string;
  name: string;
  date?: string;
  staff: string;
  prior?: Record<string, unknown>;
  deep?: Record<string, unknown>;
  programs: Fields;
  preferred?: string;
};
const sectionTitles: Record<Section, string> = {
  goals: "학습 욕구 및 개인별 교육 목표",
  synthesis: "상담자 종합사정",
  summary: "강사용 교육 지원 요약",
  result: "상담 결과 및 추후 조치",
};
const questions: Record<Section, Fields> = {
  goals: {
    learn: "교육원에서 꼭 배우고 싶은 것은 무엇인가요?",
    independent: "앞으로 혼자서 해보고 싶은 일이 있나요?",
    change: "공부한 뒤 어떤 변화가 있었으면 좋겠나요?",
    lessHelp: "다른 사람의 도움을 조금 덜 받고 싶은 일이 있나요?",
    goal: "교육원에서 이루고 싶은 목표가 있나요?",
    learner: "학습자 본인이 희망하는 목표",
    family: "가족 및 지원인이 기대하는 목표",
    proposed: "상담자가 제안하는 교육 목표",
    agreed: "학습자와 함께 협의한 초기 목표",
    support: "목표 달성을 위해 필요한 지원",
  },
  synthesis: {
    strengths: "학습자의 주요 강점",
    needs: "주요 교육 욕구",
    current: "현재 학습 및 일상생활 능력",
    support: "교육 참여 시 필요한 지원",
    emotional: "정서 및 사회적 관계 관련 지원",
    barriers: "교육 참여를 어렵게 하는 환경적 요인",
    network: "활용할 수 있는 가족 및 사회적 지지체계",
    health: "건강 및 안전 관련 주요 지원",
    environment: "교육환경 조정 필요사항",
    recommendation: "추천 교육프로그램 및 추천 근거",
    agreed: "학습자와 협의한 초기 교육 목표",
    methods: "구체적인 교육 지원방법",
    referral: "외부기관 연계 필요성",
    additional: "추가 상담 및 사정 필요성",
    opinion: "기타 상담자 의견",
  },
  summary: {
    strengths: "학습자의 강점",
    interests: "좋아하는 활동",
    communication: "선호하는 의사소통 방법",
    methods: "효과적인 설명 및 교육방법",
    learning: "필요한 학습 지원",
    mobility: "필요한 이동 및 일상생활 지원",
    safety: "교육활동 중 주의사항",
    calm: "정서적 안정에 도움이 되는 방법",
    facilities: "필요한 편의시설",
    goals: "교육 관련 주요 목표",
  },
  result: {
    agreements: "주요 협의사항",
    staff: "담당 직원",
    support: "추가 지원 필요사항",
    request: "추가 확인 또는 자료 요청",
    referral: "외부기관 연계 계획",
    opinion: "등록 진행에 관한 의견",
  },
};
const goalAreas = [
  "기초문해 능력 향상",
  "기초수리 능력 향상",
  "디지털 활용 능력 향상",
  "일상생활 자립",
  "자기관리 능력 향상",
  "사회적 관계 형성",
  "의사소통 능력 향상",
  "자기표현 및 자기결정 능력 향상",
  "정서적 안정",
  "신체기능 및 건강 증진",
  "문화 및 여가생활 확대",
  "직업역량 향상",
  "자신감 및 성취감 향상",
  "지역사회 참여 확대",
  "기타",
];
const outcomes = [
  "정식 등록 진행",
  "추가 상담 후 등록 결정",
  "희망 교육프로그램 공석 대기",
  "지원환경 조정 후 참여",
  "교육프로그램 조정 필요",
  "외부 전문기관 연계 검토",
  "학습자 의사에 따른 등록 보류",
  "학습자 의사에 따른 등록 취소",
];
const printTypes = {
  full: "전체 초기상담 및 사정 기록",
  synthesis: "상담자 종합사정",
  goals: "교육 목표 및 추후 조치사항",
  summary: "강사용 교육 지원 요약",
};
type PrintType = keyof typeof printTypes;
const split = (s?: string) => (s || "").split("|").filter(Boolean);
const referenceLabels: Fields = {
  basic: "상담 기본정보",
  motivation: "교육원 이용 동기",
  strengths: "개인의 강점 및 흥미",
  professional: "직원 관찰 및 기록",
  disability: "장애 관련 지원",
  onset: "장애 발생 시기",
  health: "건강 및 안전 지원",
  medication: "복용 약물",
  allergy: "알레르기 및 음식",
  emergency: "응급상황",
  daily: "일상생활 지원",
  counseling: "가족과 지지체계",
  communication: "의사소통",
  learning: "기초학습 및 교육 참여",
  emotional: "정서 및 사회적 관계",
  emotionalDeep: "민감한 경험에 관한 심층상담",
  mobility: "이동 및 교육환경",
  date: "상담일",
  start: "시작 시간",
  end: "종료 시간",
  place: "상담 장소",
  type: "상담 유형",
  method: "상담 방법",
  participants: "상담 참여자",
  source: "정보 제공자",
  will: "본인 의사 확인",
  support: "지원",
  reasons: "이용 동기",
  learn: "배우고 싶은 것",
  programs: "희망 과목",
  time: "보내고 싶은 시간",
  enjoyed: "즐겼던 활동",
  difficult: "어려웠던 활동",
  memorable: "기억에 남는 일",
  stopped: "중단 이유",
  currentAgency: "현재 이용기관",
  worries: "걱정되는 점",
  interests: "관심 분야",
  goodAt: "잘하는 것",
  praise: "칭찬받은 경험",
  independent: "혼자 가능한 일",
  challenge: "도전하고 싶은 일",
  learner: "본인 진술",
  family: "가족 진술",
  supporter: "지원인 진술",
  observation: "상담자 관찰",
  success: "성공 경험",
  resources: "개인 자원",
  facts: "직접 관찰",
  judgment: "상담자 판단",
};
function RecordContent({
  data,
  programs,
}: {
  data: Record<string, unknown>;
  programs: Fields;
}) {
  return (
    <dl>
      {Object.entries(data)
        .filter(([, v]) => v !== "" && v !== null)
        .map(([key, value]) => (
          <div key={key}>
            <dt>{referenceLabels[key] || key}</dt>
            <dd>
              {typeof value === "string" ? (
                key === "programs" ? (
                  split(value)
                    .map((id) => programs[id] || id)
                    .join(", ")
                ) : (
                  split(value).join(", ")
                )
              ) : value && typeof value === "object" ? (
                <RecordContent
                  data={value as Record<string, unknown>}
                  programs={programs}
                />
              ) : (
                String(value)
              )}
            </dd>
          </div>
        ))}
    </dl>
  );
}
function Summary({ fields, labels }: { fields: Fields; labels: Fields }) {
  return (
    <dl>
      {Object.entries(labels)
        .filter(([key]) => fields[key])
        .map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd className="outcome-text">{fields[key]}</dd>
          </div>
        ))}
    </dl>
  );
}
const empty: Form = {
  revision: 0,
  sections: {},
  status: "임시저장",
  canEdit: true,
  canPrint: false,
  canApprove: false,
  name: "",
  staff: "",
  programs: {},
};

export function CounselingOutcome({
  scope,
  id,
  active,
  onChange,
}: {
  scope?: Scope;
  id?: string;
  active: () => boolean;
  onChange?: () => void;
}) {
  const [data, setData] = useState<Form | undefined>(scope ? undefined : empty);
  const [values, write] = useState<Form["sections"]>({});
  const [tab, select] = useState<Section>("goals");
  const [busy, setBusy] = useState(false);
  const [notice, say] = useState("");
  const [learner, setLearner] = useState("");
  const [confirmed, confirmLearner] = useState(false);
  const [print, setPrint] = useState<{ type: PrintType; data: Form }>();
  const pending = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const visible = () => mounted.current && active();
  async function request(
    action: string,
    payload: Record<string, unknown> = {},
  ) {
    if (!scope || !id || pending.current) return;
    pending.current = true;
    setBusy(true);
    say("");
    try {
      const result = await scope.client.rpc(
        "portal_counseling_outcome_manage",
        {
          p_project: scope.projectId,
          p_id: id,
          p_action: action,
          p_data: payload,
        },
      );
      if (!visible()) return;
      if (result.error)
        throw Error(
          result.error.code === "42501"
            ? "상담 업무 권한 또는 동의를 확인해 주세요."
            : result.error.code === "P0001"
              ? result.error.message
              : "상담 기록을 처리하지 못했습니다. 입력값과 연결을 확인해 주세요.",
        );
      const form = result.data as Form;
      if (action === "print")
        setPrint({ type: payload.type as PrintType, data: form });
      else {
        setData(form);
        if (action === "open") {
          write({
            ...form.sections,
            goals: { programs: form.preferred || "", ...form.sections.goals },
          });
          setLearner(form.learnerId || "");
        }
        if (action === "save")
          write((old) => ({ ...old, [tab]: form.sections[tab] }));
        if (action !== "open") {
          say(
            action === "save"
              ? "이 영역을 저장했습니다."
              : action === "approve_summary"
                ? "요약 공유를 승인했습니다."
                : action === "withdraw_summary"
                  ? "요약 공유를 철회했습니다."
                  : "상담 상태를 저장했습니다.",
          );
          onChange?.();
        }
      }
    } catch (e) {
      if (visible()) say((e as Error).message);
    } finally {
      pending.current = false;
      if (visible()) setBusy(false);
    }
  }
  useEffect(() => {
    if (scope) void request("open");
  }, []);
  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(undefined);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [print]);
  const fields = values[tab] ?? {};
  const set = (key: string, value: string) =>
    write((old) => ({ ...old, [tab]: { ...old[tab], [key]: value } }));
  const save = () =>
    void request("save", {
      revision: data?.revision,
      section: tab,
      values: fields,
    });
  const action = (name: string, extra: Record<string, unknown> = {}) =>
    void request(name, { revision: data?.revision, ...extra });
  const printable = (form: Form, section: Section) => {
    const labels = {
      ...questions[section],
      ...(section === "goals"
        ? {
            programs: "희망 프로그램",
            areas: "학습 목표 영역",
            otherArea: "기타 목표",
            recommended: "추천 프로그램",
          }
        : section === "result"
          ? { outcome: "상담 결과", nextDate: "다음 상담 예정일" }
          : {}),
    };
    const content = { ...form.sections[section] };
    if (section === "goals")
      for (const key of ["programs", "recommended"])
        content[key] = split(content[key])
          .map((x) => form.programs[x] || x)
          .join(", ");
    if (section === "goals") content.areas = split(content.areas).join(", ");
    return (
      <section key={section}>
        <h3>{sectionTitles[section]}</h3>
        <Summary fields={content} labels={labels} />
      </section>
    );
  };
  return (
    <section className="deep-assessment counseling-outcome">
      <h3>교육 목표·종합사정 및 상담 결과</h3>
      {!scope && (
        <p>
          로컬 화면 확인용입니다. 실제 기록과 연결되지 않으며 입력은 저장하지
          않습니다.
        </p>
      )}
      <p role="status">{busy ? "처리 중…" : notice}</p>
      {data && (
        <>
          <p>상담 상태 · {data.status}</p>
          <nav className="wait-tools" aria-label="상담 마무리 영역">
            {(Object.keys(sectionTitles) as Section[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={key === tab}
                onClick={() => select(key)}
              >
                {sectionTitles[key]}
              </button>
            ))}
          </nav>
          <h4>{sectionTitles[tab]}</h4>
          <fieldset disabled={busy || !data.canEdit}>
            {tab === "goals" && (
              <>
                <p>
                  등록원서의 희망 과목을 확인하고 학습자의 의견에 따라 상담
                  목표를 적어 주세요.
                </p>
                {(["programs", "recommended"] as const).map((key) => (
                  <fieldset key={key}>
                    <legend>
                      {key === "programs"
                        ? "희망 교육프로그램"
                        : "목표와 관련된 추천 프로그램"}
                    </legend>
                    {!Object.keys(data.programs).length && (
                      <p>연결된 과목이 없습니다.</p>
                    )}
                    <div className="deep-fields">
                      {Object.entries(data.programs).map(([id, title]) => (
                        <label key={id}>
                          <span>
                            <input
                              type="checkbox"
                              checked={split(fields[key]).includes(id)}
                              onChange={(e) => {
                                const old = split(fields[key]);
                                set(
                                  key,
                                  (e.target.checked
                                    ? [...old, id]
                                    : old.filter((v) => v !== id)
                                  ).join("|"),
                                );
                              }}
                            />
                            {title}
                          </span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <fieldset>
                  <legend>학습 목표 영역</legend>
                  <div className="deep-fields">
                    {goalAreas.map((area) => (
                      <label key={area}>
                        <span>
                          <input
                            type="checkbox"
                            checked={split(fields.areas).includes(area)}
                            onChange={(e) => {
                              const old = split(fields.areas);
                              set(
                                "areas",
                                (e.target.checked
                                  ? [...old, area]
                                  : old.filter((v) => v !== area)
                                ).join("|"),
                              );
                            }}
                          />
                          {area}
                        </span>
                      </label>
                    ))}
                  </div>
                  {split(fields.areas).includes("기타") && (
                    <label>
                      기타 목표
                      <textarea
                        value={fields.otherArea || ""}
                        maxLength={2000}
                        onChange={(e) => set("otherArea", e.target.value)}
                      />
                    </label>
                  )}
                </fieldset>
              </>
            )}
            {tab === "synthesis" && (
              <details>
                <summary>기존 상담기록 참고</summary>
                {Object.entries(data.prior ?? {}).map(([key, value]) => (
                  <details key={key}>
                    <summary>{referenceLabels[key] || key}</summary>
                    <RecordContent
                      data={value as Record<string, unknown>}
                      programs={data.programs}
                    />
                  </details>
                ))}
                <p>
                  건강·가족·교육 지원 사정은 해당 상담의 직원 전용 심층사정
                  영역에서 확인할 수 있습니다.
                </p>
              </details>
            )}
            {tab === "summary" && (
              <p>
                수업에서 필요한 지원방법만 작성하세요. 상담 원문과 가족관계,
                과거 경험, 병력, 검사 결과는 강사용 요약에 자동으로 복사되지
                않습니다.
              </p>
            )}
            {tab === "result" && (
              <div className="deep-fields">
                <label>
                  상담 결과
                  <select
                    value={fields.outcome || ""}
                    onChange={(e) => set("outcome", e.target.value)}
                  >
                    <option value="">선택</option>
                    {outcomes.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </label>
                <label>
                  다음 상담 예정일
                  <input
                    type="date"
                    value={fields.nextDate || ""}
                    onChange={(e) => set("nextDate", e.target.value)}
                  />
                </label>
              </div>
            )}
            <div className="deep-fields">
              {Object.entries(questions[tab]).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <textarea
                    maxLength={2000}
                    rows={2}
                    value={
                      fields[key] ??
                      (tab === "result" && key === "staff" ? data.staff : "")
                    }
                    onChange={(e) => set(key, e.target.value)}
                  />
                </label>
              ))}
            </div>
            <button type="button" disabled={!scope} onClick={save}>
              이 영역 저장
            </button>
          </fieldset>
          {tab === "result" && (
            <div className="wait-tools">
              <button
                disabled={
                  !scope ||
                  busy ||
                  !data.canEdit ||
                  ["상담 완료", "담당자 검토 완료"].includes(data.status)
                }
                onClick={() => action("more")}
              >
                추가 사정 필요
              </button>
              <button
                disabled={
                  !scope ||
                  busy ||
                  !data.canEdit ||
                  ["상담 완료", "담당자 검토 완료"].includes(data.status)
                }
                onClick={() => action("complete")}
              >
                상담 완료
              </button>
              <button
                disabled={
                  !scope || busy || !data.canEdit || data.status !== "상담 완료"
                }
                onClick={() => action("review")}
              >
                담당자 검토 완료
              </button>
            </div>
          )}
          {tab === "summary" && data.canApprove && (
            <section>
              <p>{data.approvedAt ? "공유 승인됨" : "공유 미승인"}</p>
              <p>
                이미 등록된 학습자의 ID를 명부에서 확인하세요. 이 연결은 학습자
                등록이나 수강 배정을 만들지 않습니다.
              </p>
              <div className="deep-fields">
                <label>
                  기존 학습자 ID
                  <input
                    value={learner}
                    onChange={(e) => {
                      setLearner(e.target.value);
                      confirmLearner(false);
                    }}
                  />
                </label>
                <label>
                  <span>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => confirmLearner(e.target.checked)}
                    />
                    동일 학습자와 공유할 요약을 검토했습니다.
                  </span>
                </label>
              </div>
              <div className="wait-tools">
                <button
                  disabled={
                    busy ||
                    !learner.trim() ||
                    !confirmed ||
                    data.status !== "담당자 검토 완료"
                  }
                  onClick={() =>
                    action("approve_summary", {
                      learnerId: learner.trim(),
                      verified: "yes",
                    })
                  }
                >
                  저장된 요약 공유 승인
                </button>
                {data.approvedAt && (
                  <button
                    disabled={busy}
                    onClick={() => action("withdraw_summary")}
                  >
                    공유 철회
                  </button>
                )}
              </div>
            </section>
          )}
          {data.canPrint && (
            <div className="wait-tools">
              {Object.entries(printTypes).map(([type, label]) => (
                <button
                  key={type}
                  disabled={busy}
                  onClick={() => action("print", { type })}
                >
                  {label} PDF 출력
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {print &&
        createPortal(
          <article className="deep-print">
            <h2>화순장애인평생교육원 · {printTypes[print.type]}</h2>
            <p>
              학습자 {print.data.name} · 상담일 {print.data.date || "미입력"} ·
              상담 담당자 {print.data.staff} · 출력일{" "}
              {new Date().toLocaleDateString("ko-KR", {
                timeZone: "Asia/Seoul",
              })}
            </p>
            {print.type === "full" &&
              Object.entries(print.data.prior ?? {}).map(([key, value]) => (
                <section key={key}>
                  <h3>{referenceLabels[key] || key}</h3>
                  <RecordContent
                    data={value as Record<string, unknown>}
                    programs={print.data.programs}
                  />
                </section>
              ))}
            {print.type === "full" && print.data.deep && (
              <DeepAssessmentPrint sections={print.data.deep} />
            )}
            {(Object.keys(print.data.sections) as Section[]).map((section) =>
              printable(print.data, section),
            )}
          </article>,
          document.body,
        )}
    </section>
  );
}

export function mountTeacherSupportSummaries(
  host: HTMLElement,
  scope: Scope,
  active: () => boolean,
) {
  const root = createRoot(host);
  let stopped = false;
  const observer = new MutationObserver(() => {
    if (!host.isConnected || !active()) clean();
  });
  function clean() {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    root.unmount();
  }
  observer.observe(document.body, { childList: true, subtree: true });
  root.render(<p>교육 지원 요약을 불러오는 중입니다.</p>);
  void Promise.all([
    scope.client.rpc("portal_teacher_support_summaries", {
      p_project: scope.projectId,
    }),
    scope.client.rpc("portal_teacher_assessment_notes", {
      p_project: scope.projectId,
    }),
  ]).then(([original, assessments]) => {
    if (stopped || !active()) return;
    if (original.error && assessments.error) {
      root.render(<p>승인된 지원 요약을 확인할 수 없습니다.</p>);
      return;
    }
    const summaries = new Map<
      string,
      { name: string; summary?: Fields; notes: string[] }
    >();
    for (const row of (original.data ?? []) as {
      id: string;
      name: string;
      summary: Fields;
    }[])
      summaries.set(row.id, {
        name: row.name,
        summary: row.summary,
        notes: [],
      });
    for (const row of (assessments.data ?? []) as {
      id: string;
      name: string;
      note: string;
    }[]) {
      const item = summaries.get(row.id) ?? { name: row.name, notes: [] };
      item.notes.push(row.note);
      summaries.set(row.id, item);
    }
    root.render(
      <section>
        <h3>담당 학습자 교육 지원 요약</h3>
        {[...summaries].map(([id, row]) => (
          <details key={id}>
            <summary>{row.name}</summary>
            {row.summary && (
              <Summary fields={row.summary} labels={questions.summary} />
            )}
            {row.notes.map((note, i) => (
              <p key={i}>{note}</p>
            ))}
          </details>
        ))}
        {!summaries.size && (
          <p>현재 담당 학습자에게 공유된 지원 요약이 없습니다.</p>
        )}
      </section>,
    );
  });
}
