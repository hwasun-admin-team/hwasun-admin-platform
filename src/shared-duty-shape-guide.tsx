import { useId, useRef, useState } from "react";
import { DutyShapeField, editorLabels } from "./shared-duty-editor";
import { GuidedCreate, type GuidedDraft } from "./shared-duty-guided-create";
import "./shared-duty-shape-guide.css";

const examples = {
  bar: {
    hint: "기간이나 단계가 있는 일",
    pattern: "무엇을 운영하거나 준비하나요?",
    titles: ["현장 체험학습 운영", "월말 지출 정산", "1학기 강사 모집", "수강생 작품 전시회 준비"],
  },
  dot: {
    hint: "한 번에 끝낼 일",
    pattern: "무엇을 하면 끝나나요?",
    titles: ["버스 예약 확인하기", "지출 증빙 제출하기", "강사 지원서 검토하기"],
  },
};
const topics = ["제목 예시", "연결 방법", "다음 활용"] as const;
type Shape = keyof typeof examples;

function ShapePreview({ shape, hasRange }: { shape: Shape; hasRange: boolean }) {
  const example = examples[shape];
  const endpoints = shape === "dot" && hasRange;
  return <div className="dsg-preview" aria-live="polite" aria-atomic="true">
    <div className="dsg-week" aria-hidden="true" data-endpoints={endpoints}>
      {["월", "화", "수", "목", "금"].map(day => <span key={day}>{day}</span>)}
      <i key={endpoints ? "start" : shape} className={"dsg-" + shape} />
      {endpoints && <i className="dsg-dot" />}
    </div>
    <div><strong>{endpoints ? "시작일과 마감일에만 점이 보여요" : example.hint}</strong>
      <span>예시 · {example.titles[0]}</span></div>
  </div>;
}

