import { expect,test } from "vitest";
import { executionPlan,type AnalysisSources } from "../src/today-execution-plan";
import { todayTimelineRows } from "../src/today-timeline-model";
import type { SharedDuty } from "../src/shared-staff-duty-api";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";
import type { WorkflowMapSnapshot } from "../src/staff-workflow-map";

const today="2026-12-21";
const task:SharedDuty={id:"a",title:"결의서",assigneeId:"me",assigneeName:"담당",assignedByName:"팀장",assignedAt:"",
  completedAt:null,completedByName:null,dueOn:today,visibility:"private",structure:null};
const tasks=[task,{...task,id:"b", title:"입금 확인"},{...task,id:"c",title:"결의서",assignmentRole:"viewer" as const}];
const input:AnalysisSources={today,actorId:"me",tasks,rows:todayTimelineRows(tasks,[],"me",today),plans:[],late:[],priority:[],requests:[]};
const intent={kind:"analysis" as const,focus:"priority" as const,terms:[]};
const request:StageHelpRequest={id:"s",caseId:"c",caseTitle:"업무 협조",stepKey:"run",stepTitle:"진행",dotKey:null,dotTitle:null,
  senderId:"peer",recipientId:"me",senderName:"요청자",recipientName:"수신자",state:"answered",note:"교육 확인증",response:"발급 전입니다.",
  requestedAt:today+"T00:00:00Z",answeredAt:today+"T01:00:00Z",resolvedAt:null,resolverName:null,files:[],canAnswer:false,canResolve:false,canOpenCase:false};
const graph=(circular=false)=>({
  cases:tasks.map(t=>({...t,stages:[{key:"run",position:1,status:"active",title:"진행",dots:[],materialCount:0}],materialCount:0})),
  links:[{caseId:"a",stepKey:"run",dutyId:"b"},{caseId:"a",stepKey:"run",dutyId:"c"},...(circular?[{caseId:"b",dutyId:"a",stepKey:"run"}]:[])],
}) as unknown as WorkflowMapSnapshot;
test("하나의 업무를 물어도 실제 연결만 따라가며 열람 업무와 같은 이름을 합치지 않는다",()=>{
  const plan=executionPlan(input,{...intent,terms:["결의서"]},graph());
  expect(plan.order.map(x=>x.title)).toEqual(["입금 확인","결의서"]);
  expect(plan.order[0].unlocks).toBe(1);
  expect(plan.order[1].needs).toEqual([plan.order[0].id]);
  expect(executionPlan(input,{...intent,terms:["없는 과제"]},graph()).order).toEqual([]);
});
test("순환 참조를 알리고 유한한 순서만 제시한다",()=>{
  const plan=executionPlan(input,intent,graph(true));
  expect(plan.order).toHaveLength(2);
  expect(plan.order.flatMap(row=>row.facts).join(" ")).toContain("순환");
});
test("답변한 수신자와 검토할 요청자를 구분하고 상위 업무 열람을 허용하지 않는다",()=>{
  const review={...request,id:"r",senderId:"me",recipientId:"peer",canResolve:true};
  const other={...request,id:"other",recipientId:"stranger"};
  const result=executionPlan({...input,rows:[],tasks:[],requests:[request,review,other]},intent);
  expect(result.waiting.map(x=>x.id)).toEqual(["stage:s"]);
  expect(result.order.map(x=>x.id)).toEqual(["stage:r"]);
  expect(result.order[0].caution).toBe(true);
  expect(result.order[0].caseId).toBeUndefined();
  expect(executionPlan({...input,rows:[],tasks:[],requests:[{...review,state:"resolved"}]},intent).order).toEqual([]);
});
test("재요청은 앞에서 처리하고 완료한 항목은 되살리지 않는다",()=>{
  const receive={...request,state:"requested" as const,canAnswer:true,response:"",answeredAt:null};
  const plan=executionPlan({...input,requests:[receive],priority:[{
    source:"stage",direction:"received",id:"s",remindedAt:today,canRemind:false,unread:true,
    title:"협조 재요청",stepTitle:"준비",target:"확인증",person:"요청자"
  }]},intent);
  expect(plan.order[0]).toMatchObject({id:"stage:s",reminder:true});
});
