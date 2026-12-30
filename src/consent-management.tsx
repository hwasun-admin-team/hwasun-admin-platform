import { CounselingStatus } from "./counseling-status";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Signature } from "./registration-management";
import "./waitlist-application.css";
import "./waitlist-management.css";
import "./registration-management.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string };
type Kind = "privacy" | "sensitive" | "photo" | "external";
type Values = Record<string, string>;
type Choice = {
  status: string;
  choices: Values;
  accepted: boolean;
  latestId: number | null;
};
type State = Partial<Record<Kind, Choice>>;
type Version = {
  id: string;
  kind: Kind;
  version: string;
  effective_on: string;
  waitlist_id?: string;
  content: Record<string, string | Values>;
  change_reason: string;
  reconfirm: boolean;
  approved_by?: string;
  approved_at?: string;
};
type Item = {
  versionId: string;
  previousId: number | null;
  action: "write" | "withdraw";
  choices: Values;
};
type Items = Partial<Record<Kind, Item>>;
type History = {
  id: number;
  kind: Kind;
  action: string;
  previousId?: number;
  previousChoices?: Values;
  choices: Values;
  snapshot: Version;
  name: string;
  signer: Values;
  signature?: string;
  reason?: string;
  at: string;
  effectiveAt: string;
  staff: string;
};
type Detail = {
  name: string;
  canPrint: boolean;
  canSign: boolean;
  legacy: Values;
  state: State;
  versions: Version[];
  history: History[];
  draft?: { items: Items };
};
type Row = {
  id: string;
  name: string;
  state: State;
  firstAt?: string;
  lastAt?: string;
  staff?: string;
};
type MediaRow = { id: string; name: string; status: string; choices: Values };
const titles: Record<Kind, string> = {
  privacy: "개인정보 수집 및 이용",
  sensitive: "민감정보 처리",
  photo: "사진 및 영상 사용",
  external: "외부기관 개인정보 제공",
};
const questions: Record<Kind, string> = {
  privacy: "나의 개인정보는 어디에 사용되나요?",
  sensitive: "교육원에서 나를 잘 도와드리기 위해 알아야 하는 정보입니다.",
  photo: "교육활동 중 촬영한 사진과 영상을 사용해도 될까요?",
  external: "어느 기관에 어떤 정보를 제공하나요?",
};
const kinds = Object.keys(titles) as Kind[];
const photo: Values = {
  internal: "교육원 내부 교육활동 기록",
  exhibition: "교육원 내부 게시판 및 전시",
  newsletter: "교육원 소식지 및 인쇄 홍보물",
  blog: "교육원 홈페이지 및 블로그",
  sns: "인스타그램 등 SNS",
  video: "유튜브 등 공개 영상 게시",
};
const sensitive: Values = {
  disability: "장애 유형 및 장애 정도",
  onset: "장애 발생 시기 및 관련 정보",
  health: "교육 참여에 영향을 주는 건강 상태",
  medication: "교육 중 고려해야 하는 약물 복용 관련 사항",
  allergy: "알레르기 및 음식 섭취 주의사항",
  emergency: "응급상황 시 주의사항",
  daily: "신체 및 일상생활 지원 필요도",
  communication: "의사소통 및 교육 안내 지원",
  learning: "기초학습 및 교육 참여 관찰",
  emotional: "정서 및 사회적 관계 지원",
  emotionalDeep: "민감한 경험에 관한 별도 심층상담",
  mobility: "이동 및 교육환경 지원",
  counseling: "민감한 상담 및 사정 정보",
  assessment: "심리검사 및 관련 자료",
};
const commonFields: Values = {
  title: "동의서 명칭",
  purpose: "수집 및 이용 목적",
  items: "실제 수집 항목",
  retention: "보유 및 이용기간",
  basis: "처리 근거",
  refusal: "동의 거부권 및 실제 영향",
  rights: "열람·정정·삭제·처리정지 요청 방법",
  contact: "개인정보 문의 담당자 및 연락처",
  plain: "쉬운 설명",
  fullText: "동의서 전문",
};
const extras: Partial<Record<Kind, Values>> = {
  sensitive: { access: "열람할 수 있는 담당자 범위" },
  photo: {
    disclosure: "촬영·보관·공개 범위",
    withdrawal: "동의 변경 및 철회 방법",
    recovery: "이미 공개된 자료의 회수 및 삭제 제한",
  },
  external: { recipient: "제공받는 기관", timing: "제공 시기" },
};
const seed: Partial<Record<Kind, Values>> = {
  privacy: {
    plain:
      "화순장애인평생교육원은 교육원 등록과 수업 안내, 학습자 관리 및 안전한 교육생활을 지원하기 위해 필요한 개인정보를 사용합니다.",
    purpose:
      "학습자 등록 및 본인 확인\n교육프로그램 신청 및 수강 관리\n출석 및 교육활동 관리\n교육원 일정 및 안내사항 전달\n비상연락 및 안전관리\n학습자 상담 및 교육 지원\n교육사업 운영에 필요한 행정업무\n수강료 감면 대상 확인(해당자)",
    items:
      "성명, 생년월일, 성별(필요한 경우), 주소, 연락처, 학력 및 교육 경험, 비상연락망, 활동지원 서비스 관련 연락 및 지원 정보, 교육프로그램 신청 및 참여 정보",
  },
  sensitive: {
    plain:
      "교육원은 학습자에게 알맞은 수업과 안전한 환경을 마련하기 위해 장애와 건강 관련 정보를 필요한 범위에서 확인할 수 있습니다.",
    purpose:
      "교육적 지원 필요성 파악\n개인별 교육 지원방법 마련\n교육활동 중 안전사고 예방 및 대응\n건강상 주의사항 확인\n초기상담 및 개인별 학습계획 수립",
  },
  photo: {
    plain:
      "수업이나 행사 중 찍은 사진과 영상의 사용 범위를 직접 고를 수 있어요. 외부 홍보에 동의하지 않아도 교육 참여에 불이익이 없어요.",
    items: "교육활동 중 촬영된 사진 및 영상",
  },
};
const statusOptions = [
  "미작성",
  "동의",
  "비동의",
  "일부 동의",
  "변경",
  "철회",
  "재확인 필요",
  "해당 없음",
];
const signerRoles = [
  "학습자 본인",
  "법적 대리인",
  "기타 정당한 대리 권한 보유자",
];
const valueLabel = (value?: string) =>
  value === "yes" ? "동의" : value === "no" ? "비동의" : "미작성";
