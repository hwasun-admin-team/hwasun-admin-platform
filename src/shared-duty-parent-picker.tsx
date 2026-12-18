import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createDutySearch } from "./shared-duty-search";
import { workflowSectionKey, workflowStatusLabels } from "./staff-workflow-model";
import type { WorkflowMapCase } from "./staff-workflow-map";
import type { RegistrationStageChoice } from "./shared-duty-registration-links";
import "./shared-duty-parent-picker.css";

type Props = {
  cases: readonly WorkflowMapCase[];
  title: string; section: string;
  value?: RegistrationStageChoice;
  onChange: (choice?: RegistrationStageChoice) => void;
};

function available(step: WorkflowMapCase["stages"][number]) {
  return step.status !== "skipped" && step.status !== "not_applicable";
}

export function linkableParents(cases: readonly WorkflowMapCase[]) {
  // Filter before computing headings, counts, stage matches or highlights.
  return cases.filter(row => row.status === "open" && row.canEdit && row.stages.some(available))
    .map(row => ({ ...row, stages: row.stages.filter(available) }));
}

function groupsFor(rows: readonly WorkflowMapCase[], section: string, query: string) {
  const match = createDutySearch(query);
  const groups = new Map<string, { label: string; preferred: boolean; rows: WorkflowMapCase[] }>();
  const preferred = workflowSectionKey(section);
  for (const row of rows) {
    const label = row.section.trim() || "미지정";
    if (match && !match(label, row.title, row.assigneeName, row.dueOn, ...row.stages.map(stage => stage.title))) continue;
    const key = workflowSectionKey(label);
    const group = groups.get(key) ?? { label, preferred: key === preferred, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a,b) => Number(b.preferred) - Number(a.preferred) || a.label.localeCompare(b.label, "ko"));
}

function ParentGroup({ label, rows, preferred, expanded, query, choose }: {
  label: string; rows: WorkflowMapCase[]; preferred: boolean; expanded: boolean; query: string;
  choose: (id: string, button:HTMLButtonElement) => void;
}) {
  const [limit, setLimit] = useState(4);
  const group = useRef<HTMLDetailsElement>(null);
  const more = useRef<number | null>(null);
  const match = useMemo(() => createDutySearch(query),[query]);
  useLayoutEffect(() => {
    if (more.current !== null) group.current?.querySelectorAll("button")[more.current]?.focus();
    more.current = null;
  },[limit]);
  return <details className="duty-parent-group" ref={group} open={expanded}>
    <summary><strong>{label}</strong>{preferred && <small>내가 고른 분류</small>}<span>{rows.length}건</span></summary>
    {rows.slice(0, limit).map(row => {
      const fields = [label,row.title,row.assigneeName,row.dueOn];
      const matched = match && !match(...fields) ? row.stages.find(step => match(...fields,step.title)) : undefined;
      const stage = matched ?? row.stages.find(step => step.status === "active") ?? row.stages[0];
      const info = [row.assigneeName, row.dueOn ? row.dueOn + " 마감" : "마감일 미정",
        stage.title + (row.stages.length > 1 ? " 외 " + (row.stages.length - 1) + "단계" : "")].filter(Boolean).join(" · ");
      return <button key={row.id} type="button" aria-label={[label,row.title,info].join(" · ")} onClick={event => choose(row.id,event.currentTarget)}>
        <strong>{row.title}</strong>
        <small>{info}</small>
      </button>;
    })}
    {rows.length > limit && <button type="button" onClick={() => { more.current = limit; setLimit(limit + 8); }}>{label} 더 보기 · {rows.length - limit}건 남음</button>}
  </details>;
}

