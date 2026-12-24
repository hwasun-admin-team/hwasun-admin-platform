import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { WorkflowActionIcon } from "./workflow-action-button";

type Person = { name: string; self: boolean };

// Never infer the sender of a delegated request from the lead or from edit rights.
export function dotRoles(row: WorkflowDotPlan, actor: string) {
  const person = (id: string, name?: string | null): Person =>
    ({ name: name?.trim() || "이름 확인 불가", self: id === actor });
  const lead = person(row.requesterId, row.requesterName);
  const sender = row.requestedBy;
  const requester = sender ? person(sender.id, sender.name) : undefined;
  const helper = person(row.assigneeId ?? "", row.assigneeName);
  const limited = !row.canWork && !lead.self && !helper.self && sender === undefined;
  const direction = helper.self ? "받은 협조" : requester?.self ? "보낸 협조"
    : lead.self ? "대표 담당" : row.canManage ? "협조 관리" : "열람 전용";
  return { requester, helper, lead: sender?.id === row.requesterId ? null : lead, limited, direction };
}

type Roles = ReturnType<typeof dotRoles>;

function PersonLabel({ person, role, limited }: {
  person?: Person; role: "requester" | "assignee"; limited?: boolean;
}) {
  return <div className="dot-person" data-role={role} data-self={!!person?.self}>
    <span className="dot-portrait" aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="currentColor" width="28" height="28">
        <circle cx="16" cy="10" r="6" />
        <path d="M5 25c0-5 5-8 11-8s11 3 11 8v2H5Z" />
      </svg>
      <WorkflowActionIcon icon={role==="requester" ? "help" : "checklist"}/>
    </span>
    <span className="dot-identity">
      <span>{role==="requester" ? "요청자" : "협조 담당자"}{person?.self && <b>나</b>}</span>
      <strong>{person?.name ?? (limited ? "비공개" : "표시할 기록 없음")}</strong>
    </span>
  </div>;
}

export function DotPeople({ roles }: { roles: Roles }) {
  const {requester,helper,lead,limited}=roles;
  return <div className="dot-people" role="group" aria-label="협조 참여자">
    <PersonLabel person={requester} role="requester" limited={limited} />
    <span className="dot-people-arrow" aria-hidden="true"><WorkflowActionIcon icon="back"/></span>
    <PersonLabel person={helper} role="assignee"/>
    {lead && <div className="dot-lead">대표 담당자 <strong>{lead.name}{lead.self && " (나)"}</strong></div>}
  </div>;
}

export function DotRoute({ roles, result=false }: { roles: Roles; result?: boolean }) {
  const {requester,helper,lead,limited}=roles;
  const name = (person: Person) => person.self ? "나" : person.name;
  if (limited) return null;
  const from = result ? name(helper) : requester ? name(requester) : "요청자 미상";
  const to = result ? [requester,lead].filter((p):p is Person=>!!p).map(name).join(" · ") : name(helper);
  return <div className="dot-route">
    <span><span className="dot-sr-only">{result ? "협조 담당자 " : "요청자 "}</span>{from}</span>
    <span aria-hidden="true">→</span>
    <span><span className="dot-sr-only">{result ? "제출 대상 " : "요청 대상 "}</span>{to}</span>
  </div>;
}
