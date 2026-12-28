import { opsDate } from "./operations-model";
import { expenseFromDraft, type WorkflowDotExpenseDraft } from "./workflow-dot-expense-fields";
import { invalidDotPeriod } from "./workflow-dot-rounds";
import type { WorkflowDotPlanDraft } from "./staff-workflow-dot-plans-api";
import type { WorkflowCreate, WorkflowStageSubtask, WorkflowStart } from "./staff-workflow-model";
import type { CopyPlacement } from "./calendar-copy-outline";
import { encodeMaterialHint, materialByOwner, materialHint, materialPerDay, needsNewMaterial, type MaterialOptions } from "./duty-material-reminder";
import { validWorkflowStepPlan, workflowStepTitleLimit } from "./staff-workflow-model";
import type { FavoriteUpload } from "./staff-workflow-received-plan";

export type FavoriteEdit = Partial<MaterialOptions> & { title?: string; hint?: string; required?: boolean; file?: File; excluded?: boolean; additions?: WorkflowStageSubtask[]; expense?: WorkflowDotExpenseDraft; date?: string; omitFiles?: string[] };
export type FavoriteDraft = Record<string, FavoriteEdit>;
export const dotSlot = (step:string, dot?:string) => JSON.stringify([step, dot ?? null]);

export function copyDateError(plans:WorkflowStart["dotPlans"], startOn:string | null, dueOn:string | null) {
  if (!plans?.length) return "";
  if (plans.some(p=>p.assigneeId || p.occurrenceOn || p.daily || p.note))
    return "담당 지정, 요청과 매일 반복은 비공개 사본을 저장한 뒤 설정하세요.";
  const min = startOn ?? dueOn;
  return !min || !dueOn || plans.some(p=>!opsDate(p.startOn) || !opsDate(p.dueOn) || p.startOn<min || p.dueOn>dueOn)
    || invalidDotPeriod(plans,{startOn,dueOn}) ? "점 업무 날짜를 이번 회차 기간 안에서 확인하세요." : "";
}

export function copyCommand(command: WorkflowCreate, dutyRevision?: number, materials?: CopyPlacement[]) {
  const {dotPlans,...clean}=command;
  const retained=materials?.filter(file=>command.steps.some(step=>step.key===file.stepKey &&
    (!file.dotKey || step.subtasks?.some(dot=>dot.key===file.dotKey))));
  const dates=dotPlans?.length ? dotPlans.map(({stepKey,dotKey,startOn,dueOn,assigneeId,note,occurrenceOn})=>
    ({stepKey,dotKey,startOn,dueOn,assigneeId,note,occurrenceOn})) : undefined;
  return {...clean,...((retained || dates || dutyRevision) && {copySelection:{materials:retained,dates,dutyRevision}})};
}

export function favoriteDots(step:{key:string;subtasks?:WorkflowStageSubtask[]},draft:FavoriteDraft) {
  return [...step.subtasks ?? [],...draft[dotSlot(step.key)]?.additions ?? []];
}

// Keep retained keys intact. The copy RPC only links files to destination keys
// present in the submitted plan. Exclusions live in the draft, never in the RPC.
export function projectFavorite<T extends {plan:WorkflowStart}>(source: T | undefined, draft: FavoriteDraft, placements?: Map<string,CopyPlacement[]>) {
  const changed = new Set<string>();
  const excluded = new Set<string>();
  let total = 0;
  const uploads: FavoriteUpload[] = [];
  const dates: WorkflowDotPlanDraft[] = [];
  const selected: CopyPlacement[] = [];
  function include(slot:string) {
    for (const file of placements?.get(slot) ?? []) {
      if (draft[slot]?.omitFiles?.includes(JSON.stringify(file))) changed.add(slot);
      else selected.push(file);
    }
  }
  let outstanding = 0;
  let error = "";
  const steps = source?.plan.steps.map((step,i) => {
    const slot = dotSlot(step.key);
    include(slot);
    const title = (draft[slot]?.title ?? step.title).trim();
    if (title !== step.title.trim()) changed.add(slot);
    if (!title || [...title].length > workflowStepTitleLimit) error ||= (i+1)+"단계 이름을 확인해 주세요.";
    const dots=favoriteDots(step,draft);
    const subtasks = !dots.length && !step.subtasks ? undefined : dots.flatMap((dot,j) => {
      total++;
      const key = dotSlot(step.key,dot.key);
      const edit = draft[key] ?? {};
      if (edit.excluded) {
        excluded.add(key);
        changed.add(key);
        return [];
      }
      include(key);
      if (j >= (step.subtasks?.length ?? 0) || edit.expense || edit.date) changed.add(key);
      const prefix = (i+1)+"단계 점 업무 "+(j+1);
      const title = (edit.title ?? dot.title).trim();
      const required = edit.required ?? needsNewMaterial(dot.evidenceHint);
      const perDay = edit.perDay ?? materialPerDay(dot.evidenceHint);
      const byOwner = edit.byOwner ?? materialByOwner(dot.evidenceHint);
      const evidenceHint = edit.hint === undefined && edit.required === undefined &&
        edit.perDay === undefined && edit.byOwner === undefined ? dot.evidenceHint :
        encodeMaterialHint(edit.hint ?? materialHint(dot.evidenceHint), required, perDay, byOwner) || undefined;
      if (!title) error ||= prefix+" 이름을 입력해 주세요.";
      if (evidenceHint && [...evidenceHint].length > workflowStepTitleLimit)
        error ||= prefix+" 자료 안내를 "+([...evidenceHint].length - workflowStepTitleLimit)+"자 줄여 주세요.";
      if (title !== dot.title.trim() || evidenceHint !== dot.evidenceHint || edit.file) changed.add(key);
      if (edit.file) uploads.push({stepKey:step.key,dotKey:dot.key,file:edit.file});
      if (required && (!edit.file || perDay)) outstanding++;
      const expense = edit.expense ? expenseFromDraft(edit.expense) : dot.expense;
      if (edit.expense?.mode === "expense" && !expense) error ||= prefix+" 예산 출처, 결제 방식과 금액을 확인하세요.";
      if (edit.date) dates.push({stepKey:step.key,dotKey:dot.key,startOn:edit.date,dueOn:edit.date,assigneeId:null,note:"",occurrenceOn:null});
      const next={...dot,title,evidenceHint,done:false};
      if (edit.expense) {
        if (expense === undefined) delete next.expense;
        else next.expense=expense;
      }
      return [next];
    });
    const next = {...step,title,subtasks};
    if (!validWorkflowStepPlan(next,false)) error ||= (i+1)+"단계의 점 업무명과 자료 안내를 확인해 주세요.";
    return next;
  });
  const outline:(T & {selectedMaterials?:CopyPlacement[]}) | undefined = source && steps && (changed.size || placements)
    ? {...source,...(placements && {selectedMaterials:selected}),plan:{...source.plan,steps,...(dates.length && {dotPlans:dates})}} : source;
  return {outline, changed, excluded, total, included:total-excluded.size, uploads, outstanding, error};
}