function TitleExamples({ shape, currentTitle, apply }: { shape: Shape; currentTitle: string; apply: (title: string) => void }) {
  const question = useId();
  const [proposed, setProposed] = useState("");
  const opener = useRef<HTMLButtonElement>(null);
  function cancel() {
    setProposed("");
    opener.current?.focus();
  }
  return <div className="dsg-examples" onKeyDown={event => {
    if (proposed && event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  }}>
    {examples[shape].titles.map(title =>
      <div key={title}>
        <button type="button" disabled={currentTitle === title}
          aria-expanded={currentTitle && currentTitle !== title ? proposed === title : undefined}
          onClick={event => {
            if (!currentTitle) return apply(title);
            opener.current = event.currentTarget;
            setProposed(proposed === title ? "" : title);
          }}>
          {title}<span>{currentTitle === title ? "사용 중" : currentTitle ? "비교" : "입력"}</span>
        </button>
        {proposed === title && <div className="dsg-choice" role="group" aria-label="업무명 변경 확인">
          <p id={question}>현재 제목<br /><b>{currentTitle}</b><br />새 제목<br /><b>{title}</b><br />제목만 변경할까요?</p>
          <div>
            <button type="button" autoFocus aria-describedby={question} onClick={cancel}>기존 제목 유지</button>
            <button type="button" className="dsg-open" aria-describedby={question} onClick={() => apply(title)}>예시로 변경</button>
          </div>
        </div>}
      </div>)}
  </div>;
}

function Connection({ bar, open }: { bar: boolean; open: (button: HTMLButtonElement) => void }) {
  const [linked, setLinked] = useState(true);
  return <>
    <div className="dsg-demo">
      <div className="dsg-compare">
        <h4>{bar ? "두 띠 업무 연결" : "단계에 점 업무 연결"}</h4>
        <div role="group" aria-label="예시 비교">
          {[false, true].map(value => <button type="button" key={String(value)} aria-pressed={linked === value}
            onClick={() => setLinked(value)}>{value ? "연결 후" : "연결 전"}</button>)}
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <div className="dsg-relation" data-linked={linked}>
          <div><i className="dsg-bar" />{examples.bar.titles[0]} {linked && <span>준비 단계</span>}</div>
          <div><i className={bar ? "dsg-bar" : "dsg-dot"} />{bar ? "차량 대절 준비" : examples.dot.titles[0]}</div>
        </div>
        <p>{linked ? bar ? "‘체험학습 운영’이 상위 업무, ‘차량 대절 준비’가 하위 업무예요." : "버스 예약이 체험학습 준비에 속해요."
          : "날짜가 같아도 두 업무는 따로예요."}</p>
      </div>
    </div>
    <ol className="dsg-steps">
      <li>{bar ? editorLabels.stages : editorLabels.parent} 열기</li>
      {bar ? <>
        <li><b>상위 업무와 단계 연결</b>을 펼쳐요.</li>
        <li>상위 업무에서 <b>현장 체험학습 운영</b>을 찾아 <b>준비</b> 단계에 연결해요.</li>
      </> : <>
        <li>상위 업무 찾기 → <b>{examples.bar.titles[0]}</b> → 진행 단계 <b>준비</b></li>
        <li><b>적용 → 저장</b></li>
      </>}
    </ol>
    <p className="dsg-note">{bar
      ? "일정과 진행 기록을 따로 관리할 때 연결하세요. 한 단계에서 끝낼 일은 그 단계에 점 업무로 추가해요."
      : "독립된 일은 연결 없이 저장하세요. 업무 안에서 하나씩 끝낼 내용은 체크리스트에 추가해요."}</p>
    <button type="button" className="dsg-open" onClick={event => open(event.currentTarget)}>
      연결 설정 열기 <span aria-hidden="true">→</span>
    </button>
  </>;
}

function Reuse({ bar }: { bar: boolean }) {
  return <>
    <section>
      <h4>{bar ? "진행 타임라인 만들기" : "체크리스트 만들기"}</h4>
      {bar ? <>
        <p>진행 단계 만들기 → <b>단계별 점 업무 추가</b></p>
        <dl className="dsg-choices">
          <dt>준비 단계</dt><dd>버스 예약 확인하기</dd>
          <dt>진행 단계</dt><dd>탑승 인원 확인하기</dd>
          <dt>결과 단계</dt><dd>활동 일지 정리하기</dd>
        </dl>
        <p className="dsg-note">각 단계에서 끝내야 할 일을 점 업무로 넣으세요.</p>
      </> : <>
        <p>{editorLabels.parent} → <b>체크 항목 추가</b></p>
        <dl className="dsg-choices">
          <dt>업무명</dt><dd>버스 예약 확인하기</dd>
          <dt>추가 예시</dt><dd>탑승 인원 확인하기</dd>
        </dl>
        <p className="dsg-note">한 업무 안에서 할 일을 나눠 체크해요. 모두 체크하면 업무를 완료할 수 있어요.</p>
      </>}
    </section>
    <section>
      <h4>{bar ? "다음 학기 체험학습 준비하기" : "버스 예약, 복사할까요? 연결할까요?"}</h4>
      {bar ? <>
        <p>새 띠 업무 → <b>{editorLabels.stages}</b></p>
        <dl className="dsg-choices">
          <dt>그대로 반복</dt><dd>지난 순서 유지</dd>
          <dt>수정 후 사용</dt><dd>단계와 순서 변경</dd>
        </dl>
        <p className="dsg-note">‘완료 업무 찾기’로 불러와도 완료 기록과 메모는 원본에 남아요.</p>
      </> : <>
        <p>타임라인 → <b>점 업무 추가</b></p>
        <dl className="dsg-choices">
          <dt>기존 업무 복사</dt><dd>새 예약을 미완료로 시작</dd>
          <dt>원본 연결</dt><dd>기존 예약의 완료 여부 확인</dd>
        </dl>
      </>}
    </section>
  </>;
}

type Props = {
  shape: Shape;
  currentTitle: string;
  hasRange: boolean;
  onChange: (shape: Shape) => void;
  onUseTitle: (title: string) => void;
  guided: GuidedDraft;
  onOpenSettings: (key: "stages" | "parent" | "schedule" | "people", trigger: HTMLButtonElement) => void;
};

export function DutyShapeGuide({ shape, currentTitle, hasRange, onChange, onUseTitle, guided, onOpenSettings }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [walking, setWalking] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  const [topic, setTopic] = useState<typeof topics[number]>("제목 예시");
  const example = examples[shape];
  const bar = shape === "bar";
  return <div className="duty-shape-guide" onKeyDown={event => {
    if (open && event.key === "Escape" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setWalking(false);
      trigger.current?.focus();
    }
  }}>
    <div className="dsg-controls">
      <DutyShapeField value={shape} onChange={onChange} />
      <button type="button" className="dsg-help" ref={trigger} aria-label="업무 유형 사용법" aria-expanded={open}
        aria-controls={id} onClick={() => { setWalking(false); setOpen(!open); }}>
        <span aria-hidden="true">?</span>사용법<i aria-hidden="true" />
      </button>
    </div>
    <div className="dsg-card">
      <ShapePreview shape={shape} hasRange={hasRange} />
      <section id={id} hidden={!open} aria-label="업무 유형 사용법">
        {walking ? <GuidedCreate key={shape} bar={bar} sample={example.titles[0]} draft={guided} open={onOpenSettings}
          exit={() => { setWalking(false); requestAnimationFrame(() => start.current?.focus()); }} /> : <>
        <div className="dsg-intro">
          <span>{bar ? "업무명 → 진행 단계(선택) → 저장" : "업무명 → 체크리스트(선택) → 저장"}</span>
          <button type="button" ref={start} className="dsg-open" onClick={() => setWalking(true)}>따라서 등록하기 <span aria-hidden="true">→</span></button>
        </div>
        <div className="dsg-topics" role="group" aria-label="안내 주제">
          {topics.map(item => <button key={item} type="button" aria-pressed={item === topic}
            onClick={() => setTopic(item)}>{item}</button>)}
        </div>
        <div className="dsg-body" key={topic + shape}>
          {topic === "제목 예시" && <>
            <div><h4>{example.pattern}</h4>
              <p>{bar ? "행사나 업무 이름에 ‘운영’, ‘정산’처럼 목적을 붙여 보세요." : "대상 뒤에 ‘확인하기’처럼 할 행동을 붙여 보세요."}</p></div>
            {open && <TitleExamples key={currentTitle} shape={shape} currentTitle={currentTitle}
              apply={title => { setOpen(false); onUseTitle(title); }} />}
          </>}
          {topic === "연결 방법" && <Connection bar={bar} open={button => onOpenSettings(bar ? "stages" : "parent", button)} />}
          {topic === "다음 활용" && <Reuse bar={bar} />}
        </div>
        </>}
      </section>
    </div>
  </div>;
}
