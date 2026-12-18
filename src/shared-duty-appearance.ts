import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import type { SharedDuty } from "./shared-staff-duty-api";
import { workflowSectionKey } from "./staff-workflow-model";
import { dutyDateAdd } from "./staff-duty-progress";

type Shape = CalendarQuickTask["shape"];
type Example = { section: string; title: Set<string>; shape: Shape };

// A local, example-based classifier. Do not read notes, files, recipients or another user's history.
function bigrams(title: string) {
  const key = workflowSectionKey(title)
    .replace(/\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d+\s*(?:년|월|일|회차)/gu, "")
    .replace(/[^\p{L}\p{N}]/gu, "");
  const grams = new Set<string>();
  for (let i = 1; i < key.length; i++) grams.add(key.slice(i - 1,i + 1));
  return grams;
}

export function appearanceHistory(groups: readonly CalendarQuickCategory[], tasks: ReadonlyMap<string, SharedDuty>,
  actorId: string, hidden: ReadonlySet<string>, today: string): Example[] {
  const since = Date.parse(dutyDateAdd(today,-89) + "T00:00:00+09:00");
  const until = Date.parse(dutyDateAdd(today,1) + "T00:00:00+09:00");
  const examples: Example[] = [];
  const used = new Set<string>();
  const muted = new Set(groups.flatMap(group => group.tasks
    .filter(item => hidden.has(item.id)).map(item => workflowSectionKey(item.title))));
  for (const group of groups) for (const item of group.tasks) {
    if (item.kind !== "existing" || !item.parentId || !item.own || !item.personal || item.childIndex !== undefined ||
        item.boardKey || !item.activityAt || muted.has(workflowSectionKey(item.title)) || used.has(item.parentId)) continue;
    const task = tasks.get(item.parentId);
    if (!task || task.assigneeId !== actorId || task.visibility !== "private" || task.sharedByStageHelp ||
        task.coAssignees?.length || task.assignmentRole && task.assignmentRole !== "primary") continue;
    const time = Date.parse(item.activityAt);
    if (!(time >= since && time < until)) continue;
    used.add(item.parentId);
    examples.push({ section:workflowSectionKey(item.category), title:bigrams(item.title), shape:item.shape });
  }
  return examples;
}

/** Three nearest neighbours by Sørensen–Dice similarity. Abstain on weak matches, dissent or tied conflicts. */
export function recommendAppearance(examples: readonly Example[], title: string, section: string) {
  if (examples.length < 3) return;
  const key = workflowSectionKey(section);
  const grams = bigrams(title);
  if (grams.size < 3) return;
  const candidates: {shape: Shape; similarity: number}[] = [];
  for (const sample of examples) {
    if (key && sample.section !== key) continue;
    let matches = 0;
    for (const token of grams) if (sample.title.has(token)) matches++;
    const similarity = 2 * matches / (sample.title.size + grams.size);
    if (similarity >= .75) candidates.push({shape:sample.shape, similarity});
  }
  if (candidates.length < 3) return;
  candidates.sort((a,b) => b.similarity - a.similarity);
  const neighbours = candidates.filter(item => item.similarity >= candidates[2].similarity);
  const shape = neighbours[0].shape;
  if (neighbours.every(row => row.shape === shape)) return {shape, count:neighbours.length};
}
