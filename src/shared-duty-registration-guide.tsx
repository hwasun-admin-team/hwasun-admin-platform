import { useId, useRef, useState, type Ref } from "react";
import type { DutyEditorRow } from "./shared-duty-editor";
import { DutyGuideArt } from "./shared-duty-guide-art";
import "./shared-duty-registration-guide.css";

type Setting = DutyEditorRow["key"];
const steps = {
  basic: "기본", schedule: "일정", people: "담당", stages: "구성", parent: "구성",
  budget: "지출", classification: "분류", notes: "메모",
};

type TimelineProps = {
  rows: DutyEditorRow[];
  current?: Setting;
  changed: boolean;
  applied: ReadonlySet<Setting>;
  label: (key: Setting) => string;
  move: (key: Setting | undefined, trigger: HTMLButtonElement) => void;
  start: Ref<HTMLButtonElement>;
};

export function RegistrationTimeline({ rows, current, changed, applied, label, move, start }: TimelineProps) {
  const order = [undefined, ...rows.map(row => row.key)];
  return <nav className="duty-registration-steps" aria-label="새 업무 등록 순서">
    <div className="drs-caption">
      <strong>등록 순서</strong>
      <span>{changed ? "이동은 초안 적용 · 저장은 실제 등록" : "업무명 필수 · 나머지 선택"}</span>
    </div>
    <ol>{order.map((key, index) => {
      const title = key ? (key === "stages" || key === "parent" ? "구성 · " : "") + label(key) : steps.basic;
      const selected = key === current;
      const done = key && applied.has(key) && !selected;
      return <li key={key ?? "basic"}>
        <button type="button" ref={!key ? start : undefined} title={title}
          aria-label={index + 1 + "단계 " + title} aria-current={selected ? "step" : undefined}
          aria-description={done ? "초안에 적용한 단계" : undefined}
          data-applied={done || undefined} onClick={event => move(key, event.currentTarget)}>
          <span aria-hidden="true">{done ? "✓" : index + 1}</span>{steps[key ?? "basic"]}
        </button>
      </li>;
    })}</ol>
  </nav>;
}

// Example choices are local to the explanation. They never write to the registration.
type Example = { choice: string; scene: string; actions: string[]; tip: string };
type Pair = [Example, Example];
const lessons: Record<Setting, Pair> = {
  schedule: [
    { choice: "이번 한 번", scene: "월요일부터 금요일까지 체험학습을 해요", actions: ["기간 선택", "월 ~ 금", "반복 업무 끔"], tip: "여러 날 걸려도 한 번 하는 행사예요." },
    { choice: "매주 반복", scene: "매주 화요일에 버스를 확인해요", actions: ["날짜 선택", "반복 업무", "매주"], tip: "같은 일을 다시 하는 날만 반복으로 정해요." },
  ],
  people: [
    { choice: "함께 인솔", scene: "두 직원이 학생들을 인솔해요", actions: ["참여자", "함께 수행할 직원", "동행 직원 선택"], tip: "일을 나눠 맡으면 공동 담당이에요. 자료만 필요하면 업무 단계에서 자료를 요청하세요." },
    { choice: "일정만 공유", scene: "팀원에게 출발일을 알려요", actions: ["참여자", "같은 팀에 공유"], tip: "소속 팀이 있으면 일을 맡기지 않고 일정만 보여 줄 수 있어요." },
  ],
  stages: [
    { choice: "단계 만들기", scene: "체험학습을 세 단계로 나눠요", actions: ["새로 설계", "교통 준비", "현장 진행", "정산"], tip: "지난 순서를 쓰려면 ‘그대로 반복’이나 ‘수정 후 사용’을 고르세요. 기간만 표시할 때는 단계 없이 저장해요." },
    { choice: "상위 업무 연결", scene: "버스 계약을 체험학습에 연결해요", actions: ["상위 업무와 단계 연결", "체험학습 준비", "교통 준비"], tip: "계약 업무에 별도 단계를 만들지 않아도 상위 업무에 연결할 수 있어요." },
  ],
  parent: [
    { choice: "행사에 연결", scene: "버스 예약을 체험학습에 묶어요", actions: ["상위 업무 찾기", "체험학습 준비", "교통 준비"], tip: "분류가 달라도 편집 가능한 진행 중 업무와 단계를 고를 수 있어요. 따로 끝낼 일은 연결 없이 저장하세요." },
    { choice: "체크리스트", scene: "예약 확인 후 탑승 명단도 보내요", actions: ["체크 항목 추가", "탑승 명단 전달"], tip: "따로 일정이 필요 없는 항목을 하나씩 체크해요. 달력에는 원래 업무만 보여요." },
  ],
  budget: [
    { choice: "대절료 지급", scene: "버스 대절료를 내요", actions: ["지출 있음", "지출 예정 금액", "350,000원"], tip: "예상 금액을 원 단위로 적어요. 아직 모르면 비워 두고 나중에 입력해도 돼요." },
    { choice: "예약 확인만", scene: "버스 회사에 확인 전화만 해요", actions: ["지출 여부", "지출 없음"], tip: "행사 비용이 있어도 이 일에서 따로 내는 돈은 없어요." },
  ],
  classification: [
    { choice: "분류와 주관", scene: "교육팀이 체험학습을 맡아요", actions: ["대분류", "중분류", "주업무", "팀 업무", "교육팀"], tip: "대분류는 업무 분야, 중분류는 그 안에서 맡은 일이에요. 주로 맡으면 주업무, 보조하면 부업무를 고르세요." },
    { choice: "중요도와 색상", scene: "중요한 일은 눈에 띄게 표시해요", actions: ["중요도", "높음", "업무 색상 선택"], tip: "중요도를 바꿔도 띠나 점의 모양은 그대로예요. 팀에 일정을 보여 주려면 ‘담당’에서 공유하세요." },
  ],
  notes: [
    { choice: "출발 안내", scene: "오전 9시 정문 출발 · 버스 1대", actions: ["업무 메모", "시간과 장소 입력"], tip: "당일에 바로 확인할 한 줄만 적어요." },
    { choice: "확인서 첨부", scene: "버스 예약확인서를 함께 남겨요", actions: ["첨부 파일 선택", "예약확인서.pdf"], tip: "다른 업무의 자료는 ‘상세정보 연동’에서 가져오세요. ‘적용’ 후 ‘저장’을 눌러야 등록돼요." },
  ],
};

