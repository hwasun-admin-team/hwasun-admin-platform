import { describe, expect, it } from "vitest";
import { collectFinalEvidence } from "../src/staff-workflow-final-evidence";
import type { StaffWorkflowFile } from "../src/staff-workflow-files-api";
import type { WorkflowFlowLink } from "../src/staff-workflow-flow";
import type { WorkflowDetails, WorkflowStep } from "../src/staff-workflow-model";

const stage: WorkflowStep = { key:"gather", title:"자료 취합", note:"", followUpOn:null, requirement:"required", status:"active",
  subtasks:[{key:"record",title:"기록 확인",done:true,important:false,evidenceHint:"서명부"},
    {key:"check",title:"검수",done:false,important:true,evidenceHint:"현장 사진"}] };
const completed = {action:"editTimeline", actorName:"교육팀", recordedAt:"2026-12-01T02:00:00Z", stepKey:stage.key,
  note:"", previousStatus:null, resultingStatus:null, completedDots:["record"]};
const details: WorkflowDetails = { case: {id:"case",dutyId:"case",title:"최종업무",assigneeId:"user",assigneeName:"교육팀",
  year:2026,mode:"new",category:"general",basisVersion:"general-v1",sourceCaseId:null,dueOn:null,
  status:"open",revision:2,outcome:"",steps:[stage,{...stage,key:"omit",status:"skipped"}]},history:[completed],
  canEdit:true,canManage:false,workCompletedAt:null };
const file: StaffWorkflowFile = { id:"one", caseId:"case", kind:"material", stepKey:"gather",dotKey:"record",name:"서명부.pdf",
  mime:"application/pdf",size:720,sha256:"1".repeat(64),uploaderName:"직원",uploadedAt:"2026-12-01T01:00:00Z" };
const linkedFile: StaffWorkflowFile = {...file,caseId:"source",id:"origin",name:"동의서.pdf"};
const link: WorkflowFlowLink = {id:"ref1",caseId:"case",sourceCaseId:"source",caseTitle:"최종업무",dutyId:"source",title:"기존 DOT",
  childIndex:null, occurrenceOn:"2026-12-01", stepKey:stage.key,stepTitle:stage.title,
  completedAt:null,linkedAt:"2026-12-01T03:00:00Z",hasWorkflow:true,canShareFiles:false,files:[linkedFile]};

describe("final work evidence overview", () => {
  it("retains provenance, lists pending DOT guidance, and reuses one original across multiple linked occurrences", () => {
    const evidence = collectFinalEvidence(details, [file,{...file,caseId:"outside"},{...file,id:"final",stepKey:null,dotKey:null,kind:"final"}],
      [link,{...link,id:"ref2",title:"두 번째 확인"},{...link,caseId:"outside",files:[{...linkedFile,id:"unrelated"}]}]);
    expect(evidence.originals.map(row=>row.id)).toEqual(["one","origin","final"]);
    expect(evidence.stages[0]).toMatchObject({ rows: [
      {file:{uploaderName:file.uploaderName,uploadedAt:file.uploadedAt},origins:["기록 확인"]},
      {file:{caseId:"source"},origins:["기존 DOT","두 번째 확인"]}],
      completed:[{actor:"교육팀",at:completed.recordedAt,key:"record"}],gaps:[{title:"검수",hint:"현장 사진"}]});
    expect(evidence.stages.map(s=>s.title)).toEqual(["자료 취합","자료 취합","회차 공통 자료"]);
    expect(evidence.gapCount).toBe(1);
  });

  it("does not declare a missing file when lists are unavailable or a stage is skipped", () => {
    expect(collectFinalEvidence(details,null,[]).gapCount).toBe(0);
    expect(collectFinalEvidence(details,[],[]).stages[1].gaps).toEqual([]);
  });
});
