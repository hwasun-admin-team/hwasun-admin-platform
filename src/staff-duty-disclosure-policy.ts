// Decision/projection contract for the future server implementation.
// Never use this browser-side to protect data already sent by an RPC.
export const disclosureNotice = "담당자에게 공개 요청이 필요합니다.";
const dayMs = 86_400_000;

export type Item = Readonly<{ id: string; stageId: string; kind: "dot" | "file"; title: string; parentDotId?: string }>;
export type Stage = Readonly<{ id: string; title: string; status: string }>;
export type Share = Readonly<{ recipientId: string; stageIds: readonly string[]; itemIds: readonly string[] }>;
export type Grant = Readonly<{ recipientId: string; stageId: string; itemIds: readonly string[]; expiresAt: number; revokedAt?: number; requestId?: string }>;
export type Duty = Readonly<{
  id: string;
  mode: "legacy" | "scoped";
  creatorId: string;
  originalPrimaryId?: string;
  representativeId?: string;
  stages: readonly Stage[];
  items: readonly Item[];
  shares: readonly Share[];
  grants: readonly Grant[];
}>;

export function startScopedSharing(duty: Duty, shares: readonly Share[], cause: "share-settings" | "task-edit", activeMember: (id: string) => boolean): Duty {
  if (cause !== "share-settings") return duty;
  const representativeId = duty.mode === "scoped" ? duty.representativeId : duty.originalPrimaryId ?? duty.creatorId;
  if (!representativeId || !activeMember(representativeId)) throw new Error("대표 담당자 확인 필요");
  return { ...duty, mode: "scoped", representativeId, shares: shares.map(share => ({
    recipientId: share.recipientId, stageIds: [...new Set(share.stageIds)], itemIds: [...new Set(share.itemIds)]
  })) };
}

export function replaceRepresentative(duty: Duty, id: string, canManageDuty: boolean, activeMember: (id: string) => boolean): Duty {
  if (!canManageDuty || !activeMember(id)) throw new Error("대표 담당자 변경 불가");
  return { ...duty, representativeId: id };
}

export function approveRequest(duty: Duty, input: Readonly<{
  actorId: string; recipientId: string; stageId: string; choice: "selection" | "stage";
  itemIds: readonly string[]; now: number; days?: number;
}>, activeMember: (id: string) => boolean, canDiscloseItem: (id: string) => boolean): Grant {
  if (duty.mode !== "scoped" || duty.representativeId !== input.actorId ||
      !activeMember(input.actorId) || !activeMember(input.recipientId) ||
      !duty.shares.some(s => s.recipientId === input.recipientId && s.stageIds.includes(input.stageId))) {
    throw new Error("공개 요청 승인 불가");
  }
  const days = input.days ?? 7;
  if (!Number.isSafeInteger(input.now) || input.now < 0 ||
      !Number.isSafeInteger(days) || days <= 0 || !Number.isSafeInteger(input.now + days * dayMs)) {
    throw new Error("공개 기간 확인 필요");
  }
  const requested = new Set(input.itemIds);
  const items = duty.items.filter(item => item.stageId === input.stageId &&
    (input.choice === "stage" || requested.has(item.id)) && canDiscloseItem(item.id));
  if (items.length === 0 || (input.choice === "selection" && items.length !== requested.size)) {
    throw new Error("공개 범위 확인 필요");
  }
  return { recipientId: input.recipientId, stageId: input.stageId, itemIds: items.map(x => x.id), expiresAt: input.now + days * dayMs };
}

export function projectSharedStages(duty: Duty, actorId: string, now: number, context: Readonly<{
  activeMember: (id: string) => boolean;
  canReleaseItem: (id: string) => boolean;
}>) {
  if (duty.mode !== "scoped") return { mode: "legacy" as const }; // Caller must preserve the existing server route.
  const share = duty.shares.find(row => row.recipientId === actorId);
  if (!context.activeMember(actorId) || !share) return { mode: "scoped" as const, stages: [] };
  return { mode: "scoped" as const, stages: duty.stages.filter(stage => share.stageIds.includes(stage.id)).map(stage => {
    const base = new Set(share.itemIds);
    const grants = duty.grants.filter(grant => grant.recipientId === actorId && grant.stageId === stage.id &&
      grant.revokedAt === undefined && now < grant.expiresAt);
    const allowed = (item: Item) => context.canReleaseItem(item.id) && (base.has(item.id) || grants.some(grant => grant.itemIds.includes(item.id)));
    const items = duty.items.filter(item => item.stageId === stage.id);
    const dots = new Set(items.filter(item => item.kind === "dot" && allowed(item)).map(item => item.id));
    const safe = items.filter(item => allowed(item) && (!item.parentDotId || dots.has(item.parentDotId)));
    return { id: stage.id, title: stage.title, status: stage.status, notice: disclosureNotice,
      items: safe.map(({id, kind, title}) => ({id, kind, title})) };
  }) };
}

export function mayReadSharedItem(duty: Duty, actorId: string, itemId: string, now: number,
  context: Parameters<typeof projectSharedStages>[3]): boolean {
  const projection = projectSharedStages(duty, actorId, now, context);
  return projection.mode === "scoped" && projection.stages.some(stage => stage.items.some(item => item.id === itemId));
}