function examplesFor(step: Setting, dot: boolean): Pair {
  const pair = lessons[step];
  if (dot && step === "schedule") return [
    { ...pair[0], scene: "화요일에 버스 예약을 확인해요", actions: ["날짜 선택", "화요일", "시작 시간 10시"], tip: "한 번 확인하면 끝나니 ‘반복 업무’는 꺼 두세요." },
    { choice: "매일 반복", scene: "하루에 한 번 점검해요", actions: ["날짜 선택", "반복 업무", "매일", "반복 종료일"],
      tip: "독립 점 업무는 ‘이날 완료’로 하루씩 체크해요. 이후 일정까지 끝낼 때만 ‘반복 종료’를 누르세요." },
  ];
  if (!dot && step === "schedule") return [pair[0], {
    ...pair[1], scene: "매주 월요일에 현장을 점검해요", actions: ["기간 선택", "반복 업무", "매주"],
  }];
  if (dot && step === "budget") return [pair[1], pair[0]];
  if (dot && step === "people") return [
    { ...pair[0], choice: "함께 확인", scene: "동료와 버스 대수를 확인해요" },
    { ...pair[1], scene: "팀에 예약 확인일을 알려요" },
  ];
  if (dot && step === "notes") return [
    { ...pair[0], choice: "예약 기록", scene: "45인승 1대 · 정문에서 오전 9시" }, pair[1],
  ];
  return pair;
}

type GuideProps = { step: Setting; label: string; dot: boolean; heading: Ref<HTMLHeadingElement> };

export function AppearanceSuggestion({ value, suggestion, apply }: {
  value: "bar" | "dot"; suggestion: {shape:"bar" | "dot"; count:number};
  apply: (shape:"bar" | "dot") => void;
}) {
  const name = suggestion.shape === "dot" ? "점 업무" : "띠 업무";
  const result = useRef<HTMLElement>(null);
  return <div className="duty-appearance-suggestion">
    <div>
      <strong ref={result} tabIndex={-1}>AI 자동 추천 · {name}</strong>
      <small>이 기기에서 내 비공개 업무 중 비슷한 {suggestion.count}건을 비교했어요.</small>
    </div>
    {value !== suggestion.shape && <button type="button" onClick={() => {
      result.current?.focus();
      apply(suggestion.shape);
    }}>추천 적용 · {name}</button>}
  </div>;
}

export function RegistrationGuide({ step, label, dot, heading }: GuideProps) {
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [choice, setChoice] = useState(0);
  const options = examplesFor(step, dot);
  const selected = options[choice];
  const name = label + " 사용법";
  return <div className="duty-setting-guide" onKeyDown={event => {
    if (expanded && event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      toggle.current?.focus();
    }
  }}>
    <div className="drs-title">
      <h3 tabIndex={-1} ref={heading}>{label}</h3>
      <button type="button" className="drs-toggle" ref={toggle} aria-label={name} aria-controls={id}
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">?</span>사용법<i aria-hidden="true"/>
      </button>
    </div>
    <div className="drs-example">
      <div className="drs-preview">
        <DutyGuideArt key={choice + "-" + expanded} step={step} variant={dot && step === "budget" ? 1 - choice : choice} />
        <div><small>체험학습 예시</small><strong aria-live="polite">{selected.scene}</strong></div>
      </div>
      <section hidden={!expanded} aria-label={name} id={id}>
        <div className="drs-choices">
          {options.map((item, index) => <button type="button" key={item.choice} aria-pressed={index === choice}
            onClick={() => setChoice(index)}>{item.choice}</button>)}
        </div>
        <div className="drs-explain" key={choice} aria-live="polite" aria-atomic="true">
          <ol>{selected.actions.map((action, index) => <li key={action}>
            {index > 0 && <span aria-hidden="true">›</span>}{action}
          </li>)}</ol>
          <p>{selected.tip}</p>
        </div>
      </section>
    </div>
  </div>;
}
