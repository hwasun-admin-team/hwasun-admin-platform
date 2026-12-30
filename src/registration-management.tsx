import { CounselingStatus } from "./counseling-status";
import { loadConsentSummary, type ConsentSummary } from "./consent-summary";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpsProgram } from "./operations-types";
import "./waitlist-application.css";
import "./registration-management.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Fields = Record<string, string>;
type Answers = Record<string, string | Fields[]>;
type Course = { id: string; data: OpsProgram };
type Evidence = {
  state: string;
  note: string;
  checkedAt?: string;
  staff?: string;
  staffName?: string;
};
type RecordForm = {
  waitlist_id: string;
  staffName: string;
  started_at: string;
  submitted_at?: string;
  revision: number;
  status: string;
  answers: Answers;
  documents: Record<string, Evidence>;
  sensitiveAllowed: boolean;
  thirdPartyNotice?: string;
};
type Row = {
  id: string;
  name: string;
  startedAt?: string;
  programs?: string;
  staff?: string;
  submittedAt?: string;
  status: string;
  documents: string;
  hasForm: boolean;
  counselingStatus?: string;
  formalStatus?: string;
};
type Dashboard = {
  rows: Row[];
  programs: Course[];
  canEdit: boolean;
  canRead: boolean;
  canPrint: boolean;
};
const steps = [
  "기본정보 확인",
  "학력 및 교육 경험",
  "비상연락망",
  "활동지원 서비스",
  "희망 교육 및 참여시간 확인",
  "교육원 이용규칙 확인",
  "작성 내용 최종 확인",
];
const relations = [
  "배우자",
  "부모",
  "자녀",
  "형제·자매",
  "친척",
  "활동지원사",
  "친구 및 지인",
  "법적 대리인",
  "기타",
];
const disability = [
  "지체",
  "뇌병변",
  "시각",
  "청각",
  "언어",
  "지적",
  "자폐성",
  "정신",
  "신장",
  "심장",
  "호흡기",
  "간",
  "안면",
  "장루·요루",
  "뇌전증",
]
  .map((v) => v + "장애")
  .concat("잘 모르겠어요.");
const education = [
  "학교에 다닌 경험 없음",
  "초등학교",
  "중학교",
  "고등학교",
  "전문대학교",
  "대학교 이상",
  "기타",
  "응답하지 않음",
];
const experience = [
  "장애인평생교육시설",
  "장애인복지관",
  "주간활동서비스기관",
  "주간보호시설",
  "직업재활시설",
  "일반 평생교육기관",
  "기타",
  "이용 경험 없음",
];
const serviceOptions = ["이용 중", "이용하지 않음", "신청 중", "기타"];
const statuses = [
  "작성 예정",
  "작성 중",
  "작성 완료",
  "서류 보완 필요",
  "동의서 작성 예정",
  "초기상담 예정",
  "등록 보류",
  "신청 취소",
];
const slots = ["월", "화", "수", "목", "금"]
  .flatMap((d) => [d + " 오전", d + " 오후"])
  .concat("상담 후 결정");
const rules = [
  "수업 시간을 지켜주세요.",
  "수업에 참여하기 어려운 날에는 교육원에 알려주세요.",
  "다른 학습자와 선생님을 존중해주세요.",
  "교육원의 시설과 물품을 소중하게 사용해주세요.",
  "몸이 아프거나 도움이 필요할 때는 선생님에게 이야기해주세요.",
  "주소나 연락처가 변경되면 교육원에 알려주세요.",
  "수강 변경이나 교육 중단을 희망하는 경우 담당 직원과 상의해주세요.",
];
const evidenceOptions: Record<string, [string, string[]]> = {
  disability: ["장애인 증명서 또는 복지카드", ["확인", "미확인", "해당 없음"]],
  residence: ["거주지 확인 서류", ["제출", "미제출", "해당 없음"]],
  fee: ["수강료 감면 증빙서류", ["제출", "미제출", "해당 없음"]],
  other: ["기타 필요 서류", ["확인", "미확인", "해당 없음"]],
};
const labels: Fields = {
  name: "성명",
  birth: "출생연도",
  birthDate: "생년월일",
  gender: "성별",
  city: "시·군",
  town: "읍·면",
  address: "도로명 또는 지번 주소",
  addressDetail: "상세주소",
  phone: "본인 연락처",
  target: "주 연락 대상",
  contact: "주 연락 대상 연락처",
  writer: "작성자",
  disability: "장애 유형",
  severity: "장애 정도",
  education: "마지막으로 다닌 학교",
  school: "학교 유형",
  graduation: "졸업 여부",
  experience: "이용 경험",
  institution: "기관명",
  using: "현재 이용 여부",
  activity: "주요 참여 프로그램",
  noEmergency: "비상연락인 없음",
  alternative: "대체 연락 방안",
  service: "활동지원 서비스",
  programs: "희망 교육프로그램",
  favorite: "가장 듣고 싶은 수업",
  slots: "참여 가능 요일 및 시간",
  frequency: "주간 참여 희망 횟수",
  start: "이용 희망 시기",
  rules: "이용규칙 확인",
  signer: "서명자",
  signerRole: "서명 구분",
  helper: "작성 지원인",
  legalCheck: "대리 권한 확인",
};
const groupKeys = [
  [
    "name",
    "birth",
    "birthDate",
    "gender",
    "city",
    "town",
    "address",
    "addressDetail",
    "phone",
    "target",
    "contact",
    "writer",
    "disability",
    "severity",
  ],
  [
    "education",
    "school",
    "graduation",
    "experience",
    "institution",
    "using",
    "activity",
  ],
  ["noEmergency", "alternative"],
  ["service"],
  ["programs", "favorite", "slots", "frequency", "start"],
  ["rules"],
];
const contactLabels: Fields = {
  name: "성명",
  relationship: "학습자와의 관계",
  phone: "연락처",
  live: "동거 여부",
  agency: "소속 활동지원기관",
  days: "지원 가능 요일",
  times: "지원 가능 시간",
  accompany: "교육원 동행 여부",
  needs: "교육 참여 중 필요한 지원",
};
const str = (a: Answers, k: string) =>
  typeof a[k] === "string" ? (a[k] as string) : "";
