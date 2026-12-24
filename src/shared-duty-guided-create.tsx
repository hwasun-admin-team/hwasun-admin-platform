import { useLayoutEffect, useRef, useState } from "react";
import { structureLimits } from "./shared-staff-duty-api";
import { workflowStageSubtaskLimit, workflowStepTitleLimit, type WorkflowStart } from "./staff-workflow-model";
import { editorLabels } from "./shared-duty-editor";

export type GuidedDraft = {
  title: string;
  dates: string;
  people: string;
  budget?: string;
  plan: WorkflowStart | null;
  awaiting: boolean;
  checks: { key: string; title: string }[];
  canSave: boolean;
  onTitle: (title: string) => void;
  onStartTimeline: () => void;
  onItem: (key: string, title: string, stage?: string) => void;
};

type Props = {
  draft: GuidedDraft;
  bar: boolean;
  sample: string;
  open: (section: "schedule" | "stages" | "parent" | "people", trigger: HTMLButtonElement) => void;
  exit: () => void;
};

// Each input edits the real draft. The guide only owns the cursor and the keys
// of the rows it added. Revisiting a step can never append a duplicate row.
export function GuidedCreate({ draft, bar, sample, open, exit }: Props) {
  const [step, setStep] = useState(1);
  const [stage, setStage] = useState("");
  const [keys] = useState(() => new Map<string, string>());
  const heading = useRef<HTMLHeadingElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const { plan, checks, dates, people, onTitle } = draft;
  const steps = bar ? plan?.steps ?? [] : [];
  const selected = steps.find(item => item.key === stage) ?? steps[0];
  const rows = bar ? selected?.subtasks ?? [] : checks;
  const slot = selected?.key ?? "check";
  const item = rows.find(row => row.key === keys.get(slot));
  const full = !item && rows.length >= (bar ? workflowStageSubtaskLimit : structureLimits.checklist);
  const editable = !bar || plan?.mode === "new" && !!selected;
  const count = checks.filter(row => row.title.trim()).length;
  const dots = steps.flatMap(row => row.subtasks ?? []);
  const section = bar ? "stages" : "parent";
  const middle = bar ? "단계별 점 업무" : "체크 항목";
  const validTitle = !!draft.title.trim();
  const labels = ["제목과 일정", middle, "마무리"];
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const dialog = heading.current?.closest("dialog");
    const panel = heading.current?.closest(".dsg-walk");
    if (dialog && panel) {
      const offset = panel.getBoundingClientRect().top - dialog.getBoundingClientRect().top;
      dialog.scrollBy({ top: offset - (dialog.clientHeight < 760 ? 80 : 205) });
    }
  }, [step]);

  function editItem(value: string) {
    if (!keys.has(slot)) keys.set(slot, crypto.randomUUID());
    draft.onItem(keys.get(slot)!, value, selected?.key);
  }
  function titleField(label: string) {
    return <label>{label}
      <textarea ref={title} rows={1} aria-label={label} placeholder={sample}
        maxLength={structureLimits.title} value={draft.title} onChange={event => onTitle(event.target.value)} />
    </label>;
  }
  return <div className="dsg-walk">
    <ol aria-label="따라서 등록하기">{labels.map((label, index) =>
      <li key={label} aria-current={index + 1 === step ? "step" : undefined} data-past={index + 1 < step}>
        <span aria-hidden="true">{index + 1}</span>{label}
      </li>)}</ol>
    <div className="dsg-body" key={step}>
      <h4 tabIndex={-1} ref={heading}>{step === 1 ? "어떤 일을 등록할까요?" : step === 2
        ? bar ? "각 단계에서 할 일을 적어 보세요" : "하나씩 확인할 일을 나눠 보세요"
        : "제목을 확인하고 저장하세요"}</h4>
      {step === 1 && <>
        {titleField("따라하기 업무명")}
        {!validTitle && <button type="button" className="dsg-sample" aria-label="예시 제목 사용" onClick={() => {
          onTitle(sample); title.current?.focus();
        }}><span>{sample}</span>예시 제목 사용</button>}
        <div className="dsg-when"><b>{dates}</b>
          <button type="button" onClick={event => open("schedule", event.currentTarget)}>일정 수정</button>
        </div>
        <p>{bar ? plan ? "작성 중인 진행 단계를 그대로 사용해요." : "준비 → 진행 → 결과 순으로 타임라인을 만들고 점 업무를 넣어요."
          : "할 일이 여러 개라면 업무명 아래에 체크 항목을 더할 수 있어요."}</p>
        <p className="dsg-note">마지막에 제목을 바꿀 수 있어요. 저장 전까지는 초안이에요.</p>
      </>}
      {step === 2 && <>
        {bar ? <>
          {steps.length > 0 && <div className="dsg-stages" role="group" aria-label="진행 단계 선택">
            {steps.map(row => <button key={row.key} type="button" aria-pressed={selected === row}
              onClick={() => setStage(row.key)}>{row.title}{!!row.subtasks?.length && <span>{row.subtasks.length}</span>}</button>)}
          </div>}
          <p>{editable ? "선택한 단계에 점 업무를 추가해요. 비워 두면 단계만 남아요."
            : "기존 단계와 점 업무는 유지돼요. 아래 설정에서 순서와 내용을 확인하세요."}</p>
        </> : <p>제목은 체크 항목에 포함되지 않아요. 추가할 일이 없으면 바로 마무리하세요.</p>}
        {rows.some(row => row.title.trim() && row !== item) && <ul className="dsg-existing">
          {rows.filter(row => row.title.trim() && row !== item).map(row => <li key={row.key}>{row.title}</li>)}
        </ul>}
        {editable && !full && <label>{bar ? "추가할 점 업무" : "추가할 체크 항목"} · 선택
          <input type="text" aria-label={bar ? "추가할 점 업무" : "추가할 체크 항목"}
            placeholder={bar ? "예시 · 자료 준비하기" : "예시 · 인원 확인하기"}
            value={item?.title ?? ""} maxLength={bar ? workflowStepTitleLimit : structureLimits.title}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
            onChange={event => editItem(event.target.value)} />
        </label>}
        {full && <p role="status">추가할 수 있는 개수에 도달했어요.</p>}
        <button type="button" onClick={event => open(section, event.currentTarget)}>{editorLabels[section]} 설정 열기</button>
      </>}
      {step === 3 && <>
        <dl className="dsg-choices">
          <dt>{bar ? "띠 업무" : "점 업무"}</dt><dd>{dates}</dd>
          <dt>담당·공유</dt><dd>{people}</dd>
          {draft.budget && <><dt>지출·예산</dt><dd>{draft.budget}</dd></>}
          {!!steps.length && <><dt>진행 단계</dt><dd>{steps.map(row => row.title).join(" → ")}</dd></>}
          {!!dots.length && <><dt>점 업무 {dots.length}개</dt><dd>{dots.map(dot => dot.title).join(" · ")}</dd></>}
          {count > 1 && <><dt>체크 항목 {count - 1}개</dt><dd>{checks.slice(1).filter(row => row.title.trim()).map(row => row.title).join(" · ")}</dd></>}
        </dl>
        {titleField("최종 업무명")}
        <p className="dsg-note">{!validTitle ? "업무명을 입력해 주세요." : draft.canSave
          ? count > 1 ? "제목을 바꿔도 체크 항목은 유지돼요." : "위 칸에서 제목을 바로 고칠 수 있어요."
          : "입력하지 않은 담당자나 진행 단계가 있는지 확인해 주세요."}</p>
        {validTitle && !draft.canSave && <div className="dsg-nav">
          <button type="button" onClick={event => open("people", event.currentTarget)}>담당 확인</button>
          <button type="button" onClick={event => open(section, event.currentTarget)}>단계 확인</button>
        </div>}
      </>}
      <div className="dsg-nav">
        <button type="button" onClick={() => step === 1 ? exit() : setStep(step - 1)}>{step === 1 ? "안내로" : "이전"}</button>
        {step === 1 && <button type="button" className="dsg-open" disabled={!validTitle || draft.awaiting}
          onClick={() => {
            if (bar && !plan) draft.onStartTimeline();
            setStep(2);
          }}>{bar ? plan ? "진행 단계 확인" : "진행 단계 만들기" : "체크 항목 정하기"}</button>}
        {step === 2 && <button type="button" className="dsg-open" onClick={() => setStep(3)}>마무리</button>}
        {step === 3 && <button type="button" className="dsg-open" disabled={!validTitle || !draft.canSave}
          onClick={event => event.currentTarget.form?.requestSubmit()}>업무 저장</button>}
      </div>
    </div>
  </div>;
}
