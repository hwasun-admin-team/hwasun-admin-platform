import { SharedDutyError } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import { staffWorkflowFileMaxBytes, workflowFileContentType, type createStaffWorkflowFilesApi, type StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowStart } from "./staff-workflow-model";
import type { ReceivedCandidate } from "./staff-workflow-received";

export type ReceivedServices = {
  actorId: string;
  workflow: ReturnType<typeof createStaffWorkflowApi>;
  files: ReturnType<typeof createStaffWorkflowFilesApi>;
};
type Choice = {
  requestId: string;
  stepKey: string;
  file: StaffWorkflowFile;
  sourceTitle: string;
  provider: string;
  helpId?: string;
};
export type StageAction = Choice &
  (
    | { kind: "link" }
    | { kind: "revision"; revision: File; dotKey?: string | null }
    | { kind: "ask"; providerId: string; note: string; material: string }
  );
export type WorkflowDesign = WorkflowStart & { stageActions?: StageAction[] };
// New local files have no source receipt, provider or request recipient.
export type FavoriteUpload = { stepKey: string; dotKey: string; file: File };
export type QueuedStageAction = StageAction | (FavoriteUpload & { kind: "upload"; requestId: string });
export const actionName = { link: "참고 연결", revision: "수정본", ask: "최신본 요청", upload: "점 업무 자료" };

export async function verifyFavoriteFile(file: File) {
  if (file.size < 1 || file.size > staffWorkflowFileMaxBytes)
    throw new SharedDutyError("invalid", "1바이트 이상, 20 MB 이하의 파일을 선택해 주세요.");
  workflowFileContentType(file.name, new Uint8Array(await file.arrayBuffer()));
}

export function favoriteDotTarget(plan: WorkflowStart | null | undefined, upload: FavoriteUpload) {
  if (plan?.mode !== "new" || plan.sourceCaseId) return;
  return plan.steps.find(step => step.key === upload.stepKey)?.subtasks?.find(dot => dot.key === upload.dotKey);
}

export function queueFavoriteUploads(uploads: FavoriteUpload[]): QueuedStageAction[] {
  return uploads.map(({stepKey, dotKey, file}) => ({ kind: "upload", stepKey, dotKey, file, requestId: crypto.randomUUID() }));
}

export function stageChoice(item: ReceivedCandidate, stepKey: string): Choice {
  return {
    requestId: crypto.randomUUID(),
    stepKey,
    file: item.file,
    sourceTitle: item.caseTitle,
    provider: item.providerName,
    helpId: item.help?.id,
  };
}

const revoked = () =>
  new SharedDutyError("access", "받은 자료의 열람 권한이나 제공자가 바뀌었습니다. 원본을 다시 확인해 주세요.");
function matches(file: StaffWorkflowFile, original: StaffWorkflowFile) {
  return (
    file.id === original.id && file.caseId === original.caseId && file.sha256 === original.sha256 && !file.originalFileId
  );
}
async function verifyReply(services: ReceivedServices, id: string, file: StaffWorkflowFile, providerId?: string) {
  const { help } = services.workflow;
  const reply = await help.get(id);
  if (
    !help.isRequester(reply) ||
    !reply.answeredAt ||
    reply.state === "requested" ||
    (providerId && providerId !== reply.recipientId) ||
    !reply.files.some((row) => matches(row, file))
  )
    throw revoked();
  return reply;
}
export async function loadReceivedOriginal(services: ReceivedServices, item: ReceivedCandidate) {
  const data = item.help
    ? await services.workflow.help.download(await verifyReply(services, item.help.id, item.file, item.providerId), item.file)
    : await services.files.download(item.file.caseId, item.file);
  return new Uint8Array(await data.arrayBuffer());
}

// Validate before creating a task and again for follow-up writes. The server is
// authoritative for both the original's visibility and the destination stage.
export async function verifyStageActions(services: ReceivedServices, actions: QueuedStageAction[]) {
  const checked = new Map<string, Promise<StaffWorkflowFile[]>>();
  const replies = new Set<string>();
  for (const action of actions) {
    if (action.kind === "upload") {
      await verifyFavoriteFile(action.file);
      continue;
    }
    if (action.kind === "ask" && (await services.files.stageProvider(action.file))?.id !== action.providerId)
      throw revoked();
    if (action.helpId) {
      const key = action.helpId + "/" + action.file.id;
      if (action.kind === "ask" || !replies.has(key))
        await verifyReply(services, action.helpId, action.file, action.kind === "ask" ? action.providerId : undefined);
      replies.add(key);
    } else {
      const id = action.file.caseId;
      if (!checked.has(id)) checked.set(id, services.files.list(id));
      if (!(await checked.get(id)!).some((row) => matches(row, action.file))) throw revoked();
    }
  }
}
export async function runStageAction(services: ReceivedServices, caseId: string, action: QueuedStageAction) {
  const { files, workflow } = services;
  const { requestId, stepKey } = action;
  if (action.kind === "upload")
    return files.upload(caseId, "material", action.file, requestId, stepKey, action.dotKey);
  const { file } = action;
  if (action.kind === "link") {
    return files.stageReferences(
      caseId,
      { op: "link", files: [{ stepKey, sourceCaseId: file.caseId, fileId: file.id }] },
      requestId,
    );
  }
  await verifyStageActions(services, [action]);
  if (action.kind === "revision") {
    if (action.dotKey) return files.upload(caseId, "material", action.revision, requestId, stepKey, action.dotKey);
    return files.upload(caseId, "material", action.revision, requestId, stepKey);
  }
  if (!action.note.trim() || !action.material.trim() || action.providerId === services.actorId) throw revoked();
  // Never send the previous file, edited file or a recipient inferred from a name.
  return workflow.help.command(
    {
      op: "request",
      caseId,
      stepKey,
      recipientId: action.providerId,
      material: action.material.trim(),
      note: action.note.trim(),
    },
    requestId,
  );
}