const split = (s?: string) => (s || "").split("|").filter(Boolean);
const toDay = (date: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(date),
  );
const today = () => toDay(new Date().toISOString());
const age = (birth: string) =>
  birth
    ? Number(today().slice(0, 4)) -
      Number(birth.slice(0, 4)) -
      Number(today().slice(5) < birth.slice(5))
    : null;
const courseTitle = (courses: Course[], id: string) =>
  courses.find((c) => c.id === id)?.data.title || id;

function Summary({
  answers,
  courses,
  record,
  edit,
}: {
  answers: Answers;
  courses: Course[];
  record: RecordForm;
  edit?: (n: number) => void;
}) {
  function content(key: string) {
    const v = str(answers, key);
    return key === "programs" || key === "favorite"
      ? split(v)
          .map((id) => courseTitle(courses, id))
          .join(", ")
      : ["noEmergency", "rules", "legalCheck"].includes(key)
        ? v === "yes"
          ? "확인"
          : "미확인"
        : split(v).join(", ");
  }
  return (
    <>
      <p>
        대기번호 {record.waitlist_id} · 등록 신청일 {toDay(record.started_at)} ·
        담당 직원 {record.staffName}
      </p>
      {groupKeys.map((keys, i) => (
        <section className="wait-review" key={steps[i]}>
          <h3>{steps[i]}</h3>
          <dl>
            {keys.map((k) => (
              <div key={k}>
                <dt>{labels[k]}</dt>
                <dd>
                  {content(k) || "미입력"}
                  {k === "birthDate" && age(str(answers, k)) !== null
                    ? " · 만 " + age(str(answers, k)) + "세"
                    : ""}
                </dd>
              </div>
            ))}
          </dl>
          {(i === 2 || i === 3) &&
            Array.isArray(answers[i === 2 ? "emergency" : "supporters"]) &&
            (answers[i === 2 ? "emergency" : "supporters"] as Fields[]).map(
              (row, n) => (
                <dl key={n}>
                  <div>
                    <dt>{i === 2 ? "연락 우선순위" : "활동지원사"}</dt>
                    <dd>{n + 1}</dd>
                  </div>
                  {Object.entries(row).map(([k, v]) => (
                    <div key={k}>
                      <dt>{contactLabels[k]}</dt>
                      <dd>{v || "미입력"}</dd>
                    </div>
                  ))}
                </dl>
              ),
            )}
          {edit && (
            <button type="button" onClick={() => edit(i)}>
              {steps[i]} 수정
            </button>
          )}
        </section>
      ))}
    </>
  );
}

export function Signature({
  value,
  change,
}: {
  value: string;
  change: (s: string) => void;
}) {
  const text = useRef(value),
    drawing = useRef(false);
  function point(e: PointerEvent<SVGSVGElement>, start: boolean) {
    if (text.current.length > 14500) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.round(
      Math.max(0, Math.min(420, ((e.clientX - r.left) * 420) / r.width)),
    );
    const y = Math.round(
      Math.max(0, Math.min(140, ((e.clientY - r.top) * 140) / r.height)),
    );
    text.current +=
      (text.current ? " " : "") + (start ? "M" : "L") + x + " " + y;
    change(text.current);
  }
  return (
    <>
      <p>손가락이나 마우스로 서명해 주세요.</p>
      <svg
        aria-label="전자서명 칸"
        viewBox="0 0 420 140"
        preserveAspectRatio="none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          point(e, true);
        }}
        onPointerMove={(e) => {
          if (drawing.current) point(e, false);
        }}
        onLostPointerCapture={() => (drawing.current = false)}
      >
        <path d={value} fill="none" stroke="currentColor" strokeWidth="3" />
      </svg>
      <button
        type="button"
        onClick={() => {
          text.current = "";
          change("");
        }}
      >
        서명 지우기
      </button>
    </>
  );
}

