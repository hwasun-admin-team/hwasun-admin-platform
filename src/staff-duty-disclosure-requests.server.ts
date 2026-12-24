// Server-only command contract. The repository adapter must authenticate the
// caller and lock/re-read the duty, stage, members and file policy in one
// transaction. This module has no runtime route or production DB access.
import { approveRequest, mayReadSharedItem, type Duty, type Grant } from "./staff-duty-disclosure-policy";

type Decision = Readonly<{ key: string; by: string; at: number; signature: string }>;
type Base = Readonly<{ id: string; requesterId: string; stageId: string; note: string; createdAt: number }>;
export type Request = Base & (
  | { state: "pending" }
  | { state: "approved"; decision: Decision; grant: Grant; revocation?: Decision }
  | { state: "declined"; decision: Decision }
);
export type RequestState = Readonly<{
  projectId: string;
  revision: number;
  duty: Duty;
  requests: readonly Request[];
}>;
type Context = Readonly<{
  actorId: string;
  projectId: string;
  now: number; // supplied by the server, never an HTTP field
  activeMember: (id: string) => boolean;
  canDisclose: (id: string) => boolean;
}>;
type Source = Readonly<{ dutyId: string; revision: number; requestId: string }>;
type Submit = Source & { stepId: string; note: string };
type Decide = Source & (
  | { key: string; choice: "decline" }
  | { key: string; choice: "selection" | "stage"; itemIds: readonly string[]; days?: number }
);
const denied = () => new Error("공개 요청을 처리할 수 없습니다.");
const stale = () => new Error("업무나 공개 설정이 변경되었습니다. 다시 확인해 주세요.");

function assertScope(state: RequestState, ctx: Context, dutyId: string) {
  if (state.projectId !== ctx.projectId || state.duty.id !== dutyId ||
    state.duty.mode !== "scoped" || !ctx.activeMember(ctx.actorId) ||
    !Number.isSafeInteger(ctx.now) || ctx.now < 0) throw denied();
}

function hasStage(duty: Duty, userId: string, stageId: string) {
  return duty.stages.some(s => s.id === stageId) && duty.shares.some(r => r.recipientId === userId && r.stageIds.includes(stageId));
}

function next(state: RequestState, requests: readonly Request[], duty = state.duty): RequestState {
  return { ...state, requests, duty, revision: state.revision + 1 };
}

// Pending rows are routed to the *current* appointed representative, rather
// than persisting a stale person or adding anyone to duty assignees.
export function pendingInbox(state: RequestState, ctx: Context, dutyId: string): readonly Base[] {
  assertScope(state, ctx, dutyId);
  if (state.duty.representativeId !== ctx.actorId) return [];
  return state.requests.flatMap(r =>
    r.state === "pending" && ctx.activeMember(r.requesterId) && hasStage(state.duty, r.requesterId, r.stageId) ?
      [{ id: r.id, requesterId: r.requesterId, stageId: r.stageId, note: r.note, createdAt: r.createdAt }] : []);
}

export function submitRequest(state: RequestState, ctx: Context, command: Submit): RequestState {
  assertScope(state, ctx, command.dutyId);
  if (!hasStage(state.duty, ctx.actorId, command.stepId) || !command.requestId) throw denied();
  const note = command.note.trim();
  if (!note || note.length > 400) throw denied();
  const previous = state.requests.find(r => r.id === command.requestId);
  if (previous) {
    if (previous.requesterId === ctx.actorId && previous.stageId === command.stepId && previous.note === note) return state;
    throw denied();
  }
  if (command.revision !== state.revision) throw stale();
  if (state.requests.some(r => r.state === "pending" && r.requesterId === ctx.actorId && r.stageId === command.stepId)) {
    throw denied();
  }
  return next(state, [...state.requests, { id: command.requestId, state: "pending", requesterId: ctx.actorId, stageId: command.stepId, note, createdAt: ctx.now }]);
}

export function decideRequest(state: RequestState, ctx: Context, command: Decide): RequestState {
  assertScope(state, ctx, command.dutyId);
  if (state.duty.representativeId !== ctx.actorId || !command.key) throw denied();
  const request = state.requests.find(r => r.id === command.requestId);
  if (!request || !ctx.activeMember(request.requesterId) || !hasStage(state.duty, request.requesterId, request.stageId)) throw denied();
  const signature = command.choice === "decline" ? "decline" :
    JSON.stringify([command.choice, Array.from(new Set(command.itemIds)).sort(), command.days ?? 7]);
  if (request.state !== "pending") {
    if (request.decision.by === ctx.actorId && request.decision.key === command.key &&
      request.decision.signature === signature) return state;
    throw denied();
  }
  if (command.revision !== state.revision) throw stale();
  const decision = { key: command.key, by: ctx.actorId, at: ctx.now, signature };
  if (command.choice === "decline") {
    return next(state, state.requests.map(r => r === request ? { ...request, state: "declined", decision } : r));
  }
  const grant: Grant = { ...approveRequest(state.duty, {
    actorId: ctx.actorId, recipientId: request.requesterId, stageId: request.stageId,
    choice: command.choice, itemIds: command.itemIds, now: ctx.now, days: command.days,
  }, ctx.activeMember, ctx.canDisclose), requestId: request.id };
  // Even for the whole stage the server must see exactly the preview shown
  // to the approver. Never silently add a newly eligible file.
  const confirmed = new Set(command.itemIds);
  if (grant.itemIds.length !== confirmed.size || grant.itemIds.some(id => !confirmed.has(id))) throw stale();
  const duty = { ...state.duty, grants: [...state.duty.grants, grant] };
  if (grant.itemIds.some(id => !mayReadSharedItem(duty, request.requesterId, id, ctx.now,
    { activeMember: ctx.activeMember, canReleaseItem: ctx.canDisclose }))) throw stale();
  return next(state, state.requests.map(r => r === request ? { ...request, state: "approved", decision, grant } : r), duty);
}

export function revokeRequest(state: RequestState, ctx: Context, command: Source & { key: string }): RequestState {
  assertScope(state, ctx, command.dutyId);
  if (state.duty.representativeId !== ctx.actorId || !command.key) throw denied();
  const request = state.requests.find(r => r.id === command.requestId);
  if (!request || request.state !== "approved") throw denied();
  if (request.revocation) {
    if (request.revocation.by === ctx.actorId && request.revocation.key === command.key) return state;
    throw denied();
  }
  if (command.revision !== state.revision) throw stale();
  const grants = state.duty.grants.filter(g => g.requestId === request.id);
  if (grants.length !== 1 || grants[0].recipientId !== request.requesterId ||
      grants[0].stageId !== request.stageId) throw denied();
  const grant = { ...grants[0], revokedAt: ctx.now };
  const revocation = { key: command.key, by: ctx.actorId, at: ctx.now, signature: "revoke" };
  const duty = { ...state.duty, grants: state.duty.grants.map(g => g === grants[0] ? grant : g) };
  return next(state, state.requests.map(r => r === request ? { ...request, grant, revocation } : r), duty);
}
