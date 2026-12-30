import { AssessmentReferences } from "./assessment-materials";
import { CounselingOutcome } from "./counseling-outcome";
import { DeepAssessment, NetworkPreview } from "./counseling-deep-assessment";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./waitlist-application.css";
import "./waitlist-management.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Fields = Record<string, string>;
type Section = "basic" | "motivation" | "strengths" | "professional";
type Sections = Partial<Record<Section, Fields>>;
type Row = {
  id?: string;
  waitlistId: string;
  name: string;
  date?: string;
  type?: string;
  staff?: string;
  programs?: string;
  status: string;
  followup?: string;
  nextDate?: string;
};
type Listing = { canEdit: boolean; rows: Row[]; programs: Fields };
type RecordData = {
  id: string;
  waitlistId: string;
  revision: number;
  sections: Sections;
  registration: Fields;
  registrationDate: string;
  consent: Fields;
  staff: string;
  canEdit: boolean;
  history: {
    at: string;
    actor: string;
    data: { before: Sections; after: Sections };
  }[];
};
type Question = {
  key: string;
  label: string;
  kind?: "date" | "time" | "single" | "multi" | "programs";
  options?: string[];
  when?: [string, string];
};
const sectionLabels: Record<Section, string> = {
  basic: "상담 기본정보",
  motivation: "교육원 이용 동기",
  strengths: "개인의 강점 및 흥미",
  professional: "직원 전용 관찰 및 기록",
};
const people = [
  "학습자 본인",
  "가족",
  "활동지원사",
  "법적 대리인",
  "기타 지원인",
];
const sessionTypes = ["신규 등록 초기상담", "재등록 상담", "추가 사정", "기타"];
const missing = ["응답하지 않음", "미확인", "해당 없음"];
const stageNames = [
  "상담 예정",
  "상담 진행 중",
  "임시저장",
  "추가 사정 필요",
  "상담 완료",
  "담당자 검토 완료",
];
const q = (
  key: string,
  label: string,
  kind?: Question["kind"],
  options?: string[],
  when?: Question["when"],
): Question => ({ key, label, kind, options, when });
const questions: Record<Section, Question[]> = {
  basic: [
    q("date", "상담일", "date"),
    q("start", "시작 시간", "time"),
    q("end", "종료 시간", "time"),
    q("place", "상담 장소"),
    q("type", "상담 유형", "single", sessionTypes),
    q("method", "상담 방법", "single", [
      "대면상담",
      "전화상담",
      "비대면상담",
      "기타",
    ]),
    q("participants", "상담 참여자", "multi", people),
    q("source", "주 정보 제공자", "single", [...people, "상담자 관찰"]),
    q("will", "학습자 본인의 의사를 확인했나요?", "single", [
      "확인함",
      "확인하지 않음",
    ]),
    q("support", "의사결정이나 의사소통을 도왔나요?", "single", [
      "지원함",
      "지원하지 않음",
    ]),
  ],
  motivation: [
    q("reasons", "교육원에 다니고 싶은 이유는 무엇인가요?", "multi", [
      "새로운 것을 배우고 싶어요.",
      "친구를 사귀고 싶어요.",
      "취미생활을 하고 싶어요.",
      "집 밖에서 다양한 활동을 하고 싶어요.",
      "일상생활에 도움이 되는 것을 배우고 싶어요.",
      "취업에 도움이 되는 기술을 배우고 싶어요.",
      "건강을 관리하고 싶어요.",
      "규칙적인 생활을 하고 싶어요.",
      "자신감을 키우고 싶어요.",
      "가족이나 주변 사람의 권유로 왔어요.",
      "아직 잘 모르겠어요.",
      "기타",
    ]),
    q("otherReason", "다른 이유가 있나요?", undefined, undefined, [
      "reasons",
      "기타",
    ]),
    q("learn", "평소에 배우고 싶었던 것이 있나요?"),
    q("programs", "희망 교육프로그램", "programs"),
    q("time", "교육원에서 어떤 시간을 보내고 싶으세요?"),
    q("enjoyed", "다른 교육기관에서 즐겁게 참여한 활동이 있나요?"),
    q("difficult", "참여하기 어려웠던 활동이 있나요?"),
    q("memorable", "기억에 남는 경험이 있나요?"),
    q("stopped", "이용을 중단했다면 어떤 이유였나요? (선택)"),
    q("currentAgency", "지금 이용하고 있는 다른 기관이 있나요?"),
    q("worries", "교육원 생활에서 걱정되는 부분이 있나요?", "multi", [
      "새로운 사람을 만나는 것",
      "수업 내용을 이해하는 것",
      "다른 학습자와 어울리는 것",
      "이동 및 교통",
      "건강 및 체력",
      "새로운 환경에 적응하는 것",
      "특별히 걱정되는 부분 없음",
      "기타",
      "상담 시 이야기하고 싶음",
    ]),
    q("otherWorry", "어떤 점이 걱정되나요?", undefined, undefined, [
      "worries",
      "기타",
    ]),
  ],
  strengths: [
    q("interests", "평소에 어떤 활동을 좋아하시나요?", "multi", [
      "음악 듣기 및 노래",
      "그림 그리기 및 색칠하기",
      "만들기 활동",
      "운동",
      "컴퓨터",
      "스마트폰",
      "독서",
      "글쓰기",
      "영화 및 영상 감상",
      "요리 및 커피 만들기",
      "산책 및 야외활동",
      "사람들과 이야기하기",
      "기타",
    ]),
    q("otherInterest", "어떤 활동을 더 좋아하시나요?", undefined, undefined, [
      "interests",
      "기타",
    ]),
    q("goodAt", "자신이 잘한다고 생각하는 것은 무엇인가요?"),
    q("praise", "다른 사람에게 칭찬받았던 경험이 있나요?"),
    q("independent", "혼자서 잘할 수 있는 일은 무엇인가요?"),
    q("challenge", "새롭게 도전해보고 싶은 것이 있나요?"),
  ],
  professional: [
    q("learner", "학습자 본인의 이야기"),
    q("family", "가족의 이야기"),
    q("supporter", "활동지원사·기타 지원인의 이야기"),
    q("observation", "상담자가 관찰한 사실"),
    q("strengths", "학습자의 주요 강점"),
    q("interests", "관심 분야"),
    q("success", "성공 경험"),
    q("motivation", "학습 동기를 높이는 요소"),
    q("resources", "교육에 활용할 수 있는 개인적 자원"),
  ],
};
const split = (value?: string) => (value || "").split("|").filter(Boolean);
const date = (value: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(value),
  );