function Application({
  record,
  courses,
  busy,
  error,
  save,
  close,
  preview = false,
}: {
  record: RecordForm;
  courses: Course[];
  busy: boolean;
  error: string;
  save: (a: Answers, submit: boolean) => void;
  close: () => void;
  preview?: boolean;
}) {
  const [answers, setAnswers] = useState<Answers>(() => ({
    ...record.answers,
    signature: record.submitted_at ? "" : str(record.answers, "signature"),
    legalCheck: record.submitted_at ? "" : str(record.answers, "legalCheck"),
    service:
      (
        {
          "이용하고 있어요.": "이용 중",
          "이용하지 않아요.": "이용하지 않음",
          "신청 중이에요.": "신청 중",
        } as Fields
      )[str(record.answers, "service")] || str(record.answers, "service"),
  }));
  const [step, setStep] = useState(() =>
    Math.min(6, Math.max(0, Number(str(record.answers, "step")) || 0)),
  );
  const [warning, setWarning] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    heading.current?.focus();
    dialog.current?.scrollTo(0, 0);
  }, [step]);
  const v = (k: string) => str(answers, k);
  function change(k: string, value: string | Fields[]) {
    setAnswers((old) => {
      const next = { ...old, [k]: value };
      if (k === "education" && value === "학교에 다닌 경험 없음") {
        delete next.school;
        delete next.graduation;
      }
      if (k === "experience" && (!value || value === "이용 경험 없음")) {
        delete next.institution;
        delete next.using;
        delete next.activity;
      }
      if (k === "service" && value !== "이용 중") delete next.supporters;
      if (k === "noEmergency" && value === "yes") delete next.emergency;
      if (k === "target" && value === "본인") delete next.contact;
      if (
        k === "programs" &&
        typeof value === "string" &&
        !split(value).includes(str(old, "favorite"))
      )
        delete next.favorite;
      if (k === "signerRole" || k === "signer") {
        delete next.signature;
        delete next.legalCheck;
      }
      return next;
    });
  }
  function field(k: string, type = "text", required = false) {
    return (
      <label className="wait-field">
        {labels[k]}
        {required ? " (필수)" : ""}
        <input
          type={type}
          max={type === "date" ? today() : undefined}
          value={v(k)}
          required={required}
          onChange={(e) => change(k, e.target.value)}
        />
      </label>
    );
  }
  function radio(k: string, options: string[], title = labels[k]) {
    return (
      <fieldset>
        <legend>{title}</legend>
        <div className="wait-choices">
          {options.map((x) => (
            <label key={x}>
              <input
                type="radio"
                name={k}
                checked={v(k) === x}
                onChange={() => change(k, x)}
              />
              {x}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  function multi(
    k: string,
    options: string[],
    title = labels[k],
    exclusive?: string,
  ) {
    return (
      <fieldset>
        <legend>{title}</legend>
        <div className="wait-choices">
          {options.map((x) => (
            <label key={x}>
              <input
                type="checkbox"
                checked={split(v(k)).includes(x)}
                onChange={(e) =>
                  change(
                    k,
                    (e.target.checked
                      ? x === exclusive
                        ? [x]
                        : [...split(v(k)).filter((y) => y !== exclusive), x]
                      : split(v(k)).filter((y) => y !== x)
                    ).join("|"),
                  )
                }
              />
              {x}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  function check(k: string, label: string) {
    return (
      <label className="wait-check">
        <input
          type="checkbox"
          checked={v(k) === "yes"}
          onChange={(e) => change(k, e.target.checked ? "yes" : "")}
        />
        {label}
      </label>
    );
  }
  function people(k: "emergency" | "supporters") {
    const rows = (answers[k] as Fields[] | undefined) || [];
    const emergency = k === "emergency";
    function replace(i: number, key: string, value: string) {
      change(
        k,
        rows.map((row, j) => (i === j ? { ...row, [key]: value } : row)),
      );
    }
    function move(i: number, offset: number) {
      const next = [...rows];
      [next[i], next[i + offset]] = [next[i + offset], next[i]];
      change(k, next);
    }
    return (
      <>
        {rows.map((row, i) => (
          <section key={i} className="wait-review">
            <h3 className="registration-badge">
              {emergency ? "비상연락인 · 우선순위 " : "활동지원사 "}
              {i + 1}
            </h3>
            {(emergency
              ? ["name", "relationship", "phone", "live"]
              : [
                  "name",
                  "phone",
                  "agency",
                  "days",
                  "times",
                  "accompany",
                  "needs",
                ]
            ).map((key) =>
              ["relationship", "live", "accompany"].includes(key) ? (
                <fieldset key={key}>
                  <legend>{contactLabels[key]}</legend>
                  <div className="wait-choices">
                    {(key === "relationship"
                      ? relations
                      : ["예", "아니요", "확인 필요"]
                    ).map((x) => (
                      <label key={x}>
                        <input
                          type="radio"
                          name={k + i + key}
                          checked={row[key] === x}
                          onChange={() => replace(i, key, x)}
                        />
                        {x}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : (
                <label key={key} className="wait-field">
                  {contactLabels[key]}
                  <input
                    type={key === "phone" ? "tel" : "text"}
                    value={row[key] || ""}
                    placeholder={key === "phone" ? "010-0000-0000" : undefined}
                    onChange={(e) => replace(i, key, e.target.value)}
                  />
                </label>
              ),
            )}
            <div className="wait-actions">
              {emergency && (
                <>
                  <button
                    type="button"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    우선순위 올리기
                  </button>
                  <button
                    type="button"
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    우선순위 내리기
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  change(
                    k,
                    rows.filter((_, j) => i !== j),
                  )
                }
              >
                삭제
              </button>
            </div>
          </section>
        ))}
        <div className="wait-actions">
          <button
            type="button"
            disabled={emergency && rows.length >= 3}
            onClick={() => change(k, [...rows, {}])}
          >
            {emergency ? "비상연락인 추가" : "활동지원사 추가"}
          </button>
          {emergency && v("target") !== "본인" && v("contact") && (
            <button
              type="button"
              disabled={rows.length >= 3}
              onClick={() =>
                change(k, [
                  ...rows,
                  {
                    relationship: relations.includes(v("target"))
                      ? v("target")
                      : "",
                    phone: v("contact"),
                  },
                ])
              }
            >
              주 연락 대상 정보 불러오기
            </button>
          )}
        </div>
      </>
    );
  }
  function notice() {
    return (
      <div className="wait-notice">
        <p>
          {record.thirdPartyNotice ||
            "연락인 개인정보 안내가 승인되면 연락인 정보를 저장할 수 있습니다."}
        </p>
        {record.thirdPartyNotice &&
          check(
            "thirdPartyConfirmed",
            "연락인에게 개인정보 안내를 전달했어요.",
          )}
      </div>
    );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setWarning("");
    if (step < 6) {
      setStep(step + 1);
      return;
    }
    if (preview) return;
    if (!v("name").trim() || !v("birthDate")) {
      setWarning("성명과 생년월일을 확인해 주세요.");
      setStep(0);
      return;
    }
    if (v("rules") !== "yes") {
      setWarning("이용규칙 확인이 필요해요.");
      setStep(5);
      return;
    }
    if (
      !v("signer").trim() ||
      !v("signerRole") ||
      !v("signature").includes(" L") ||
      (v("signerRole") === "법적 대리인" && v("legalCheck") !== "yes")
    ) {
      setWarning("서명자와 전자서명을 확인해 주세요.");
      return;
    }
    save({ ...answers, step: String(step) }, true);
  }
  return (
    <div className="waitlist registration-form">
      <dialog
        ref={dialog}
        aria-labelledby="registration-heading"
        onCancel={(e) => e.preventDefault()}
      >
        <div className="wait-content">
          <header>
            화순장애인평생교육원 등록원서 <span>{step + 1} / 7 단계</span>
          </header>
          {preview && (
            <p>
              화면 미리보기입니다. 가상 정보로 확인해 주세요. 저장과 제출은
              비활성화되어 있습니다.
            </p>
          )}
          <div
            className="registration-steps"
            role="progressbar"
            aria-label="작성 진행률"
            aria-valuemin={1}
            aria-valuemax={7}
            aria-valuenow={step + 1}
          >
            {steps.map((s, i) => (
              <span key={s} data-done={i <= step} />
            ))}
          </div>
          <h2 id="registration-heading" tabIndex={-1} ref={heading}>
            {step === 2 ? "응급상황 시 누구에게 연락하면 될까요?" : steps[step]}
          </h2>
          {(warning || error) && <p role="alert">{warning || error}</p>}
          <form autoComplete="off" onSubmit={submit}>
            <fieldset disabled={busy}>
              {step === 0 && (
                <>
                  <p>
                    등록 신청일 {toDay(record.started_at)} · 담당 직원{" "}
                    {record.staffName}
                  </p>
                  {field("name", "text", true)}
                  {field("birthDate", "date", true)}
                  <p>
                    만 나이 {age(v("birthDate")) ?? "미확인"}{" "}
                    {v("birth") && "· 대기 신청 출생연도 " + v("birth")}
                  </p>
                  {radio("gender", ["여성", "남성", "기타", "응답하지 않음"])}
                  {field("city")}
                  {field("town")}
                  {field("address")}
                  {field("addressDetail")}
                  {field("phone", "tel")}
                  {radio("target", ["본인", "가족", "활동지원사", "기타"])}
                  {v("target") !== "본인" && field("contact", "tel")}
                  {radio("writer", [
                    "본인",
                    "가족",
                    "활동지원사",
                    "직원",
                    "기타",
                  ])}
                  {record.sensitiveAllowed ? (
                    <>
                      {multi(
                        "disability",
                        disability,
                        "장애 유형",
                        "잘 모르겠어요.",
                      )}
                      {radio("severity", [
                        "장애의 정도가 심한 장애인",
                        "장애의 정도가 심하지 않은 장애인",
                        "확인이 필요해요.",
                      ])}
                    </>
                  ) : (
                    <p>
                      별도 동의가 확인된 경우 장애 유형과 정도를 확인할 수
                      있습니다.
                    </p>
                  )}
                </>
              )}
              {step === 1 && (
                <>
                  {radio(
                    "education",
                    education,
                    "마지막으로 다닌 학교는 어디인가요?",
                  )}
                  {v("education") !== "학교에 다닌 경험 없음" && (
                    <>
                      {radio(
                        "school",
                        ["일반학교", "특수학교", "기타", "해당 없음"],
                        "어떤 학교에 다니셨나요?",
                      )}
                      {radio(
                        "graduation",
                        ["졸업", "재학 중", "중퇴", "해당 없음"],
                        "학교를 졸업하셨나요?",
                      )}
                    </>
                  )}
                  {multi(
                    "experience",
                    experience,
                    "다른 교육기관이나 복지시설을 이용한 경험이 있으신가요?",
                    "이용 경험 없음",
                  )}
                  {v("experience") && v("experience") !== "이용 경험 없음" && (
                    <>
                      {field("institution")}
                      {radio("using", [
                        "이용 중",
                        "이용하지 않음",
                        "확인 필요",
                      ])}
                      {field("activity")}
                    </>
                  )}
                </>
              )}
              {step === 2 && (
                <>
                  {check("noEmergency", "비상연락인이 없어요.")}
                  {v("noEmergency") === "yes" ? (
                    field("alternative")
                  ) : (
                    <>
                      {notice()}
                      {people("emergency")}
                    </>
                  )}
                </>
              )}
              {step === 3 && (
                <>
                  {radio(
                    "service",
                    serviceOptions,
                    "현재 활동지원 서비스를 이용하고 계신가요?",
                  )}
                  {v("service") === "이용 중" && (
                    <>
                      {notice()}
                      {people("supporters")}
                    </>
                  )}
                </>
              )}
              {step === 4 && (
                <>
                  <fieldset>
                    <legend>어떤 수업을 듣고 싶으세요?</legend>
                    <div className="wait-choices">
                      {courses
                        .filter(
                          (c) =>
                            c.data.active ||
                            split(v("programs")).includes(c.id),
                        )
                        .map((c) => (
                          <label key={c.id}>
                            <input
                              type="checkbox"
                              checked={split(v("programs")).includes(c.id)}
                              onChange={(e) =>
                                change(
                                  "programs",
                                  (e.target.checked
                                    ? [...split(v("programs")), c.id]
                                    : split(v("programs")).filter(
                                        (id) => id !== c.id,
                                      )
                                  ).join("|"),
                                )
                              }
                            />
                            <span>
                              {c.data.title}
                              <small>
                                {c.data.academicYear}년 {c.data.semester}학기 ·{" "}
                                {c.data.scheduleMode === "specific_dates"
                                  ? c.data.sessionDates.join(", ")
                                  : "일월화수목금토"[c.data.weekday] +
                                    "요일"}{" "}
                                {c.data.startTime}–{c.data.endTime}
                              </small>
                            </span>
                          </label>
                        ))}
                    </div>
                  </fieldset>
                  {split(v("programs")).length > 0 && (
                    <label className="wait-field">
                      가장 듣고 싶은 수업
                      <select
                        value={v("favorite")}
                        onChange={(e) => change("favorite", e.target.value)}
                      >
                        <option value="">선택</option>
                        {split(v("programs")).map((id) => (
                          <option value={id} key={id}>
                            {courseTitle(courses, id)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {multi(
                    "slots",
                    slots,
                    "언제 오실 수 있나요?",
                    "상담 후 결정",
                  )}
                  {radio("frequency", [
                    "1회",
                    "2회",
                    "3회",
                    "4회",
                    "5회",
                    "상담 후 결정",
                  ])}
                  {field("start")}
                </>
              )}
              {step === 5 && (
                <>
                  <h3>함께 즐겁고 안전한 교육원 생활을 위해 읽어주세요.</h3>
                  <ol>
                    {rules.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ol>
                  <p>
                    교육원은 학습자의 인권과 자기결정권을 존중하고 안전한
                    교육환경을 제공하기 위해 노력합니다.
                  </p>
                  {check("rules", "교육원 이용규칙을 읽고 확인했어요.")}
                </>
              )}
              {step === 6 && (
                <>
                  <Summary
                    answers={answers}
                    record={record}
                    courses={courses}
                    edit={setStep}
                  />
                  <h3>신청자 전자서명</h3>
                  {radio("signerRole", ["본인", "법적 대리인"])}
                  {field("signer", "text", true)}
                  {field("helper")}
                  {v("signerRole") === "법적 대리인" &&
                    check(
                      "legalCheck",
                      "담당 직원이 대리 서명 권한을 확인했어요.",
                    )}
                  <Signature
                    key={v("signer") + "|" + v("signerRole")}
                    value={v("signature")}
                    change={(value) => change("signature", value)}
                  />
                  <p>서명일 {today()} · 개인정보 동의서는 별도로 작성합니다.</p>
                </>
              )}
              <div className="wait-actions">
                <button
                  type="button"
                  disabled={step === 0}
                  onClick={() => setStep(step - 1)}
                >
                  이전
                </button>
                <button type="submit" disabled={preview && step === 6}>
                  {step === 6 ? "등록원서 제출" : "다음"}
                </button>
                {!preview && !record.submitted_at && (
                  <button
                    type="button"
                    onClick={() =>
                      save({ ...answers, step: String(step) }, false)
                    }
                  >
                    임시저장
                  </button>
                )}
                <button type="button" onClick={close}>
                  닫기
                </button>
              </div>
            </fieldset>
          </form>
        </div>
      </dialog>
    </div>
  );
}

function RegistrationPreview() {
  const [open, setOpen] = useState(false);
  return (
    <section className="wait-management">
      <p>개발 미리보기에서 등록원서의 7단계 화면을 확인할 수 있습니다.</p>
      <button type="button" onClick={() => setOpen(true)}>
        등록원서 미리보기
      </button>
      {open && (
        <Application
          record={{
            waitlist_id: "",
            staffName: "미리보기",
            started_at: new Date().toISOString(),
            revision: 0,
            status: "",
            answers: {},
            documents: {},
            sensitiveAllowed: false,
          }}
          courses={[]}
          busy={false}
          error=""
          preview
          save={() => {}}
          close={() => setOpen(false)}
        />
      )}
    </section>
  );
}

function Management({
  scope,
  active,
  initialId,
  readExisting = false,
  openConsent,
}: {
  scope: Scope;
  active: () => boolean;
  initialId?: string;
  readExisting?: boolean;
  openConsent?: (id: string) => void;
}) {
  const [list, setList] = useState<Dashboard>();
  const [consent, setConsent] = useState<Record<string, ConsentSummary>>({});
  const [record, setRecord] = useState<RecordForm>();
  const [editing, edit] = useState(false);
  const [error, setError] = useState("");
  const [message, say] = useState("");
  const [busy, setBusy] = useState(false);
  const [filters, filter] = useState<Fields>({});
  const [printing, setPrinting] = useState<RecordForm>();
  const pending = useRef(false);
  async function rpc(
    action: string,
    id?: string,
    data: Record<string, unknown> = {},
  ) {
    const r = await scope.client.rpc("portal_registration_manage", {
      p_project: scope.projectId,
      p_action: action,
      p_id: id ?? null,
      p_data: data,
    });
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    if (r.error)
      throw Error(
        r.error.code === "42501"
          ? "등록원서 접근 권한을 확인해 주세요."
          : r.error.code === "P0001"
            ? r.error.message
            : "등록원서 요청을 처리하지 못했습니다. 입력값과 연결 상태를 확인해 주세요.",
      );
    return r.data;
  }
  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    say("");
    try {
      await work();
    } catch (e) {
      if (active()) setError((e as Error).message);
    } finally {
      pending.current = false;
      if (active()) setBusy(false);
    }
  }
  async function refresh() {
    setList(await rpc("list"));
    const next = await loadConsentSummary(scope.client, scope.projectId);
    if (active()) setConsent(next);
  }
  function open(id: string, start: boolean) {
    void run(async () => {
      const entry = (await rpc(start ? "start" : "open", id)) as RecordForm;
      setRecord(entry);
      edit(start);
      await refresh();
    });
  }
  useEffect(() => {
    if (initialId) open(initialId, !readExisting);
    else void run(refresh);
  }, []);
  useEffect(() => {
    if (!printing) return;
    const after = () => setPrinting(undefined);
    window.addEventListener("afterprint", after, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", after);
  }, [printing]);
  function save(answers: Answers, submit: boolean) {
    if (!record) return;
    void run(async () => {
      await rpc(submit ? "submit" : "save", record.waitlist_id, {
        revision: record.revision,
        answers,
      });
      edit(false);
      setRecord(undefined);
      say(submit ? "등록원서를 제출했습니다." : "임시저장했습니다.");
      await refresh();
    });
  }
  function documents(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!record) return;
    const fields = new FormData(e.currentTarget);
    const docs = Object.fromEntries(
      Object.keys(evidenceOptions).flatMap((key) =>
        fields.get(key)
          ? [[key, { state: fields.get(key), note: fields.get(key + "Note") }]]
          : [],
      ),
    );
    void run(async () => {
      setRecord(
        await rpc("documents", record.waitlist_id, {
          revision: record.revision,
          documents: docs,
        }),
      );
      say("증빙서류 확인을 저장했습니다.");
      await refresh();
    });
  }
  const courses = list?.programs ?? [];
  const rows =
    list?.rows.filter(
      (r) =>
        (!filters.name || r.name?.includes(filters.name.trim())) &&
        (!filters.date ||
          (r.startedAt && toDay(r.startedAt) === filters.date)) &&
        (!filters.staff || filters.staff === r.staff) &&
        (!filters.status || filters.status === r.status),
    ) ?? [];
  return (
    <section className="wait-management registration-management">
      <p role="status">{busy ? "처리 중…" : message}</p>
      {error && !editing && <p role="alert">{error}</p>}
      {!record && list && (
        <>
          <div className="wait-fields">
            <label>
              성명
              <input
                type="search"
                value={filters.name || ""}
                onChange={(e) => filter({ ...filters, name: e.target.value })}
              />
            </label>
            <label>
              등록 신청일
              <input
                type="date"
                value={filters.date || ""}
                onChange={(e) => filter({ ...filters, date: e.target.value })}
              />
            </label>
            <label>
              담당 직원
              <select
                value={filters.staff || ""}
                onChange={(e) => filter({ ...filters, staff: e.target.value })}
              >
                <option value="">전체</option>
                {[
                  ...new Set(list.rows.map((r) => r.staff).filter(Boolean)),
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              등록원서 상태
              <select
                value={filters.status || ""}
                onChange={(e) => filter({ ...filters, status: e.target.value })}
              >
                <option value="">전체</option>
                {statuses.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <button onClick={() => filter({})}>검색 초기화</button>
          </div>
          <div className="wait-tables">
            <table>
              <thead>
                <tr>
                  {[
                    "대기번호",
                    "성명",
                    "등록 신청일",
                    "희망 교육프로그램",
                    "담당 직원",
                    "등록원서 작성 상태",
                    "증빙서류 확인",
                    "동의서 작성",
                    "초기상담 진행",
                  ].map((x) => (
                    <th scope="col" key={x}>
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td>
                    <td>
                      {list.canRead && (r.hasForm || list.canEdit) ? (
                        <button
                          disabled={busy}
                          onClick={() => open(r.id, !r.hasForm)}
                        >
                          {r.name}
                        </button>
                      ) : (
                        r.name
                      )}
                    </td>
                    <td>{r.startedAt ? toDay(r.startedAt) : "—"}</td>
                    <td>
                      {split(r.programs)
                        .map((id) => courseTitle(courses, id))
                        .join(", ")}
                    </td>
                    <td>{r.staff || "미지정"}</td>
                    <td>
                      <CounselingStatus
                        label={
                          (r.submittedAt && !r.formalStatus
                            ? "작성 완료 · "
                            : "") + (r.formalStatus ?? r.status)
                        }
                      />
                    </td>
                    <td>
                      <CounselingStatus label={r.documents} />
                    </td>
                    <td>
                      {consent[r.id]
                        ? "개인정보 " +
                          consent[r.id].privacy +
                          " · 민감정보 " +
                          consent[r.id].sensitive
                        : "확인되지 않음"}
                    </td>
                    <td>
                      <CounselingStatus
                        label={r.counselingStatus || "미진행"}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p>조건에 맞는 등록원서가 없습니다.</p>}
        </>
      )}
      {record && !editing && (
        <>
          <div className="wait-tools">
            <button
              onClick={() => {
                setRecord(undefined);
                void run(refresh);
              }}
            >
              목록으로
            </button>
            {list?.canEdit &&
              !["신청 취소", "정식 등록 완료"].includes(record.status) && (
                <button disabled={busy} onClick={() => edit(true)}>
                  등록원서 수정
                </button>
              )}
            {list?.canPrint && (
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () =>
                    setPrinting(await rpc("print", record.waitlist_id)),
                  )
                }
              >
                등록원서 출력
              </button>
            )}
          </div>
          <div className="counsel-detail-grid">
            <section className="counsel-panel">
              <h3>
                등록원서 · <CounselingStatus label={record.status} />
              </h3>
              {record.submitted_at && (
                <p>
                  서명일 {toDay(record.submitted_at)} · 서명자{" "}
                  {str(record.answers, "signer")} (
                  {str(record.answers, "signerRole")})
                </p>
              )}
              {record.submitted_at && openConsent && (
                <button
                  disabled={busy}
                  onClick={() => openConsent(record.waitlist_id)}
                >
                  동의서 확인 및 작성
                </button>
              )}
              {consent[record.waitlist_id] && (
                <p>
                  등록 개인정보 처리 동의{" "}
                  {consent[record.waitlist_id].privacyReady
                    ? "확인"
                    : "별도 확인 필요"}{" "}
                  · 상담에 필요한 민감정보 처리 범위는 동의서에서 확인하세요.
                </p>
              )}
              <Summary
                answers={record.answers}
                record={record}
                courses={courses}
              />
              {record.submitted_at && (
                <svg viewBox="0 0 420 140" aria-label="등록원서 전자서명">
                  <path
                    d={str(record.answers, "signature")}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="3"
                  />
                </svg>
              )}
            </section>
            <details open className="counsel-panel">
              <summary>증빙서류 확인 · 직원 전용</summary>
              <p>
                등록원서 {record.submitted_at ? "작성 완료" : "작성 중"} ·
                개인정보 동의서{" "}
                {consent[record.waitlist_id]?.privacy || "확인되지 않음"} ·
                민감정보 동의서{" "}
                {consent[record.waitlist_id]?.sensitive || "확인되지 않음"} ·
                사진·영상 동의{" "}
                {consent[record.waitlist_id]?.photo || "확인되지 않음"}
              </p>
              <form key={record.revision} onSubmit={documents}>
                <fieldset disabled={busy || !list?.canEdit}>
                  {Object.entries(evidenceOptions).map(
                    ([key, [label, states]]) => (
                      <div className="wait-fields" key={key}>
                        <label>
                          {label}
                          <select
                            name={key}
                            defaultValue={record.documents[key]?.state || ""}
                          >
                            <option value="">상태 선택</option>
                            {states.map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          비고
                          <input
                            name={key + "Note"}
                            maxLength={500}
                            defaultValue={record.documents[key]?.note || ""}
                          />
                        </label>
                        {record.documents[key]?.checkedAt && (
                          <p>
                            확인일 {toDay(record.documents[key].checkedAt!)} ·
                            확인 담당자{" "}
                            {record.documents[key].staffName ||
                              record.documents[key].staff}
                          </p>
                        )}
                      </div>
                    ),
                  )}
                  {list?.canEdit && <button>증빙서류 확인 저장</button>}
                </fieldset>
              </form>
            </details>
          </div>
          {list?.canEdit && record.status !== "정식 등록 완료" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void run(async () => {
                  setRecord(
                    await rpc("status", record.waitlist_id, {
                      revision: record.revision,
                      status: f.get("status"),
                      reason: f.get("reason"),
                    }),
                  );
                  await refresh();
                });
              }}
            >
              <div className="wait-fields">
                <label>
                  진행 상태
                  <select required name="status">
                    <option value="">선택</option>
                    <option>등록 보류</option>
                    <option>신청 취소</option>
                  </select>
                </label>
                <label>
                  사유
                  <input required name="reason" maxLength={500} />
                </label>
                <button disabled={busy}>상태 저장</button>
              </div>
            </form>
          )}
        </>
      )}
      {record && editing && (
        <Application
          key={record.waitlist_id}
          record={record}
          courses={courses}
          busy={busy}
          error={error}
          save={save}
          close={() => {
            edit(false);
            setRecord(undefined);
          }}
        />
      )}
      {printing && (
        <div className="wait-print">
          <h2>화순장애인평생교육원 등록원서</h2>
          <Summary
            answers={printing.answers}
            record={printing}
            courses={courses}
          />
          {printing.submitted_at && (
            <>
              <p>
                서명자 {str(printing.answers, "signer")} · 서명일{" "}
                {toDay(printing.submitted_at)}
              </p>
              <svg viewBox="0 0 420 140" aria-label="등록원서 전자서명">
                <path
                  d={str(printing.answers, "signature")}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                />
              </svg>
            </>
          )}
        </div>
      )}
    </section>
  );
}

export function mountRegistrationManagement(
  host: HTMLElement,
  getScope: () => Scope | null,
  initialId?: string,
  openConsent?: (id: string) => void,
  readExisting = false,
) {
  const scope = getScope();
  if (!scope && import.meta.env.DEV) {
    const root = createRoot(host);
    root.render(<RegistrationPreview />);
    const observer = new MutationObserver(() => {
      if (host.isConnected && !getScope()) return;
      observer.disconnect();
      root.unmount();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {};
  }
  if (!scope) {
    host.textContent =
      "직원 계정과 등록원서 접근 권한이 확인되면 등록원서를 볼 수 있습니다.";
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
    <Management
      key={initialId ?? "list"}
      scope={scope}
      active={active}
      initialId={initialId}
      readExisting={readExisting}
      openConsent={openConsent}
    />,
  );
  const observer = new MutationObserver(() => {
    if (!active()) {
      observer.disconnect();
      root.unmount();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return (id?: string, existing = false) =>
    root.render(
      <Management
        key={id ? `${id}-${existing}` : "list"}
        scope={scope}
        active={active}
        initialId={id}
        readExisting={existing}
        openConsent={openConsent}
      />,
    );
}
