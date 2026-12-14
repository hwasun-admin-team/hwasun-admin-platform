import { createDutySearch } from "./shared-duty-search";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { WorkflowFlow } from "./staff-workflow-flow";
import { staffWorkflowOriginalKey, workflowMaterialPageSize, type createStaffWorkflowFilesApi,
  type StaffWorkflowFile, type WorkflowMaterialItem } from "./staff-workflow-files-api";
import { workflowProcedures, type WorkflowCategory, type WorkflowStepDefinition } from "./staff-workflow-model";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";

export type ReceivedCandidate = {
  file: StaffWorkflowFile; caseTitle: string; stepTitle: string; dotTitle?: string | null;
  providerId?: string; providerName: string; received: boolean; receivedAt: string; help?: StageHelpRequest;
  source?: "reply" | "dot" | "handoff" | "library"; section?: string; originalCaseTitle?: string;
};
export type ReceivedResult = { items: ReceivedCandidate[]; warning: string; more?: () => Promise<ReceivedResult> };
type Sources = {
  workflow: ReturnType<typeof createStaffWorkflowApi>; actorId: string;
  onReplies?: (result: ReceivedResult) => void;
};
type Files = ReturnType<typeof createStaffWorkflowFilesApi>;
type Context = { title: string; step: WorkflowStepDefinition; query: string; category: string };

/** Only metadata is read here. The chosen original is checked again on download or link. */
export async function collectReceivedMaterials(help: StaffStageHelpApi, files: Files, sources?: Sources): Promise<ReceivedResult> {
  const warnings = new Set<string>();
  let denied = false;
  async function read<T>(operation: () => Promise<T>, label: string) {
    try { return await operation(); }
    catch (error) {
      if (error instanceof SharedDutyError && error.code === "access") denied = true;
      warnings.add(label);
    }
  }
  const originals = new Map<string, WorkflowMaterialItem>();
  let offset = 0, hasMore = false;
  async function library() {
    hasMore = false;
    for (let page = 0; page < 3 && !denied; page++) {
      const result = await files.searchMaterials({ offset });
      const previous = originals.size;
      for (const row of result.items) {
        if (row.file.kind !== "material" || row.file.originalFileId) continue;
        originals.set(staffWorkflowOriginalKey(row.file), row);
      }
      if (!result.hasMore) return;
      if (originals.size === previous) { warnings.add("자료함"); return; }
      offset += workflowMaterialPageSize;
    }
    hasMore = true;
  }
  const [requests, flow] = await Promise.all([
    read(() => help.inbox(), "자료 요청").then(rows => {
      const mine = (rows ?? []).filter(row => help.isRequester(row) && (!sources || row.senderId === sources.actorId));
      if (!denied && sources?.onReplies) {
        const early = candidates(mine, new Map());
        if (early.items.length) sources.onReplies(early);
      }
      return mine;
    }),
    sources && read(() => sources.workflow.flow(null), "인계 자료"),
    read(library, "자료함"),
  ]);
  let plans: WorkflowDotPlan[] | undefined;
  async function result(): Promise<ReceivedResult> {
    if (!denied && sources && !plans && [...originals.values()].some(({ file }) => file.isResponseOriginal && file.stageHelpShareable === false)) {
      plans = await read(() => sources.workflow.dotPlans.mine(), "점 업무") ?? [];
    }
    if (denied) return { items: [], warning: "계정과 자료 열람 권한을 확인한 뒤 다시 조회해 주세요." };
    const rows = candidates(requests, originals, sources?.actorId, plans, flow);
    if (warnings.size) rows.warning = [[...warnings].join("·") + " 일부를 조회하지 못했습니다.", rows.warning].join(" ").trim();
    if (hasMore) {
      let pending: Promise<ReceivedResult> | undefined;
      rows.more = () => pending ??= read(library, "자료함").then(result);
    }
    return rows;
  }
  return result();
}

