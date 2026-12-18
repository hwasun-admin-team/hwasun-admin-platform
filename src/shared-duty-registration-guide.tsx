import { useId, useRef, type ReactNode } from "react";
import type { DutyEditorRow } from "./shared-duty-editor";
import "./shared-duty-registration-guide.css";

type RowKey = DutyEditorRow["key"];
const stepLabels = {
  classification: "분류", schedule: "일정", parent: "구성", stages: "구성", people: "담당", budget: "지출", notes: "메모",
} as const;

export function RegistrationSteps({ rows, active, label, select }: {
  rows: DutyEditorRow[];
  active?: RowKey;
  label: (key: RowKey) => string;
  select: (key: RowKey | undefined, button: HTMLButtonElement) => void;
}) {
  const steps = [undefined, ...rows.map(item => item.key)];
  return <nav className="duty-registration-steps" aria-label="등록 순서">
    <p><strong>등록 순서</strong><span>필요한 항목만 골라 설정하세요</span></p>
    <ol>{steps.map((key, index) => <li key={key ?? "title"}>
      <button type="button" aria-current={active === key ? "step" : undefined}
        aria-label={`${index + 1}단계 ${key === "parent" || key === "stages" ? "구성 · " : ""}${key ? label(key) : "기본"}`}
        onClick={event => select(key, event.currentTarget)}>
        <span aria-hidden="true">{index + 1}</span>{key ? stepLabels[key] : "기본"}
      </button>
    </li>)}</ol>
  </nav>;
}

const guides: Record<RowKey, { summary: string; help: string }> = {
  classification: {
    summary: "어떤 일인가요? 업무분장표의 분류부터 골라 보세요.",
    help: "대분류는 업무 분야, 중분류는 그 안에서 맡은 일입니다. 핵심으로 맡은 일은 주업무, 보조하는 일은 부업무로 구분해요. 분류가 달라도 상위 업무에 연결할 수 있어요.",
  },
  schedule: {
    summary: "체험학습은 준비 기간을, 버스 예약 확인은 확인할 날을 정해요.",
    help: "같은 내용이 정기적으로 이어지면 반복 주기를 정하세요. 회차마다 제목이나 준비 자료가 달라지면 반복 업무에서 ‘수정 후 사용’으로 새 사본을 만드세요.",
  },
  stages: {
    summary: "체험학습 준비를 교통 준비, 현장 진행, 정산으로 나눠요.",
    help: "‘버스 계약’은 체험학습의 ‘교통 준비’에 연결해요. 견적 비교와 계약서 작성도 따로 관리하려면 아래에서 이 업무의 단계를 만드세요. 기간만 표시할 때는 둘 다 생략해도 돼요.",
  },
  parent: {
    summary: "‘버스 예약 확인’은 ‘체험학습 준비’의 ‘교통 준비’ 단계에 연결해요.",
    help: "다른 업무의 일부라면 상위 업무와 단계를 고르세요. 이 일 안에서 하나씩 끝낼 내용은 세부 할 일에 적어요. 혼자 한 번에 끝낼 일은 둘 다 생략해도 됩니다.",
  },
  people: {
    summary: "함께 맡을 사람과 진행 상황을 볼 사람을 구분해요.",
    help: "같이 준비할 동료는 참여자에서 공동 담당자로 정하세요. 팀원에게 보여 주기만 할 때는 같은 팀에 공유를 켜세요. 자료만 필요하면 업무 단계에서 자료를 요청하세요.",
  },
  budget: {
    summary: "버스 대여비가 있으면 ‘지출 있음’을 선택해요.",
    help: "비용이 없으면 ‘지출 없음’을 선택하고 아직 모르면 비워 두세요. 지출 여부만 기록하며 결제하지 않습니다.",
  },
  notes: {
    summary: "버스 예약 확인서처럼 나중에 다시 볼 자료를 모아 두세요.",
    help: "준비할 자료와 확인 기준은 메모에 적고, 받은 파일은 첨부하세요. 다른 업무에서 자료만 가져올 때는 상세정보 연동을 사용하세요. 상위 업무 연결은 그대로 유지됩니다.",
  },
};

export function RegistrationHelp({ section }: { section: RowKey }) {
  const guide = guides[section];
  return <details className="duty-guide-tip" key={section}>
    <summary><span>{guide.summary}</span><span>사용법</span></summary>
    <p>{guide.help}</p>
  </details>;
}

export function AppearanceSuggestion({ value, suggestion, apply }: {
  value: "bar" | "dot"; suggestion: {shape:"bar" | "dot"; count:number};
  apply: (shape:"bar" | "dot") => void;
}) {
  const dot = suggestion.shape === "dot";
  const result = useRef<HTMLElement>(null);
  return <div className="duty-appearance-suggestion">
    <div>
      <strong ref={result} tabIndex={-1}>AI 자동 추천 · {dot ? "점 업무" : "띠 업무"}</strong>
      <small>이 기기에서 내 비공개 업무 중 비슷한 {suggestion.count}건을 비교했어요.</small>
    </div>
    {value !== suggestion.shape && <button type="button" onClick={() => {
      result.current?.focus();
      apply(suggestion.shape);
    }}>
      추천 적용 · 중요도 {dot ? "낮음" : "높음"}
    </button>}
  </div>;
}

export function DutyShapeGuide({ value, onChange, recommendation }: {
  value: "bar" | "dot"; onChange: (value: "bar" | "dot") => void; recommendation?: ReactNode;
}) {
  const id = useId();
  return <div className="duty-shape-guide">
    <div className="shared-duty-register-shapes" role="group" aria-label="캘린더 표시 방식">
      {(["bar", "dot"] as const).map(shape => {
        const name = shape === "bar" ? "띠 업무" : "점 업무";
        return <button type="button" key={shape} aria-label={name} aria-pressed={value === shape}
          aria-describedby={id + shape} onClick={() => onChange(shape)}>
          <strong><i data-symbol={shape} aria-hidden="true" />{name}</strong>
          <span id={id + shape}>{shape === "bar" ? "기간이나 단계가 있는 일" : "한 번에 끝낼 일"}</span>
        </button>;
      })}
    </div>
    <details className="duty-guide-tip">
      <summary><span>{value === "bar" ? "예시 · 체험학습 준비부터 정산까지" : "예시 · 버스 예약 확인하기"}</span><span>사용법</span></summary>
      <p>‘체험학습 준비’는 띠로 등록하고 ‘교통 준비’ 단계를 만드세요. ‘버스 예약 확인’은 점으로 등록해 구성에서 그 단계에 연결하세요.</p>
      <p>예약 확인서는 메모에 첨부하세요. 다른 준비 업무와 관계없는 일은 연결 없이 바로 저장할 수 있어요.</p>
    </details>
    {recommendation}
  </div>;
}
