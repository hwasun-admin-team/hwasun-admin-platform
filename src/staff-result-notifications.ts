import type { SupabaseClient } from "@supabase/supabase-js";
import { array, bool, integer, member, record, string, timestamp, uuid } from "./staff-workflow-response";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { signalStaffAssignments } from "./staff-assignment-sync";
import type { DotAdjustmentNotice } from "./staff-workflow-dot-plans-api";
import { adjustmentTime, noticeLabel, noticeActor } from "./dot-adjustment-notices";

export type StaffResult = {
  id: string; title: string; stepTitle: string; target: string;
  person: string; occurredAt: string; unread: boolean; note: string; response: string; fileCount?: number;
} & (
  { source: "dot" | "jointDot" | "duty" | "handoff"; kind: "answer" | "completion"; caseId:string; stepKey:string } |
  { source: "adjustment"; kind: "adjustment"; change:DotAdjustmentNotice }
);

export function adjustmentResult(change:DotAdjustmentNotice):StaffResult {
  return { source:"adjustment", kind:"adjustment", id:change.id, title:change.title, change,
    person:noticeActor(change), occurredAt:adjustmentTime(change),
    unread:true, note:"", response:change.status === "refused" ? change.declineReason?.trim() ?? ""
      : change.role === "sender" ? change.message.trim() : "", stepTitle:"", target:"" };
}

export function resultLabel(row: StaffResult) {
  if (row.source === "adjustment") return noticeLabel(row.change);
  if (row.source === "handoff") return "단계 인계 · " + row.target;
  if (row.source === "duty") return "공유 업무 완료";
  if (row.source === "jointDot") return "공동 담당 점 업무 완료";
  return row.kind === "completion" ? "협조 점 업무 완료" : "점 업무 제출 · 완료 전";
}

export function resultPerson(row: StaffResult) {
  if (row.source === "adjustment") return row.person;
  const role = row.kind === "completion" ? "완료자" : row.source === "handoff" ? "인계받은 사람" : "제출자";
  return role + " " + (row.person.trim() || "확인 불가");
}

export function resultHref(row: StaffResult) {
  if (row.source === "adjustment") return row.change.canOpen ? dotAssignmentHref(row.change.planId) : "";
  if (row.source === "dot") return dotAssignmentHref(row.id);
  const params = new URLSearchParams({ view: "common-staff-duties" });
  if (row.source === "duty") params.set("resultDuty", row.id);
  else {
    params.set("dutyCase", row.caseId);
    if (row.stepKey) params.set("dutyStep", row.stepKey);
  }
  return "?" + params;
}

function parseResult(item: unknown): StaffResult {
  const row = record(item);
  return {
    id: uuid(row.id), caseId: uuid(row.caseId), stepKey: string(row.stepKey),
    source: member(row.source, { dot: true, jointDot: true, duty: true, handoff: true }),
    kind: member(row.kind, { answer: true, completion: true }),
    title: string(row.title), stepTitle: string(row.stepTitle), target: string(row.target),
    person: string(row.person), occurredAt: timestamp(row.occurredAt), unread: bool(row.unread),
    note: string(row.note ?? ""), response: string(row.response ?? ""),
    fileCount: row.fileCount == null ? undefined : integer(row.fileCount, 0, Number.MAX_SAFE_INTEGER),
  };
}

export function parseStaffResults(value: unknown, onMalformed?: () => void): StaffResult[] {
  // Never use a partial row to build a link or a receipt. One inaccessible or
  // malformed record must not suppress the other authorized completions.
  return array(record(value).rows).flatMap(item => {
    try { return [parseResult(item)]; }
    catch (error) {
      if (!onMalformed) throw error;
      onMalformed();
      return [];
    }
  });
}

export function staffResultApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  const denied = () => new SharedDutyError("access", "현재 계정의 업무 결과 열람 권한을 확인해 주세요.");
  async function call(name: string, args: Record<string, unknown>) {
    if (!active()) throw denied();
    const result = await client.rpc(name, { p_project_id: scope.projectId, p_expected_actor_id: scope.userId, ...args });
    if (!active() || (result.error && ["42501", "28000", "PGRST301"].includes(result.error.code))) throw denied();
    if (result.error) throw new SharedDutyError("unavailable", "협조·공유 결과를 불러오지 못했습니다.");
    return result.data;
  }
  return {
    async list(includeRead: boolean, onMalformed?: () => void) {
      return parseStaffResults(await call("portal_staff_results_v1", { p_include_read: includeRead }), onMalformed);
    },
    async acknowledge(row: StaffResult) {
      if (row.source === "adjustment") throw denied();
      return bool(await call("portal_staff_result_ack_v1", {
        p_source: row.source, p_id: uuid(row.id), p_alert_at: timestamp(row.occurredAt),
      }));
    },
  };
}

// Postgres Changes carries only a per-account revision. Always read the actual
// records through the permission-checked RPCs, including after reconnecting.
export function watchStaffResults(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean,
  changed: () => void, connection?: (online: boolean) => void) {
  let timer: number | undefined;
  let disposed = false, joined = false;
  let pending: "revision" | "reconnect" | undefined;
  let revision: string | undefined;
  const started = Date.now();
  const schedule = (reason?: typeof pending, value?: unknown) => {
    if (disposed || !active()) return;
    if (reason === "revision") {
      pending = reason;
      if (typeof value === "string" || typeof value === "number") {
        const next = String(value);
        if (/^\d{1,19}$/.test(next) && (!revision || BigInt(next) > BigInt(revision))) revision = next;
      }
    } else if (reason && !pending) pending = reason;
    if (timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      const reason = pending, version = revision;
      pending = undefined;
      revision = undefined;
      if (disposed || !active()) return;
      // The authenticated window can be hidden while its PiP portal is visible.
      // Refresh task data independently of the bell's foreground-only polling.
      if (reason) signalStaffAssignments(scope, reason, version);
      if (!document.hidden) changed();
    }, 90);
  };
  const channel = client.channel("staff-results:" + scope.projectId + ":" + scope.userId + ":" + crypto.randomUUID())
    .on("postgres_changes", {
      event: "*", schema: "public", table: "portal_staff_result_revisions", filter: "actor_id=eq." + scope.userId,
    }, change => {
      if ("actor_id" in change.new && change.new.actor_id === scope.userId && change.new.project_id === scope.projectId) {
        schedule("revision", change.new.revision);
      }
    })
    .subscribe(status => {
      if (disposed) return;
      connection?.(status === "SUBSCRIBED");
      if (status === "SUBSCRIBED") {
        // A normal initial load is already in flight. Catch up only after a
        // reconnect, or when the first handshake took longer than the load.
        schedule(joined || Date.now() - started > 3000 ? "reconnect" : undefined);
      }
      joined = true;
    });
  return () => {
    disposed = true;
    window.clearTimeout(timer);
    void client.removeChannel(channel).catch(() => {});
  };
}
