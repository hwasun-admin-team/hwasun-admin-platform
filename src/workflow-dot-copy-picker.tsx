import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createDutySearch } from "./shared-duty-search";
import type { WorkflowHistorySources } from "./staff-workflow-history-picker";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { staffWorkflowOriginalKey, type StaffWorkflowFile, type WorkflowFileReference } from "./staff-workflow-files-api";
import { distinctMaterials, stageDotChoices, submissionFormats, type ReusableDotChoice } from "./staff-workflow-reuse";
import { workflowCaseSection, workflowReuseMaterialLimit, type WorkflowDetails } from "./staff-workflow-model";
import { seriesDotKey, seriesLinkedKey } from "./workflow-dot-series";
import { caseOutlines, copyOptions, findDots, linkKey, matchesCase, stamp, workDate, type CaseOutline, type CopyOption, type FinderOrder, type RankedDot } from "./workflow-dot-finder";
import { WorkflowDotCaseCard } from "./workflow-dot-case-card";
import { WorkflowActionIcon } from "./workflow-action-button";
import { evidenceScopes } from "./staff-evidence-access";
import "./workflow-dot-finder.css";

type CaseInfo = { row: WorkflowDetails["case"]; links: WorkflowFlowLink[]; files: StaffWorkflowFile[]; warning: string };
export type CopySource = {
  dot: ReusableDotChoice; location: string; seriesKey: string; shared: StaffWorkflowFile[]; warning: string;
};

export type FinderFilters = {query: string; order: FinderOrder; section: string; stage: string};
const defaults: FinderFilters = {query:"", order:"recommended", section:"", stage:""};
const orders = [
  ["recommended","추천순","같은 업무 분류를 먼저 보고, 분류 안에서는 반복 횟수가 많은 순으로 봅니다."],
  ["latest","최신순","최근 변경순"],
  ["frequent","반복 많은 순","반복 업무만 표시하며, 같은 이름은 분류와 단계가 같을 때만 합산합니다."],
] as const;
const batch = 8;
const unique = (items:string[]) => [...new Set(items)].sort((a,b)=>a.localeCompare(b,"ko"));

