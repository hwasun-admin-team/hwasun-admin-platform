import type { CopyOutline } from "./calendar-copy-outline";
import { encodeMaterialHint, materialByOwner, materialHint, materialPerDay, needsNewMaterial, type MaterialOptions } from "./duty-material-reminder";
import { validWorkflowStepPlan, workflowStepTitleLimit } from "./staff-workflow-model";
import type { FavoriteUpload } from "./staff-workflow-received-plan";

export type FavoriteEdit = Partial<MaterialOptions> & { title?: string; hint?: string; required?: boolean; file?: File; excluded?: boolean };
export type FavoriteDraft = Record<string, FavoriteEdit>;
export const dotSlot = (step:string, dot?:string) => JSON.stringify([step, dot ?? null]);

// Keep retained keys intact. The copy RPC only links files to destination keys
// present in the submitted plan. Exclusions live in the draft, never in the RPC.
export function projectFavorite(source: CopyOutline | undefined, draft: FavoriteDraft) {
  const changed = new Set<string>();
  const excluded = new Set<string>();
  let total = 0;
  const uploads: FavoriteUpload[] = [];
  let outstanding = 0;
  let error = "";
  const steps = source?.plan.steps.map((step,i) => {
    const slot = dotSlot(step.key);
    const title = (draft[slot]?.title ?? step.title).trim();
    if (title !== step.title.trim()) changed.add(slot);
    if (!title || [...title].length > workflowStepTitleLimit) error ||= (i+1)+"단계 이름을 확인해 주세요.";
    const subtasks = step.subtasks?.flatMap((dot,j) => {
      total++;
      const key = dotSlot(step.key,dot.key);
      const edit = draft[key] ?? {};
      if (edit.excluded) {
        excluded.add(key);
        changed.add(key);
        return [];
      }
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
      return [{...dot,title,evidenceHint}];
    });
    const next = {...step,title,subtasks};
    if (!validWorkflowStepPlan(next,false)) error ||= (i+1)+"단계의 점 업무명과 자료 안내를 확인해 주세요.";
    return next;
  });
  const outline = source && steps && changed.size ? {...source,plan:{...source.plan,steps}} : source;
  return {outline, changed, excluded, total, included:total-excluded.size, uploads, outstanding, error};
}
