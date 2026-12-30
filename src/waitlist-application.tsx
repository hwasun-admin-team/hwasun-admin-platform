import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OpsProgram } from "./operations-types";
import "./waitlist-application.css";

type Scope = { client: SupabaseClient; projectId: string };
type Answers = Record<string, string>;
type Course = { id: string; data: OpsProgram };
type Settings = {
  available: boolean;
  policy: {
    version: string;
    privacy_notice: string;
    sensitive_notice: string;
    retention_notice: string;
  };
  programs: Course[];
  draft?: Answers;
};
const labels = [
  "기본 정보",
  "장애 및 지원정보",
  "참여 희망 시간",
  "희망 교육프로그램",
  "알게 된 경로",
  "유의사항과 서명",
  "최종 확인",
];
const notices = [
  "대기자 신청은 교육원에 정식으로 등록하는 것이 아닙니다.",
  "희망하는 수업에 자리가 생기면 교육원에서 연락드립니다.",
  "등록 시 상담과 필요한 서류 제출이 진행됩니다.",
  "연락처가 변경되거나 교육원 이용을 원하지 않으실 경우 알려주세요.",
  "교육 중 도움이 필요한 부분은 상담을 통해 함께 지원방법을 결정합니다.",
];
const days = ["월", "화", "수", "목", "금"];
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
  .map((name) => name + "장애")
  .concat("잘 모르겠어요.");
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(),
  );