const date = (value: string) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(value),
  );
const moment = (value: string) =>
  new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
function fields(version: Version) {
  return { ...commonFields, ...extras[version.kind] };
}
function choices(version: Version): Values {
  if (version.kind === "photo") return photo;
  if (version.kind === "sensitive")
    return typeof version.content.scopes === "object"
      ? version.content.scopes
      : {};
  return { consent: titles[version.kind] };
}
function heading(version: Version) {
  return String(version.content.title || titles[version.kind]);
}
function Notice({ version }: { version: Version }) {
  return (
    <div className="wait-notice">
      <h3>
        {heading(version)} · 버전 {version.version}
      </h3>
      <p className="consent-text">{String(version.content.plain || "")}</p>
      <details>
        <summary>동의서 전문 읽기</summary>
        <dl>
          {Object.entries(fields(version))
            .filter(([k]) => !["title", "plain"].includes(k))
            .map(([k, label]) => (
              <div key={k}>
                <dt>{label}</dt>
                <dd className="consent-text">
                  {String(version.content[k] || "")}
                </dd>
              </div>
            ))}
        </dl>
      </details>
    </div>
  );
}

function HistoryView({
  history,
  printing = false,
}: {
  history: History;
  printing?: boolean;
}) {
  return (
    <section className="consent-paper">
      <h3>
        {heading(history.snapshot)} · 버전 {history.snapshot.version}
      </h3>
      <p>
        {history.name} ·{" "}
        {history.action === "withdraw"
          ? "철회"
          : history.action === "change"
            ? "변경"
            : "작성"}{" "}
        · {moment(history.at)}
      </p>
      <p>
        적용일 {moment(history.effectiveAt)} · 담당 직원 {history.staff}
      </p>
      {history.reason && <p>변경 사유 {history.reason}</p>}
      <dl>
        {Object.entries(fields(history.snapshot))
          .filter(([key]) => key !== "title")
          .map(([key, label]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd className="consent-text">
                {String(history.snapshot.content[key] || "—")}
              </dd>
            </div>
          ))}
      </dl>
      <dl>
        {Object.entries(choices(history.snapshot)).map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {history.action === "withdraw"
                ? "철회"
                : valueLabel(history.choices[key])}
              {history.previousChoices &&
                " · 이전 " + valueLabel(history.previousChoices[key])}
            </dd>
          </div>
        ))}
      </dl>
      <p>
        서명자 {history.signer.name} · {history.signer.role} · 관계{" "}
        {history.signer.relation}
      </p>
      {history.signer.helper && <p>작성 지원인 {history.signer.helper}</p>}
      {history.signer.verified === "yes" && <p>대리 권한 확인</p>}
      {history.signature ? (
        <svg viewBox="0 0 420 140" aria-label="제출된 전자서명">
          <path
            d={history.signature}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
          />
        </svg>
      ) : (
        !printing && <p>전자서명 열람 권한이 필요합니다.</p>
      )}
    </section>
  );
}

