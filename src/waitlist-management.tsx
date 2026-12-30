import { loadConsentSummary, type ConsentSummary } from "./consent-summary";
import { useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./waitlist-management.css";

type Answers = Record<string, string>;
type Row = {
  id: string;
  submittedAt: string;
  status: string;
  owner: string | null;
  lastContact: string | null;
  answers: Answers;
};
type Course = {
  id: string;
  name: string;
  capacity: number | null;
  enrolled: number;
  active: boolean;
};
type Entry = {
  id: number;
  kind: string;
  actor: string;
  staff: string;
  at: string;
  data: Answers;
};
type Detail = {
  submittedAt: string;
  policyVersion: string;
  original: Answers;
  events: Entry[];
};
type Listing = {
  rows: Row[];
  programs: Course[];
  privateRead: boolean;
  canEdit: boolean;
  canPrint: boolean;
};
type Scope = { client: SupabaseClient; projectId: string; userId: string };
const stages = [
  "전체 대기자",
  "대기 중",
  "등록 안내",
  "등록 진행 중",
  "연락 불가",
  "등록 보류",
  "정식 등록 완료",
  "대기 취소",
];
const statuses = [
  "대기 중",
  "등록 안내",
  "등록원서 작성 예정",
  "등록원서 작성 완료",
  "초기상담 예정",
  "상담 완료",
  "정식 등록 완료",
  "연락 불가",
  "등록 보류",
  "대기 취소",
];
const registrationStatuses = ["등록 진행 중", ...statuses.slice(2, 5)];
const days = ["월", "화", "수", "목", "금"];
const methods = ["전화", "문자", "방문", "기타"];
const purposes = [
  "대기자 정보 확인",
  "수강 공석 안내",
  "등록원서 작성 안내",
  "상담 일정 안내",
  "등록 의사 확인",
  "기타",
];
const outcomes = [
  "등록 희망",
  "등록 보류",
  "연락 불가",
  "재연락 요청",
  "다른 과목 희망",
  "등록 포기",
  "기타",
];
const labels: Record<string, string> = {
  name: "성명",
  birth: "출생연도",
  city: "시·군",
  town: "읍·면",
  phone: "본인 연락처",
  target: "주 연락 대상",
  contact: "주 연락 대상 연락처",
  method: "연락 방법",
  writer: "작성자",
  disability: "장애분류",
  severity: "장애 정도",
  service: "활동지원 서비스",
  visit: "방문 지원",
  programs: "희망 교육프로그램",
  favorite: "가장 듣고 싶은 수업",
  slots: "참여 가능 요일 및 시간",
  frequency: "주간 희망 참여 횟수",
  start: "이용 희망 시기",
  otherProgram: "기타 희망 프로그램",
  undecided: "희망 과목 결정 여부",
  source: "알게 된 경로",
  sourceDetail: "소개 기관 및 기타 내용",
  notice: "유의사항 확인",
  privacy: "개인정보 동의",
  sensitive: "민감정보 동의",
  signer: "서명자",
  signature: "전자서명",
  counselor: "상담한 사람",
  consultationDate: "상담날짜",
};
const groups = [
  Object.keys(labels).slice(0, 9),
  Object.keys(labels).slice(9, 13),
  Object.keys(labels).slice(13, 20),
  Object.keys(labels).slice(20, -2),
  ["counselor", "consultationDate"],
];
const groupLabels = [
  "기본정보",
  "장애 및 지원정보",
  "교육 희망정보",
  "신청 및 동의정보",
  "상담 기록",
];
const restricted = [
  "birth",
  "city",
  "town",
  "phone",
  "contact",
  "disability",
  "severity",
  "signature",
];
const consent = ["notice", "privacy", "sensitive", "signer", "signature"];
const parts = (s?: string) => (s || "").split("|").filter(Boolean);
const day = (s: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(s),
  );
const stamp = (s: string) =>
  new Date(s).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
const passStatus = (row: Row, status?: string) =>
  !status ||
  status === stages[0] ||
  (status === stages[3]
    ? registrationStatuses.includes(row.status)
    : row.status === status);
const staffLabel = (e: Entry) => e.staff || e.actor;

export function filterWaitlist(rows: Row[], f: Answers) {
  return rows.filter((r) => {
    const a = r.answers;
    return (
      (!f.name || a.name?.includes(f.name.trim())) &&
      (!f.from || day(r.submittedAt) >= f.from) &&
      (!f.to || day(r.submittedAt) <= f.to) &&
      (!f.disability || parts(a.disability).includes(f.disability)) &&
      (!f.severity || a.severity === f.severity) &&
      (!f.program || parts(a.programs).includes(f.program)) &&
      (!f.owner || r.owner === f.owner) &&
      passStatus(r, f.status) &&
      ((!f.weekday && !f.period) ||
        parts(a.slots).some(
          (slot) =>
            (!f.weekday || slot.startsWith(f.weekday + " ")) &&
            (!f.period || slot.endsWith(" " + f.period)),
        ))
    );
  });
}

function Management({
  scope,
  active,
  host,
  openRegistration,
}: {
  scope: Scope | null;
  active: () => boolean;
  host: HTMLElement;
  openRegistration?: (id: string) => void;
}) {
  const [list, setList] = useState<Listing | undefined>(() =>
    scope
      ? undefined
      : {
          rows: [],
          programs: [],
          privateRead: false,
          canEdit: false,
          canPrint: false,
        },
  );
  const [consentSummary, setConsent] = useState<Record<string, ConsentSummary>>(
    {},
  );
  const [filters, setFilters] = useState<Answers>({});
  const [detail, setDetail] = useState<{ id: string; record: Detail }>();
  const [panel, setPanel] = useState("");
  const [noteId, setNoteId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [print, setPrint] = useState<React.ReactNode>();
  async function rpc(
    action: string,
    id?: string,
    data: Record<string, unknown> = {},
  ) {
    if (!scope) throw Error("대기자 관리 권한을 확인해 주세요.");
    const result = await scope.client.rpc("portal_waitlist_manage", {
      p_project: scope.projectId,
      p_action: action,
      p_id: id ?? null,
      p_data: data,
    });
    if (result.error || !active())
      throw Error(
        result.error?.code === "42501"
          ? "대기자 관리 권한을 확인해 주세요."
          : "요청을 처리하지 못했습니다. 입력값과 연결 상태를 확인해 주세요.",
      );
    return result.data;
  }
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      if (active()) setError((e as Error).message);
    } finally {
      if (active()) setBusy(false);
    }
  }
  async function refresh() {
    setList((await rpc("list")) as Listing);
    if (scope) {
      const next = await loadConsentSummary(scope.client, scope.projectId);
      if (active()) setConsent(next);
    }
  }
  useEffect(() => {
    if (!scope) return;
    void run(refresh);
    const reload = (event: Event) =>
      void run(async () => {
        await refresh();
        const id = (event as CustomEvent<string | undefined>).detail;
        if (id) {
          setDetail({ id, record: await rpc("detail", id) });
          setPanel("");
        }
      });
    host.addEventListener("waitlist-refresh", reload);
    return () => host.removeEventListener("waitlist-refresh", reload);
  }, []);
  useEffect(() => {
    if (!print) return;
    const done = () => setPrint(undefined);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [print]);
  const rows = filterWaitlist(list?.rows ?? [], filters);
  const courses = list?.programs ?? [];
  const courseName = (id: string) =>
    courses.find((c) => c.id === id)?.name || id;
  const choose = (key: string, value: string) =>
    setFilters((old) => ({ ...old, [key]: value }));
  const selected = detail && list?.rows.find((r) => r.id === detail.id);
  const current =
    detail &&
    (Object.assign(
      {},
      detail.record.original,
      ...detail.record.events
        .filter((e) => e.kind === "edit")
        .map((e) => e.data),
    ) as Answers | undefined);
  const filteredDetails = (record: Detail, a: Answers, id: string) => (
    <>
      <p>
        대기번호 {id} · 신청일 {day(record.submittedAt)} · 신청 완료{" "}
        {stamp(record.submittedAt)}
      </p>
      {groups.map((keys, index) => (
        <section key={groupLabels[index]}>
          <h4>{groupLabels[index]}</h4>
          <dl>
            {keys.map((k) => (
              <div key={k}>
                <dt>{labels[k]}</dt>
                <dd>{display(k, a[k])}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p>접수 당시 동의 문구 버전 {record.policyVersion || "미기록"}</p>
    </>
  );
  function display(key: string, value?: string): React.ReactNode {
    if (restricted.includes(key) && !list?.privateRead) return "비공개";
    if (key === "signature")
      return value && /^[ML0-9 ]+$/.test(value) ? (
        <svg viewBox="0 0 420 140" aria-label="신청자 전자서명">
          <path d={value} fill="none" stroke="currentColor" strokeWidth="3" />
        </svg>
      ) : (
        "미작성"
      );
    if (consent.includes(key) && key !== "signer")
      return value === "yes" ? "확인함" : "미확인";
    if (key === "programs" || key === "favorite")
      return parts(value).map(courseName).join(", ") || "미입력";
    return parts(value).join(", ") || "미입력";
  }
  const printTable = (items: Row[]) => (
    <table>
      <thead>
        <tr>
          {["대기번호", "신청일", "성명", "희망 과목", "상태"].map((x) => (
            <th key={x}>{x}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {items.map((r) => (
          <tr key={r.id}>
            <td>{r.id}</td>
            <td>{day(r.submittedAt)}</td>
            <td>{r.answers.name}</td>
            <td>{display("programs", r.answers.programs)}</td>
            <td>{r.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  function load(id: string) {
    void run(async () => {
      setDetail({ id, record: await rpc("detail", id) });
      setPanel("");
    });
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const submitted = new FormData(event.currentTarget);
    const data: Answers = {};
    submitted.forEach((value, key) => {
      if (typeof value === "string") data[key] = value;
    });
    if (panel === "edit")
      data.programs = submitted.getAll("programs").filter(Boolean).join("|");
    if (panel === "contact" && data.at)
      data.at = new Date(data.at).toISOString();
    if (panel === "edit") {
      for (const k of Object.keys(data))
        if (data[k] === (current?.[k] || "")) delete data[k];
      if (!Object.keys(data).length) {
        setPanel("");
        return;
      }
    }
    if (panel === "note" && noteId) data.replaces = noteId;
    void run(async () => {
      await rpc(panel, detail.id, data);
      setDetail({ id: detail.id, record: await rpc("detail", detail.id) });
      await refresh();
      setPanel("");
      setNoteId("");
    });
  }
  const input = (
    name: string,
    caption: string,
    type = "text",
    required = false,
    value = "",
  ) => (
    <label>
      {caption}
      <input
        name={name}
        type={type}
        required={required}
        defaultValue={value}
        maxLength={500}
      />
    </label>
  );
  const select = (
    name: string,
    caption: string,
    items: string[],
    required = false,
  ) => (
    <label>
      {caption}
      <select name={name} required={required}>
        <option value="">선택</option>
        {items.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </label>
  );
  const filterSelect = (
    key: string,
    label: string,
    options: [string, string][],
  ) => (
    <label>
      {label}
      <select
        value={filters[key] || ""}
        onChange={(e) => choose(key, e.target.value)}
      >
        <option value="">전체</option>
        {options.map(([v, l]) => (
          <option value={v} key={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
  const options = (values: string[]) =>
    values.map((v) => [v, v] as [string, string]);
  const pills = (status: string) => (
    <span className="wait-status" data-state={statuses.indexOf(status)}>
      {status}
    </span>
  );
  const contactEvents =
    detail?.record.events
      .filter((e) => e.kind === "contact")
      .sort((a, b) => Date.parse(b.data.at) - Date.parse(a.data.at)) ?? [];
  const progress =
    detail?.record.events
      .filter((e) => ["status", "registration"].includes(e.kind))
      .reverse() ?? [];
  const notes =
    detail?.record.events.filter((e) => e.kind === "note").reverse() ?? [];
  return (
    <div className="wait-management">
      {!scope && (
        <p>화면 구성 확인용입니다. 실제 접수 내역은 연결되어 있지 않습니다.</p>
      )}
      <p role="status">{busy ? "처리 중…" : error}</p>
      {!list && error && (
        <button onClick={() => void run(refresh)}>다시 조회</button>
      )}
      {list && !detail && (
        <>
          <div className="wait-stats">
            {stages
              .filter(
                (status) => status !== "등록 진행 중" && status !== "등록 보류",
              )
              .map((status) => (
                <button
                  key={status}
                  aria-pressed={(filters.status || stages[0]) === status}
                  onClick={() => choose("status", status)}
                >
                  {status}
                  <strong>
                    {list.rows.filter((r) => passStatus(r, status)).length}명
                  </strong>
                </button>
              ))}
          </div>
          <details>
            <summary>과목별 대기자 현황</summary>
            <div className="wait-tables">
              <table>
                <thead>
                  <tr>
                    {[
                      "교육프로그램명",
                      "수강 정원",
                      "현재 수강 인원",
                      "남은 자리",
                      "희망 대기자",
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {courses
                    .filter((c) => c.active)
                    .map((c) => (
                      <tr key={c.id}>
                        <td>
                          <button onClick={() => setFilters({ program: c.id })}>
                            {c.name}
                          </button>
                        </td>
                        <td>{c.capacity ?? "미설정"}</td>
                        <td>{c.enrolled}</td>
                        <td>
                          {c.capacity == null
                            ? "정원 확인 필요"
                            : Math.max(0, c.capacity - c.enrolled)}
                        </td>
                        <td>
                          {
                            list.rows.filter(
                              (r) =>
                                !["대기 취소", "정식 등록 완료"].includes(
                                  r.status,
                                ) && parts(r.answers.programs).includes(c.id),
                            ).length
                          }
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
          <div className="wait-fields">
            {[
              ["name", "성명", "search"],
              ["from", "신청 기간 시작", "date"],
              ["to", "신청 기간 끝", "date"],
            ].map(([k, text, type]) => (
              <label key={k}>
                {text}
                <input
                  type={type}
                  value={filters[k] || ""}
                  onChange={(e) => choose(k, e.target.value)}
                />
              </label>
            ))}
            {list.privateRead && (
              <>
                {filterSelect(
                  "disability",
                  "장애분류",
                  options([
                    ...new Set(
                      list.rows.flatMap((r) => parts(r.answers.disability)),
                    ),
                  ]),
                )}
                {filterSelect(
                  "severity",
                  "장애 정도",
                  options([
                    ...new Set(
                      list.rows.flatMap((r) => parts(r.answers.severity)),
                    ),
                  ]),
                )}
              </>
            )}
            {filterSelect(
              "program",
              "희망 교육프로그램",
              courses.map((c) => [c.id, c.name]),
            )}
            {filterSelect("weekday", "참여 가능 요일", options(days))}
            {filterSelect("period", "오전 및 오후", options(["오전", "오후"]))}
            {filterSelect(
              "status",
              "진행 상태",
              options([...statuses, stages[3]]),
            )}
            {filterSelect(
              "owner",
              "담당자",
              options([
                ...new Set(
                  list.rows.map((r) => r.owner).filter((s): s is string => !!s),
                ),
              ]),
            )}
          </div>
          <div className="wait-tools">
            <strong>검색 결과 {rows.length}명</strong>
            <button onClick={() => setFilters({})}>검색 조건 초기화</button>
            <button disabled={!scope || busy} onClick={() => void run(refresh)}>
              새로고침
            </button>
            {list.canPrint && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const payload = (await rpc("print", undefined, {
                      ids: rows.map((r) => r.id),
                    })) as Listing;
                    setPrint(
                      <>
                        <h2>
                          {filters.program
                            ? courseName(filters.program) + " 대기자 목록"
                            : "대기자 현황 목록"}
                        </h2>
                        {printTable(payload.rows)}
                      </>,
                    );
                  })
                }
              >
                목록 출력
              </button>
            )}
          </div>
          <div className="wait-tables">
            <table>
              <thead>
                <tr>
                  {[
                    "대기번호",
                    "신청일",
                    "성명",
                    "장애분류",
                    "장애 정도",
                    "상담한 사람",
                  ].map((x) => (
                    <th key={x} scope="col">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>{day(r.submittedAt)}</td>
                    <td>
                      <button disabled={busy} onClick={() => load(r.id)}>
                        {r.answers.name}
                      </button>
                    </td>
                    <td>{display("disability", r.answers.disability)}</td>
                    <td>{display("severity", r.answers.severity)}</td>
                    <td>{r.answers.counselor || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p>조건에 맞는 접수 내역이 없습니다.</p>}
        </>
      )}
      {list && detail && current && (
        <>
          <div className="wait-tools">
            <button disabled={busy} onClick={() => setDetail(undefined)}>
              목록으로
            </button>
            <h3>{current.name}</h3>
            {selected && pills(selected.status)}
            {selected && (
              <p>
                담당자 {selected.owner || "미지정"} · 최종 연락일{" "}
                {selected.lastContact ? day(selected.lastContact) : "—"}
              </p>
            )}
            {list.canEdit &&
              ["edit", "status", "registration"].map((key, i) => (
                <button key={key} disabled={busy} onClick={() => setPanel(key)}>
                  {["정보 수정", "상태 변경", "등록 예정 기록"][i]}
                </button>
              ))}
            {list.canEdit && list.privateRead && openRegistration && (
              <button
                disabled={busy}
                onClick={() => openRegistration(detail.id)}
              >
                등록 진행
              </button>
            )}
            {list.canPrint && list.privateRead && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const record = (await rpc("print", detail.id)) as Detail;
                    setPrint(
                      <>
                        <h2>개별 대기자 신청서</h2>
                        {filteredDetails(record, record.original, detail.id)}
                      </>,
                    );
                  })
                }
              >
                개별 신청서 출력
              </button>
            )}
          </div>
          {panel && (
            <form key={panel + noteId} onSubmit={save} className="card">
              <fieldset disabled={busy}>
                <legend>
                  {
                    {
                      edit: "정보 수정",
                      status: "상태 변경",
                      registration: "등록 진행",
                      contact: "연락 기록 추가",
                      note: "직원 참고사항",
                    }[panel]
                  }
                </legend>
                <div className="wait-fields">
                  {panel === "edit" &&
                    Object.keys(labels)
                      .filter(
                        (k) =>
                          !consent.includes(k) &&
                          (list.privateRead || !restricted.includes(k)) &&
                          (detail.record.original.sensitive === "yes" ||
                            !["disability", "severity"].includes(k)),
                      )
                      .map((k) => (
                        <div key={k}>
                          {["programs", "favorite"].includes(k) ? (
                            <label>
                              {labels[k]}
                              <select
                                name={k}
                                multiple={k === "programs"}
                                defaultValue={
                                  k === "programs"
                                    ? parts(current[k])
                                    : current[k] || ""
                                }
                              >
                                <option value="">선택 없음</option>
                                {courses.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                          ) : (
                            input(
                              k,
                              labels[k],
                              k === "consultationDate" ? "date" : "text",
                              k === "name",
                              current[k],
                            )
                          )}
                        </div>
                      ))}
                  {panel === "status" && (
                    <>
                      {select(
                        "status",
                        "변경 상태",
                        statuses.filter(
                          (s) =>
                            ![
                              "등록원서 작성 완료",
                              "초기상담 예정",
                              "상담 완료",
                              "정식 등록 완료",
                            ].includes(s),
                        ),
                        true,
                      )}
                      {input("reason", "변경 사유", "text", true)}
                    </>
                  )}
                  {panel === "registration" && (
                    <>
                      <label>
                        등록 희망 과목
                        <select required name="program">
                          <option value="">선택</option>
                          {courses
                            .filter((c) => c.active)
                            .map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      {input(
                        "slots",
                        "참여 가능 시간",
                        "text",
                        false,
                        current.slots?.replaceAll("|", ", "),
                      )}
                      {input("result", "등록 안내 결과", "text", true)}
                      {input("date", "등록원서 작성 예정일", "date", true)}
                      {input("notes", "참고사항")}
                      <p>
                        담당 직원은 로그인 계정으로 기록합니다. 등록원서 작성
                        예정으로 기록됩니다.
                      </p>
                    </>
                  )}
                  {panel === "contact" && (
                    <>
                      {input("at", "연락 일시", "datetime-local", true)}
                      {input(
                        "target",
                        "연락 대상",
                        "text",
                        true,
                        current.target,
                      )}
                      {select("method", "연락 방법", methods, true)}
                      {select("purpose", "연락 목적", purposes, true)}
                      {select("result", "연락 결과", outcomes, true)}
                      {input("content", "연락 내용")}
                      {input("nextDate", "다음 연락 예정일", "date")}
                      {input("followup", "추후 조치사항")}
                      <p>담당 직원은 로그인 계정으로 기록합니다.</p>
                    </>
                  )}
                  {panel === "note" && (
                    <label>
                      참고사항
                      <textarea
                        required
                        name="text"
                        maxLength={2000}
                        defaultValue={
                          notes.find((e) => String(e.id) === noteId)?.data
                            .text || ""
                        }
                      />
                    </label>
                  )}
                </div>
                <button type="submit">저장</button>
                <button
                  type="button"
                  onClick={() => {
                    setPanel("");
                    setNoteId("");
                  }}
                >
                  취소
                </button>
              </fieldset>
            </form>
          )}
          {consentSummary[detail.id] && (
            <p>
              등록 단계 동의서 · 개인정보 {consentSummary[detail.id].privacy} ·
              민감정보 {consentSummary[detail.id].sensitive} · 사진·영상{" "}
              {consentSummary[detail.id].photo} · 외부 제공{" "}
              {consentSummary[detail.id].external}
            </p>
          )}
          <div className="counsel-detail-grid">
            <section className="counsel-panel">
              <h4>신청 상세</h4>
              {filteredDetails(detail.record, current, detail.id)}
              <details>
                <summary>최초 신청 내용</summary>
                {filteredDetails(
                  detail.record,
                  detail.record.original,
                  detail.id,
                )}
              </details>
            </section>
            <details open className="counsel-panel">
              <summary>연락 이력</summary>
              {list.canEdit && (
                <button disabled={busy} onClick={() => setPanel("contact")}>
                  연락 기록 추가
                </button>
              )}
              <ol className="wait-timeline">
                {contactEvents.map((e) => (
                  <li key={e.id}>
                    <strong>
                      {stamp(e.data.at)} · {staffLabel(e)}
                    </strong>
                    <p>
                      {[
                        e.data.target,
                        e.data.method,
                        e.data.purpose,
                        e.data.result,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {e.data.content && <p>{e.data.content}</p>}
                    <p>
                      다음 연락 {e.data.nextDate || "미정"}{" "}
                      {e.data.followup && " · " + e.data.followup}
                    </p>
                  </li>
                ))}
              </ol>
            </details>
          </div>
          <details>
            <summary>등록 진행 및 상태 변경 이력</summary>
            <ol>
              {progress.map((e) => (
                <li key={e.id}>
                  {stamp(e.at)} · {staffLabel(e)} · {e.data.previous} →{" "}
                  {e.data.status} {e.data.reason && " · " + e.data.reason}
                  {e.kind === "registration" && (
                    <p>
                      {courseName(e.data.program)} · {e.data.slots} ·{" "}
                      {e.data.date} {e.data.notes}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </details>
          <details>
            <summary>직원 참고사항 및 수정 이력</summary>
            {list.canEdit && list.privateRead && (
              <button
                disabled={busy}
                onClick={() => {
                  setNoteId("");
                  setPanel("note");
                }}
              >
                참고사항 추가
              </button>
            )}
            <ol>
              {notes.map((e) => (
                <li key={e.id}>
                  {stamp(e.at)} · {staffLabel(e)}{" "}
                  {e.data.replaces && "(수정 기록)"}
                  <p>{e.data.text || "비공개"}</p>
                  {list.canEdit && list.privateRead && e.data.text && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        setNoteId(String(e.id));
                        setPanel("note");
                      }}
                    >
                      수정
                    </button>
                  )}
                </li>
              ))}
            </ol>
            <ol>
              {detail.record.events
                .filter((e) => e.kind === "edit")
                .map((e) => (
                  <li key={e.id}>
                    {stamp(e.at)} · {staffLabel(e)} ·{" "}
                    {Object.keys(e.data)
                      .map((k) => labels[k])
                      .join(", ") || "비공개 항목"}{" "}
                    수정
                  </li>
                ))}
            </ol>
          </details>
        </>
      )}
      {print && <div className="wait-print">{print}</div>}
    </div>
  );
}
export function mountWaitlistManagement(
  host: HTMLElement,
  getScope: () => Scope | null,
  openRegistration?: (id: string) => void,
) {
  const scope = getScope();
  if (!scope && !import.meta.env.DEV) return;
  const root = createRoot(host);
  const active = () => {
    const current = getScope();
    return (
      host.isConnected &&
      current?.projectId === scope?.projectId &&
      current?.userId === scope?.userId
    );
  };
  root.render(
    <Management
      scope={scope}
      active={active}
      host={host}
      openRegistration={openRegistration}
    />,
  );
  const observer = new MutationObserver(() => {
    if (!active()) {
      observer.disconnect();
      root.unmount();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