function Application({
  scope,
  active,
}: {
  scope: Scope | null;
  active: () => boolean;
}) {
  const [request, setRequest] = useState(() => crypto.randomUUID());
  const [settings, setSettings] = useState<Settings>();
  const [answers, setAnswers] = useState<Answers>({});
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [number, setNumber] = useState("");
  const [dialogOpen, open] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const signature = useRef("");
  const drawing = useRef(false);
  const pending = useRef(false);
  const epoch = useRef(0);
  const [date, setDate] = useState(today);
  useEffect(() => {
    const element = dialog.current;
    if (dialogOpen && element && !element.open) element.showModal();
    heading.current?.focus();
    element?.scrollTo(0, 0);
  }, [dialogOpen, step, number]);
  function clear() {
    epoch.current++;
    setAnswers({});
    signature.current = "";
    drawing.current = false;
    setSettings(undefined);
    setBusy(false);
    setError("");
    setStep(0);
    setNumber("");
    open(false);
    dialog.current?.close();
  }
  useEffect(() => {
    const leave = () => {
      clear();
      setRequest(crypto.randomUUID());
    };
    window.addEventListener("pagehide", leave);
    return () => {
      epoch.current++;
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  async function call(action: "open" | "draft" | "submit") {
    if (
      (action !== "open" && (!scope || !settings?.available)) ||
      !active() ||
      pending.current
    )
      return;
    pending.current = true;
    const version = epoch.current;
    setBusy(true);
    setError("");
    try {
      const { data, error: failure } = scope
        ? await scope.client.rpc("portal_waitlist_apply", {
            p_project: scope.projectId,
            p_request: request,
            p_action: action,
            p_version: settings?.policy.version ?? null,
            p_answers:
              action === "open" ? {} : { ...answers, step: String(step) },
          })
        : { data: null, error: null };
      if (!active() || epoch.current !== version) return;
      if (failure && action !== "open") throw failure;
      if (action === "open") {
        const next: Settings = data?.available
          ? data
          : {
              available: false,
              policy: {
                version: "",
                privacy_notice:
                  "현재는 작성 화면만 확인할 수 있어요. 가상 정보를 입력해 주세요.",
                sensitive_notice: "실제 장애정보를 입력하지 마세요.",
                retention_notice:
                  "저장과 제출은 접수 설정이 완료되면 사용할 수 있어요.",
              },
              programs: [],
            };
        setSettings(next);
        setAnswers(next.draft ?? {});
        signature.current = next.draft?.signature ?? "";
        setDate(today());
        setStep(Math.min(6, Math.max(0, Number(next.draft?.step) || 0)));
        open(true);
      } else if (action === "draft") {
        clear();
        setError(
          "임시저장했습니다. 이 상담 화면에서 이어서 작성할 수 있습니다.",
        );
      } else {
        setAnswers({});
        signature.current = "";
        setSettings(undefined);
        setNumber(data.number);
        setRequest(crypto.randomUUID());
      }
    } catch {
      if (active() && epoch.current === version)
        setError(
          "처리하지 못했습니다. 입력 내용과 접수 권한을 확인하고 다시 시도해 주세요.",
        );
    } finally {
      pending.current = false;
      if (epoch.current === version) setBusy(false);
    }
  }
  function change(key: string, value: string) {
    setAnswers((old) => {
      const next = { ...old, [key]: value };
      if (key === "target" && (value === "본인" || old.target !== value))
        delete next.contact;
      if (key === "sensitive" && value !== "yes") {
        delete next.disability;
        delete next.severity;
      }
      if (key === "programs" && !value.split("|").includes(next.favorite))
        delete next.favorite;
      if (key === "source" && !sourceDetails.includes(value))
        delete next.sourceDetail;
      return next;
    });
  }
  const selected = (key: string) =>
    (answers[key] ?? "").split("|").filter(Boolean);
  function toggle(key: string, value: string, checked: boolean) {
    const alternatives = ["상담 후 결정", "잘 모르겠어요."];
    const next = checked
      ? alternatives.includes(value)
        ? [value]
        : [...selected(key).filter((v) => !alternatives.includes(v)), value]
      : selected(key).filter((v) => v !== value);
    change(key, next.join("|"));
  }
  function field(key: string, label: string, required = false, type = "text") {
    return (
      <label className="wait-field">
        {label}
        {required ? " (필수)" : " (선택)"}
        <input
          type={type}
          maxLength={type === "tel" ? 20 : 160}
          required={required}
          pattern={
            type === "tel"
              ? "[0-9 +\\(\\)\\-]{8,20}"
              : type === "text"
                ? ".*\\S.*"
                : undefined
          }
          min={type === "number" ? 1900 : undefined}
          max={type === "number" ? Number(date.slice(0, 4)) : undefined}
          value={answers[key] ?? ""}
          onChange={(e) => change(key, e.target.value)}
        />
      </label>
    );
  }
  function choices(
    key: string,
    label: string,
    options: string[],
    multi = false,
    required = false,
  ) {
    return (
      <fieldset>
        <legend>
          {label} {required ? "(필수)" : "(선택)"}
        </legend>
        <div className="wait-choices">
          {options.map((v) => (
            <label key={v}>
              <input
                name={key}
                type={multi ? "checkbox" : "radio"}
                required={required}
                checked={selected(key).includes(v)}
                onChange={(e) =>
                  multi ? toggle(key, v, e.target.checked) : change(key, v)
                }
              />
              {v}
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  function check(key: string, label: string, required = false) {
    return (
      <label className="wait-check">
        <input
          type="checkbox"
          required={required}
          checked={answers[key] === "yes"}
          onChange={(e) => change(key, e.target.checked ? "yes" : "")}
        />
        {label}
      </label>
    );
  }
  const sourceDetails = [
    "장애인 관련 기관 소개",
    "군청 및 행정복지센터",
    "활동지원기관",
    "기타",
  ];
  const courses = settings?.programs ?? [];
  const courseName = (id: string) =>
    courses.find((c) => c.id === id)?.data.title ?? id;
  const t = (key: string) => answers[key] || "미입력";
  const checkState = (key: string) =>
    answers[key] === "yes" ? "확인함" : "확인하지 않음";
  const summary = [
    [
      ["신청일", date],
      ["성명", t("name")],
      ["출생연도", t("birth")],
      ["시·군", t("city")],
      ["읍·면", t("town")],
      ["본인 연락처", t("phone")],
      ["주 연락 대상", t("target")],
      [
        "주 연락 대상 연락처",
        answers.target === "본인" ? t("phone") : t("contact"),
      ],
      ["연락 방법", t("method")],
      ["작성자", t("writer")],
    ],
    [
      ["장애 유형", selected("disability").join(", ")],
      ["장애 정도", t("severity")],
      ["활동지원 서비스", t("service")],
      ["방문 지원", selected("visit").join(", ")],
      ["민감정보 동의", checkState("sensitive")],
    ],
    [["희망 시간", selected("slots").join(", ")]],
    [
      ["희망 수업", selected("programs").map(courseName).join(", ")],
      [
        "가장 듣고 싶은 수업",
        answers.favorite ? courseName(answers.favorite) : "미입력",
      ],
      ["주당 횟수", t("frequency")],
      ["이용 희망 시기", t("start")],
      ["기타 희망 프로그램", t("otherProgram")],
      ["수업 선택", t("undecided")],
    ],
    [
      ["알게 된 경로", t("source")],
      ["기관 또는 기타 내용", t("sourceDetail")],
    ],
    [
      ["유의사항", checkState("notice")],
      ["개인정보 동의", checkState("privacy")],
      ["서명자", t("signer")],
      ["작성일", date],
      ["전자서명", answers.signature ? "작성함" : "미작성"],
    ],
  ];
  function validate() {
    if (
      !answers.name?.trim() ||
      !answers.writer ||
      !answers.target ||
      !/^[0-9 +()-]{8,20}$/.test(
        answers[answers.target === "본인" ? "phone" : "contact"] || "",
      )
    ) {
      setStep(0);
      setError("성명, 작성자와 연락 정보를 확인해 주세요.");
      return false;
    }
    if (
      answers.privacy !== "yes" ||
      answers.notice !== "yes" ||
      !answers.signer?.trim() ||
      !answers.signature?.includes(" L")
    ) {
      setStep(5);
      setError("유의사항, 개인정보 동의와 서명을 확인해 주세요.");
      return false;
    }
    return true;
  }
  return (
    <div className="waitlist">
      {!dialogOpen && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => void call("open")}
          >
            <span aria-hidden="true">+ </span>대기자 신청서 작성
          </button>
          <p role="status">{error}</p>
        </>
      )}
      {dialogOpen && (
        <dialog
          ref={dialog}
          aria-labelledby="wait-title"
          onCancel={(e) => e.preventDefault()}
        >
          <div className="wait-content">
            <h2 id="wait-title" tabIndex={-1} ref={heading}>
              {number ? "신청이 완료됐어요" : labels[step]}
            </h2>
            {number ? (
              <>
                <p>대기자 번호</p>
                <strong>{number}</strong>
                <p>이 번호를 확인한 뒤 닫아 주세요.</p>
                <button onClick={clear}>닫기</button>
              </>
            ) : (
              settings && (
                <>
                  <p>
                    {step + 1} / {labels.length} 단계
                  </p>
                  <progress
                    value={step + 1}
                    max={labels.length}
                    aria-label="신청서 작성 진행률"
                  />
                  <p role="status">{error}</p>
                  <form
                    autoComplete="off"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setError("");
                      if (step < 6) setStep(step + 1);
                      else if (validate()) void call("submit");
                    }}
                  >
                    <fieldset disabled={busy}>
                      {step === 0 && (
                        <>
                          <div className="wait-notice">
                            <p>{settings.policy.privacy_notice}</p>
                            <p>{settings.policy.retention_notice}</p>
                            {check(
                              "privacy",
                              "개인정보 수집과 이용에 동의해요.",
                              true,
                            )}
                          </div>
                          <p>신청일 {date}</p>
                          {field("name", "성명", true)}
                          {field("birth", "출생연도", false, "number")}
                          {field("city", "사는 곳의 시·군")}
                          {field("town", "사는 곳의 읍·면")}
                          {choices(
                            "target",
                            "누구에게 연락하면 될까요?",
                            ["본인", "가족", "활동지원사", "기타"],
                            false,
                            true,
                          )}
                          {field(
                            "phone",
                            "본인 연락처",
                            answers.target === "본인",
                            "tel",
                          )}
                          {answers.target &&
                            answers.target !== "본인" &&
                            field(
                              "contact",
                              "주 연락 대상 연락처",
                              true,
                              "tel",
                            )}
                          {choices(
                            "method",
                            "어떤 방법으로 연락받는 게 편하세요?",
                            ["전화", "문자"],
                          )}
                          {choices(
                            "writer",
                            "누가 작성하고 있나요?",
                            ["본인", "가족", "활동지원사", "직원", "기타"],
                            false,
                            true,
                          )}
                        </>
                      )}
                      {step === 1 && (
                        <>
                          <p>{settings.policy.sensitive_notice}</p>
                          {check(
                            "sensitive",
                            "장애정보를 따로 수집하고 이용하는 데 동의해요. (선택)",
                          )}
                          {answers.sensitive === "yes" && (
                            <>
                              {choices(
                                "disability",
                                "어떤 유형의 장애가 있으신가요? 여러 개를 고를 수 있어요.",
                                disability,
                                true,
                              )}
                              {choices(
                                "severity",
                                "장애 정도는 어떻게 되시나요?",
                                [
                                  "장애의 정도가 심한 장애인",
                                  "장애의 정도가 심하지 않은 장애인",
                                  "확인이 필요해요.",
                                ],
                              )}
                            </>
                          )}
                          {choices(
                            "service",
                            "활동지원 서비스를 이용하고 계신가요?",
                            [
                              "이용하고 있어요.",
                              "이용하지 않아요.",
                              "신청 중이에요.",
                            ],
                          )}
                          {choices(
                            "visit",
                            "교육원에 오실 때 도움이 필요하신가요?",
                            [
                              "혼자 방문할 수 있어요.",
                              "가족과 함께 방문할 예정이에요.",
                              "활동지원사와 함께 방문할 예정이에요.",
                              "이동이나 보행에 도움이 필요해요.",
                              "상담할 때 이야기하고 싶어요.",
                            ],
                            true,
                          )}
                        </>
                      )}
                      {step === 2 && (
                        <>
                          <p>
                            언제 교육원에 오실 수 있나요? 가능한 시간을 모두
                            골라 주세요.
                          </p>
                          <table>
                            <thead>
                              <tr>
                                <th scope="col">요일</th>
                                <th scope="col">오전</th>
                                <th scope="col">오후</th>
                              </tr>
                            </thead>
                            <tbody>
                              {days.map((day, index) => (
                                <tr key={day}>
                                  <th scope="row">{day}요일</th>
                                  {["오전", "오후"].map(
                                    (period, periodIndex) => {
                                      const slot = day + " " + period;
                                      const scheduled = courses.filter(
                                        (c) =>
                                          c.data.scheduleMode === "weekly" &&
                                          c.data.weekday === index + 1 &&
                                          Number(c.data.startTime.slice(0, 2)) <
                                            12 ===
                                            (periodIndex === 0),
                                      );
                                      return (
                                        <td key={period}>
                                          <label>
                                            <input
                                              type="checkbox"
                                              checked={selected(
                                                "slots",
                                              ).includes(slot)}
                                              onChange={(e) =>
                                                toggle(
                                                  "slots",
                                                  slot,
                                                  e.target.checked,
                                                )
                                              }
                                            />
                                            {day} {period}
                                            {scheduled.length > 0 && (
                                              <small>
                                                {scheduled
                                                  .map(
                                                    (c) =>
                                                      c.data.startTime +
                                                      "–" +
                                                      c.data.endTime,
                                                  )
                                                  .filter(
                                                    (v, i, all) =>
                                                      all.indexOf(v) === i,
                                                  )
                                                  .join(" / ")}
                                              </small>
                                            )}
                                          </label>
                                        </td>
                                      );
                                    },
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <label className="wait-check">
                            <input
                              type="checkbox"
                              checked={selected("slots").includes(
                                "상담 후 결정",
                              )}
                              onChange={(e) =>
                                toggle(
                                  "slots",
                                  "상담 후 결정",
                                  e.target.checked,
                                )
                              }
                            />
                            상담 후 결정
                          </label>
                        </>
                      )}
                      {step === 3 && (
                        <>
                          <p>
                            어떤 수업을 듣고 싶으신가요? 여러 개를 골라도 돼요.
                          </p>
                          <div className="wait-choices">
                            {courses.map((c) => (
                              <label key={c.id}>
                                <input
                                  type="checkbox"
                                  checked={selected("programs").includes(c.id)}
                                  onChange={(e) =>
                                    toggle("programs", c.id, e.target.checked)
                                  }
                                />
                                <span aria-hidden="true">📚</span>
                                <span>
                                  {c.data.title}
                                  <small>
                                    {c.data.academicYear}년 {c.data.semester}
                                    학기 ·{" "}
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
                          {!courses.length && (
                            <p>현재 선택할 수 있는 교육프로그램이 없습니다.</p>
                          )}
                          <label className="wait-field">
                            가장 듣고 싶은 수업 (선택)
                            <select
                              value={answers.favorite ?? ""}
                              onChange={(e) =>
                                change("favorite", e.target.value)
                              }
                            >
                              <option value="">선택 안 함</option>
                              {selected("programs").map((id) => (
                                <option key={id} value={id}>
                                  {courseName(id)}
                                </option>
                              ))}
                            </select>
                          </label>
                          {choices(
                            "frequency",
                            "일주일에 몇 번 참여하고 싶으세요?",
                            ["1회", "2회", "3회", "4회", "5회", "상담 후 결정"],
                          )}
                          {field("start", "교육원 이용 희망 시기")}
                          {field("otherProgram", "기타 희망 프로그램")}
                          {choices("undecided", "수업을 고르기 어려우세요?", [
                            "잘 모르겠어요.",
                            "상담 후 결정할래요.",
                          ])}
                        </>
                      )}
                      {step === 4 && (
                        <>
                          {choices(
                            "source",
                            "우리 교육원을 어떻게 알게 되셨나요?",
                            [
                              "가족 및 지인 소개",
                              "기존 학습자 소개",
                              ...sourceDetails.slice(0, 3),
                              "블로그 및 SNS",
                              "홍보물",
                              "기타",
                            ],
                          )}
                          {sourceDetails.includes(answers.source) &&
                            field("sourceDetail", "기관 이름 또는 기타 내용")}
                        </>
                      )}
                      {step === 5 && (
                        <>
                          <h3>신청하기 전에 꼭 읽어주세요!</h3>
                          <ol>
                            {notices.map((n) => (
                              <li key={n}>{n}</li>
                            ))}
                          </ol>
                          {check("notice", "유의사항을 읽고 확인했어요.", true)}
                          <p>
                            작성자 {t("writer")} · 작성일 {date}
                          </p>
                          {field("signer", "서명자 이름", true)}
                          <p>아래 칸에 손가락이나 마우스로 서명해 주세요.</p>
                          <svg
                            viewBox="0 0 420 140"
                            preserveAspectRatio="none"
                            aria-label="전자서명 칸"
                            onPointerDown={(e) => {
                              e.currentTarget.setPointerCapture(e.pointerId);
                              drawing.current = true;
                              point(e, true);
                            }}
                            onPointerMove={(e) => {
                              if (drawing.current) point(e, false);
                            }}
                            onLostPointerCapture={() => {
                              drawing.current = false;
                            }}
                          >
                            <path
                              d={answers.signature || ""}
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="3"
                            />
                          </svg>
                          <button
                            type="button"
                            onClick={() => {
                              signature.current = "";
                              change("signature", "");
                            }}
                          >
                            서명 지우기
                          </button>
                        </>
                      )}
                      {step === 6 &&
                        summary.map((rows, index) => (
                          <section key={labels[index]} className="wait-review">
                            <h3>{labels[index]}</h3>
                            <dl>
                              {rows.map(([label, value]) => (
                                <div key={label}>
                                  <dt>{label}</dt>
                                  <dd>{value || "미입력"}</dd>
                                </div>
                              ))}
                            </dl>
                            <button
                              type="button"
                              onClick={() => setStep(index)}
                            >
                              {labels[index]} 수정
                            </button>
                          </section>
                        ))}
                      <div className="wait-actions">
                        <button
                          type="button"
                          disabled={step === 0}
                          onClick={() => setStep(step - 1)}
                        >
                          이전
                        </button>
                        <button
                          type="submit"
                          disabled={step === 6 && !settings.available}
                        >
                          {step === 6 ? "신청 제출" : "다음"}
                        </button>
                        <button
                          type="button"
                          disabled={
                            !settings.available || answers.privacy !== "yes"
                          }
                          onClick={() => void call("draft")}
                        >
                          임시저장
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            clear();
                            setRequest(crypto.randomUUID());
                          }}
                        >
                          닫기
                        </button>
                      </div>
                    </fieldset>
                  </form>
                </>
              )
            )}
          </div>
        </dialog>
      )}
    </div>
  );
  function point(event: React.PointerEvent<SVGSVGElement>, start: boolean) {
    if (signature.current.length > 14000) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(
      Math.min(420, Math.max(0, ((event.clientX - rect.x) / rect.width) * 420)),
    );
    const y = Math.round(
      Math.min(
        140,
        Math.max(0, ((event.clientY - rect.y) / rect.height) * 140),
      ),
    );
    signature.current +=
      (signature.current ? " " : "") + (start ? "M" : "L") + x + " " + y;
    change("signature", signature.current);
  }
}

export function mountWaitlist(host: HTMLElement, getScope: () => Scope | null) {
  const scope = getScope();
  const root = createRoot(host);
  const active = () => {
    const current = getScope();
    return host.isConnected && current?.projectId === scope?.projectId;
  };
  root.render(<Application scope={scope} active={active} />);
  const observer = new MutationObserver(() => {
    if (!active()) {
      observer.disconnect();
      root.unmount();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
