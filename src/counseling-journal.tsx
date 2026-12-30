import { AssessmentReferences } from "./assessment-materials";
import { EducationGoalLink } from "./education-support-plan";
import { BehaviorObservation } from "./behavior-observation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CounselingStatus } from "./counseling-status";
import {
  choices,
  choicesLabels,
  guides,
  journalToday,
  labels,
  methods,
  minutes,
  narratives,
  statuses,
  triggers,
  types,
  type JournalData,
} from "./counseling-journal-model";
import "./counseling-journal.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Person = { id: string; name: string; number?: string };
type Journal = {
  id: string;
  learnerId: string;
  name: string;
  staff: string;
  assignedStaffName?: string;
  number?: number;
  revision?: number;
  createdAt?: string;
  data: JournalData;
  history?: {
    at: string;
    revision: number;
    staff: string;
    previous: JournalData;
  }[];
};
type Listing = {
  rows: Journal[];
  learners: Person[];
  staff: Person[];
  staffName: string;
  canEdit: boolean;
  canPrint: boolean;
  canSensitive: boolean;
};
type Initial = {
  id: string;
  date?: string;
  type?: string;
  status?: string;
  result?: string;
  nextDate?: string;
  canOpen: boolean;
};
type Reference = {
  rows: Journal[];
  initial: Initial[];
  education?: { goal?: string; summary?: Record<string, string> };
};
type OpenInitial = (id: string, network: boolean) => void;

const str = (data: JournalData, key: string) =>
  typeof data[key] === "string" ? (data[key] as string) : "";
const selected = (data: JournalData, key: string) =>
  Array.isArray(data[key]) ? (data[key] as string[]) : [];
const opts: Record<string, string[]> = {
  type: types,
  method: methods,
  trigger: triggers,
  status: statuses,
  needsSupport: ["예", "아니요", "미확인"],
  needsCounseling: ["예", "아니요", "미확인"],
  completed: ["예", "아니요", "미확인"],
};
const sensitiveLabels: Record<string, string> = {
  strengths: "강점",
  interests: "좋아하는 활동",
  communication: "의사소통",
  methods: "교육방법",
  learning: "학습 지원",
  mobility: "이동 및 생활 지원",
  safety: "안전",
  calm: "정서적 안정",
  facilities: "편의시설",
  goals: "교육 목표",
};
const safeDate = (value?: string) => (value ? value.slice(0, 10) : "—");

