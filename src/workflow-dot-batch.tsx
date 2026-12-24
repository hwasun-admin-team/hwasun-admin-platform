import { useRef, useState } from "react";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";
import { workflowStageSubtaskLimit, type WorkflowStageSubtask, type WorkflowStepDefinition } from "./staff-workflow-model";
import { dotBatch, firstDotDay, type DotPeriod } from "./workflow-dot-rounds";

export function WorkflowDotBatch({ step, period, add }: {
  step: WorkflowStepDefinition;
  period?: DotPeriod;
  add: (dots: WorkflowStageSubtask[], plans: WorkflowDotPlanDraft[]) => void;
}) {
  const [source, setSource] = useState("");
  const [count, setCount] = useState(0);
  const [days, setDays] = useState<string[]>([]);
  const [groupId, setGroupId] = useState(() => crypto.randomUUID());
  const panel = useRef<HTMLDetailsElement>(null);
  const left = workflowStageSubtaskLimit - (step.subtasks?.length ?? 0);
  const titles = source.split("\n").map(line => line.trim()).filter(Boolean);
  const batch = dotBatch(step, titles, count, days, period, groupId);
  const dates = count || titles.length;
  if (!left && !source.trim()) return null;

  function close() {
    setSource("");
    setCount(0);
    setDays([]);
    setGroupId(crypto.randomUUID());
    if (panel.current) {
      panel.current.open = false;
      panel.current.querySelector("summary")?.focus();
    }
  }

  return <details ref={panel} className="sw-dot-batch" onInvalidCapture={event => { event.currentTarget.open = true; }}>
    <summary><span aria-hidden="true">🔁</span> 여러 점 업무·회차 추가{source.trim() && " · 작성 중"}</summary>
    <div>
      <label>추가 방식
        <select value={count} onChange={event => setCount(Number(event.target.value))}>
          <option value={0}>한 줄에 점 업무 하나씩</option>
          {Array.from({length: Math.max(left - 1,0)}, (_,i) =>
            <option key={i} value={i+2} disabled={titles.length > 1}>같은 업무 {i+2}회 · 각각 완료</option>)}
        </select>
      </label>
      <label>{count ? "반복할 점 업무명" : "점 업무명 목록"}
        <textarea rows={count ? 1 : 3} placeholder={count ? "로드맵 검토" : "일정 확인, 자료 준비 등 한 줄에 하나씩"}
          value={source}
          ref={node => node?.setCustomValidity(source.trim() ? "작성한 점 업무를 단계에 넣거나 취소해 주세요." : "")}
          onChange={event => setSource(event.target.value)} />
      </label>
      {count && titles.length > 1 ? <p role="alert">회차를 나눌 업무명 하나만 입력해 주세요.</p>
        : titles.length > 0 && <section aria-label="점 업무 추가 미리보기">
          <strong>{step.title} · 점 업무 {dates}개</strong>
          <p>날짜를 비우면 단계에만 표시됩니다. 각 점 업무를 따로 완료하세요.</p>
          {period?.dueOn && <p>띠 기간 {period.startOn && period.startOn !== period.dueOn && period.startOn + " ~ "}{period.dueOn}</p>}
          {dates <= left && Array.from({length: dates}, (_,i) =>
            <label key={i}>{count ? titles[0] + " · " + (i+1) + "차" : titles[i]}
              <input type="date" aria-label={count ? (i+1) + "차 날짜" : (i+1) + "번 점 업무 날짜"}
                min={firstDotDay(period) || undefined} max={period?.dueOn || undefined}
                value={days[i] ?? ""} onChange={event => {
                  const next = [...days];
                  next[i] = event.target.value;
                  setDays(next);
                }} />
            </label>)}
          {"error" in batch && <p role="alert">{batch.error}</p>}
        </section>}
      <footer>
        <button type="button" onClick={close}>취소</button>
        <button type="button" disabled={"error" in batch || !!count && titles.length > 1}
          onClick={() => {
            if ("error" in batch) return;
            add(batch.dots, batch.plans);
            const target = panel.current?.nextElementSibling;
            if (target instanceof HTMLDetailsElement) target.open = true;
            close();
          }}>{titles.length ? "점 " + dates + "개 " : ""}단계에 넣기</button>
      </footer>
    </div>
  </details>;
}