export function WorkflowDotCopyPicker({ history, destination, choose, cancel, initial, confirmChange, blocked }: {
  history: WorkflowHistorySources; destination: string; cancel: () => void; initial?: FinderFilters;
  choose: (source: CopySource, filters: FinderFilters) => void; confirmChange: boolean; blocked: boolean;
}) {
  const { cases, categoryByDuty, overview, get, files, flow } = history;
  const [index, setIndex] = useState<CopyOption[]>();
  const [outlines, setOutlines] = useState<ReadonlyMap<string, CaseOutline>>(new Map());
  const [caseMode, setCaseMode] = useState(false);
  const [source, setSource] = useState<CaseInfo>();
  const [filters,setFilters] = useState(initial ?? defaults);
  const {query, order, section, stage} = filters;
  const [limit, setLimit] = useState(batch);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<CopySource>();
  const search = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const request = useRef(0);
  const records = useMemo(() => new Map([...cases, history.current].map(row=>{
    const section = categoryByDuty?.get(row.dutyId)?.trim();
    return [row.id, section ? {...row, section} : row] as const;
  })), [history.current, cases, categoryByDuty]);
  const current = records.get(history.current.id)!;
  // A change in sort order alone should not restart a pending source selection.
  const allowed = JSON.stringify([...records.keys()].sort());
  function update(change:Partial<FinderFilters>) {
    setFilters(old=>({...old,...change}));
    setLimit(batch);
    if (results.current) results.current.scrollTop=0;
  }

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    if (matchMedia("(pointer:fine)").matches) search.current?.focus({preventScroll:true});
    return () => { if (node.open) node.close(); };
  }, []);
  useLayoutEffect(() => {
    if (pending) dialog.current?.querySelector<HTMLButtonElement>(".dot-find-confirm button")?.focus();
    else if (dialog.current?.ownerDocument.activeElement === document.body) search.current?.focus();
  }, [pending]);
  useEffect(() => {
    let live=true;
    setIndex(undefined);
    setSource(undefined);
    setPending(undefined);
    setLoading(false);
    setError("");
    setOutlines(new Map());
    void overview().then(async map => {
      const ids = new Set<string>(JSON.parse(allowed));
      const choices = await copyOptions(map,ids);
      if (live) {
        setOutlines(caseOutlines(map.cases, choices, ids));
        setIndex(choices);
      }
    }).catch(() => {
      if (live) { setIndex([]); setError("점 업무 목록을 불러오지 못했습니다. 원본 업무를 골라 찾아보세요."); }
    });
    return () => { live=false; request.current++; };
  }, [overview,allowed,retry]);

  const browseCases = !source && (caseMode || index?.length===0);
  const options = useMemo(() => source ? source.row.steps.filter(step=>!stage || stage===step.key).flatMap(step =>
    stageDotChoices(source.row.id,step,[],source.links).map(dot=>({
      caseId:source.row.id, stepKey:step.key, stage:step.title, key:dot.key, title:dot.title, repeated:dot.recurrence==="repeat",
      done:step.subtasks?.find(d=>d.key===dot.key)?.done ?? !!source.links.find(l=>l.stepKey===step.key && linkKey(l)===dot.key)?.completedAt,
    }))) : index ?? [], [source,index,stage]);
  const browsable = browseCases ? [...records.values()].filter(row=>!index?.length || outlines.get(row.id)?.total!==0) : [];
  const sections = unique((browseCases ? browsable : options.flatMap(item => {
    const row=records.get(item.caseId);
    return row ? [row] : [];
  })).map(workflowCaseSection));
  const stages = unique(options.filter(item=>{
    const row=records.get(item.caseId);
    return row && (!section || workflowCaseSection(row)===section);
  }).map(item=>item.stage));
  const match = createDutySearch(query);
  const visible = browsable.filter(row => {
    if (section && section!==workflowCaseSection(row)) return false;
    if (!match) return true;
    const outline = outlines.get(row.id);
    return matchesCase(match,row,...(outline?.titles ?? []),...(outline?.stages.map(step=>step.title) ?? []));
  });
  const groups = useMemo(() => browseCases ? [] : findDots(options,records,current,destination,order,query,section,source ? "" : stage),
    [browseCases,options,records,current,destination,order,query,section,source,stage]);
  const count = browseCases ? visible.length : groups.length;
  const disabled = blocked || loading;
  const filtered = !!(stage || section || query || order!=="recommended");
  const multi = !!index?.length && !browseCases && !source;
  const reset = () => { update(defaults); search.current?.focus(); };
  const returnFilters = useRef<FinderFilters>(defaults);
  const caseFilters = useRef<FinderFilters>(defaults);
  const selectionFilters = source ? returnFilters.current : filters;

  function switchView() {
    setError("");
    if (source) {
      setSource(undefined); setCaseMode(true); update(caseFilters.current);
    } else if (browseCases) {
      setCaseMode(false); update(returnFilters.current);
    } else {
      returnFilters.current = filters;
      setCaseMode(true); update({...defaults, section, query});
    }
  }

  async function select(caseId: string, option?: CopyOption, stepKey?: string) {
    const ticket = ++request.current;
    setLoading(true);
    setError("");
    try {
      let data = source;
      if (!data || data.row.id !== caseId) {
        const [details, materials, linked] = await Promise.all([get(caseId), files(caseId).catch(() => null), flow(caseId).catch(() => null)]);
        if (ticket !== request.current) return;
        if (details.case.id !== caseId) throw Error();
        data = {row: details.case, links: linked?.links.filter(l => l.caseId === caseId && !l.wholeCase) ?? [],
          files: materials?.filter(f => f.caseId === caseId && f.kind === "material") ?? [],
          warning: [!materials && "첨부 자료", !linked && "연결된 점 업무"].filter(Boolean).join("·")};
      }
      if (!option) {
        if (stepKey && !data.row.steps.some(step=>step.key===stepKey)) throw Error();
        caseFilters.current = filters;
        setSource(data); update({...defaults, stage:stepKey ?? ""});
        return;
      }
      const {row, links} = data;
      const step = row.steps.find(s => s.key === option.stepKey);
      if (!step) throw Error();
      const dot = stageDotChoices(caseId, step, data.files, links).find(dot => dot.key === option.key);
      if (!dot || dot.title !== option.title) throw Error();
      const link = links.filter(l => l.stepKey === step.key && linkKey(l) === dot.key)
        .sort((a,b) => a.linkedAt.localeCompare(b.linkedAt))[0];
      const duplicate = row.steps.some(other => other.key !== step.key && other.subtasks?.some(d => d.key === dot.key));
      const seriesKey = link ? await seriesLinkedKey(link) : await seriesDotKey(row.id, step.key, dot.key, duplicate);
      if (ticket !== request.current) return;
      const plan = {dot, location: stamp(row) + " · " + row.title + " › " + step.title, seriesKey, warning: data.warning,
        shared: data.files.filter(f => f.stepKey === step.key && !f.dotKey)};
      if (confirmChange) setPending(plan);
      else choose(plan, selectionFilters);
    } catch {
      if (ticket === request.current) setError("원본이 변경되었거나 열 수 없습니다. 목록을 다시 확인해 주세요.");
    } finally {
      if (ticket === request.current) setLoading(false);
    }
  }

  function rowButton(item:RankedDot, label="", hasDateHeading=false) {
    return <button type="button" className="dot-find-row" key={JSON.stringify([item.caseId,item.stepKey,item.key])}
      disabled={disabled} onClick={()=>void select(item.caseId,item)}>
      <span className="dot-find-main">
        <span className="dot-find-name"><strong>{item.title}</strong>
          {multi && order==="recommended" && item.reason && <em>{item.reason}</em>}
          {label && <em data-frequency="">{label}</em>}
        </span>
        <small>{workflowCaseSection(item.row)} · {item.row.title} › {item.stage}</small>
      </span>
      <span className="dot-find-meta">
        {!hasDateHeading && <small>{stamp(item.row)}{item.row.dueOn ? " 마감" : item.row.completedAt ? " 완료" : ""}</small>}
        <span data-done={item.done}>{item.done ? "완료" : "미완료"}</span>
      </span>
      <WorkflowActionIcon icon="chevronDown"/>
    </button>;
  }
  function goBack() {
    if (pending) { setPending(undefined); return; }
    cancel();
  }
  return createPortal(<dialog ref={dialog} className="dot-finder" aria-label="복사할 점 업무 찾기"
    onPointerDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()}
    onCancel={e=>{e.preventDefault(); e.stopPropagation(); goBack();}}
    onKeyDown={e=>{
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key==="Escape") {e.preventDefault(); goBack();}
      if (e.key==="Enter" && e.target===search.current) {
        e.preventDefault();
        results.current?.querySelector<HTMLButtonElement>(".dot-find-row:enabled, .dot-map-open:enabled")?.focus();
      }
    }}>
    <div className="dot-find-frame">
      <header className="dot-find-head">
        <div><h2>복사할 점 업무 찾기</h2>
          <p>추가할 위치 <strong>{current.title} › {destination}</strong></p>
        </div>
        <button type="button" aria-label="찾기 닫기" onClick={cancel}><WorkflowActionIcon icon="close"/></button>
      </header>
      {pending ? <section className="dot-find-confirm" role="alertdialog" aria-label="작성 중인 내용 교체">
        <h3>입력한 내용을 바꿀까요?</h3>
        <strong>{pending.dot.title}</strong>
        <small>{pending.location}</small>
        <p>작성 중인 제목과 설정, 자료 선택이 새 원본의 내용으로 바뀝니다. 원본에는 영향이 없습니다.</p>
        <div><button type="button" onClick={cancel}>초안 유지</button>
          <button type="button" disabled={disabled} onClick={()=>choose(pending,selectionFilters)}>새 원본 적용</button></div>
      </section> : <>
      <div className="dot-find-tools">
        <div className="dot-find-filters">
          <label className="dot-find-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
            <input ref={search} type="search" aria-label={browseCases ? "원본 업무 검색" : "점 업무 검색"}
              placeholder={browseCases ? "업무명·단계·담당자·월 검색" : "업무명·초성·담당자·월 검색"}
              value={query} disabled={disabled} onChange={e=>update({query:e.target.value})}/>
          </label>
          {!source && <select aria-label="업무 분류" value={section} disabled={disabled} onChange={e=>update({section:e.target.value,stage:""})}>
            <option value="">전체 분류</option>
            {sections.map(name=><option key={name} value={name}>{name}</option>)}
          </select>}
          {!browseCases && <select aria-label="진행 단계" value={stage} disabled={disabled} onChange={e=>update({stage:e.target.value})}>
            <option value="">전체 단계</option>
            {source ? source.row.steps.map(step=><option key={step.key} value={step.key}>{step.title}</option>)
              : stages.map(name=><option key={name} value={name}>{name}</option>)}
          </select>}
        </div>
        <div className="dot-find-mode">
          {multi && <div role="group" aria-label="점 업무 정렬">
            {orders.map(([value,name,hint])=><button key={value} type="button" title={hint} disabled={disabled}
              aria-pressed={order===value} onClick={()=>update({order:value})}>{name}</button>)}
          </div>}
          {source && <strong>{source.row.title}</strong>}
          {browseCases && <strong>업무별 요약</strong>}
          {(source || !!index?.length) && <button type="button" className="dot-find-browse" disabled={disabled} onClick={switchView}>
            <WorkflowActionIcon icon={source || caseMode ? "back" : "folder"}/>{source ? "업무 변경" : browseCases ? "점 업무별로 찾기" : "업무별로 찾기"}
          </button>}
        </div>
        <div className="dot-find-count">
          <span role="status">{!index || loading ? "원본 확인 중…" : "검색 결과 " + count + "건"}</span>
          {filtered && <button type="button" onClick={reset} disabled={disabled}>초기화</button>}
        </div>
      </div>
      <div ref={results} className="dot-copy-results" aria-busy={!index||loading} data-cases={browseCases}>
        {blocked && <p role="alert">업무 상태가 변경되었습니다. 닫고 현재 단계를 다시 확인해 주세요.</p>}
        {source?.warning && <p role="status">{source.warning} 목록을 확인하지 못했습니다.</p>}
        {error && <div className="dot-find-error" role="alert"><p>{error}</p>
          <button type="button" disabled={disabled} onClick={()=>{
            setIndex(undefined); setError(""); setSource(undefined); setCaseMode(false); update(defaults); setRetry(n=>n+1);
          }}>목록 다시 조회</button></div>}
        {!!index && !loading && !count && <div className="dot-find-empty">
          <strong>{order==="frequent" ? "조건에 맞는 반복 업무가 없습니다." : "일치하는 업무가 없습니다."}</strong>
          {filtered && <button type="button" onClick={reset}>전체 목록 보기</button>}
        </div>}
        {browseCases ? visible.slice(0,limit).map(row=>
          <WorkflowDotCaseCard key={row.id} row={row} outline={outlines.get(row.id)} disabled={disabled}
            select={stepKey=>void select(row.id,undefined,stepKey)}/>
        ) : groups.slice(0,limit).map(({id,entries,label},i)=>{
          const latest = order==="latest";
          const date = latest ? workDate(entries[0].row) : "";
          const divider = latest && (!i || workDate(groups[i-1].entries[0].row)!==date);
          return <div className="dot-find-block" key={id}>
          {divider && <h3 className="dot-find-date">{date}</h3>}
          <div className="dot-find-group">
            {rowButton(entries[0],label,latest)}
            {entries.length>1 && <details>
              <summary>다른 {entries.length-1}건 보기</summary>
              {entries.slice(1).map(item=>rowButton(item))}
            </details>}
          </div>
          </div>;
        })}
        {count>limit && <button type="button" className="dot-find-more" disabled={disabled}
          onClick={()=>setLimit(n=>n+batch)}>더 보기 · 남은 {count-limit}건</button>}
      </div>
      <footer>{browseCases ? "업무를 누르면 전체 점 업무를, 단계를 누르면 해당 단계의 점 업무만 볼 수 있습니다." :
        "원본을 고른 뒤 제목과 설정을 바꿀 수 있습니다. 저장할 때 새 업무가 생깁니다."}</footer>
      </>}
    </div>
  </dialog>, document.body);
}