function Write({
  detail,
  versionList,
  withdraw,
  busy,
  error,
  save,
  close,
}: {
  detail: Detail;
  versionList: Version[];
  withdraw: boolean;
  busy: boolean;
  error: string;
  save: (payload: Record<string, unknown>, draft: boolean) => void;
  close: () => void;
}) {
  const [steps] = useState(versionList);
  const [step, go] = useState(0);
  const [signer, setSigner] = useState<Values>({});
  const [signature, sign] = useState("");
  const [reason, setReason] = useState("");
  const [items, setItems] = useState<Items>(() =>
    Object.fromEntries(
      steps.map((v) => {
        const recent = detail.state[v.kind]?.latestId ?? null;
        const draft = detail.draft?.items[v.kind];
        return [
          v.kind,
          {
            versionId: v.id,
            previousId: recent,
            action: withdraw ? "withdraw" : "write",
            choices:
              !withdraw &&
              draft?.action === "write" &&
              draft.versionId === v.id &&
              draft.previousId === recent
                ? draft.choices
                : {},
          },
        ];
      }),
    ),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    title.current?.focus();
    dialog.current?.scrollTo(0, 0);
  }, [step]);
  const v = steps[step];
  const final = step === steps.length;
  const set = (key: string, value: string) =>
    setSigner((old) => ({ ...old, [key]: value }));
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!final) {
      go(step + 1);
      return;
    }
    save({ items, signer, signature, reason }, false);
  }
  return (
    <div className="waitlist consent-writer">
      <dialog
        ref={dialog}
        aria-labelledby="consent-heading"
        onCancel={(e) => e.preventDefault()}
      >
        <div className="wait-content">
          <p>
            {Math.min(step + 1, steps.length + 1)} / {steps.length + 1} 단계
          </p>
          <progress
            value={step + 1}
            max={steps.length + 1}
            aria-label="동의서 작성 진행률"
          />
          <h2 id="consent-heading" tabIndex={-1} ref={title}>
            {final
              ? "최종 확인 및 전자서명"
              : withdraw
                ? "동의 철회 확인"
                : questions[v.kind]}
          </h2>
          {error && <p role="alert">{error}</p>}
          <form onSubmit={submit} autoComplete="off">
            <fieldset disabled={busy}>
              {!final && (
                <>
                  <Notice version={v} />
                  {v.kind === "photo" && (
                    <p>
                      외부 홍보에 동의하지 않아도 교육 참여에 불이익이 없습니다.
                    </p>
                  )}
                  {withdraw ? (
                    <p>
                      이 동의서를 철회하면 이후 활용 가능 목록에 반영됩니다.
                      기존 기록은 보관됩니다.
                    </p>
                  ) : (
                    Object.entries(choices(v)).map(([key, label]) => (
                      <fieldset key={key}>
                        <legend>{label}</legend>
                        <div className="wait-choices">
                          {["yes", "no"].map((value) => (
                            <label key={value}>
                              <input
                                type="radio"
                                required
                                name={v.kind + "-" + key}
                                checked={items[v.kind]?.choices[key] === value}
                                onChange={() =>
                                  setItems((old) => ({
                                    ...old,
                                    [v.kind]: {
                                      ...old[v.kind]!,
                                      choices: {
                                        ...old[v.kind]?.choices,
                                        [key]: value,
                                      },
                                    },
                                  }))
                                }
                              />
                              {value === "yes"
                                ? "동의합니다"
                                : "동의하지 않습니다"}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ))
                  )}
                </>
              )}
              {final && (
                <>
                  <p>학습자 성명 {detail.name}</p>
                  {steps.map((version, i) => (
                    <section className="wait-review" key={version.id}>
                      <h3>{heading(version)}</h3>
                      {withdraw ? (
                        <p>철회</p>
                      ) : (
                        <dl>
                          {Object.entries(choices(version)).map(
                            ([key, label]) => (
                              <div key={key}>
                                <dt>{label}</dt>
                                <dd>
                                  {valueLabel(
                                    items[version.kind]?.choices[key],
                                  )}
                                </dd>
                              </div>
                            ),
                          )}
                        </dl>
                      )}
                      <button type="button" onClick={() => go(i)}>
                        {titles[version.kind]} 확인 및 수정
                      </button>
                    </section>
                  ))}
                  <label className="wait-field">
                    서명자 성명
                    <input
                      required
                      maxLength={160}
                      value={signer.name || ""}
                      onChange={(e) => {
                        set("name", e.target.value);
                        sign("");
                      }}
                    />
                  </label>
                  <fieldset>
                    <legend>서명자 유형</legend>
                    <div className="wait-choices">
                      {signerRoles.map((role) => (
                        <label key={role}>
                          <input
                            type="radio"
                            required
                            name="signerRole"
                            checked={signer.role === role}
                            onChange={() => {
                              setSigner((old) => ({
                                ...old,
                                role,
                                verified: "",
                                relation: "",
                              }));
                              sign("");
                            }}
                          />
                          {role}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  {signer.role && signer.role !== "학습자 본인" && (
                    <>
                      <label className="wait-field">
                        학습자와의 관계
                        <input
                          required
                          maxLength={160}
                          value={signer.relation || ""}
                          onChange={(e) => {
                            set("relation", e.target.value);
                            sign("");
                          }}
                        />
                      </label>
                      <label className="wait-check">
                        <input
                          type="checkbox"
                          required
                          checked={signer.verified === "yes"}
                          onChange={(e) =>
                            set("verified", e.target.checked ? "yes" : "")
                          }
                        />
                        직원이 대리 권한과 학습자 본인의 의사를 확인했어요.
                      </label>
                    </>
                  )}
                  <label className="wait-field">
                    입력을 도운 사람 (선택)
                    <input
                      maxLength={160}
                      value={signer.helper || ""}
                      onChange={(e) => set("helper", e.target.value)}
                    />
                  </label>
                  <p>옆에서 입력을 돕는 사람은 서명자와 따로 기록합니다.</p>
                  {(withdraw ||
                    steps.some((x) => detail.state[x.kind]?.latestId)) && (
                    <label className="wait-field">
                      변경 또는 철회 사유 (선택)
                      <textarea
                        maxLength={500}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                      />
                    </label>
                  )}
                  <Signature
                    key={
                      (signer.name || "") +
                      (signer.role || "") +
                      (signer.relation || "")
                    }
                    value={signature}
                    change={sign}
                  />
                  <p>작성일시와 적용일시는 제출 시 기록됩니다.</p>
                </>
              )}
              <div className="wait-actions">
                <button
                  type="button"
                  disabled={step === 0}
                  onClick={() => go(step - 1)}
                >
                  이전
                </button>
                <button
                  type="submit"
                  disabled={final && !signature.includes(" L")}
                >
                  {final ? (withdraw ? "철회 제출" : "서명 후 제출") : "다음"}
                </button>
                {!withdraw && (
                  <button type="button" onClick={() => save({ items }, true)}>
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

const registrationConsentReference: Partial<Record<Kind, Values>> = {
  privacy: {
    title: "개인정보 수집 및 이용 동의서",
    purpose:
      "이용자 식별, 교육원 안내 및 연락, 등록원서 접수와 등록 안내, 해당자의 수강료 감면 확인",
    items: "성명, 주소, 휴대전화 번호, 전화번호, 학력 등 등록에 필요한 정보",
    plain:
      "교육원은 등록 신청을 확인하고 필요한 안내를 드리기 위해 개인정보를 사용합니다.",
  },
  photo: {
    title: "사진 및 영상 사용 동의서",
    purpose: "교육활동 안내 및 교육원 홍보",
    items: "성명, 행사 사진과 교육활동 사진·영상 자료",
    disclosure:
      "교육원 내부 게시판, 홈페이지, 인쇄 홍보물, SNS 및 공개 영상 채널에서의 사용을 활용처별로 확인합니다.",
    plain:
      "행사나 수업에서 찍은 사진과 영상을 어디에 사용해도 되는지 각각 선택할 수 있습니다.",
  },
};

function RegistrationConsentReference({
  kind,
  apply,
}: {
  kind: Kind;
  apply?: (fields: Values) => void;
}) {
  const fields = registrationConsentReference[kind];
  if (!fields) return null;
  return (
    <details className="counsel-panel">
      <summary>첨부한 등록원서 서식 참고</summary>
      <dl>
        {Object.entries(fields).map(([key, value]) => (
          <div key={key}>
            <dt>{commonFields[key] ?? "촬영·보관·공개 범위"}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p>
        {kind === "privacy"
          ? "원본의 보유기간과 CCTV 안내는 기관의 현행 정책을 확인해 입력해 주세요."
          : "원본은 일괄 동의를 받는 서식입니다. 여기서는 활용처별 동의를 받으며, 비동의 자료의 모자이크 게시 여부는 기관 정책 확인이 필요합니다."}
      </p>
      {apply && (
        <button type="button" onClick={() => apply(fields)}>
          참고 문구를 초안에 불러오기
        </button>
      )}
    </details>
  );
}

function VersionEditor({
  busy,
  save,
}: {
  busy: boolean;
  save: (data: Record<string, unknown>, id?: string) => void;
}) {
  const [kind, setKind] = useState<Kind>("privacy");
  const [scopes, setScopes] = useState<Values>({});
  const formRef = useRef<HTMLFormElement>(null);
  const [referenceStatus, setReferenceStatus] = useState("");
  function applyReference(fields: Values) {
    for (const [name, value] of Object.entries(fields)) {
      const field = formRef.current?.elements.namedItem(name);
      if (field instanceof HTMLTextAreaElement) field.value = value;
    }
    setReferenceStatus(
      "참고 항목을 초안에 불러왔습니다. 내용을 확인한 뒤 초안을 저장해 주세요.",
    );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const content: Record<string, string | Values> = {};
    for (const k of Object.keys({ ...commonFields, ...extras[kind] }))
      content[k] = String(form.get(k) || "").trim();
    if (kind === "sensitive") content.scopes = scopes;
    save(
      {
        kind,
        version: form.get("version"),
        effectiveOn: form.get("effectiveOn"),
        reason: form.get("reason"),
        reconfirm: form.get("reconfirm"),
        content,
      },
      kind === "external" ? String(form.get("applicationId") || "") : undefined,
    );
  }
  return (
    <details>
      <summary>동의서 문구 초안 추가</summary>
      <form ref={formRef} onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>
            동의서 종류
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as Kind);
                setScopes({});
                setReferenceStatus("");
              }}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {titles[k]}
                </option>
              ))}
            </select>
          </label>
          <RegistrationConsentReference kind={kind} apply={applyReference} />
          {referenceStatus && <p role="status">{referenceStatus}</p>}
          <div key={kind} className="wait-fields">
            <label>
              버전 번호
              <input required name="version" maxLength={40} />
            </label>
            <label>
              시행일
              <input required name="effectiveOn" type="date" />
            </label>
            <label>
              변경 사유
              <input required name="reason" maxLength={500} />
            </label>
            <label>
              <span>
                <input type="checkbox" name="reconfirm" value="yes" />
                기존 기록 재확인 필요
              </span>
            </label>
            {kind === "external" && (
              <label>
                대상 대기번호
                <input
                  required
                  name="applicationId"
                  placeholder="대상 대기번호"
                />
              </label>
            )}
            {Object.entries({ ...commonFields, ...extras[kind] }).map(
              ([key, label]) => (
                <label key={key}>
                  {label}
                  <textarea
                    required
                    name={key}
                    maxLength={15000}
                    rows={key === "fullText" ? 6 : 3}
                    defaultValue={
                      key === "title"
                        ? titles[kind] + " 동의서"
                        : seed[kind]?.[key] || ""
                    }
                  />
                </label>
              ),
            )}
          </div>
          {kind === "sensitive" && (
            <fieldset>
              <legend>실제 수집에 필요한 범위만 선택</legend>
              <div className="wait-fields">
                {Object.entries(sensitive).map(([k, label]) => (
                  <label key={k}>
                    <span>
                      <input
                        type="checkbox"
                        checked={k in scopes}
                        onChange={(e) =>
                          setScopes((old) =>
                            e.target.checked
                              ? { ...old, [k]: label }
                              : Object.fromEntries(
                                  Object.entries(old).filter(([x]) => x !== k),
                                ),
                          )
                        }
                      />
                      {label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <button>초안 저장</button>
        </fieldset>
      </form>
    </details>
  );
}

function ConsentManagement({
  scope,
  active,
  initialId,
}: {
  scope: Scope | null;
  active: () => boolean;
  initialId?: string;
}) {
  const [tab, select] = useState<"list" | "media" | "versions">("list");
  const [rows, setRows] = useState<Row[]>([]);
  const [media, setMedia] = useState<MediaRow[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [versionsAllowed, allowVersions] = useState(false);
  const [record, setRecord] = useState<{ id: string; detail: Detail }>();
  const [writing, write] = useState<{
    versions: Version[];
    withdraw: boolean;
  }>();
  const [printing, setPrinting] = useState<History[]>();
  const [filter, setFilter] = useState<Values>({});
  const [busy, setBusy] = useState(false);
  const [message, say] = useState("");
  const [error, fail] = useState("");
  const pending = useRef(false);
  async function rpc(
    action: string,
    id?: string,
    data: Record<string, unknown> = {},
  ) {
    if (!scope) throw Error("미리보기에서는 저장하거나 조회할 수 없습니다.");
    const r = await scope.client.rpc("portal_consent_manage", {
      p_project: scope.projectId,
      p_action: action,
      p_id: id ?? null,
      p_data: data,
    });
    if (!active()) throw Error("접근 범위가 변경됐습니다.");
    if (r.error)
      throw Error(
        r.error.code === "42501"
          ? "이 기능에 대한 동의서 권한을 확인해 주세요."
          : r.error.code === "P0001"
            ? r.error.message
            : "동의서 요청을 처리하지 못했습니다. 입력값과 연결 상태를 확인해 주세요.",
      );
    return r.data;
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
  async function load(next: typeof tab) {
    if (!scope) return;
    if (next === "list") setRows(await rpc("list"));
    else if (next === "media") setMedia(await rpc("media"));
    else {
      setVersions(await rpc("versions"));
      allowVersions(true);
    }
  }
  function open(id: string) {
    void run(async () => {
      setRecord({ id, detail: await rpc("open", id) });
    });
  }
  useEffect(() => {
    if (!scope) return;
    if (initialId) open(initialId);
    else void run(() => load("list"));
  }, []);
  useEffect(() => {
    if (!printing) return;
    const close = () => setPrinting(undefined);
    window.addEventListener("afterprint", close, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", close);
  }, [printing]);
  function switchTab(next: typeof tab) {
    setRecord(undefined);
    setRows([]);
    setMedia([]);
    setVersions([]);
    allowVersions(false);
    select(next);
    void run(() => load(next));
  }
  function print(id?: number) {
    if (!record) return;
    void run(async () => {
      const result = (await rpc(
        "print",
        record.id,
        id ? { recordId: String(id) } : {},
      )) as Detail;
      const latest = result.history.filter(
        (entry, i, entries) =>
          entries.findIndex((e) => e.kind === entry.kind) === i,
      );
      if (!latest.length) throw Error("출력 가능한 동의서가 없습니다.");
      setPrinting(id ? result.history : latest);
    });
  }
  function save(data: Record<string, unknown>, draft: boolean) {
    if (!record) return;
    void run(async () => {
      await rpc(draft ? "draft" : "submit", record.id, data);
      write(undefined);
      setRecord(undefined);
      await load("list");
      say(
        draft ? "동의 선택을 임시저장했습니다." : "동의서 기록을 저장했습니다.",
      );
    });
  }
  function choice(k: string, val: string) {
    setFilter((old) => ({ ...old, [k]: val }));
  }
  const filtered = rows.filter(
    (r) =>
      (!filter.name || r.name?.includes(filter.name.trim())) &&
      (!filter.from || (r.lastAt && date(r.lastAt) >= filter.from)) &&
      (!filter.to || (r.lastAt && date(r.lastAt) <= filter.to)) &&
      ((!filter.kind && !filter.status) ||
        (filter.kind ? [filter.kind as Kind] : kinds).some(
          (k) =>
            r.state[k] &&
            (!filter.status
              ? r.state[k]?.status !== "해당 없음"
              : r.state[k]?.status === filter.status),
        )),
  );
  const detail = record?.detail;
  const missing =
    detail?.versions.filter((v) =>
      ["미작성", "재확인 필요"].includes(
        detail.state[v.kind]?.status || "미작성",
      ),
    ) ?? [];
  return (
    <section className="wait-management registration-management consent-management">
      <nav className="wait-tools" aria-label="동의서 업무 메뉴">
        <button
          aria-pressed={tab === "list"}
          disabled={busy}
          onClick={() => switchTab("list")}
        >
          학습자별 동의서
        </button>
        <button
          aria-pressed={tab === "media"}
          disabled={busy}
          onClick={() => switchTab("media")}
        >
          사진·영상 활용 확인
        </button>
        <button
          aria-pressed={tab === "versions"}
          disabled={busy}
          onClick={() => switchTab("versions")}
        >
          동의서 문구 및 버전
        </button>
      </nav>
      {!scope && (
        <p>화면 구성 확인용입니다. 실제 기록과 연결되어 있지 않습니다.</p>
      )}
      <p role="status">{busy ? "처리 중…" : message}</p>
      {error && !writing && <p role="alert">{error}</p>}
      {tab === "list" && !detail && (
        <>
          <div className="wait-fields">
            <label>
              성명
              <input
                type="search"
                value={filter.name || ""}
                onChange={(e) => choice("name", e.target.value)}
              />
            </label>
            <label>
              동의서 종류
              <select
                value={filter.kind || ""}
                onChange={(e) => choice("kind", e.target.value)}
              >
                <option value="">전체</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {titles[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              동의 상태
              <select
                value={filter.status || ""}
                onChange={(e) => choice("status", e.target.value)}
              >
                <option value="">전체</option>
                {statusOptions.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label>
              작성·변경일 시작
              <input
                type="date"
                value={filter.from || ""}
                onChange={(e) => choice("from", e.target.value)}
              />
            </label>
            <label>
              작성·변경일 끝
              <input
                type="date"
                value={filter.to || ""}
                onChange={(e) => choice("to", e.target.value)}
              />
            </label>
            <button onClick={() => setFilter({})}>검색 초기화</button>
          </div>
          <div className="wait-tables">
            <table>
              <thead>
                <tr>
                  {[
                    "학습자 성명",
                    "대기번호",
                    "개인정보",
                    "민감정보",
                    "사진 및 영상",
                    "외부 제공",
                    "최초 작성일",
                    "최종 변경일",
                    "담당 직원",
                    "동의서 상세보기",
                  ].map((x) => (
                    <th key={x} scope="col">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.id}</td>
                    {kinds.map((k) => (
                      <td key={k}>
                        <CounselingStatus
                          label={r.state[k]?.status || "열람 제한"}
                        />
                      </td>
                    ))}
                    <td>{r.firstAt ? date(r.firstAt) : "—"}</td>
                    <td>{r.lastAt ? date(r.lastAt) : "—"}</td>
                    <td>{r.staff || "—"}</td>
                    <td>
                      <button disabled={busy} onClick={() => open(r.id)}>
                        상세보기
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!error && !filtered.length && <p>조건에 맞는 학습자가 없습니다.</p>}
        </>
      )}
      {tab === "list" && record && detail && !writing && (
        <>
          <div className="wait-tools">
            <button disabled={busy} onClick={() => switchTab("list")}>
              목록으로
            </button>
            <h3>{detail.name}</h3>
            {detail.canSign && missing.length > 0 && (
              <button
                disabled={busy}
                onClick={() => write({ versions: missing, withdraw: false })}
              >
                미작성·재확인 항목 작성
              </button>
            )}
            {detail.canPrint && detail.history.length > 0 && (
              <button disabled={busy} onClick={() => print()}>
                전체 동의서 PDF 출력
              </button>
            )}
          </div>
          <p>대기번호 {record.id}</p>
          <p>
            대기자 신청 당시 · 개인정보 {valueLabel(detail.legacy.privacy)} ·
            민감정보 {valueLabel(detail.legacy.sensitive)} · 문구 버전{" "}
            {detail.legacy.version || "미기록"}
          </p>
          <p>
            대기 단계의 선택은 신청 당시 기록으로 표시됩니다. 등록 단계의 동의는
            각 항목에서 선택합니다.
          </p>
          <div className="consent-statuses">
            {kinds.map((k) => {
              const version = detail.versions.find((x) => x.kind === k);
              const latest = detail.history.find((x) => x.kind === k);
              const state = detail.state[k];
              if (!state) return null;
              return (
                <section className="card" key={k}>
                  <h4>{titles[k]} 동의서</h4>
                  <p>
                    <CounselingStatus label={state.status} />
                    {version && " · 현재 버전 " + version.version}
                  </p>
                  {k === "external" && version && (
                    <p>제공받는 기관 {String(version.content.recipient)}</p>
                  )}
                  {!version && state.status !== "해당 없음" && (
                    <p>시행 중인 승인 문구가 없습니다.</p>
                  )}
                  {latest &&
                    Object.entries(choices(latest.snapshot)).map(
                      ([key, label]) => (
                        <p key={key}>
                          {label} ·{" "}
                          {state.status === "철회"
                            ? "철회"
                            : state.status === "재확인 필요"
                              ? "재확인 필요"
                              : valueLabel(latest.choices[key])}
                        </p>
                      ),
                    )}
                  {detail.canSign && version && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        write({ versions: [version], withdraw: false })
                      }
                    >
                      {latest ? "동의 변경" : "작성"}
                    </button>
                  )}
                  {detail.canSign && latest && state.status !== "철회" && (
                    <button
                      disabled={busy}
                      onClick={() =>
                        write({ versions: [latest.snapshot], withdraw: true })
                      }
                    >
                      동의 철회
                    </button>
                  )}
                </section>
              );
            })}
          </div>
          <h3>작성 및 변경 이력</h3>
          {detail.history.map((h) => (
            <details key={h.id}>
              <summary>
                {titles[h.kind]} ·{" "}
                {h.action === "withdraw"
                  ? "철회"
                  : h.action === "change"
                    ? "변경"
                    : "작성"}{" "}
                · {moment(h.at)}
              </summary>
              <HistoryView history={h} />
              {detail.canPrint && (
                <button disabled={busy} onClick={() => print(h.id)}>
                  이 동의서 PDF 출력
                </button>
              )}
            </details>
          ))}
        </>
      )}
      {tab === "media" && !error && (
        <>
          <p>해당 채널의 유효한 동의가 확인된 경우에만 사용할 수 있습니다.</p>
          <div className="wait-tables">
            <table>
              <thead>
                <tr>
                  <th scope="col">학습자</th>
                  {Object.values(photo).map((label) => (
                    <th scope="col" key={label}>
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {media.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    {Object.keys(photo).map((k) => (
                      <td key={k}>
                        <CounselingStatus
                          label={
                            r.status === "철회" || r.status === "재확인 필요"
                              ? r.status
                              : valueLabel(r.choices[k])
                          }
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!media.length && <p>확인할 등록원서가 없습니다.</p>}
        </>
      )}
      {tab === "versions" && (versionsAllowed || !scope) && (
        <>
          {!scope && (
            <>
              <RegistrationConsentReference kind="privacy" />
              <RegistrationConsentReference kind="photo" />
            </>
          )}
          <VersionEditor
            busy={busy || !scope}
            save={(data, id) =>
              void run(async () => {
                await rpc("version_draft", id, data);
                await load("versions");
                say("초안을 저장했습니다.");
              })
            }
          />
          {versions.map((v) => (
            <details key={v.id}>
              <summary>
                {heading(v)} · {v.version} ·{" "}
                {v.approved_at ? "승인됨" : "미승인 초안"}
              </summary>
              <p>
                시행일 {v.effective_on} · 변경 사유 {v.change_reason}
                {v.reconfirm ? " · 재동의 확인 필요" : ""}
              </p>
              {v.approved_at && (
                <p>
                  승인 담당자 {v.approved_by} · 승인일시 {moment(v.approved_at)}
                </p>
              )}
              <Notice version={v} />
              {!v.approved_at && (
                <button
                  disabled={busy}
                  onClick={() => {
                    if (confirm("이 문구와 시행일을 승인할까요?"))
                      void run(async () => {
                        await rpc("approve", v.id);
                        await load("versions");
                        say("문구 버전을 승인했습니다.");
                      });
                  }}
                >
                  문구 승인
                </button>
              )}
            </details>
          ))}
        </>
      )}
      {detail && writing && (
        <Write
          detail={detail}
          versionList={writing.versions}
          withdraw={writing.withdraw}
          busy={busy}
          error={error}
          save={save}
          close={() => {
            write(undefined);
            fail("");
          }}
        />
      )}
      {printing &&
        createPortal(
          <div className="wait-print consent-print">
            <h2>화순장애인평생교육원</h2>
            {printing.map((h) => (
              <HistoryView key={h.id} history={h} printing />
            ))}
          </div>,
          document.body,
        )}
    </section>
  );
}
export function mountConsentManagement(
  host: HTMLElement,
  getScope: () => Scope | null,
  initialId?: string,
) {
  const scope = getScope();
  if (!scope && !import.meta.env.DEV) {
    host.textContent =
      "직원 계정과 동의서 업무 권한이 확인되면 동의서를 볼 수 있습니다.";
    return;
  }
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
    <ConsentManagement
      key={initialId ?? "list"}
      scope={scope}
      active={active}
      initialId={initialId}
    />,
  );
  const observer = new MutationObserver(() => {
    if (!active()) {
      observer.disconnect();
      root.unmount();
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  return (id?: string) =>
    root.render(
      <ConsentManagement
        key={id ?? "list"}
        scope={scope}
        active={active}
        initialId={id}
      />,
    );
}