function RecordContent({
  record,
  staffChoices = [],
}: {
  record: Journal;
  staffChoices?: Person[];
}) {
  const elapsed = minutes(str(record.data, "start"), str(record.data, "end"));
  return (
    <dl className="journal-facts">
      <div>
        <dt>상담번호</dt>
        <dd>{record.number ?? "저장 시 생성"}</dd>
      </div>
      <div>
        <dt>학습자</dt>
        <dd>{record.name}</dd>
      </div>
      <div>
        <dt>상담 담당자</dt>
        <dd>{record.staff}</dd>
      </div>
      <div>
        <dt>작성일</dt>
        <dd>{safeDate(record.createdAt)}</dd>
      </div>
      {Object.entries(labels).map(([key, label]) => {
        const value = record.data[key];
        if (!value || (Array.isArray(value) && !value.length)) return null;
        return (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {key === "assignedStaff"
                ? (staffChoices.find((person) => person.id === value)?.name ??
                  record.assignedStaffName ??
                  value)
                : Array.isArray(value)
                  ? value.join(" · ")
                  : value}
            </dd>
          </div>
        );
      })}
      {elapsed !== undefined && (
        <div>
          <dt>총 상담시간</dt>
          <dd>{elapsed}분</dd>
        </div>
      )}
    </dl>
  );
}
function ReferencePanel({
  data,
  openInitial,
}: {
  data: Reference;
  openInitial: OpenInitial;
}) {
  return (
    <aside className="counsel-panel journal-reference">
      <h4>이전 상담과 교육 지원 참고</h4>
      {data.education?.goal && <p>기존 교육 목표 · {data.education.goal}</p>}
      {data.education?.summary && (
        <dl className="journal-facts">
          {Object.entries(data.education.summary).map(([key, value]) => (
            <div key={key}>
              <dt>{sensitiveLabels[key] ?? key}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ul>
        {data.initial.map((row) => (
          <li key={row.id}>
            <strong>
              {row.date || "날짜 미확인"} · {row.type || "초기상담"} ·{" "}
              {row.status || "진행 중"}
            </strong>
            {row.result && (
              <p>
                {row.result}
                {row.nextDate && ` · 다음 상담 ${row.nextDate}`}
              </p>
            )}
            {row.canOpen && (
              <div className="wait-tools">
                <button
                  type="button"
                  onClick={() => openInitial(row.id, false)}
                >
                  초기상담 기록
                </button>
                <button type="button" onClick={() => openInitial(row.id, true)}>
                  가계도·생태도 변경
                </button>
              </div>
            )}
          </li>
        ))}
        {data.rows.map((row) => (
          <li key={row.id}>
            <strong>
              {str(row.data, "date")} ·{" "}
              {selected(row.data, "topics").join(" · ") || "주제 미작성"}
            </strong>
            <p>{selected(row.data, "results").join(" · ") || "결과 미작성"}</p>
            {str(row.data, "plan") && (
              <p>추후 조치 · {str(row.data, "plan")}</p>
            )}
          </li>
        ))}
      </ul>
      {!data.initial.length && !data.rows.length && (
        <p>연결된 이전 상담기록이 없습니다.</p>
      )}
    </aside>
  );
}
function Editor({
  record,
  listing,
  staffChoices,
  busy,
  change,
  changeLearner,
  save,
  close,
  reference,
  openInitial,
}: {
  record: Journal;
  listing: Listing;
  staffChoices: Person[];
  busy: boolean;
  change: (key: string, value: string | string[]) => void;
  changeLearner: (id: string) => void;
  save: (status?: string) => void;
  close: () => void;
  reference?: Reference;
  openInitial: OpenInitial;
}) {
  const data = record.data;
  function field(key: string, inputType = "text") {
    return (
      <label key={key}>
        {labels[key as keyof typeof labels]}
        {opts[key] ? (
          <select
            value={str(data, key)}
            onChange={(e) => change(key, e.target.value)}
          >
            {key !== "status" && <option value="">선택</option>}
            {opts[key].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        ) : (
          <input
            type={inputType}
            value={str(data, key)}
            maxLength={3500}
            required={key === "date"}
            onChange={(e) => change(key, e.target.value)}
          />
        )}
      </label>
    );
  }
  function group(key: keyof typeof choices) {
    const values = selected(data, key);
    return (
      <fieldset className="journal-pills">
        <legend>{choicesLabels[key]}</legend>
        {choices[key].map((value) => (
          <label key={value}>
            <input
              type="checkbox"
              checked={values.includes(value)}
              onChange={(e) =>
                change(
                  key,
                  e.target.checked
                    ? [...values, value]
                    : values.filter((item) => item !== value),
                )
              }
            />
            <span>{value}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  function note(key: keyof typeof narratives) {
    const prompts: Partial<Record<keyof typeof narratives, string>> = {
      voice: "학습자가 직접 이야기한 내용을 적어 주세요.",
      supporterVoice: "누가 어떤 이야기를 했는지 구분해 적어 주세요.",
      observation: "직접 관찰한 행동과 반응을 적어 주세요.",
      opinion: "확인한 사실을 바탕으로 필요한 지원 방향을 적어 주세요.",
    };
    return (
      <label key={key}>
        {narratives[key]}
        <textarea
          rows={3}
          maxLength={3500}
          value={str(data, key)}
          placeholder={prompts[key]}
          onChange={(e) => change(key, e.target.value)}
        />
      </label>
    );
  }
  const elapsed = minutes(str(data, "start"), str(data, "end"));
  return (
    <div className="journal-editor">
      <form
        className="counsel-panel"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="journal-heading">
          <h3>{record.number ? "상담일지 수정" : "상담일지 작성"}</h3>
          <CounselingStatus label={str(data, "status") || "임시저장"} />
        </div>
        <fieldset disabled={busy}>
          <h4>상담 기본정보</h4>
          <div className="journal-fields">
            <label>
              학습자
              <select
                required
                value={record.learnerId}
                disabled={
                  Boolean(record.number) || listing.learners.length === 1
                }
                onChange={(e) => changeLearner(e.target.value)}
              >
                <option value="">학습자 선택</option>
                {listing.learners.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name} · {person.number || "번호 미확인"}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <strong>등록 정보</strong>
              <p>
                {record.number
                  ? `상담번호 ${record.number}`
                  : "저장 시 상담번호 생성"}{" "}
                · {record.staff || listing.staffName}
              </p>
            </div>
            {field("date", "date")}
            {field("type")}
            {field("start", "time")}
            {field("end", "time")}
            <p>총 상담시간 {elapsed === undefined ? "—" : `${elapsed}분`}</p>
            {field("place")}
            {field("method")}
            {field("trigger")}
          </div>
          {group("participants")}
          <h4>상담 주제와 질문 가이드</h4>
          {group("topics")}
          {selected(data, "topics").length > 0 && (
            <aside className="journal-guide">
              <p>대화에 필요한 질문만 골라 사용하세요.</p>
              {selected(data, "topics").map((topic) => (
                <section key={topic}>
                  <h5>{topic} 질문 가이드</h5>
                  <ul>
                    {guides[topic]?.map((question) => (
                      <li key={question}>{question}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </aside>
          )}
          <h4>상담 내용</h4>
          <div className="journal-notes">
            {(
              [
                "reason",
                "voice",
                "supporterVoice",
                "content",
                "observation",
                "opinion",
              ] as const
            ).map(note)}
          </div>
          <h4>상담 개입 및 지원</h4>
          {group("interventions")}
          {note("interventionDetails")}
          <h4>상담 결과</h4>
          {group("results")}
          {note("response")}
          <h4>추후 조치와 상담계획</h4>
          {group("followups")}
          <div className="journal-fields">
            {field("needsSupport")}
            {field("needsCounseling")}
            {field("nextDate", "date")}
            {field("dueDate", "date")}
            <label>
              추후 조치 담당 직원
              <select
                value={str(data, "assignedStaff")}
                onChange={(e) => change("assignedStaff", e.target.value)}
              >
                <option value="">미지정</option>
                {staffChoices.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </select>
            </label>
            {field("completed")}
            {field("status")}
          </div>
          <div className="journal-notes">
            {note("plan")}
            {note("checks")}
          </div>
          {listing.canSensitive && (
            <details className="journal-restricted">
              <summary>별도 권한으로 보호되는 기록</summary>
              {note("sensitive")}
            </details>
          )}
          <div className="wait-tools">
            <button
              type="button"
              disabled={!record.learnerId || !str(data, "date")}
              onClick={() => save("임시저장")}
            >
              임시저장
            </button>
            <button type="submit" disabled={!record.learnerId}>
              상담일지 저장
            </button>
            <button type="button" onClick={close}>
              닫기
            </button>
          </div>
        </fieldset>
      </form>
      {reference && (
        <ReferencePanel data={reference} openInitial={openInitial} />
      )}
    </div>
  );
}

export function CounselingJournal({
  scope,
  active,
  learnerId,
  openInitial,
}: {
  scope: Scope;
  active: () => boolean;
  learnerId?: string;
  openInitial: OpenInitial;
}) {
  const [listing, setListing] = useState<Listing>();
  const [record, setRecord] = useState<Journal>();
  const [editing, edit] = useState(false);
  const [reference, ref] = useState<Reference>();
  const [followStaff, setFollowStaff] = useState<Person[]>([]);
  const [learnerSensitive, allowSensitive] = useState(false);
  const [filters, filter] = useState<Record<string, string>>({});
  const [printData, print] = useState<Journal[]>();
  const [busy, loading] = useState(false);
  const [error, fail] = useState("");
  const [message, say] = useState("");
  const [includeSensitive, include] = useState(false);
  const pending = useRef(false);
  async function rpc<T>(
    action: string,
    id?: string,
    data: Record<string, unknown> = {},
  ): Promise<T> {
    const result = await scope.client.rpc("portal_counseling_journal_manage", {
      p_project: scope.projectId,
      p_action: action,
      p_id: id ?? null,
      p_data: data,
    });
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    if (result.error)
      throw Error(
        result.error.code === "42501"
          ? "담당 학습자 범위와 상담일지 권한을 확인해 주세요."
          : result.error.code === "P0001"
            ? result.error.message
            : "상담일지 요청을 처리할 수 없습니다.",
      );
    return result.data as T;
  }
  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    loading(true);
    fail("");
    say("");
    try {
      await work();
    } catch (e) {
      if (active()) fail((e as Error).message);
    } finally {
      pending.current = false;
      if (active()) loading(false);
    }
  }
  const refresh = async () => setListing(await rpc<Listing>("list", learnerId));
  useEffect(() => {
    void run(refresh);
  }, [learnerId]);
  useEffect(() => {
    if (!printData) return;
    const clear = () => print(undefined);
    window.addEventListener("afterprint", clear, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", clear);
  }, [printData]);
  const focusLearner = record?.learnerId || learnerId;
  useEffect(() => {
    ref(undefined);
    setFollowStaff([]);
    allowSensitive(false);
    if (!focusLearner) return;
    let current = true;
    void Promise.all([
      rpc<Reference>("reference", focusLearner),
      rpc<Listing>("list", focusLearner),
    ]).then(
      ([r, l]) => {
        if (current) {
          ref(r);
          setFollowStaff(l.staff);
          allowSensitive(l.canSensitive);
        }
      },
      (e) => {
        if (current && active()) fail(e.message);
      },
    );
    return () => {
      current = false;
    };
  }, [focusLearner]);
  const rows = (listing?.rows ?? []).filter((row) => {
    const date = str(row.data, "date");
    return (
      row.name.includes(filters.name?.trim() ?? "") &&
      row.staff.includes(filters.staff?.trim() ?? "") &&
      (!filters.type || str(row.data, "type") === filters.type) &&
      (!filters.topic ||
        selected(row.data, "topics").includes(filters.topic)) &&
      (!filters.from || date >= filters.from) &&
      (!filters.to || date <= filters.to) &&
      (!filters.pending ||
        (str(row.data, "completed") !== "예" &&
          (Boolean(str(row.data, "dueDate")) ||
            selected(row.data, "followups").length > 0)))
    );
  });
  function begin() {
    if (!listing) return;
    const id =
      learnerId ??
      (listing.learners.length === 1 ? listing.learners[0].id : "");
    setRecord({
      id: crypto.randomUUID(),
      learnerId: id,
      name: listing.learners.find((p) => p.id === id)?.name ?? "",
      staff: listing.staffName,
      data: { date: journalToday(), status: "임시저장" },
    });
    edit(true);
  }
  function save(status?: string) {
    if (!record) return;
    void run(async () => {
      await rpc("save", record.id, {
        learnerId: record.learnerId,
        revision: record.revision ?? 0,
        body: status ? { ...record.data, status } : record.data,
      });
      setRecord(await rpc<Journal>("open", record.id));
      edit(false);
      await refresh();
      say("상담일지를 저장했습니다.");
    });
  }
  return (
    <section className="wait-management counseling-journal">
      <div className="journal-heading">
        <h3>{learnerId ? "학습자 상담 이력" : "상담일지 목록"}</h3>
        {!record && listing?.canEdit && (
          <button disabled={busy || !listing.learners.length} onClick={begin}>
            신규 상담일지 작성
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? "처리 중…" : message}</p>
      {learnerId && reference && !record && (
        <ReferencePanel
          data={{ ...reference, rows: [] }}
          openInitial={openInitial}
        />
      )}
      {!record && (
        <>
          <div className="journal-fields counsel-panel">
            {Object.entries({
              name: "성명",
              staff: "담당자",
              from: "상담 기간 시작",
              to: "상담 기간 끝",
            }).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  type={key === "from" || key === "to" ? "date" : "search"}
                  value={filters[key] ?? ""}
                  onChange={(e) =>
                    filter({ ...filters, [key]: e.target.value })
                  }
                />
              </label>
            ))}
            {(["type", "topic"] as const).map((key) => (
              <label key={key}>
                {key === "type" ? "상담 유형" : "상담 주제"}
                <select
                  value={filters[key] ?? ""}
                  onChange={(e) =>
                    filter({ ...filters, [key]: e.target.value })
                  }
                >
                  <option value="">전체</option>
                  {(key === "type" ? types : Object.keys(guides)).map(
                    (item) => (
                      <option key={item}>{item}</option>
                    ),
                  )}
                </select>
              </label>
            ))}
            <label className="journal-check">
              <input
                type="checkbox"
                checked={Boolean(filters.pending)}
                onChange={(e) =>
                  filter({ ...filters, pending: e.target.checked ? "yes" : "" })
                }
              />
              미완료 조치만 보기
            </label>
            <button type="button" onClick={() => filter({})}>
              검색 초기화
            </button>
          </div>
          <div className="wait-tables">
            <table>
              <thead>
                <tr>
                  {[
                    "상담일",
                    "학습자 성명",
                    "상담 담당자",
                    "상담 유형",
                    "상담 주제",
                    "상담 결과",
                    "추후 상담 예정일",
                    "진행 상태",
                    "상세보기",
                  ].map((title) => (
                    <th key={title} scope="col">
                      {title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{str(row.data, "date")}</td>
                    <td>{row.name}</td>
                    <td>{row.staff}</td>
                    <td>{str(row.data, "type") || "—"}</td>
                    <td>{selected(row.data, "topics").join(" · ") || "—"}</td>
                    <td>{selected(row.data, "results").join(" · ") || "—"}</td>
                    <td>
                      {str(row.data, "nextDate") || "—"}
                      {str(row.data, "dueDate") &&
                        str(row.data, "completed") !== "예" && (
                          <small>조치 기한 {str(row.data, "dueDate")}</small>
                        )}
                    </td>
                    <td>
                      <CounselingStatus label={str(row.data, "status")} />
                    </td>
                    <td>
                      <button
                        disabled={busy}
                        onClick={() =>
                          void run(async () =>
                            setRecord(await rpc<Journal>("open", row.id)),
                          )
                        }
                      >
                        상세보기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {listing && !rows.length && (
            <p>
              {listing.learners.length
                ? "조건에 맞는 상담일지가 없습니다."
                : "상담일지에 배정된 학습자가 없습니다."}
            </p>
          )}
          {listing?.canPrint && (
            <form
              className="journal-fields counsel-panel"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  const docs = await rpc<Journal[]>(
                    "period",
                    String(f.get("learner")),
                    { from: f.get("from"), to: f.get("to") },
                  );
                  if (docs.length) print(docs);
                  else say("해당 기간에 출력할 기록이 없습니다.");
                });
              }}
            >
              <label>
                출력 학습자
                <select name="learner" required defaultValue={learnerId ?? ""}>
                  <option value="">선택</option>
                  {listing.learners.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.name} · {person.number || "번호 미확인"}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                출력 시작일
                <input
                  name="from"
                  type="date"
                  required
                  defaultValue={filters.from}
                />
              </label>
              <label>
                출력 종료일
                <input
                  name="to"
                  type="date"
                  required
                  defaultValue={filters.to}
                />
              </label>

              <button disabled={busy}>기간별 상담기록 출력</button>
            </form>
          )}
        </>
      )}
      {record &&
        listing &&
        (editing ? (
          <Editor
            record={record}
            listing={{ ...listing, canSensitive: learnerSensitive }}
            staffChoices={followStaff}
            busy={busy}
            reference={reference}
            openInitial={openInitial}
            close={() => {
              edit(false);
              setRecord(undefined);
            }}
            save={save}
            change={(key, value) =>
              setRecord({ ...record, data: { ...record.data, [key]: value } })
            }
            changeLearner={(id) =>
              setRecord({
                ...record,
                learnerId: id,
                name: listing.learners.find((p) => p.id === id)?.name ?? "",
                data: { date: journalToday(), status: "임시저장" },
              })
            }
          />
        ) : (
          <div className="journal-editor">
            <section className="counsel-panel">
              <div className="wait-tools">
                <button
                  onClick={() => {
                    setRecord(undefined);
                    include(false);
                  }}
                >
                  목록으로
                </button>
                {listing.canEdit && (
                  <button onClick={() => edit(true)}>수정</button>
                )}
                {listing.canPrint && (
                  <>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () =>
                          print([
                            await rpc<Journal>("print", record.id, {
                              includeSensitive,
                            }),
                          ]),
                        )
                      }
                    >
                      A4 출력
                    </button>
                    {learnerSensitive && (
                      <label className="journal-check">
                        <input
                          type="checkbox"
                          checked={includeSensitive}
                          onChange={(e) => include(e.target.checked)}
                        />
                        별도 보호 기록 포함
                      </label>
                    )}
                  </>
                )}
              </div>
              <RecordContent record={record} staffChoices={followStaff} />
              <AssessmentReferences
                key={record.id + "material"}
                scope={scope}
                active={active}
                kind="journal"
                id={record.id}
              />
              <EducationGoalLink
                key={record.id}
                scope={scope}
                active={active}
                learnerId={record.learnerId}
                kind="journal"
                sourceId={record.id}
              />
              <ObservationReference
                key={record.id}
                record={record}
                scope={scope}
                active={active}
              />

              {record.history?.length ? (
                <details>
                  <summary>상담일지 수정 이력</summary>
                  <ul>
                    {record.history.map((item) => (
                      <li key={item.revision}>
                        <details>
                          <summary>
                            {item.at.slice(0, 16).replace("T", " ")} ·{" "}
                            {item.staff} · 이전 버전 {item.revision}
                          </summary>
                          <RecordContent
                            record={{ ...record, data: item.previous }}
                            staffChoices={followStaff}
                          />
                        </details>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>
            {reference && (
              <ReferencePanel data={reference} openInitial={openInitial} />
            )}
          </div>
        ))}
      {printData &&
        createPortal(
          <article className="counseling-journal-print">
            {printData.map((item) => (
              <section key={item.id}>
                <h1>화순장애인평생교육원 상담일지</h1>
                <RecordContent
                  record={item}
                  staffChoices={
                    followStaff.length ? followStaff : listing?.staff
                  }
                />
              </section>
            ))}
          </article>,
          document.body,
        )}
    </section>
  );
}

function ObservationReference({
  record,
  scope,
  active,
}: {
  record: Journal;
  scope: Scope;
  active: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>행동관찰일지 연결</summary>
      {open && (
        <BehaviorObservation
          scope={scope}
          active={active}
          learnerId={record.learnerId}
          initialJournal={record.id}
        />
      )}
    </details>
  );
}

export function mountCounselingJournal(
  host: HTMLElement,
  getScope: () => Scope | null,
  openInitial: OpenInitial,
) {
  const scope = getScope();
  if (!scope) {
    host.textContent =
      "상담 담당 직원 계정으로 접속하면 담당 학습자의 상담일지를 작성하고 조회할 수 있습니다.";
    return;
  }
  const root = createRoot(host);
  const active = () =>
    host.isConnected &&
    getScope()?.userId === scope.userId &&
    getScope()?.projectId === scope.projectId;
  root.render(
    <CounselingJournal
      scope={scope}
      active={active}
      openInitial={openInitial}
    />,
  );
  const observer = new MutationObserver(() => {
    if (!active()) dispose();
  });
  observer.observe(document.body, { subtree: true, childList: true });
  function dispose() {
    observer.disconnect();
    root.unmount();
  }
  return dispose;
}
