import { describe, expect, it } from "vitest";
import { receivedHelpRows } from "../src/received-help";
import { assignmentChanges, assignmentSnapshot } from "../src/today-assignment-updates";
import type { StageHelpRequest } from "../src/staff-workflow-stage-help-api";

const today = "2026-12-18";
const before = "2026-12-17T14:59:59Z";
const midnight = "2026-12-17T15:00:00Z";
const row: StageHelpRequest = {
  id:"r", caseId:"c", caseTitle:"교육 자료", stepKey:"result", stepTitle:"결과", dotKey:"d",
  dotTitle:"교육 확인증", material:"교육 확인증", senderId:"a", senderName:"요청자", recipientId:"b",
  recipientName:"자료 담당", state:"requested", note:"확인증 요청", response:"", requestedAt:before, answeredAt:null,
  resolvedAt:null, resolverName:null, canAnswer:true, canResolve:false, canOpenCase:false, files:[],
};
const snapshot = (request:StageHelpRequest) => assignmentSnapshot(
  {tasks:[], sharedTasks:[], plans:[], actorId:"b", today}, receivedHelpRows([request],"b",today), []);

describe("받은 자료 요청의 개인 업무 표시",()=>{
  it("원본을 볼 수 없어도 받은 요청은 한 번만 표시한다",()=>{
    const rows = receivedHelpRows([row,row,{...row,id:"other",recipientId:"c"},
      {...row,id:"own",senderId:"b"},{...row,id:"future",requestedAt:"2026-12-18T15:00:00Z"}],"b",today);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({key:"stage:r",context:"결과 · 교육 확인증",date:"2026-12-17",waiting:false,done:false});
    expect(receivedHelpRows([row],"a",today)).toEqual([]);
  });
  it("답변 후 확인 대기와 한국 시간 자정에 확정된 결과를 구분한다",()=>{
    const answer = {...row,state:"answered" as const,answeredAt:before};
    expect(receivedHelpRows([answer],"b",today)[0]).toMatchObject({waiting:true,done:false,completedOn:null});
    expect(receivedHelpRows([{...answer,state:"resolved",resolvedAt:midnight}],"b",today)[0])
      .toMatchObject({waiting:false,done:true,completedOn:today});
  });
  it("신규와 실제 변경만 강조하고 읽음 처리나 과거 완료 기록은 제외한다",()=>{
    expect(assignmentChanges(new Map(),snapshot(row))[0]?.text).toBe("새 자료 요청");
    expect(assignmentChanges(snapshot(row),snapshot({...row,unread:false}))).toEqual([]);
    expect(assignmentChanges(snapshot(row),snapshot({...row,replyRevision:2}))[0]?.text).toBe("자료 요청 변경");
    expect(assignmentChanges(new Map(),snapshot({...row,state:"resolved",resolvedAt:before}))).toEqual([]);
  });
});