export function DutyParentPicker({ title, cases, section, value, onChange }: Props) {
  const hint = useId();
  const [query, setQuery] = useState("");
  const [candidate, setCandidate] = useState("");
  const [changing, setChanging] = useState(false);
  const current = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const fromList = useRef<HTMLButtonElement | null>(null);
  const eligible = useMemo(() => linkableParents(cases), [cases]);
  const groups = useMemo(() => groupsFor(eligible, section, query), [eligible, section, query]);
  const parent = eligible.find(row => row.id === value?.caseId);
  const stage = parent?.stages.find(step => step.key === value?.stepKey);
  const stale = !!value && (!parent || !stage || value.expectedRevision !== parent.revision);
  const editing = eligible.find(row => row.id === candidate);
  function browse(id = "", button?:HTMLButtonElement) {
    if (id) fromList.current = button ?? null;
    moved.current = true;
    setCandidate(id);
    setChanging(true);
  }
  function finish(choice?: RegistrationStageChoice) {
    moved.current = true;
    setCandidate("");
    setChanging(false);
    setQuery("");
    onChange(choice);
  }
  useLayoutEffect(() => {
    if (moved.current) {
      if (changing && !candidate && fromList.current?.isConnected) fromList.current.focus();
      else current.current?.querySelector<HTMLElement>("[data-parent-focus]")?.focus();
      if (!candidate) fromList.current = null;
      moved.current = false;
    }
  }, [candidate, changing, value]);
  return <div className="duty-parent-picker" ref={current} role="group" aria-label="상위 업무 연결"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
      if (editing) browse();
      else if (changing && value) finish(value);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }}>
    {stale && !changing && <div role="alert" data-editor-pending>
      <p>연결할 업무가 변경되었습니다. 다시 찾거나 연결을 해제하세요.</p>
      <button type="button" data-parent-focus onClick={() => browse()}>다시 찾기</button>
      <button type="button" onClick={() => finish()}>연결 해제</button>
    </div>}
    {!changing && !stale && parent && stage && <div className="duty-parent-selection">
      <strong tabIndex={-1} data-parent-focus>상위 업무 · {parent.title}</strong>
      <small>{parent.section || "미지정"} · {parent.assigneeName}{parent.dueOn && " · " + parent.dueOn + " 마감"}</small>
      <span>진행 단계 · {stage.title}</span>
      <span>이번 업무 · {title || "업무명 입력 전"}</span>
      {section && workflowSectionKey(section) !== workflowSectionKey(parent.section) &&
        <small>이번 업무 분류 유지 · {section}</small>}
      <div>
        <button type="button" onClick={() => browse(parent.id)}>단계 변경</button>
        <button type="button" onClick={() => browse()}>다른 업무</button>
        <button type="button" onClick={() => finish()}>연결 해제</button>
      </div>
    </div>}
    {editing && <div className="duty-parent-stages" data-editor-pending role="group" aria-label="연결할 진행 단계">
      <strong tabIndex={-1} data-parent-focus>{editing.title}</strong>
      <small>{editing.section || "미지정"} · {editing.assigneeName} · 연결할 단계를 고르세요.</small>
      {editing.stages.map(step => <button type="button" key={step.key}
        aria-pressed={value?.caseId === editing.id && value.stepKey === step.key && !stale}
        onClick={() => finish({caseId:editing.id, expectedRevision:editing.revision, stepKey:step.key,
          parentTitle:editing.title, stageTitle:step.title})}>
        <span>{step.title}</span><small>{workflowStatusLabels[step.status]}</small>
      </button>)}
      <div><button type="button" onClick={() => browse()}>목록으로</button>
        <button type="button" onClick={() => finish(value)}>{value ? "변경 취소" : "연결 안 함"}</button></div>
    </div>}
    {/* Keep expanded groups and the page of matches mounted while inspecting a parent's stages. */}
    {(changing || !value) && <div className="duty-parent-browse" hidden={!!editing}
      data-editor-pending={changing && !!value && !editing || undefined}>
      {eligible.length ? <>
        <label>상위 업무 찾기 (선택)
          <input data-parent-focus type="search" placeholder="업무명·초성, 담당자, 단계" aria-describedby={hint} value={query}
            onChange={event => setQuery(event.currentTarget.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (event.key === "Enter") event.preventDefault();
              if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); }
            }} />
        </label>
        <small id={hint}>모든 분류에서 찾습니다. 다른 분류의 업무에도 연결할 수 있어요.</small>
        {!groups.length && <div role="status">일치하는 업무가 없습니다. <button type="button" onClick={() => {
          setQuery(""); current.current?.querySelector("input")?.focus();
        }}>전체 보기</button></div>}
        {groups.map(group => <ParentGroup key={JSON.stringify([group.label,query])} {...group}
          expanded={!!query.trim() || group.preferred || groups.length === 1} query={query} choose={browse} />)}
      </> : <p tabIndex={-1} data-parent-focus>연결할 수 있는 진행 중 업무가 없습니다. 단독으로 등록할 수 있어요.</p>}
      {value && <button type="button" onClick={() => finish(value)}>변경 취소</button>}
    </div>}
  </div>;
}
