import { AssessmentMaterials } from "./assessment-materials";
import { EducationReview } from "./education-review";
import { EducationSupportPlan } from "./education-support-plan";
import { BehaviorObservation } from "./behavior-observation";
import { CounselingJournal } from "./counseling-journal";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import "./learner-card.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type OpenRecord = (
  area: "registration" | "consent" | "counseling" | "network" | "waitlist",
  id: string,
) => void;
type Row = {
  id: string;
  number?: string;
  name: string;
  birthDate?: string;
  disability?: string;
  year?: number;
  semester?: number;
  staff?: string;
  status?: string;
  recent?: string;
  programs: { title: string; day: number }[];
};
type Scalar = string | number | boolean | null | undefined;
type Contact = Record<string, string>;
type Profile = {
  id: string;
  name: string;
  number?: string;
  status?: string;
  waitlistId?: string;
  registeredAt?: string;
  year?: number;
  semester?: number;
  staff?: string;
  staffId?: string;
  canEdit: boolean;
  canPrint: boolean;
  revision: number;
  personRevision: number;
  ledgerRevision: number;
  statusOptions: Record<string, string>;
  basic?: Record<string, Scalar | Contact[]>;
  documents?: Record<string, { state?: string; checkedAt?: string }>;
  consent?: Record<
    string,
    { status: string; createdAt?: string; modifiedAt?: string }
  >;
  applicationAt?: string;
  submittedAt?: string;
  rules?: string;
  sessions?: {
    id: string;
    date?: string;
    type?: string;
    status: string;
    nextDate?: string;
  }[];
  summary?: {
    values: Record<string, string>;
    approvedAt: string;
    staff: string;
    modifiedAt?: string;
    createdAt?: string;
  };
  educationAllowed?: boolean;
  termYear?: number;
  termSemester?: number;
  attendance?: Record<string, number>;
  enrollments?: Enrollment[];
  history?: {
    at: string;
    type: string;
    staff?: string;
    waitlistId?: string;
    counselingId?: string;
    description?: string;
    change?: {
      before: Record<string, Scalar | Contact[]>;
      after: Record<string, Scalar | Contact[]>;
      reason?: string;
    };
  }[];
  printedBy?: string;
  notices?: Notice[];
};
type Notice = {
  id: string;
  kind: string;
  message: string;
  startsOn: string;
  endsOn: string;
  author: string;
  modifiedAt: string;
  checkedAt?: string;
  active: boolean;
};
type Enrollment = {
  id: string;
  program: {
    title: string;
    academicYear: number;
    semester: number;
    weekday: number;
    startTime: string;
    endTime: string;
    instructorName?: string;
    scheduleMode?: string;
    sessionDates?: string[];
  };
  from?: string;
  to?: string;
  current: boolean;
  status: string;
};
type Check = {
  checklist: Record<string, boolean>;
  year?: number;
  semester?: number;
  name: string;
  defaultStaff?: string;
  staffChoices?: { id: string; label: string }[];
};
const tabs = {
  basic: "기본정보",
  documents: "등록서류 및 동의서",
  counseling: "초기상담 및 사정",
  education: "교육현황",
  history: "학습자 이력",
} as const;
type Tab = keyof typeof tabs;
const tabKeys = Object.keys(tabs) as Tab[];
const days = ["", "월요일", "화요일", "수요일", "목요일", "금요일"];
const stages: Record<string, string> = {
  application: "대기자 신청서",
  registration: "등록원서",
  documents: "필수 증빙서류",
  privacy: "개인정보 처리",
  sensitive: "민감정보 처리 근거",
  counseling: "초기상담 완료",
  synthesis: "상담자 종합사정",
  review: "상담 담당자 검토",
  term: "승인된 등록 학기",
};
const labels: Record<string, string> = {
  name: "성명",
  birthDate: "생년월일",
  age: "만 나이",
  gender: "성별",
  address: "주소",
  phone: "본인 연락처",
  disability: "장애 유형",
  severity: "장애 정도",
  education: "학력",
  school: "학교",
  graduation: "학적",
  experience: "교육기관 이용 경험",
  institution: "이용 기관",
  using: "현재 이용 여부",
  activity: "주요 참여 프로그램",
  service: "활동지원 서비스",
  emergency: "비상연락망",
  supporters: "활동지원사",
  relationship: "관계",
  live: "동거 여부",
  agency: "소속 기관",
  days: "지원 요일",
  times: "지원 시간",
  accompany: "동행 여부",
  needs: "지원 필요사항",
  travel: "방문 방법",
  travelTime: "통학 소요시간",
  travelSupport: "이동 및 통학 지원",
  status: "학적 상태",
  staffId: "담당 직원",
  supportNote: "직원용 교육 지원 메모",
  privacy: "개인정보 수집 및 이용",
  sensitive: "민감정보 처리",
  media: "사진 및 영상 사용",
  thirdParty: "외부기관 제공",
  disabilityProof: "장애인 증명서 또는 복지카드",
  residence: "거주지 확인 서류",
  fee: "수강료 감면 확인 자료",
  photo: "사진 및 영상 사용",
  external: "외부기관 제공",
  calm: "정서적 안정",
  facilities: "교육환경 및 편의시설",
  other: "기타 제출서류",
  strengths: "강점",
  interests: "좋아하는 활동",
  communication: "선호하는 의사소통",
  methods: "교육방법",
  learning: "학습 지원",
  mobility: "이동 및 일상생활 지원",
  safety: "건강 및 안전",
  emotional: "정서적 안정",
  environment: "교육환경 및 편의시설",
  goals: "교육 목표",
};
const markLabels: Record<string, string> = {
  present: "출석",
  absent: "결석",
  unexcused: "미인정 결석",
  late: "지각",
  early: "조퇴",
};
const statuses: Record<string, string> = {
  active: "활성",
  inactive: "비활성",
  completed: "완료",
  withdrawn: "중단",
  paused: "일시 중단",
};
const shown = (value: Scalar) =>
  value === true
    ? "예"
    : value === false
      ? "아니요"
      : value == null || value === ""
        ? "미확인"
        : String(value);
