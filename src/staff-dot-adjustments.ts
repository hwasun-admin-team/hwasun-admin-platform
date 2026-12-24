import type { SupabaseClient } from "@supabase/supabase-js";
import { reserveScopedDutyRequest } from "./shared-duty-request-key";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import { array, bool, date, integer, malformed, member, nullableUuid, record, string, timestamp, uuid } from "./staff-workflow-response";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";

export type DotProposal = {
  kind: "schedule" | "transfer" | "help";
  reason: string;
  startOn: string | null;
  dueOn: string | null;
  candidateId: string | null;
};
export type DotAdjustment = DotProposal & {
  id: string;
  status: "pending" | "offered" | "approved" | "refused" | "declined" | "withdrawn" | "closed";
  declineReason?: string;
  offeredAt?: string | null;
  offeredByName?: string | null;
  initiatedByReviewer?: boolean;
  senderId: string;
  senderName: string;
  reviewerName: string;
  candidateName: string | null;
  message: string;
  createdAt: string;
  decidedAt: string | null;
  canReview: boolean;
};
export type DotAdjustmentNotice = DotAdjustment & {
  role: "reviewer" | "sender" | "helper";
  title: string;
  planId: string;
  canOpen: boolean;
  revision?: number;
  canRespond?: boolean;
  transferBlocked?: boolean;
};

export function parseAdjustment(value: unknown): DotAdjustment {
  const v=record(value);
  return {
    id:uuid(v.id), kind:member(v.kind,{schedule:1,transfer:1,help:1}),
    status:member(v.status,{pending:1,offered:1,approved:1,refused:1,declined:1,withdrawn:1,closed:1}),
    declineReason:v.declineReason == null ? "" : string(v.declineReason),
    offeredAt:v.offeredAt == null ? null : timestamp(v.offeredAt),
    offeredByName:v.offeredByName == null ? null : string(v.offeredByName),
    initiatedByReviewer:v.initiatedByReviewer == null ? false : bool(v.initiatedByReviewer),
    senderId:uuid(v.senderId), senderName:string(v.senderName), reviewerName:string(v.reviewerName),
    candidateId:nullableUuid(v.candidateId), candidateName:v.candidateName === null ? null : string(v.candidateName),
    reason:string(v.reason), message:string(v.message), startOn:date(v.startOn), dueOn:date(v.dueOn),
    createdAt:timestamp(v.createdAt), decidedAt:v.decidedAt === null ? null : timestamp(v.decidedAt),
    canReview:bool(v.canReview),
  };
}

const rpc="portal_staff_dot_adjustments_v1";
export function createDotAdjustmentNoticeApi(client: SupabaseClient, scope: SharedDutyScope, active: () => boolean) {
  async function run(p_command: Record<string,unknown>, requestId?:string) {
    const check=()=>{ if (!active()) throw new SharedDutyError("access","계정이 바뀌었습니다. 조정 알림을 다시 열어 주세요."); };
    check();
    const { data, error }=await client.rpc(rpc,{p_project_id:scope.projectId,p_expected_actor_id:scope.userId,p_command,
      ...(requestId && {p_request_id:requestId})});
    check();
    if (error && requestId) {
      if (error.message === "staff_evidence_share_required" || error.message === "staff_help_invalid_files")
        throw new SharedDutyError("access","요청자가 공유한 자료를 열 수 없습니다. 요청자에게 공개 범위 확인을 요청하세요.");
      if (error.message === "staff_dot_plan_has_result")
        throw new SharedDutyError("invalid","기존 담당자의 제출 기록이 있어 수락할 수 없습니다. 요청자에게 확인해 주세요.");
      if (error.message === "staff_dot_refusal_required")
        throw new SharedDutyError("invalid","거절 사유를 500자 이내로 적어 주세요.");
      if (error.code === "40001" || error.code === "42501" || error.code === "22023")
        throw new SharedDutyError("invalid","인계 상태나 권한이 변경되었습니다. 협조함에서 최신 상태를 확인하세요.");
    }
    if (error) throw new SharedDutyError(error.code==="42501" ? "access" : "invalid","협조 조정 알림을 확인할 수 없습니다. 다시 시도해 주세요.");
    return record(data);
  }
  return {
    async adjustmentNotices(): Promise<DotAdjustmentNotice[]> {
      return array((await run({op:"notices"})).rows).map(item=>{
        const v=record(item);
        return {...parseAdjustment(item),role:member(v.role,{reviewer:1,sender:1,helper:1}),
          planId:uuid(v.planId),title:string(v.title),canOpen:bool(v.canOpen),
          revision:v.revision == null ? undefined : integer(v.revision,1,2147483647),
          canRespond:v.canRespond === true,transferBlocked:v.transferBlocked === true};
      });
    },
    async respondToOffer(notice:DotAdjustmentNotice,action:"accept"|"refuse",reason:string) {
      if (notice.status !== "offered" || notice.role !== "helper" || !notice.canRespond ||
          !notice.revision || notice.candidateId !== scope.userId)
        throw new SharedDutyError("access","현재 계정에서 응답할 수 없는 인계 요청입니다.");
      if (action === "refuse" && (!reason.trim() || reason.trim().length > 500))
        throw new SharedDutyError("invalid","거절 사유를 500자 이내로 적어 주세요.");
      const cmd = {op:"respond",action,id:notice.planId,adjustmentId:notice.id,
        expectedRevision:notice.revision,reason:action === "refuse" ? reason.trim() : ""};
      const request = await reserveScopedDutyRequest(scope,"hwasun.staff-dot-adjust.v1.",cmd);
      const result = await run(cmd,request.id);
      if (uuid(result.id) !== notice.planId) return malformed();
      request.release();
      return {id:notice.planId};
    },
    async dismissAdjustment(notice:DotAdjustmentNotice) {
      const result=await run({op:"dismiss",id:notice.id,status:notice.status});
      if (uuid(result.id)!==notice.id) return malformed();
      return {id:notice.id};
    },
  };
}

export function createDotAdjustmentCommands(scope:SharedDutyScope,
  call:(name:string,args:Record<string,unknown>)=>Promise<Record<string,unknown>>) {
  async function submit(row:WorkflowDotPlan, input:Record<string,unknown>) {
    const cmd={...input,id:row.id,expectedRevision:row.revision};
    const request=await reserveScopedDutyRequest(scope,"hwasun.staff-dot-adjust.v1.",cmd);
    const result=await call(rpc,{p_request_id:request.id,p_command:cmd});
    if(uuid(result.id)!==row.id) return malformed();
    request.release();
    return {id:row.id};
  }
  return {
    propose:(row:WorkflowDotPlan, input:DotProposal)=>submit(row,{...input,op:"propose"}),
    offer:(row:WorkflowDotPlan,candidateId:string)=>submit(row,{op:"offer",candidateId}),
    replaceOffer:(row:WorkflowDotPlan,candidateId:string,reason:string)=>
      submit(row,{op:"replaceOffer",adjustmentId:row.adjustment?.id,candidateId,reason}),
    decide:(row:WorkflowDotPlan, action:"approve"|"decline"|"withdraw",message:string)=>
      submit(row,{op:"decide",action,adjustmentId:row.adjustment?.id,message}),
    async candidates(row:WorkflowDotPlan) {
      const result=await call(rpc,{p_command:{op:"candidates",id:row.id}});
      return array(result.rows).map(value=>{
        const v=record(value);
        return {id:uuid(v.id),name:string(v.name),team:v.team===null ? null : string(v.team)};
      });
    },
  };
}