export function CopyFiles({ source, selected, change, download, setHint }: {
  source: CopySource; selected: WorkflowFileReference[]; change: (items: WorkflowFileReference[]) => void;
  download: WorkflowHistorySources["download"]; setHint: (hint: string) => void;
}) {
  const items = distinctMaterials(source.dot.files);
  const formats = submissionFormats(items);
  if (!items.length && !source.shared.length) return null;
  return <details className="dot-copy-files workflow-timeline-editor-wide">
    <summary>원본 자료 연결 · 선택 {selected.length}개</summary>
    {items.length > 0 && <fieldset className="workflow-reuse-files">
      <legend>함께 연결할 원본 자료</legend>
      <p>직접 선택한 자료만 연결하며 열람 권한은 원본을 따릅니다.</p>
      {items.map(file => {
        const ref = {sourceCaseId: file.originalCaseId ?? file.caseId, fileId: file.originalFileId ?? file.id};
        const checked = selected.some(r => r.sourceCaseId === ref.sourceCaseId && r.fileId === ref.fileId);
        return <div className="workflow-reuse-file" key={staffWorkflowOriginalKey(file)}>
          <label className="workflow-timeline-editor-check">
            <input type="checkbox" checked={checked} disabled={!checked && selected.length >= workflowReuseMaterialLimit}
              onChange={e => change(e.currentTarget.checked ? [...selected, ref] : selected.filter(r => r.sourceCaseId !== ref.sourceCaseId || r.fileId !== ref.fileId))}/>
            <span>{file.name}{file.visibilityMode && <small>{file.visibilityMode === "private" ? "비공개 원본" : evidenceScopes[file.visibilityMode]}</small>}</span>
          </label>
          <button type="button" aria-label={file.name+" 지난 자료 받기"} onClick={() => download(file)}>받기</button>
        </div>;
      })}
      {selected.length >= workflowReuseMaterialLimit && <p>한 번에 {workflowReuseMaterialLimit}개까지 연결할 수 있습니다.</p>}
      {formats && <button type="button" onClick={() => setHint(formats)}>자료 요건에 적용 · {formats}</button>}
    </fieldset>}
    {!!source.shared.length && <details><summary>단계 공통 자료 보기 · {source.shared.length}건</summary>
      {source.shared.map(file => <button key={file.id} type="button" onClick={() => download(file)}>{file.name}</button>)}</details>}
  </details>;
}
