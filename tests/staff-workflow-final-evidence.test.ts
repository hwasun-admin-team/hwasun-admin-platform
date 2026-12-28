import { describe, expect, it } from "vitest";
import type { MaterialGap } from "../src/pending-materials";
import { unzipSync } from "fflate";
import { collectFinalEvidence } from "../src/staff-workflow-final-evidence";
import { buildNextWorkDraft } from "../src/staff-workflow-next-work";
import { makeEvidenceArchive } from "../src/staff-workflow-evidence-zip";
import { projectCalendarTimeline } from "../src/shared-duty-calendar-timeline";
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

  it("counts a calendar link with no attached original only for its actual case and step", () => {
    const zero = {...link, files:[]};
    const evidence = collectFinalEvidence(details, [], [zero, {...zero, id:"other", caseId:"another"}]);
    expect(evidence.stages.map(stage => [stage.linkCount, stage.rows.length])).toEqual([[1,0],[0,0]]);
    expect(evidence.originals).toEqual([]);
  });

  it("keeps each dated requirement independent in the calendar, final evidence and next-work draft", () => {
    const dot = {...stage.subtasks![0], evidenceHint:"[자료 등록 필요][날짜별] 서명부"};
    const task = {...details,case:{...details.case,steps:[{...stage,subtasks:[dot]}]}};
    const pending: MaterialGap = {caseId:"case",caseTitle:"최종업무",stepKey:"gather",stepTitle:"자료 취합",dotKey:"record",dotTitle:"기록 확인",
      dueOn:"2026-12-02",done:true,occurrenceOn:"2026-12-02",planId:"second",perDay:true,
      canUpload:false,assigneeName:"협조자",ownerName:"요청자",role:"monitor",hint:"서명부"};
    const rows = [pending,{...pending,caseId:"other",occurrenceOn:"2026-12-01"},{...pending,stepKey:"other",occurrenceOn:"2026-12-01"}];
    const preview = (date: string) => projectCalendarTimeline(task.case,[file],[],rows,date).stages[0].dots[0];
    expect(preview("2026-12-01").materialPending).toBe(false);
    expect(preview("2026-12-02")).toMatchObject({materialPending:true,evidenceHint:"서명부",
      materialCaption:"2026-12-02 · 협조자 등록 대기"});
    expect(collectFinalEvidence(task,[file],[],rows).gapCount).toBe(1);
    expect(buildNextWorkDraft(task.case,[file],false,[],rows).materialReview).toEqual([{stepKey:"gather",dotKey:"record"}]);
    expect(buildNextWorkDraft(task.case,[file],false,[],[]).materialReview).toEqual([]);
    expect(collectFinalEvidence(task,[file],[],[]).gapCount).toBe(0);
  });

  it("keeps a single owner upload due across dates until the owner's file arrives", () => {
    const dot = {...stage.subtasks![0], evidenceHint:"[자료 등록 필요][요청자] 최종 확인서"};
    const task = {...details.case,steps:[{...stage,subtasks:[dot]}]};
    const own: MaterialGap = {caseId:"case",caseTitle:"최종업무",stepKey:"gather",stepTitle:"자료 취합",dotKey:"record",dotTitle:"기록 확인",
      dueOn:null,done:false,occurrenceOn:null,planId:null,perDay:false,
      canUpload:true,assigneeName:"요청자",ownerName:"요청자",role:"owner",hint:"최종 확인서"};
    for (const date of ["2026-12-01","2026-12-02"]) {
      const needed = projectCalendarTimeline(task,[file],[],[own],date).stages[0].dots[0];
      expect(needed).toMatchObject({materialPending:true,evidenceHint:"최종 확인서",materialCaption:"한 번 · 내가 등록"});
      const uploaded = projectCalendarTimeline(task,[file,{...file,id:"owner"}],[],[],date).stages[0].dots[0];
      expect(uploaded.materialPending).toBe(false);
    }
  });

  it("keeps the new material reminder until a matching upload in this case and stage", () => {
    const required = {...stage.subtasks![0], evidenceHint:"[자료 등록 필요] 새 서명부"};
    const task = {...details,case:{...details.case,steps:[{...stage,subtasks:[required]}]}};
    const prior = {...file,id:"ref", originalFileId:linkedFile.id,originalCaseId:linkedFile.caseId};
    const existing = [prior,linkedFile,{...file,stepKey:"other"}];
    const preview = (files: StaffWorkflowFile[] | null) => projectCalendarTimeline(task.case,files,[]).stages[0].dots[0];
    expect(preview(null).materialPending).toBeFalsy();
    expect(preview(existing)).toMatchObject({materialPending:true,evidenceHint:"새 서명부"});
    expect(collectFinalEvidence(task,existing,[]).stages[0].gaps).toEqual([{dotKey:"record",title:"기록 확인",hint:"새 서명부"}]);
    expect(buildNextWorkDraft(task.case,existing,false).materialReview).toEqual([{stepKey:"gather",dotKey:"record"}]);
    const uploaded = [...existing,file];
    expect(preview(uploaded)).toMatchObject({materialPending:false,evidenceHint:"새 서명부"});
    expect(collectFinalEvidence(task,uploaded,[]).gapCount).toBe(0);
    expect(buildNextWorkDraft(task.case,uploaded,false).materialReview).toEqual([]);
  });

  it("shows each DOT's reused file in the ribbon, satisfies each DOT, and archives its original only once", async () => {
    const first: StaffWorkflowFile = { ...file, id: "reference-a", originalFileId: linkedFile.id, originalCaseId: linkedFile.caseId,
      originalCaseTitle: "지난 업무", name: linkedFile.name, size: 1 };
    const second = { ...first, id: "reference-b", dotKey: "check" };
    const links = [link, { ...link, id: "next-date", occurrenceOn: "2026-12-02" }];
    const evidence = collectFinalEvidence(details, [first, second], links);
    expect(evidence.stages[0].rows).toHaveLength(1);
    expect(evidence.stages[0].rows[0].origins).toEqual(["기록 확인", "검수", "기존 DOT"]);
    expect(evidence.gapCount).toBe(0);
    expect(evidence.originals).toEqual([first]);
    const preview = projectCalendarTimeline(details.case, [first, second], links);
    expect(preview.stages[0].dots.map(dot => dot.files.map(item => item.name))).toEqual(Array(4).fill([first.name]));
    const downloads: string[] = [];
    const archive = await makeEvidenceArchive(evidence.originals, async row => {
      downloads.push(row.id);
      return new Blob(["1"]);
    }, () => true, () => {}, async () => evidence.originals);
    expect(downloads).toEqual([first.id]);
    expect(Object.keys(unzipSync(new Uint8Array(await archive.arrayBuffer())))).toEqual(["증빙/01_" + first.name, "증빙목록.csv"]);
    expect(collectFinalEvidence(details, [], []).gapCount).toBe(2);
  });
});