const date = (value?: string) =>
  value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        dateStyle: "medium",
      }).format(new Date(value))
    : "미확인";
const timestamp = (value?: string) =>
  value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value))
    : "미확인";
const age = (birth?: string) => {
  if (!birth || !/^\d{4}-\d{2}-\d{2}$/.test(birth)) return undefined;
  const today = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Seoul",
  }).format(new Date());
  if (birth > today) return undefined;
  return (
    Number(today.slice(0, 4)) -
    Number(birth.slice(0, 4)) -
    Number(today.slice(5) < birth.slice(5))
  );
};
const statusText = (value?: string) =>
  value ? (statuses[value] ?? value) : "미확인";
const term = (year?: number, semester?: number) =>
  year && semester ? `${year}년 ${semester}학기` : "미확인";
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="learner-facts">
      {rows.map(([label, v]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{v ?? "미확인"}</dd>
        </div>
      ))}
    </dl>
  );
}
function Fields({ values }: { values: Record<string, Scalar> }) {
  return (
    <Facts
      rows={Object.entries(values).map(([key, value]) => [
        labels[key] || key,
        shown(value),
      ])}
    />
  );
}
function Contacts({ title, entries }: { title: string; entries?: Contact[] }) {
  return (
    <section>
      <h4>{title}</h4>
      {entries?.length ? (
        entries.map((row, i) => (
          <div key={i}>
            <strong>
              {title === "비상연락망"
                ? `우선순위 ${i + 1}`
                : `활동지원사 ${i + 1}`}
            </strong>
            <Fields values={row} />
          </div>
        ))
      ) : (
        <p>작성된 정보가 없습니다.</p>
      )}
    </section>
  );
}
function Attendance({ data }: { data: Profile }) {
  const entries = Object.entries(data.attendance ?? {});
  return (
    <section>
      <h4>{term(data.termYear, data.termSemester)} 출석</h4>
      {entries.length ? (
        <Facts
          rows={[
            [
              "확정 출결 횟수",
              entries.reduce((total, [, count]) => total + count, 0),
            ],
            ...entries.map(([key, total]): [string, number] => [
              markLabels[key] ?? key,
              total,
            ]),
          ]}
        />
      ) : (
        <p>조회 가능한 확정 출석 기록이 없습니다.</p>
      )}
    </section>
  );
}
function Timetable({ data }: { data: Profile }) {
  const current = (data.enrollments ?? [])
    .filter((item) => item.current)
    .sort((a, b) => a.program.startTime.localeCompare(b.program.startTime));
  return (
    <section>
      <h4>개인별 시간표</h4>
      <div className="learner-scroll">
        <table>
          <thead>
            <tr>
              {days.slice(1).map((day) => (
                <th key={day} scope="col">
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {days.slice(1).map((day, i) => (
                <td key={day}>
                  {current
                    .filter((x) => x.program.weekday === i + 1)
                    .map(({ id, program: p }) => (
                      <div key={id}>
                        <strong>{p.title}</strong>
                        <br />
                        {p.startTime}–{p.endTime}
                        <br />
                        {p.instructorName || "강사 미확인"}
                        {p.scheduleMode === "specific_dates" && (
                          <small>지정 일자 {p.sessionDates?.join(", ")}</small>
                        )}
                      </div>
                    ))}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {!current.length && <p>현재 배정된 수업이 없습니다.</p>}
    </section>
  );
}
function Education({ data, variant }: { data: Profile; variant?: string }) {
  if (!data.educationAllowed)
    return <p>교육 현황 조회 권한을 확인해 주세요.</p>;
  if (variant === "timetable") return <Timetable data={data} />;
  return (
    <>
      {variant !== "attendance" && <Timetable data={data} />}
      <Attendance data={data} />
      <h4>현재 수강 및 과거 수강 이력</h4>
      <div className="learner-scroll">
        <table>
          <thead>
            <tr>
              {["학기", "과목", "강사", "요일·시간", "배정 기간", "상태"].map(
                (label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {(data.enrollments ?? []).map(
              ({ id, program: p, from, to, status }) => (
                <tr key={id}>
                  <td>{term(p.academicYear, p.semester)}</td>
                  <td>{p.title}</td>
                  <td>{shown(p.instructorName)}</td>
                  <td>
                    {days[p.weekday]} {p.startTime}–{p.endTime}
                  </td>
                  <td>
                    {shown(from)} ~ {shown(to)}
                  </td>
                  <td>{statusText(status)}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {!data.enrollments?.length && <p>수강 이력이 없습니다.</p>}
      {!variant && (
        <p>
          기존 교육일지에 학습자별 활동을 연결할 정보가 없어 개인별 기록을
          표시할 수 없습니다.
        </p>
      )}
    </>
  );
}
function Summary({ data }: { data: Profile }) {
  return data.summary ? (
    <>
      <Fields values={data.summary.values} />
      <Facts
        rows={[
          ["작성일", date(data.summary.createdAt)],
          ["최종 변경일", date(data.summary.modifiedAt)],
          ["승인일", date(data.summary.approvedAt)],
          ["승인 담당자", shown(data.summary.staff)],
        ]}
      />
    </>
  ) : (
    <p>승인된 교육 지원 요약이 없습니다.</p>
  );
}
function Content({
  data,
  tab,
  open,
  variant,
}: {
  data: Profile;
  tab: Tab;
  open?: OpenRecord;
  variant?: string;
}) {
  if (tab === "basic") {
    if (!data.basic) return <p>개인정보 조회 권한을 확인해 주세요.</p>;
    const { emergency, supporters, ...basic } = data.basic;
    const values = Object.fromEntries(
      Object.entries(basic).filter(
        (pair): pair is [string, Scalar] => !Array.isArray(pair[1]),
      ),
    );
    const fields = Object.fromEntries(
      [
        "name",
        "birthDate",
        "age",
        "gender",
        "address",
        "phone",
        "disability",
        "severity",
        "education",
        "school",
        "graduation",
        "experience",
        "institution",
        "using",
        "activity",
        "service",
        "travel",
        "travelTime",
        "travelSupport",
        "supportNote",
      ].map((key) => [
        key,
        key === "age" ? age(String(values.birthDate ?? "")) : values[key],
      ]),
    );
    return (
      <>
        <h4>현재 인적사항</h4>
        <Fields values={fields} />
        <Contacts
          title="비상연락망"
          entries={Array.isArray(emergency) ? emergency : []}
        />
        <Contacts
          title="활동지원 서비스"
          entries={Array.isArray(supporters) ? supporters : []}
        />
      </>
    );
  }
  if (tab === "documents")
    return (
      <>
        <Facts
          rows={[
            [
              "대기자 신청서",
              data.applicationAt
                ? `제출 · ${date(data.applicationAt)}`
                : "미작성",
            ],
            [
              "등록원서",
              data.submittedAt ? `제출 · ${date(data.submittedAt)}` : "미작성",
            ],
            ["이용규칙", data.rules === "yes" ? "확인" : "미확인"],
          ]}
        />
        <h4>제출서류</h4>
        <Facts
          rows={Object.entries(data.documents ?? {}).map(([key, r]) => [
            key === "disability"
              ? labels.disabilityProof
              : (labels[key] ?? key),
            `${shown(r.state)} · ${date(r.checkedAt)}`,
          ])}
        />
        {!Object.keys(data.documents ?? {}).length && (
          <p>확인된 제출서류가 없습니다.</p>
        )}
        <h4>동의 현황</h4>
        <Facts
          rows={Object.entries(data.consent ?? {}).map(([key, item]) => [
            labels[key] ?? key,
            <>
              {item.status}
              <br />
              작성 {date(item.createdAt)} · 최근 변경 {date(item.modifiedAt)}
            </>,
          ])}
        />
        {!Object.keys(data.consent ?? {}).length && (
          <p>확인된 동의서가 없습니다.</p>
        )}
        {open && data.waitlistId && (
          <div className="wait-tools">
            {(["waitlist", "registration", "consent"] as const).map(
              (area, i) => (
                <button key={area} onClick={() => open(area, data.waitlistId!)}>
                  {
                    [
                      "대기자 신청서 원본",
                      "등록원서 원본",
                      "동의서 상세·변경 및 철회 이력",
                    ][i]
                  }
                </button>
              ),
            )}
          </div>
        )}
      </>
    );
  if (tab === "counseling")
    return (
      <>
        <h4>승인된 교육 지원 요약</h4>
        <Summary data={data} />
        {variant !== "summary" && (
          <>
            <h4>초기상담 기록</h4>
            {data.sessions?.length ? (
              <ul className="learner-events">
                {data.sessions.map((row) => (
                  <li key={row.id}>
                    <strong>
                      {date(row.date)} · {shown(row.type)}
                    </strong>
                    <span>
                      {row.status} · 다음 상담 {date(row.nextDate)}
                    </span>
                    {open && (
                      <>
                        {" "}
                        <button onClick={() => open("counseling", row.id)}>
                          상담 기록 열기
                        </button>
                        <button onClick={() => open("network", row.id)}>
                          가계도·생태도
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p>작성된 상담기록이 없습니다.</p>
            )}
          </>
        )}
      </>
    );
  if (tab === "education") return <Education data={data} variant={variant} />;
  return (
    <>
      {data.history?.length ? (
        <ol className="learner-events">
          {data.history.map((item, i) => (
            <li key={i}>
              <time dateTime={item.at}>{timestamp(item.at)}</time>
              <strong>
                {(
                  {
                    edit: "학습자 정보 수정",
                    register: "정식 등록",
                    ack: "지원 알림 확인",
                    notice: "지원 알림 변경",
                  } as Record<string, string>
                )[item.type] ?? item.type}
              </strong>
              <span>{shown(item.staff)}</span>
              {item.description && <span>{item.description}</span>}
              {item.change && (
                <details>
                  <summary>수정 내용</summary>
                  <p>{shown(item.change.reason)}</p>
                  <Facts
                    rows={Object.keys(item.change.after).map((key) => [
                      labels[key] ?? key,
                      <>
                        <div>
                          이전{" "}
                          {Array.isArray(item.change!.before[key]) ? (
                            <Contacts
                              title={labels[key] ?? key}
                              entries={item.change!.before[key] as Contact[]}
                            />
                          ) : (
                            shown(item.change!.before[key] as Scalar)
                          )}
                        </div>
                        <div>
                          변경{" "}
                          {Array.isArray(item.change!.after[key]) ? (
                            <Contacts
                              title={labels[key] ?? key}
                              entries={item.change!.after[key] as Contact[]}
                            />
                          ) : (
                            shown(item.change!.after[key] as Scalar)
                          )}
                        </div>
                      </>,
                    ])}
                  />
                </details>
              )}
              {open && item.counselingId && (
                <button onClick={() => open("counseling", item.counselingId!)}>
                  상담 기록
                </button>
              )}
              {open && item.waitlistId && (
                <button
                  onClick={() =>
                    open(
                      item.type.startsWith("동의서")
                        ? "consent"
                        : item.type === "등록원서 작성"
                          ? "registration"
                          : "waitlist",
                      item.waitlistId!,
                    )
                  }
                >
                  관련 원본
                </button>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p>기록된 변경 이력이 없습니다.</p>
      )}
    </>
  );
}

type Call = <T>(
  action: string,
  id?: string,
  input?: Record<string, unknown>,
) => Promise<T>;
function Registration({
  call,
  rows,
  complete,
  close,
}: {
  call: Call;
  rows: Row[];
  complete: (id: string) => void;
  close: () => void;
}) {
  const [candidates, setCandidates] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [id, setId] = useState("");
  const [check, setCheck] = useState<Check>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("");
  const pending = useRef(false);
  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void run(async () => setCandidates(await call("candidates")));
  }, []);
  return (
    <section className="learner-panel">
      <div className="learner-heading">
        <h3>정식 등록</h3>
        <button onClick={close} disabled={busy}>
          목록으로
        </button>
      </div>
      {message && <p role="alert">{message}</p>}
      <label>
        초기상담 완료 신청자{" "}
        <select
          value={id}
          disabled={busy}
          onChange={(e) => {
            const value = e.target.value;
            setId(value);
            setCheck(undefined);
            setMode("");
            if (value)
              void run(async () => {
                const result = await call<
                  Check & { registered?: boolean; learnerId?: string }
                >("check", value);
                if (result.registered && result.learnerId)
                  complete(result.learnerId);
                else setCheck(result);
              });
          }}
        >
          <option value="">
            {candidates.length ? "신청자 선택" : "조회 가능한 신청 없음"}
          </option>
          {candidates.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {check && (
        <form
          key={id}
          onSubmit={(e) => {
            e.preventDefault();
            const input: Record<string, FormDataEntryValue> = {};
            new FormData(e.currentTarget).forEach((value, key) => {
              input[key] = value;
            });
            void run(async () => {
              const result = await call<{ learnerId: string }>("register", id, {
                ...input,
                mode,
                year: String(check.year),
                semester: String(check.semester),
              });
              complete(result.learnerId);
            });
          }}
        >
          <h4>
            {check.name} · {term(check.year, check.semester)}
          </h4>
          <ul>
            {Object.entries(stages).map(([key, label]) => (
              <li key={key}>
                {label} ·{" "}
                {key === "sensitive" &&
                check.checklist.term &&
                !check.checklist.sensitiveRequired
                  ? "필수 항목 아님"
                  : check.checklist[key]
                    ? "확인"
                    : "확인 필요"}
              </li>
            ))}
          </ul>
          <fieldset disabled={busy}>
            <legend>학습자 번호</legend>
            <label>
              기존 명부 확인{" "}
              <select
                required
                value={mode}
                onChange={(e) => setMode(e.target.value)}
              >
                <option value="">선택</option>
                <option value="new">신규 번호 생성</option>
                <option value="existing">기존 번호 연결</option>
              </select>
            </label>
            {mode === "existing" && (
              <label>
                기존 학습자{" "}
                <select name="learnerId" required defaultValue="">
                  <option value="">학습자 선택</option>
                  {rows.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.number} · {row.name} · {shown(row.birthDate)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              담당 직원{" "}
              <select
                name="staffId"
                defaultValue={
                  (check.staffChoices ?? []).some(
                    (staff) => staff.id === check.defaultStaff,
                  )
                    ? check.defaultStaff
                    : ""
                }
              >
                <option value="">현재 로그인 직원</option>
                {check.staffChoices?.map((staff) => (
                  <option key={staff.id} value={staff.id}>
                    {staff.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="learner-checks">
              {Object.entries({
                identity: "기존 명부와 학습자 신원을 확인했습니다.",
                will: "학습자 본인이 등록을 희망합니다.",
                support: "교육에 필요한 지원사항을 확인했습니다.",
                review: "등록 전 서류와 내용을 최종 검토했습니다.",
              }).map(([key, label]) => (
                <label key={key}>
                  <input type="checkbox" name={key} value="yes" required />{" "}
                  {label}
                </label>
              ))}
            </div>
            <button
              type="submit"
              disabled={
                !mode ||
                Object.entries(check.checklist).some(
                  ([key, value]) => key !== "sensitiveRequired" && !value,
                )
              }
            >
              정식 등록 확정
            </button>
            <p>수강배정은 교육운영에서 진행합니다.</p>
          </fieldset>
        </form>
      )}
    </section>
  );
}
function Edit({
  data,
  call,
  saved,
  close,
}: {
  data: Profile;
  call: Call;
  saved: () => void;
  close: () => void;
}) {
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [contacts, setContacts] = useState({
    emergency: (data.basic?.emergency as Contact[] | undefined) ?? [],
    supporters: (data.basic?.supporters as Contact[] | undefined) ?? [],
  });
  const pending = useRef(false);
  const personKeys = {
    emergency: ["name", "relationship", "phone", "live"],
    supporters: [
      "name",
      "phone",
      "agency",
      "days",
      "times",
      "accompany",
      "needs",
    ],
  };
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending.current) return;
    const form = new FormData(e.currentTarget);
    const changes: Record<string, unknown> = {};
    for (const key of [
      "address",
      "phone",
      "staffId",
      "status",
      "supportNote",
    ]) {
      const value = String(form.get(key) ?? "").trim();
      const original =
        key === "status" || key === "staffId" ? data[key] : data.basic?.[key];
      if (value !== (original ?? "")) changes[key] = value;
    }
    for (const key of ["emergency", "supporters"] as const) {
      if (
        JSON.stringify(contacts[key]) !==
        JSON.stringify(data.basic?.[key] ?? [])
      )
        changes[key] = contacts[key];
    }
    if (!Object.keys(changes).length) {
      fail("변경된 내용이 없습니다.");
      return;
    }
    pending.current = true;
    setBusy(true);
    fail("");
    try {
      await call("edit", data.id, {
        changes,
        reason: form.get("reason"),
        revision: String(data.revision),
        personRevision: String(data.personRevision),
        ledgerRevision: String(data.ledgerRevision),
      });
      saved();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="learner-panel" onSubmit={save}>
      <h4>현재 정보 수정</h4>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        <div className="learner-grid">
          {["address", "phone", "staffId", "supportNote"].map((key) => (
            <label key={key}>
              {labels[key]}
              <input
                name={key}
                defaultValue={String(
                  key === "staffId"
                    ? (data.staffId ?? "")
                    : (data.basic?.[key] ?? ""),
                )}
                maxLength={500}
                type={key === "phone" ? "tel" : "text"}
              />
            </label>
          ))}
          <label>
            학적 상태
            <select name="status" defaultValue={data.status ?? ""}>
              <option value={data.status ?? ""}>
                {statusText(data.status)}
              </option>
              {Object.keys(data.statusOptions)
                .filter((status) => status !== data.status)
                .map((status) => (
                  <option key={status}>{status}</option>
                ))}
            </select>
          </label>
          <label>
            변경 사유
            <input name="reason" maxLength={500} />
          </label>
        </div>
        {(["emergency", "supporters"] as const).map((group) => (
          <fieldset key={group}>
            <legend>{labels[group]}</legend>
            {contacts[group].map((row, i) => (
              <div className="learner-grid" key={i}>
                {personKeys[group].map((key) => (
                  <label key={key}>
                    {labels[key]}
                    <input
                      maxLength={500}
                      value={row[key] ?? ""}
                      onChange={(e) =>
                        setContacts({
                          ...contacts,
                          [group]: contacts[group].map((contact, index) =>
                            index === i
                              ? { ...contact, [key]: e.target.value }
                              : contact,
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setContacts({
                      ...contacts,
                      [group]: contacts[group].filter(
                        (_, index) => i !== index,
                      ),
                    })
                  }
                >
                  이 연락인 제거
                </button>
                {group === "emergency" && i > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...contacts.emergency];
                      [next[i - 1], next[i]] = [next[i], next[i - 1]];
                      setContacts({ ...contacts, emergency: next });
                    }}
                  >
                    우선순위 올리기
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              disabled={
                contacts[group].length >= (group === "emergency" ? 3 : 40)
              }
              onClick={() =>
                setContacts({ ...contacts, [group]: [...contacts[group], {}] })
              }
            >
              연락인 추가
            </button>
          </fieldset>
        ))}
        <div className="wait-tools">
          <button type="submit">변경 저장</button>
          <button type="button" onClick={close}>
            취소
          </button>
        </div>
      </fieldset>
    </form>
  );
}

const noticeTypes = [
  "응급상황",
  "음식 및 알레르기",
  "이동 지원",
  "의사소통 지원",
  "보조기기",
  "추가 상담",
  "서류 보완",
  "동의서 재확인",
  "기타 교육 지원",
];

function Notices({
  data,
  call,
  refresh,
}: {
  data: Profile;
  call: Call;
  refresh: () => void;
}) {
  const [selected, select] = useState<Notice | "new">();
  const [busy, setBusy] = useState(false);
  const [message, fail] = useState("");
  const pending = useRef(false);
  const current = typeof selected === "object" ? selected : undefined;
  async function run(action: string, input: Record<string, unknown>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    fail("");
    try {
      await call(action, data.id, input);
      select(undefined);
      refresh();
    } catch (error) {
      fail((error as Error).message);
    } finally {
      setBusy(false);
      pending.current = false;
    }
  }
  const renderNotice = (notice: Notice) => (
    <li key={notice.id}>
      <strong>{notice.kind}</strong> {notice.message}
      <p>
        {notice.startsOn} ~ {notice.endsOn} · 작성 {notice.author} · 변경{" "}
        {date(notice.modifiedAt)} ·{" "}
        {notice.checkedAt ? `확인 ${timestamp(notice.checkedAt)}` : "미확인"}
      </p>
      {notice.active && !notice.checkedAt && (
        <button
          disabled={busy}
          onClick={() => void run("ack", { noticeId: notice.id })}
        >
          알림 확인
        </button>
      )}
      {data.canEdit && (
        <button disabled={busy} onClick={() => select(notice)}>
          알림 수정
        </button>
      )}
    </li>
  );
  return (
    <section>
      <h4>주요 지원 알림</h4>
      {message && <p role="alert">{message}</p>}
      {data.notices?.some((item) => item.active) ? (
        <ul>{data.notices.filter((item) => item.active).map(renderNotice)}</ul>
      ) : (
        <p>적용 중인 알림이 없습니다.</p>
      )}
      {data.canEdit && (
        <>
          <button disabled={busy} onClick={() => select("new")}>
            지원 알림 추가
          </button>
          {data.notices?.some((item) => !item.active) && (
            <details>
              <summary>예정·종료 알림</summary>
              <ul>
                {data.notices.filter((item) => !item.active).map(renderNotice)}
              </ul>
            </details>
          )}
        </>
      )}
      {selected && (
        <form
          key={current?.id ?? "new"}
          className="learner-panel"
          onSubmit={(e) => {
            e.preventDefault();
            const input = new FormData(e.currentTarget);
            void run("notice", {
              noticeId: current?.id,
              expectedModified: current?.modifiedAt,
              kind: input.get("kind"),
              message: input.get("message"),
              startsOn: input.get("startsOn"),
              endsOn: input.get("endsOn"),
            });
          }}
        >
          <fieldset disabled={busy}>
            <legend>지원 알림 설정</legend>
            <div className="learner-grid">
              <label>
                알림 종류
                <select name="kind" defaultValue={current?.kind ?? ""} required>
                  <option value="">선택</option>
                  {noticeTypes.map((kind) => (
                    <option key={kind}>{kind}</option>
                  ))}
                </select>
              </label>
              <label>
                적용 시작일
                <input
                  name="startsOn"
                  type="date"
                  required
                  defaultValue={current?.startsOn}
                />
              </label>
              <label>
                적용 종료일
                <input
                  name="endsOn"
                  type="date"
                  required
                  defaultValue={current?.endsOn}
                />
              </label>
              <label>
                업무에 필요한 지원 안내
                <input
                  name="message"
                  maxLength={500}
                  required
                  defaultValue={current?.message}
                />
              </label>
            </div>
            <div className="wait-tools">
              <button>알림 저장</button>
              <button type="button" onClick={() => select(undefined)}>
                취소
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
function Workspace({
  scope,
  active,
  open,
}: {
  scope: Scope;
  active: () => boolean;
  open: OpenRecord;
}) {
  const [listing, setListing] = useState<{
    rows: Row[];
    canRegister: boolean;
  }>();
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [id, setId] = useState("");
  const [tab, setTab] = useState<Tab>("basic");
  const [showJournal, setShowJournal] = useState<
    "journal" | "observation" | "support" | "review" | "materials" | false
  >(false);
  const [detail, setDetail] = useState<Profile>();
  const [overview, setOverview] = useState<{
    basic: Profile;
    counseling: Profile;
    education: Profile;
  }>();
  const [revision, refresh] = useState(0);
  const [error, fail] = useState("");
  const [edit, setEdit] = useState(false);
  const [register, setRegister] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printData, setPrintData] =
    useState<{ tab: Tab; data: Profile; variant?: string }[]>();
  const [busy, setBusy] = useState(false);
  const call: Call = async (action, learnerId, input = {}) => {
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    const result = await scope.client.rpc("portal_learner_card_manage", {
      p_project: scope.projectId,
      p_action: action,
      p_id: learnerId ?? null,
      p_data: input,
    });
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    if (result.error)
      throw Error(
        result.error.code === "40001"
          ? "다른 직원이 기록을 수정했습니다. 통합카드를 다시 열어 주세요."
          : result.error.code === "42501"
            ? "이 기능에 필요한 직원 권한을 확인해 주세요."
            : result.error.code === "P0001"
              ? result.error.message
              : "통합카드를 불러오지 못했습니다. 연결 상태와 마이그레이션을 확인해 주세요.",
      );
    return result.data;
  };
  useEffect(() => {
    let current = true;
    void call<{ rows: Row[]; canRegister: boolean }>("list").then(
      (data) => {
        if (current) setListing(data);
      },
      (err) => {
        if (current) fail(err.message);
      },
    );
    return () => {
      current = false;
    };
  }, [revision]);
  useEffect(() => {
    if (!id) return;
    let current = true;
    void Promise.all(
      (["basic", "counseling", "education"] as const).map((section) =>
        call<Profile>("detail", id, { tab: section }),
      ),
    ).then(
      ([basic, counseling, education]) => {
        if (current) setOverview({ basic, counseling, education });
      },
      (err) => {
        if (current) fail(err.message);
      },
    );
    return () => {
      current = false;
    };
  }, [id, revision]);
  useEffect(() => {
    if (!id || tab === "basic" || tab === "counseling" || tab === "education")
      return;
    let current = true;
    void call<Profile>("detail", id, { tab }).then(
      (data) => {
        if (current) setDetail(data);
      },
      (err) => {
        if (current) fail(err.message);
      },
    );
    return () => {
      current = false;
    };
  }, [id, tab, revision]);
  const selected =
    tab === "documents" || tab === "history" ? detail : overview?.[tab];
  function select(learnerId: string) {
    setRegister(false);
    setId(learnerId);
    setTab("basic");
    setShowJournal(false);
    setDetail(undefined);
    setOverview(undefined);
    setPrintData(undefined);
    setPrinting(false);
    setEdit(false);
    fail("");
  }
  useEffect(() => {
    if (!printData) return;
    const clear = () => setPrintData(undefined);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, [printData]);
  const rows = listing?.rows ?? [];
  const matching = rows.filter((row) => {
    const items: Record<string, Scalar> = {
      name: row.name,
      number: row.number,
      year: row.year,
      semester: row.semester,
      disability: row.disability,
      program: row.programs.map((p) => p.title).join(" · "),
      day: row.programs.map((p) => days[p.day]).join(" · "),
      staff: row.staff,
      status: statusText(row.status),
    };
    return Object.entries(filters).every(([key, value]) =>
      String(items[key] ?? "")
        .toLowerCase()
        .includes(value.trim().toLowerCase()),
    );
  });
  async function print(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const options = form.getAll("print").map(String);
    if (!options.length) {
      fail("출력할 항목을 선택해 주세요.");
      return;
    }
    setBusy(true);
    fail("");
    try {
      const docs = await Promise.all(
        options.map(async (option) => {
          const [section, variant] = option.split("/");
          const key = section as Tab;
          return {
            tab: key,
            variant,
            data: await call<Profile>("print", id, { tab: key, variant }),
          };
        }),
      );
      setPrintData(docs);
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (register)
    return (
      <Registration
        call={call}
        rows={rows}
        close={() => setRegister(false)}
        complete={(learnerId) => {
          select(learnerId);
          refresh(revision + 1);
        }}
      />
    );
  return (
    <section className="wait-management learner-card">
      {error && <p role="alert">{error}</p>}
      {!id ? (
        <>
          <div className="learner-heading">
            <h3>학습자 목록</h3>
            {listing?.canRegister && (
              <button onClick={() => setRegister(true)}>정식 등록</button>
            )}
          </div>
          <form onSubmit={(e) => e.preventDefault()} className="learner-grid">
            {Object.entries({
              name: "성명",
              number: "등록번호",
              year: "등록연도",
              semester: "등록학기",
              disability: "장애 유형",
              program: "수강과목",
              day: "참여 요일",
              staff: "담당 직원",
              status: "학적 상태",
            }).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  value={filters[key] ?? ""}
                  onChange={(e) =>
                    setFilters({ ...filters, [key]: e.target.value })
                  }
                />
              </label>
            ))}
            <button type="button" onClick={() => setFilters({})}>
              검색 초기화
            </button>
          </form>
          <p aria-live="polite">
            {listing
              ? `검색 결과 ${matching.length}명`
              : error
                ? "목록을 표시할 수 없습니다."
                : "목록을 불러오는 중입니다."}
          </p>
          <div className="learner-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    "등록번호",
                    "성명",
                    "만 나이",
                    "장애 유형",
                    "현재 수강과목",
                    "교육 참여 요일",
                    "담당 직원",
                    "최근 상담일",
                    "학적 상태",
                  ].map((label) => (
                    <th key={label} scope="col">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matching.map((row) => (
                  <tr key={row.id}>
                    <td>{shown(row.number)}</td>
                    <td>
                      <button
                        onClick={() => select(row.id)}
                        aria-label={`${row.name} 통합카드 상세보기`}
                      >
                        {row.name}
                      </button>
                    </td>
                    <td>{shown(age(row.birthDate))}</td>
                    <td>{shown(row.disability)}</td>
                    <td>
                      {row.programs.map((p) => p.title).join(" · ") || "미확인"}
                    </td>
                    <td>
                      {Array.from(new Set(row.programs.map((p) => days[p.day])))
                        .filter(Boolean)
                        .join(" · ") || "미확인"}
                    </td>
                    <td>{shown(row.staff)}</td>
                    <td>{date(row.recent)}</td>
                    <td>{statusText(row.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="learner-heading">
            <button onClick={() => select("")} disabled={busy}>
              학습자 목록
            </button>
            <label>
              학습자 전환{" "}
              <select
                value={id}
                onChange={(e) => select(e.target.value)}
                disabled={busy}
              >
                {!rows.some((row) => row.id === id) && (
                  <option value={id}>
                    {overview?.basic.name ?? "선택한 학습자"}
                  </option>
                )}
                {rows.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.number} · {row.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {overview && (
            <section className="learner-panel">
              <div className="learner-heading">
                <div className="counsel-profile-identity">
                  <span className="counsel-profile-mark" aria-hidden="true">
                    {Array.from(overview.basic.name.trim())[0] || "학"}
                  </span>
                  <div>
                    <h3>
                      {overview.basic.name}{" "}
                      <small>{statusText(overview.basic.status)}</small>
                    </h3>
                    <p>
                      {shown(overview.basic.number)} ·{" "}
                      {term(overview.basic.year, overview.basic.semester)} ·{" "}
                      {shown(overview.basic.staff)}
                    </p>
                  </div>
                </div>
                {overview.basic.canPrint && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      setPrinting(!printing);
                      setPrintData(undefined);
                    }}
                  >
                    출력 항목 선택
                  </button>
                )}
              </div>
              <Facts
                rows={[
                  ["등록번호", shown(overview.basic.number)],
                  [
                    "생년월일",
                    shown(overview.basic.basic?.birthDate as Scalar),
                  ],
                  [
                    "만 나이",
                    shown(age(String(overview.basic.basic?.birthDate ?? ""))),
                  ],
                  ["정식 등록일", date(overview.basic.registeredAt)],
                  [
                    "등록학기",
                    term(overview.basic.year, overview.basic.semester),
                  ],
                  ["담당 직원", shown(overview.basic.staff)],
                  [
                    "현재 수강과목",
                    overview.education.educationAllowed
                      ? (overview.education.enrollments ?? [])
                          .filter((r) => r.current)
                          .map((r) => r.program.title)
                          .join(", ") || "배정 없음"
                      : "조회 권한 필요",
                  ],
                  [
                    "현재 수강과목 수",
                    overview.education.educationAllowed
                      ? (overview.education.enrollments ?? []).filter(
                          (r) => r.current,
                        ).length
                      : "미확인",
                  ],
                  [
                    "최근 상담일",
                    date(
                      overview.counseling.sessions?.find((r) => r.date)?.date,
                    ),
                  ],
                  [
                    "다음 상담 예정일",
                    date(overview.counseling.sessions?.[0]?.nextDate),
                  ],
                ]}
              />
              <Facts
                rows={[
                  [
                    "직원용 주요 지원사항",
                    shown(overview.basic.basic?.supportNote as Scalar),
                  ],
                ]}
              />
              <Attendance data={overview.education} />
              {overview.basic.basic && (
                <Notices
                  key={id}
                  data={overview.basic}
                  call={call}
                  refresh={() => refresh(revision + 1)}
                />
              )}
            </section>
          )}
          {overview && (
            <div className="counsel-detail-grid counsel-summary">
              <section className="counsel-panel">
                <h4>주요 교육 목표</h4>
                <p>{shown(overview.counseling.summary?.values.goals)}</p>
              </section>
              <section className="counsel-panel">
                <h4>승인된 교육 지원 요약</h4>
                <p>
                  {shown(
                    overview.counseling.summary?.values.learning ??
                      overview.counseling.summary?.values.methods,
                  )}
                </p>
              </section>
            </div>
          )}
          {printing && overview?.basic.canPrint && (
            <form className="learner-panel" onSubmit={print}>
              <h4>A4 PDF 출력</h4>
              <div className="learner-checks">
                {[
                  ["basic", tabs.basic],
                  ["documents", tabs.documents],
                  ["counseling/summary", "강사용 교육 지원 요약"],
                  ["education/timetable", "개인별 시간표"],
                  ["education/attendance", "수강 및 출석 현황"],
                  ["history", tabs.history],
                ].map(([value, label]) => (
                  <label key={value}>
                    <input name="print" type="checkbox" value={value} /> {label}
                  </label>
                ))}
              </div>
              <p>
                초기상담 전문, 종합사정, 관계도 출력은 해당 상담 기록에서 선택할
                수 있습니다.
              </p>
              <button disabled={busy}>출력 문서 준비</button>
              {printData && (
                <button type="button" onClick={() => window.print()}>
                  인쇄 또는 PDF 저장
                </button>
              )}
            </form>
          )}
          <nav className="wait-tools learner-tabs" aria-label="통합카드 메뉴">
            {tabKeys.map((key) => (
              <button
                key={key}
                aria-pressed={!showJournal && tab === key}
                disabled={busy}
                onClick={() => {
                  setShowJournal(false);
                  if (tab !== key) {
                    setDetail(undefined);
                    setTab(key);
                    setEdit(false);
                    fail("");
                  }
                }}
              >
                {tabs[key]}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={showJournal === "journal"}
              disabled={busy}
              onClick={() => {
                setShowJournal("journal");
                setEdit(false);
                fail("");
              }}
            >
              상담일지
            </button>
            <button
              type="button"
              aria-pressed={showJournal === "observation"}
              disabled={busy}
              onClick={() => {
                setShowJournal("observation");
                setEdit(false);
                fail("");
              }}
            >
              행동관찰일지
            </button>
            <button
              type="button"
              aria-pressed={showJournal === "support"}
              disabled={busy}
              onClick={() => {
                setShowJournal("support");
                setEdit(false);
                fail("");
              }}
            >
              개인별 교육지원계획
            </button>
            <button
              type="button"
              aria-pressed={showJournal === "review"}
              disabled={busy}
              onClick={() => {
                setShowJournal("review");
                setEdit(false);
                fail("");
              }}
            >
              평가 및 사후관리
            </button>
            <button
              type="button"
              aria-pressed={showJournal === "materials"}
              disabled={busy}
              onClick={() => {
                setShowJournal("materials");
                setEdit(false);
                fail("");
              }}
            >
              검사 및 관련 자료
            </button>
          </nav>
          {showJournal === "materials" && (
            <AssessmentMaterials
              key={id}
              scope={scope}
              active={active}
              learnerId={id}
            />
          )}
          {showJournal === "review" && (
            <EducationReview
              key={id}
              scope={scope}
              active={active}
              learnerId={id}
            />
          )}
          {showJournal === "support" && (
            <EducationSupportPlan
              key={id}
              scope={scope}
              active={active}
              learnerId={id}
            />
          )}
          {showJournal === "observation" && (
            <BehaviorObservation
              key={id}
              scope={scope}
              active={active}
              learnerId={id}
              openInitial={(recordId) => open("counseling", recordId)}
            />
          )}
          {showJournal === "journal" && (
            <CounselingJournal
              key={id}
              scope={scope}
              active={active}
              learnerId={id}
              openInitial={(recordId, network) =>
                open(network ? "network" : "counseling", recordId)
              }
            />
          )}
          {!showJournal && selected && (
            <section className="learner-panel">
              <div className="learner-heading">
                <h4>{tabs[tab]}</h4>
                {tab === "basic" && selected.canEdit && !edit && (
                  <button onClick={() => setEdit(true)}>정보 수정</button>
                )}
              </div>
              {edit ? (
                <Edit
                  data={selected}
                  call={call}
                  close={() => setEdit(false)}
                  saved={() => {
                    setEdit(false);
                    refresh(revision + 1);
                  }}
                />
              ) : (
                <Content tab={tab} data={selected} open={open} />
              )}
            </section>
          )}
          {printData &&
            createPortal(
              <article className="learner-print">
                <header>
                  <h1>화순장애인평생교육원 학습자 통합카드</h1>
                  <p>
                    {printData[0].data.name} · {shown(printData[0].data.number)}
                  </p>
                  <p>
                    출력일 {date(new Date().toISOString())} · 출력 담당자{" "}
                    {shown(printData[0].data.printedBy)}
                  </p>
                </header>
                {printData.map(({ tab: key, data, variant }) => (
                  <section key={key + variant}>
                    <h2>
                      {variant === "summary"
                        ? "교육 지원 요약"
                        : variant === "timetable"
                          ? "개인별 시간표"
                          : tabs[key]}
                    </h2>
                    <Content tab={key} data={data} variant={variant} />
                  </section>
                ))}
              </article>,
              document.body,
            )}
        </>
      )}
    </section>
  );
}

export function mountLearnerCard(
  host: HTMLElement,
  getScope: () => Scope | null,
  open: OpenRecord,
) {
  const scope = getScope();
  const root = createRoot(host);
  const active = () => {
    const current = getScope();
    return (
      host.isConnected &&
      Boolean(
        scope &&
          scope.projectId === current?.projectId &&
          scope.userId === current?.userId,
      )
    );
  };
  if (scope)
    root.render(<Workspace scope={scope} active={active} open={open} />);
  else
    root.render(
      <section className="learner-card">
        <h3>학습자 목록</h3>
        <p>
          학습자 조회와 정식 등록은 권한이 확인된 직원 계정에서 사용할 수
          있습니다.
        </p>
        <div className="learner-scroll">
          <table>
            <thead>
              <tr>
                {[
                  "등록번호",
                  "성명",
                  "만 나이",
                  "장애 유형",
                  "현재 수강과목",
                  "교육 참여 요일",
                  "담당 직원",
                  "최근 상담일",
                  "학적 상태",
                ].map((label) => (
                  <th key={label} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
          </table>
        </div>
      </section>,
    );
  const observer = new MutationObserver(() => {
    if (!host.isConnected || (scope && !active())) dispose();
  });
  function dispose() {
    observer.disconnect();
    root.unmount();
  }
  observer.observe(document.body, { childList: true, subtree: true });
  return dispose;
}