function candidates(requests: StageHelpRequest[], originals: Map<string, WorkflowMaterialItem>, actorId?: string,
  plans?: WorkflowDotPlan[], flow?: WorkflowFlow): ReceivedResult {
  const items = new Map<string, ReceivedCandidate>();
  let warning = "";
  const priority = { reply: 3, dot: 2, handoff: 1, library: 0 };
  function add(item: ReceivedCandidate & { source: keyof typeof priority }) {
    const file = item.file;
    if (file.kind !== "material" || file.originalFileId) return;
    const key = staffWorkflowOriginalKey(file);
    const row = originals.get(key);
    // A delivery alone cannot extend access to the source case.
    if (!row && !item.help?.canOpenCase) return;
    if (row && (file.sha256 !== row.file.sha256 || file.size !== row.file.size)) {
      warning = "원본 정보가 달라진 자료는 수신 내역에서 제외했습니다.";
      return;
    }
    const previous = items.get(key);
    if (previous) {
      const difference = priority[item.source] - priority[previous.source ?? "library"];
      if (difference < 0 || (!difference && Date.parse(item.receivedAt) <= Date.parse(previous.receivedAt))) return;
    }
    items.set(key, { ...item, section: row?.section, originalCaseTitle: row?.originalCaseTitle });
  }
  for (const request of requests) {
    if (request.senderId === request.recipientId || !request.answeredAt || request.state === "requested") continue;
    // The stage-help upload contract binds files (not sharedFiles) to this exact recipient.
    for (const file of request.files) {
      if (file.caseId !== request.caseId || file.stepKey !== request.stepKey ||
          (file.dotKey ?? null) !== (request.dotKey ?? null) || file.isResponseOriginal === false) continue;
      add({ file, caseTitle: request.caseTitle, stepTitle: request.stepTitle, dotTitle: request.dotTitle,
        providerId: request.recipientId, providerName: request.recipientName, received: true,
        receivedAt: request.answeredAt, help: request, source: "reply" });
    }
  }
  // The DOT inbox omits files. Match only verified response originals on an owned DOT.
  // A reassignment can change the current assignee, so it cannot identify the original uploader.
  const dotKey = (id: string, step: string | null, dot?: string | null) => JSON.stringify([id, step, dot]);
  const requested = new Map((plans ?? []).filter(plan => plan.requesterId === actorId)
    .map(plan => [dotKey(plan.caseId, plan.stepKey, plan.dotKey), plan]));
  for (const row of originals.values()) {
    const { file } = row;
    const dot = file.isResponseOriginal && file.stageHelpShareable === false &&
      requested.get(dotKey(file.caseId, file.stepKey, file.dotKey));
    add({ file, caseTitle: dot ? dot.caseTitle : row.caseTitle, stepTitle: dot ? dot.stepTitle : row.stepTitle ?? "",
      dotTitle: dot ? dot.dotTitle : row.dotTitle, providerName: file.uploaderName, received: !!dot,
      receivedAt: file.uploadedAt, source: dot ? "dot" : "library" });
  }
  for (const handoff of flow?.handoffs ?? []) {
    if (handoff.recipientId !== actorId || handoff.senderId === handoff.recipientId) continue;
    for (const file of handoff.files) {
      const row = originals.get(staffWorkflowOriginalKey(file));
      if (!row) continue;
      add({ file, caseTitle: handoff.caseTitle, stepTitle: handoff.stepTitle, dotTitle: row.dotTitle,
        providerName: handoff.senderName, received: true, receivedAt: handoff.sentAt, source: "handoff" });
    }
  }
  return { items: [...items.values()], warning };
}

// Ignore the period only for recommendations. Explicit searches for a month stay exact.
function subject(value?: string | null) {
  return (value ?? "").normalize("NFKC").toLowerCase()
    .replace(/(?:19|20)\d{2}(?:\s*년(?:도)?|[./-]?(?:0[1-9]|1[0-2])(?:[./-]?[0-3]\d)?)?|\d{1,2}\s*월|제?\d+\s*(?:분기|회차|차|학기)/gu, " ")
    .replace(/[\p{P}\p{Z}\s]+/gu, " ").trim();
}

const common = new Set(["업무", "자료", "진행", "준비", "확인", "제출", "결과", "정리", "작성", "파일", "요청", "첨부"]);
function similar(a: string, b: string) {
  const compact = b.replaceAll(" ", "");
  return a.split(" ").some(word => word.length >= 2 && !common.has(word) && compact.includes(word));
}

export function rankReceivedMaterials(items: ReceivedCandidate[], { title, step, query, category }: Context):
{ item: ReceivedCandidate; reasons: string[] }[] {
  const match = createDutySearch(query);
  const task = subject(title), stage = subject(step.title);
  const dots = (step.subtasks ?? []).map(dot => subject(dot.title));
  const hints = [step.hint, ...(step.subtasks ?? []).map(dot => dot.evidenceHint)].map(subject);
  const section = workflowProcedures[category as WorkflowCategory]?.section ?? category;
  const same = (a: string, b: string) => !!a && a.replaceAll(" ", "") === b.replaceAll(" ", "");
  return items.flatMap(item => {
    if (match && !match(item.file.name, item.providerName, item.file.uploaderName, item.caseTitle, item.originalCaseTitle,
      item.stepTitle, item.dotTitle, item.section, item.help?.material, item.help?.note)) return [];
    const reasons: string[] = [];
    let score = 0;
    function reason(label: string, points: number) { reasons.push(label); score += points; }
    const source = subject(item.caseTitle), sourceStage = subject(item.stepTitle), dot = subject(item.dotTitle);
    const material = subject([item.file.name, item.help?.material].join(" "));
    if (same(task, source) || same(task, subject(item.originalCaseTitle))) reason("같은 업무명", 40);
    else if (similar(task, source) || similar(source, task)) reason("비슷한 업무명", 16);
    if (same(stage, sourceStage)) reason("같은 단계명", common.has(stage) ? 4 : 24);
    else if (similar(stage, sourceStage)) reason("비슷한 단계명", 10);
    if (dots.some(title => same(title, dot))) reason("같은 점 업무명", 27);
    if (hints.some(hint => similar(hint, material))) reason("준비 자료와 일치", 30);
    else if ([task, stage, ...dots].some(name => similar(name, material))) reason("관련 자료명", 14);
    if (score && section && section === item.section && category !== "general") reason("같은 분류", 4);
    // A matching reply should not lose its place to an ordinary file used on more stages.
    const personal = item.received && (score > 0 || match) ? item.help ? 2 : 1 : 0;
    if (item.received) {
      reasons.unshift(item.help ? "내 요청에 받은 답변" : item.source === "dot" ? "점 업무 협조 답변" : "인계받은 자료");
      score += item.help ? 3 : 1;
    }
    return [{ item, reasons, score, personal }];
  }).sort((a, b) => b.personal - a.personal || b.score - a.score || Date.parse(b.item.receivedAt) - Date.parse(a.item.receivedAt) ||
    staffWorkflowOriginalKey(a.item.file).localeCompare(staffWorkflowOriginalKey(b.item.file)))
    .map(({ item, reasons }) => ({ item, reasons }));
}