const dateTime = (value: string) =>
  new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
function age(birth?: string) {
  const today = date(new Date().toISOString());
  return birth
    ? Number(today.slice(0, 4)) -
        Number(birth.slice(0, 4)) -
        Number(today.slice(5) < birth.slice(5))
    : undefined;
}
function programNames(value: string | undefined, programs: Fields) {
  return split(value)
    .map((key) => programs[key] || key)
    .join(", ");
}

function Questions({
  section,
  values,
  programs,
  update,
}: {
  section: Section;
  values: Fields;
  programs: Fields;
  update: (key: string, value: string) => void;
}) {
  return (
    <>
      {questions[section].map(({ key, label, kind, options, when }) => {
        if (when && !split(values[when[0]]).includes(when[1])) return null;
        const value = values[key] || "";
        if (kind === "programs")
          return (
            <fieldset key={key}>
              <legend>{label}</legend>
              <div className="wait-choices">
                {Object.entries(programs).map(([id, title]) => (
                  <label key={id}>
                    <input
                      type="checkbox"
                      checked={split(value).includes(id)}
                      onChange={(e) =>
                        update(
                          key,
                          (e.target.checked
                            ? [...split(value), id]
                            : split(value).filter((x) => x !== id)
                          ).join("|"),
                        )
                      }
                    />
                    {title}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        if (kind === "single" || kind === "multi")
          return (
            <fieldset key={key}>
              <legend>{label}</legend>
              <div className="wait-choices">
                {(kind === "multi"
                  ? options || []
                  : [...(options || []), ...missing]
                ).map((item) => (
                  <label key={item}>
                    <input
                      type={kind === "single" ? "radio" : "checkbox"}
                      name={section + "-" + key}
                      checked={split(value).includes(item)}
                      onChange={(e) =>
                        update(
                          key,
                          kind === "single"
                            ? item
                            : (e.target.checked
                                ? [
                                    ...split(value).filter(
                                      (x) => !missing.includes(x),
                                    ),
                                    item,
                                  ]
                                : split(value).filter((x) => x !== item)
                              ).join("|"),
                        )
                      }
                    />
                    {item}
                  </label>
                ))}
                {kind === "multi" &&
                  missing.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={value === item}
                      onClick={() => update(key, value === item ? "" : item)}
                    >
                      {item}
                    </button>
                  ))}
                {value && (
                  <button type="button" onClick={() => update(key, "")}>
                    선택 지우기
                  </button>
                )}
              </div>
            </fieldset>
          );
        return (
          <div key={key} className="counseling-question">
            <label className="wait-field">
              {label}
              {kind === "date" || kind === "time" ? (
                <input
                  type={kind}
                  value={value}
                  onChange={(e) => update(key, e.target.value)}
                />
              ) : (
                <textarea
                  maxLength={2000}
                  rows={2}
                  value={value}
                  onChange={(e) => update(key, e.target.value)}
                />
              )}
            </label>
            {!kind && section !== "professional" && (
              <div className="wait-actions">
                {missing.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={value === item}
                    onClick={() => update(key, value === item ? "" : item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

function SharedQuestions({
  section,
  values,
  programs,
  experience,
  busy,
  error,
  update,
  save,
  move,
  close,
}: {
  section: "motivation" | "strengths";
  values: Fields;
  programs: Fields;
  experience: Fields;
  busy: boolean;
  error: string;
  update: (key: string, value: string) => void;
  save?: () => void;
  move: () => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    dialog.current?.scrollTo(0, 0);
    dialog.current?.querySelector("h2")?.focus();
  }, [section]);
  return (
    <div className="waitlist">
      <dialog
        ref={dialog}
        aria-labelledby="counseling-shared-title"
        onCancel={(e) => e.preventDefault()}
      >
        <div className="wait-content">
          <p>{section === "motivation" ? 1 : 2} / 2 · 함께 보는 질문</p>
          <h2 tabIndex={-1} id="counseling-shared-title">
            {sectionLabels[section]}
          </h2>
          <p>답하기 어려운 질문은 건너뛰어도 괜찮아요.</p>
          {section === "motivation" &&
            ["experience", "institution", "using", "activity"].some(
              (k) => experience[k],
            ) && (
              <p>
                등록원서에 적은 교육 경험 ·{" "}
                {["experience", "institution", "using", "activity"]
                  .map((k) => split(experience[k]).join(", "))
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          {error && <p role="alert">{error}</p>}
          <fieldset disabled={busy}>
            <Questions
              section={section}
              values={values}
              programs={programs}
              update={update}
            />
            <div className="wait-actions">
              <button type="button" onClick={move}>
                {section === "motivation" ? "다음 영역" : "이전 영역"}
              </button>
              <button type="button" disabled={!save} onClick={save}>
                이 영역 저장
              </button>
              <button type="button" onClick={close}>
                질문 화면 닫기
              </button>
            </div>
          </fieldset>
        </div>
      </dialog>
    </div>
  );
}

function Counseling({
  scope,
  active,
  initialId,
  initialNetwork = false,
}: {
  scope: Scope;
  initialId?: string;
  initialNetwork?: boolean;
  active: () => boolean;
}) {
  const [list, setList] = useState<Listing>();
  const [outcome, showOutcome] = useState(false);
  const [deep, showDeep] = useState<
    "disability" | "daily" | "emotional" | "counseling" | undefined
  >(initialNetwork ? "counseling" : undefined);
  const [record, setRecord] = useState<RecordData>();
  const [sections, setSections] = useState<Sections>({});
  const [selected, select] = useState<Section>("basic");
  const [shared, share] = useState<"motivation" | "strengths">();
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [success, say] = useState("");
  const [filters, filter] = useState<Fields>({});
  const pending = useRef(false);
  const programs = list?.programs ?? {};
  async function rpc(
    action: string,
    id?: string,
    data: Record<string, unknown> = {},
  ) {
    const result = await scope.client.rpc("portal_initial_counseling_manage", {
      p_project: scope.projectId,
      p_action: action,
      p_id: id ?? null,
      p_data: data,
    });
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    if (result.error)
      throw Error(
        result.error.code === "42501"
          ? "초기상담 접근 권한을 확인해 주세요."
          : result.error.code === "P0001"
            ? result.error.message
            : "상담 요청을 처리하지 못했습니다. 입력값과 연결 상태를 확인해 주세요.",
      );
    return result.data;
  }
  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    fail("");
    say("");
    try {
      await work();
    } catch (e) {
      if (active()) fail((e as Error).message);
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
  }
  async function refresh() {
    setList(await rpc("list"));
  }
  useEffect(() => {
    void run(async () => {
      await refresh();
      if (initialId) {
        const data = (await rpc("open", initialId)) as RecordData;
        setRecord(data);
        setSections(data.sections);
      }
    });
  }, []);
  function open(action: "open" | "start", id: string) {
    void run(async () => {
      const data = (await rpc(action, id)) as RecordData;
      setRecord(data);
      setSections(data.sections);
      select("basic");
    });
  }
  function set(section: Section, key: string, value: string) {
    setSections((old) => {
      const next = { ...old[section], [key]: value };
      if (
        section === "motivation" &&
        key === "reasons" &&
        !split(value).includes("기타")
      )
        delete next.otherReason;
      if (
        section === "motivation" &&
        key === "worries" &&
        !split(value).includes("기타")
      )
        delete next.otherWorry;
      if (
        section === "strengths" &&
        key === "interests" &&
        !split(value).includes("기타")
      )
        delete next.otherInterest;
      return { ...old, [section]: next };
    });
  }
  function save(only?: Section) {
    if (!record?.canEdit) return;
    const patch = only ? { [only]: sections[only] ?? {} } : sections;
    if (!Object.keys(patch).length) {
      say("저장할 내용이 없습니다.");
      return;
    }
    void run(async () => {
      const stored = (await rpc("save", record.id, {
        revision: record.revision,
        sections: patch,
      })) as RecordData;
      setRecord(stored);
      say(
        only
          ? "이 영역의 기록을 저장했습니다."
          : "상담기록을 임시저장했습니다.",
      );
    });
  }
  const rows =
    list?.rows.filter(
      (r) =>
        (!filters.name || r.name?.includes(filters.name.trim())) &&
        (!filters.from || (r.date && r.date >= filters.from)) &&
        (!filters.to || (r.date && r.date <= filters.to)) &&
        (!filters.staff || r.staff === filters.staff) &&
        (!filters.type || r.type === filters.type) &&
        (!filters.status || r.status === filters.status),
    ) ?? [];
  function filterField(key: string, label: string, options?: string[]) {
    return (
      <label>
        {label}
        {options ? (
          <select
            value={filters[key] || ""}
            onChange={(e) => filter({ ...filters, [key]: e.target.value })}
          >
            <option value="">전체</option>
            {options.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        ) : (
          <input
            type={key === "name" ? "search" : "date"}
            value={filters[key] || ""}
            onChange={(e) => filter({ ...filters, [key]: e.target.value })}
          />
        )}
      </label>
    );
  }
  function historySection(section: string, data: Fields) {
    return (
      <dl>
        {Object.entries(data).map(([k, v]) => (
          <div key={k}>
            <dt>
              {questions[section as Section]?.find((x) => x.key === k)?.label ||
                k}
            </dt>
            <dd>
              {k === "programs"
                ? programNames(v, programs)
                : split(v).join(", ")}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <section className="wait-management">
      <p role="status">{error || (busy ? "처리 중…" : success)}</p>
      {!record && list && (
        <>
          <div className="wait-fields">
            {filterField("name", "성명")}
            {filterField("from", "상담 기간 시작")}
            {filterField("to", "상담 기간 끝")}
            {filterField("staff", "상담 담당자", [
              ...new Set(
                list.rows.map((r) => r.staff).filter((v): v is string => !!v),
              ),
            ])}
            {filterField("type", "상담 유형", sessionTypes)}
            {filterField("status", "상담 진행 상태", stageNames)}
            <button onClick={() => filter({})}>검색 초기화</button>
          </div>
          <div className="wait-tables">
            <table>
              <thead>
                <tr>
                  {[
                    "성명",
                    "대기번호",
                    "상담 유형",
                    "상담일",
                    "상담 담당자",
                    "희망 교육프로그램",
                    "상담 진행 상태",
                    "추후 조치사항",
                    "다음 상담 예정일",
                    "상세보기",
                  ].map((x) => (
                    <th key={x} scope="col">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id ?? r.waitlistId}>
                    <td>{r.name}</td>
                    <td>{r.waitlistId}</td>
                    <td>{r.type || "—"}</td>
                    <td>{r.date || "—"}</td>
                    <td>{r.staff || "—"}</td>
                    <td>{programNames(r.programs, programs) || "—"}</td>
                    <td>{r.status}</td>
                    <td>{r.followup || "—"}</td>
                    <td>{r.nextDate || "—"}</td>
                    <td>
                      {r.id && (
                        <button
                          disabled={busy}
                          onClick={() => open("open", r.id!)}
                        >
                          상세보기
                        </button>
                      )}
                      {list.canEdit && (
                        <button
                          disabled={busy}
                          onClick={() => open("start", r.waitlistId)}
                        >
                          {r.id ? "추가 상담 기록 만들기" : "상담 시작"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p>조건에 맞는 상담 기록이 없습니다.</p>}
        </>
      )}
      {record && (
        <>
          <div className="wait-tools">
            <button
              disabled={busy}
              onClick={() => {
                showDeep(undefined);
                showOutcome(false);
                setRecord(undefined);
                setSections({});
                share(undefined);
                void run(refresh);
              }}
            >
              목록으로
            </button>
            <h3>{record.registration.name}</h3>
            <AssessmentReferences
              key={record.id}
              scope={scope}
              active={active}
              kind="initial"
              id={record.id}
            />
            <button
              type="button"
              aria-expanded={deep === "disability"}
              onClick={() =>
                showDeep(deep === "disability" ? undefined : "disability")
              }
            >
              장애·건강 및 지지체계
            </button>
            <button
              type="button"
              aria-expanded={deep === "daily"}
              onClick={() => showDeep(deep === "daily" ? undefined : "daily")}
            >
              일상생활·의사소통·기초학습
            </button>
            <button
              type="button"
              aria-expanded={deep === "emotional"}
              onClick={() =>
                showDeep(deep === "emotional" ? undefined : "emotional")
              }
            >
              정서·사회적 관계 및 이동·교육환경
            </button>
            <button
              type="button"
              aria-expanded={deep === "counseling"}
              onClick={() =>
                showDeep(deep === "counseling" ? undefined : "counseling")
              }
            >
              가계도·생태도 질문
            </button>
            {record.canEdit && (
              <button disabled={busy} onClick={() => share("motivation")}>
                학습자와 함께 보는 질문
              </button>
            )}
          </div>
          <button
            type="button"
            aria-expanded={outcome}
            onClick={() => showOutcome(!outcome)}
          >
            교육 목표·종합사정 및 상담 결과
          </button>
          {outcome && (
            <CounselingOutcome
              key={record.id}
              scope={scope}
              id={record.id}
              active={active}
            />
          )}
          {deep && (
            <DeepAssessment
              key={record.id + deep}
              initialSection={deep}
              scope={scope}
              id={record.id}
              active={active}
            />
          )}
          <dl>
            {Object.entries({
              상담번호: record.id,
              대기번호: record.waitlistId,
              "상담 담당자": record.staff,
              생년월일: record.registration.birthDate,
              "만 나이": age(record.registration.birthDate),
              장애유형: record.registration.disability,
              장애정도: record.registration.severity,
              "등록 신청일": date(record.registrationDate),
              "희망 교육프로그램": programNames(
                record.registration.programs,
                programs,
              ),
              "참여 가능 요일 및 시간": split(record.registration.slots).join(
                ", ",
              ),
              "활동지원 서비스": record.registration.service,
              "개인정보 처리": record.consent.privacy,
              "민감정보 처리": record.consent.sensitive,
            }).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {!record.canEdit && (
            <p>
              등록 개인정보 처리 동의 및 수정 권한이 확인된 경우 상담을 작성할
              수 있습니다.
            </p>
          )}
          <div className="counsel-detail-grid counsel-assessment">
            <nav className="wait-tools" aria-label="상담 영역">
              {Object.entries(sectionLabels).map(([key, title]) => (
                <button
                  key={key}
                  aria-pressed={selected === key}
                  onClick={() => select(key as Section)}
                >
                  {title} ·{" "}
                  {record.sections[key as Section] ? "저장됨" : "미작성"}
                </button>
              ))}
            </nav>
            <section className="counsel-panel">
              <h4>{sectionLabels[selected]}</h4>
              {selected === "professional" && (
                <p>
                  본인 진술, 가족과 지원인의 진술, 상담자의 관찰을 구분해
                  주세요. 장애·건강, 가족의 민감한 사정은 이 단계의 기록에
                  입력하지 마세요.
                </p>
              )}
              {selected === "motivation" && (
                <p>
                  등록원서 교육 경험 ·{" "}
                  {["experience", "institution", "using", "activity"]
                    .map((k) => split(record.registration[k]).join(", "))
                    .filter(Boolean)
                    .join(" · ") || "미입력"}
                </p>
              )}
              <fieldset disabled={busy || !record.canEdit}>
                <Questions
                  section={selected}
                  values={sections[selected] ?? {}}
                  programs={programs}
                  update={(k, v) => set(selected, k, v)}
                />
              </fieldset>
              {record.canEdit && (
                <div className="wait-tools">
                  <button disabled={busy} onClick={() => save(selected)}>
                    영역 저장
                  </button>
                  <button disabled={busy} onClick={() => save()}>
                    전체 임시저장
                  </button>
                </div>
              )}
            </section>
          </div>
          <details>
            <summary>수정 이력</summary>
            {record.history.map((entry, i) => (
              <details key={i}>
                <summary>
                  {dateTime(entry.at)} · {entry.actor}
                </summary>
                {Object.entries(entry.data.after).map(([section, after]) => (
                  <section key={section}>
                    <h5>{sectionLabels[section as Section]}</h5>
                    <b>수정 전</b>
                    {historySection(
                      section,
                      entry.data.before[section as Section] ?? {},
                    )}
                    <b>수정 후</b>
                    {historySection(section, after)}
                  </section>
                ))}
              </details>
            ))}
          </details>
          {shared && (
            <SharedQuestions
              section={shared}
              values={sections[shared] ?? {}}
              experience={record.registration}
              programs={programs}
              busy={busy}
              error={error}
              update={(k, v) => set(shared, k, v)}
              save={() => save(shared)}
              move={() =>
                share(shared === "motivation" ? "strengths" : "motivation")
              }
              close={() => {
                share(undefined);
                fail("");
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
function CounselingPreview() {
  const [outcome, showOutcome] = useState(false);
  const [networkExample, showNetworkExample] = useState(false);
  const [deep, showDeep] = useState<
    "disability" | "daily" | "emotional" | "counseling"
  >();
  const [selected, select] = useState<Section>("basic");
  const [shared, share] = useState<"motivation" | "strengths">();
  const [sections, updateSections] = useState<Sections>({});
  const programs: Fields = {};
  function update(section: Section, key: string, value: string) {
    updateSections((old) => ({
      ...old,
      [section]: { ...old[section], [key]: value },
    }));
  }
  return (
    <section className="wait-management waitlist">
      <p>
        로컬에서 화면과 질문을 확인할 수 있습니다. 실제 개인정보를 입력하지
        마세요. 입력값은 저장되지 않습니다.
      </p>
      <button
        type="button"
        aria-expanded={networkExample}
        onClick={() => showNetworkExample(!networkExample)}
      >
        가계도·생태도 미리보기
      </button>
      {networkExample && <NetworkPreview />}
      <div className="counsel-detail-grid counsel-assessment">
        <nav className="wait-tools" aria-label="상담 영역">
          {Object.entries(sectionLabels).map(([key, title]) => (
            <button
              key={key}
              aria-pressed={selected === key}
              onClick={() => select(key as Section)}
            >
              {title}
            </button>
          ))}
        </nav>
        <section className="counsel-panel">
          <button onClick={() => share("motivation")}>
            학습자와 함께 보는 질문
          </button>
          <button
            type="button"
            aria-expanded={deep === "disability"}
            onClick={() =>
              showDeep(deep === "disability" ? undefined : "disability")
            }
          >
            장애·건강 및 지지체계
          </button>
          <button
            type="button"
            aria-expanded={deep === "daily"}
            onClick={() => showDeep(deep === "daily" ? undefined : "daily")}
          >
            일상생활·의사소통·기초학습
          </button>
          <button
            type="button"
            aria-expanded={deep === "emotional"}
            onClick={() =>
              showDeep(deep === "emotional" ? undefined : "emotional")
            }
          >
            정서·사회적 관계 및 이동·교육환경
          </button>
          <button
            type="button"
            aria-expanded={deep === "counseling"}
            onClick={() =>
              showDeep(deep === "counseling" ? undefined : "counseling")
            }
          >
            가계도·생태도 질문
          </button>
          <button
            type="button"
            aria-expanded={outcome}
            onClick={() => showOutcome(!outcome)}
          >
            교육 목표·종합사정 및 상담 결과
          </button>
          {outcome && <CounselingOutcome active={() => true} />}
          {deep && (
            <DeepAssessment
              key={deep}
              initialSection={deep}
              active={() => true}
            />
          )}
          <h4>{sectionLabels[selected]}</h4>
          <Questions
            section={selected}
            values={sections[selected] ?? {}}
            programs={programs}
            update={(key, value) => update(selected, key, value)}
          />
          <div className="wait-tools">
            <button disabled>영역 저장</button>
            <button disabled>전체 임시저장</button>
          </div>
        </section>
      </div>
      {shared && (
        <SharedQuestions
          section={shared}
          values={sections[shared] ?? {}}
          experience={{}}
          programs={programs}
          busy={false}
          error=""
          update={(key, value) => update(shared, key, value)}
          move={() =>
            share(shared === "motivation" ? "strengths" : "motivation")
          }
          close={() => {
            share(undefined);
            updateSections((old) => ({
              basic: old.basic,
              professional: old.professional,
            }));
          }}
        />
      )}
    </section>
  );
}

export function mountInitialCounseling(
  host: HTMLElement,
  getScope: () => Scope | null,
  initialId?: string,
  initialNetwork = false,
) {
  const scope = getScope();
  if (!scope && import.meta.env.DEV) {
    const root = createRoot(host);
    root.render(<CounselingPreview />);
    const observer = new MutationObserver(() => {
      if (!host.isConnected) dispose();
    });
    function dispose() {
      observer.disconnect();
      root.unmount();
    }
    observer.observe(document.body, { childList: true, subtree: true });
    return dispose;
  }
  if (!scope) {
    host.textContent =
      "초기상담 기록은 접근 권한이 있는 직원 계정으로 확인할 수 있습니다.";
    return;
  }
  const root = createRoot(host);
  const active = () => {
    const current = getScope();
    return (
      host.isConnected &&
      current?.projectId === scope.projectId &&
      current?.userId === scope.userId
    );
  };
  root.render(
    <Counseling
      scope={scope}
      active={active}
      initialId={initialId}
      initialNetwork={initialNetwork}
    />,
  );
  const observer = new MutationObserver(() => {
    if (!active()) {
      observer.disconnect();
      root.unmount();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    root.unmount();
  };
}
