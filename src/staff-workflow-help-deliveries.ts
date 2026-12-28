import type { StageHelpCommand, StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";

export type HelpDot = { key: string; title: string };
export type HelpSelection = { stage: boolean; keys: string[] };
type Request = Extract<StageHelpCommand,{op:"request"}>;
type PriorRequest = Pick<StageHelpRequest, "caseId" | "stepKey" | "senderId" | "recipientId" | "state" | "dotKey" | "note" | "material" | "format" | "dueOn"> &
  { sharedFiles?: Pick<StaffWorkflowFile,"id">[] };
type Recipient = { id: string; name: string; selected: string[]; originals: Pick<StaffWorkflowFile,"id"|"dotKey">[] };
type RequestPlan = { command: Request; name: string; target: string; duplicate: boolean };

export function requestTargets(selection: HelpSelection, dots: HelpDot[]) {
  if (selection.stage) return [{ label: "단계 전체", dot: undefined }];
  return dots.flatMap((dot, index) => selection.keys.includes(dot.key)
    ? [{ label: `${index + 1}번 점 업무 · ${dot.title}`, dot: {...dot,position:index+1} }] : []);
}

function identity(recipient: string, dot: string | null | undefined, files: string[]) {
  return JSON.stringify([recipient, dot ?? null, [...files].sort()]);
}

// A standalone stage request can carry any authorized stage originals. DOT
// requests are partitioned again by the file's DOT key after access checks.
export function planHelpRequests(input: {
  caseId: string; stepKey: string; actorId: string; material: string; note: string; format?: string; dueOn?: string;
  targets: ReturnType<typeof requestTargets>; recipients: Recipient[];
  existing?: readonly PriorRequest[];
}): RequestPlan[] {
  const {caseId,stepKey,actorId} = input;
  const material = input.material.trim(), note = input.note.trim() || material;
  const format = input.format?.trim(), dueOn = input.dueOn;
  const sent = new Set((input.existing ?? []).filter(row => row.caseId === caseId && row.stepKey === stepKey &&
    row.senderId === actorId && row.state !== "resolved" && row.note.trim() === note &&
    (row.format ?? "") === (format ?? "") && (row.dueOn ?? "") === (dueOn ?? "") &&
    (row.material ?? "").trim() === material).map(row => identity(row.recipientId, row.dotKey, row.sharedFiles?.map(f => f.id) ?? [])));
  const planned = new Set<string>();
  const rows: RequestPlan[] = [];
  for (const {dot,label} of input.targets) for (const recipient of input.recipients) {
    const {id:recipientId,name} = recipient;
    const key = identity(recipientId,dot?.key,[]);
    if (recipientId === actorId || planned.has(key)) continue;
    planned.add(key);
    const files = [...new Set(recipient.originals.filter(file => recipient.selected.includes(file.id) &&
      (!dot || file.dotKey === dot.key)).map(file => file.id))];
    rows.push({
      name, target: label, duplicate: sent.has(identity(recipientId,dot?.key,files)),
      command: {
        op:"request",caseId,stepKey,recipientId,note,
        ...(material && {material}), ...(format && {format}), ...(dueOn && {dueOn}),
        ...(dot && {dotKey:dot.key,expectedDot:{title:dot.title,position:dot.position}}),
        ...(files.length > 0 && {sharedFileIds:files}),
      },
    });
  }
  return rows;
}
