import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { stepsFromWorkflowCase, validWorkflowStepPlan, workflowProcedures, workflowStageSubtaskLimit, workflowStepLimit,
  workflowStepTitleLimit, type WorkflowCaseSummary, type WorkflowDetails, type WorkflowStart } from "./staff-workflow-model";
import { staffWorkflowOriginalKey, type StaffWorkflowFile, type createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import "./calendar-copy-outline.css";
import { dotSlot } from "./calendar-favorite-plan";

type CopyApi = Pick<ReturnType<typeof createStaffWorkflowApi>, "get" | "flow"> & {
  materials?: Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "list"|"stageReferences">;
};
export type CopyPlacement = import("./calendar-reuse-plan").ReuseSelection["materials"][number];
export type CopyOutline = { selectedMaterials?: CopyPlacement[]; sourceId: string; revision: number; plan: WorkflowStart; linked: number };

// Keep the editable draft in the confirmation itself. Each keystroke updates
// this subtree without rebuilding the calendar, date picker and quick rails.
export function CalendarCopyReview({ api, entry, day, reviewMaterials, onDirect, children }: {
  api?: CopyApi; entry?: WorkflowCaseSummary; day: string; reviewMaterials: boolean;
  onDirect?: (outline?: CopyOutline) => void;
  children: (outline: ReturnType<typeof useCopyOutline>) => ReactNode;
}) {
  const outline = useCopyOutline(api, entry, day, reviewMaterials);
  const handedOff = useRef(false);
  useLayoutEffect(() => {
    if (!onDirect || !outline.ready || handedOff.current) return;
    handedOff.current = true;
    onDirect(outline.data);
  }, [onDirect, outline.ready, outline.data]);
  // The editor consumes the plan directly. Do not briefly mount a second
  // material-count reader behind it, even if the original has many files.
  return onDirect && outline.ready ? null : children(outline);
}

export function copyOutline(source: WorkflowDetails["case"], links: readonly WorkflowFlowLink[], day: string, actualStagesOnly = false): CopyOutline {
  const procedure = workflowProcedures[source.category];
  const required = new Set(procedure.steps.filter(s => s.requirement === "required").map(s => s.key));
  // Ordinary creation restores mandatory template steps. Selective reuse shows
  // only the actual stages recorded on this occurrence, in their original order.
  const defaults = stepsFromWorkflowCase(source.category, source);
  const steps = actualStagesOnly ? defaults.slice(0, source.steps.length) : defaults;
  if (steps.length > workflowStepLimit) throw new Error("기본 단계가 포함되면 단계 수가 한도를 넘습니다. 원본의 단계를 확인해 주세요.");
  let linked = 0;
  for (const step of steps) {
    if (required.has(step.key)) step.requirement = "required";
    for (const link of links) {
      if (link.wholeCase || link.caseId !== source.id || link.stepKey !== step.key) continue;
      const key = "linked_" + link.id;
      const dots = step.subtasks ??= [];
      if (dots.some(dot => dot.key === key) || dots.length >= workflowStageSubtaskLimit)
        throw new Error("‘" + step.title + "’ 단계에 연결된 점 업무가 많습니다. 원본에서 나눈 뒤 다시 시도하세요.");
      dots.push({ key, title: link.title, important: false, done: false });
      linked++;
    }
  }
  return { sourceId: source.id, revision: source.revision, linked,
    plan: { category: source.category, year: Number(day.slice(0, 4)), mode: "new", sourceCaseId: null,
      basisVersion: procedure.version, steps } };
}

// Count placements by their original file identity, not by file name. Keep
// counts out of the command. The server rechecks access when linking materials.
type MaterialsApi = NonNullable<CopyApi["materials"]>;
type MaterialCounts = { stage: number; dot: number; names: Map<string,string[]>; placements:Map<string,CopyPlacement[]> } | "error";
async function readMaterialCounts(api: MaterialsApi, id: string,
  links: readonly WorkflowFlowLink[] | Promise<readonly WorkflowFlowLink[]>): Promise<MaterialCounts> {
  try {
    const [files, refs, linked] = await Promise.all([api.list(id), api.stageReferences(id), links]);
    const stage = new Set<string>(), dot = new Set<string>();
    const names = new Map<string,string[]>();
    const placements = new Map<string,CopyPlacement[]>();
    function place(step: string | null, key: string | null | undefined, file: StaffWorkflowFile) {
      if (!step || file.kind !== "material") return;
      const seen = key ? dot : stage;
      const slot = dotSlot(step,key || undefined);
      const id = slot + staffWorkflowOriginalKey(file);
      if (seen.has(id)) return;
      seen.add(id);
      if (!names.has(slot)) names.set(slot,[]);
      names.get(slot)!.push(file.name);
      if (!placements.has(slot)) placements.set(slot,[]);
      placements.get(slot)!.push({stepKey:step,dotKey:key || null,sourceCaseId:file.originalCaseId ?? file.caseId,fileId:file.originalFileId ?? file.id});
    }
    for (const file of files) place(file.stepKey, file.dotKey, file);
    for (const row of refs.items) place(row.stepKey, null, row.file);
    for (const link of linked) if (!link.wholeCase && link.caseId === id) {
      for (const file of link.files) place(link.stepKey, "linked_" + link.id, file);
    }
    return { stage: stage.size, dot: dot.size, names, placements };
  } catch { return "error"; }
}

type MaterialRead = {
  api: MaterialsApi; outline: CopyOutline; links: readonly WorkflowFlowLink[]; initial?: Promise<MaterialCounts>;
};

export function useCopyMaterials(read?: MaterialRead) {
  const [attempt,retry] = useState(0);
  const [snapshot,setResult] = useState<{links:MaterialRead["links"];value:MaterialCounts}>();
  const { api,outline,links,initial } = read ?? {};
  const id = outline?.sourceId;
  useEffect(()=>{
    if (!api || !id || !links) return;
    let current=true;
    const counts = initial && !attempt ? initial : readMaterialCounts(api, id, links);
    void counts.then(value => { if (current) setResult({links,value}); });
    return ()=>{current=false;};
  },[api,id,links,attempt,initial]);
  const result = snapshot?.links === links ? snapshot?.value : undefined;
  const summary = read && <div className="copy-material-summary" role="status">
    {result==="error" ? <>자료 수를 확인하지 못했습니다.
      <button type="button" onClick={()=>{setResult(undefined);retry(n=>n+1);}}>자료 다시 확인</button></>
      : !result ? "자료 확인 중…" : result.stage || result.dot
        ? [result.stage && "단계 자료 "+result.stage+"건",result.dot && "점 업무 자료 "+result.dot+"건"].filter(Boolean).join(" · ")
        : "연결할 단계·점 업무 자료 없음"}
  </div>;
  return {summary, pending:!!read && !result, failed:result==="error", placements:result && result!=="error" ? result.placements : undefined, names:result && result!=="error" ? result.names : undefined};
}

function CopyMaterials(read: MaterialRead) {
  return useCopyMaterials(read).summary;
}

// Scope a read to a single confirmation. A late response from the previous day,
// project or revision must never populate another copy.
export function useCopyOutline(api: CopyApi | undefined, entry: WorkflowCaseSummary | undefined, day: string, reviewMaterials = false) {
  const [attempt, retry] = useState(0);
  const [result, set] = useState<{ key:string; api:CopyApi; data?:CopyOutline; links?:WorkflowFlowLink[]; counts?:Promise<MaterialCounts>; error?:string }>();
  const key = [entry?.id,entry?.revision,day,attempt].join("/");
  const id = entry?.id;
  useEffect(() => {
    if (!api || !id) { set(undefined); return; }
    let current = true;
    const detailsRead = api.get(id), flowRead = api.flow(id);
    // Both metadata RPCs check actor/project/case scope independently. Run
    // them in parallel only for an explicit review. Release the counts to the
    // component only once the case and linked work have also been verified.
    const counts = reviewMaterials && api.materials
      ? readMaterialCounts(api.materials, id, flowRead.then(flow => flow.links)) : undefined;
    void Promise.all([detailsRead, flowRead]).then(([details, flow]) => {
      if (!current) return;
      if (details.case.id !== id || details.case.revision !== entry?.revision)
        throw new Error("원본 회차가 변경되었습니다. 목록에서 최신 업무를 다시 선택하세요.");
      set({key,api,data:copyOutline(details.case,flow.links,day),links:flow.links,counts});
    }).catch(error => {
      if (current) set({ key,api,error:error instanceof Error ? error.message : "원본을 확인하지 못했습니다." });
    });
    return () => { current = false; };
  }, [api,id,key,day,reviewMaterials,entry?.revision]);
  const loaded = result?.api === api && result?.key === key ? result : undefined;
  const data = loaded?.data;
  const valid = data?.plan.steps.every(step => !!step.title.trim() && validWorkflowStepPlan(step,false));
  const preview = entry && (data ? <>
    <div className="calendar-copy-check">
      <p>{data.plan.steps.map(step=>step.title).join(" → ")}</p>
      {data.plan.steps.some(step=>step.subtasks?.length) && <p>
        {data.plan.steps.flatMap(step=>step.subtasks?.map(dot=>dot.title) ?? []).join(" · ")}</p>}
      {api?.materials && loaded?.links && <CopyMaterials key={key} api={api.materials} outline={data} links={loaded.links} initial={loaded.counts}/>}
    </div>
    <details className="calendar-copy-outline">
    <summary>단계 {data.plan.steps.length}개 · 점 업무 {data.plan.steps.reduce((n,s)=>n+(s.subtasks?.length??0),0)}개
      <span>바로 수정</span></summary>
    <p>단계명과 점 업무명, 자료 안내를 수정할 수 있습니다. 이전 대화와 처리 이력은 과거 기록 보관함에 남습니다.</p>
    {data.linked>0 && <p>연결된 업무 {data.linked}건은 이 업무 안의 점 업무로 가져옵니다.</p>}
    {data.plan.steps.map((step,i)=>{
      function change(patch: Partial<typeof step>) {
        const steps = data!.plan.steps.map(s => s.key === step.key ? {...s,...patch} : s);
        set({...loaded!,data:{...data!,plan:{...data!.plan,steps}}});
      }
      return <fieldset key={step.key}>
        <legend>{i+1}단계 · 점 업무 {step.subtasks?.length??0}개</legend>
        <label>단계명<input value={step.title} required maxLength={workflowStepTitleLimit}
          onChange={e=>change({title:e.currentTarget.value})}/></label>
        {step.subtasks?.map((dot,j)=>{
          function update(value:Partial<typeof dot>) {
            change({subtasks:step.subtasks?.map(d=>d.key===dot.key?{...d,...value}:d)});
          }
          return <div key={dot.key}>
            <label>점 업무 {j+1}<input value={dot.title} maxLength={workflowStepTitleLimit} required
              onChange={e=>update({title:e.currentTarget.value})}/></label>
            <label>자료 안내<input value={dot.evidenceHint??""} placeholder="필요한 자료 (선택)" maxLength={workflowStepTitleLimit}
              onChange={e=>update({evidenceHint:e.currentTarget.value || undefined})}/></label>
          </div>;
        })}
      </fieldset>;
    })}
  </details></> : loaded?.error ? <p role="alert">{loaded.error} <button type="button" onClick={()=>retry(n=>n+1)}>다시 확인</button></p>
    : <p role="status">원본 단계와 점 업무를 확인하고 있습니다.</p>);
  const materials = api?.materials && loaded?.links && data
    ? {api:api.materials, outline:data, links:loaded.links, initial:loaded.counts} : undefined;
  return { data, materials, ready: !entry || !!valid, preview: <>{preview}{data && !valid &&
    <p role="alert">‘바로 수정’에서 비어 있거나 200자를 넘는 단계명과 점 업무명을 확인해 주세요.</p>}</> };
}
