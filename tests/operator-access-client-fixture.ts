import { vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OperatorAdmin, OperatorCommand, OperatorReceipt } from "../src/operator-access-types";
import { SupabaseOperatorAccessRepository } from "../src/operator-access-repository";

export const actor = "71000000-0000-4000-8000-000000000001", otherActor = "71000000-0000-4000-8000-000000000002", target = "71000000-0000-4000-8000-000000000003";
export const project = "72000000-0000-4000-8000-000000000001", otherProject = "72000000-0000-4000-8000-000000000002", requestId = "73000000-0000-4000-8000-000000000001";
export const scope = { userId: actor, projectId: project };
export const command = (): Extract<OperatorCommand, { type: "appointOperator" }> => ({ type: "appointOperator", userId: target, expectedAccountRevision: 5, expectedOperatorRevision: 3, reason: "SYNTHETIC_CONFIRMED_APPOINTMENT" });
export const revoke = (): Extract<OperatorCommand, { type: "revokeOperator" }> => ({ type: "revokeOperator", userId: otherActor, expectedRevision: 2, reason: "SYNTHETIC_REVOKE" });
export function snapshot(selectedProject = project): OperatorAdmin {
  return { contractVersion: "operator-admin-1", projectId: selectedProject, operators: [{ userId: actor, email: "synthetic-owner@example.invalid", name: "SYNTHETIC_OWNER", revision: 0 }, { userId: otherActor, email: "synthetic-peer@example.invalid", name: "SYNTHETIC_PEER", revision: 2 }], candidates: [{ userId: target, email: "synthetic-staff@example.invalid", name: "SYNTHETIC_STAFF", kind: "staff", status: "active", source: "managed", revision: 5, operatorRevision: 3 }] };
}
export function receipt(input: OperatorCommand = command(), id = requestId, selectedProject = project): OperatorReceipt {
  return { contractVersion: "operator-admin-1", projectId: selectedProject, requestId: id, userId: input.userId, revision: (input.type === "appointOperator" ? input.expectedOperatorRevision : input.expectedRevision) + 1, type: input.type, status: input.type === "appointOperator" ? "active" : "revoked" };
}
export function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
type UserResult = { data: { user: { id: string } | null }; error: { status?: number; name?: string; message?: string } | null };
type RPCResult = { data: unknown; error: unknown };
export function repositoryFixture() {
  let currentActor = actor;
  let listener: (event: string, session: { user: { id: string } } | null) => void = () => {};
  const unsubscribe = vi.fn();
  const getUser = vi.fn<() => Promise<UserResult>>(async () => ({ data: { user: currentActor ? { id: currentActor } : null }, error: null }));
  const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<RPCResult>>(async (name, args) => ({ data: name === "portal_operator_admin" ? snapshot(args.p_project_id as string) : receipt(args.p_command as OperatorCommand, args.p_request_id as string, args.p_project_id as string), error: null }));
  const client = { auth: { getUser, onAuthStateChange(fn: typeof listener) { listener = fn; return { data: { subscription: { unsubscribe } } }; } }, rpc } as unknown as SupabaseClient;
  const repository = new SupabaseOperatorAccessRepository(client);
  const change = (next: string, event = "SIGNED_IN") => { currentActor = next; listener(event, next ? { user: { id: next } } : null); };
  return { repository, getUser, rpc, unsubscribe, change };
}
