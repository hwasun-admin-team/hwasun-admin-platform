import type { OpsScope } from "./operations-types";

export type OperatorRecord = { userId: string; email: string; name: string; revision: number };
export type OperatorCandidate = { userId: string; email: string; name: string; kind: "staff"; status: "active"; source: "managed" | "legacy"; revision: number; operatorRevision: number };
export type OperatorAdmin = { contractVersion: "operator-admin-1"; projectId: string; operators: OperatorRecord[]; candidates: OperatorCandidate[] };
export type OperatorCommand =
  | { type: "appointOperator"; userId: string; expectedAccountRevision: number; expectedOperatorRevision: number; reason: string }
  | { type: "revokeOperator"; userId: string; expectedRevision: number; reason: string };
export type OperatorReceipt = { contractVersion: "operator-admin-1"; projectId: string; requestId: string; userId: string; revision: number; type: OperatorCommand["type"]; status: "active" | "revoked" };
export type OperatorState = {
  phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable";
  scope: OpsScope | null;
  snapshot: OperatorAdmin | null;
  busy: boolean;
  message: string;
  mutationOutcome: "none" | "saved" | "conflict" | "invalid" | "uncertain" | "access";
  pendingRequestId?: string;
};
export interface OperatorPort {
  state(): OperatorState;
  subscribe(listener: () => void): () => void;
  refresh(): Promise<boolean>;
  execute(command: OperatorCommand, requestId?: string): Promise<boolean>;
}
