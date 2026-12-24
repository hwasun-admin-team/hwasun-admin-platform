import { isMaterialHandoff, materialHandoffMessage } from "./staff-workflow-help-presentation";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";

export function requestText(row:StageHelpRequest | WorkflowDotPlan) {
  return "state" in row && isMaterialHandoff(row) ?
    row.note.slice(materialHandoffMessage.length).trim() || row.material : row.note.trim();
}

export function TodayRequestNote({text}:{text:string}) {
  const note=text.trim();
  if (!note) return null;
  const body=<p className="today-request-note">{note}</p>;
  if (note.length<=36 && !/[\r\n]/.test(note)) return body;
  const firstLine=Array.from(note.split(/[\r\n]/,1)[0]);
  return <details>
    <summary><span className="today-note-preview">요청 내용 · {firstLine.slice(0,18).join("")}…</span></summary>
    {body}
  </details>;
}

// The current step is computed from the assignment, not from the notification's read flag.
export function nextAction(row:StageHelpRequest | WorkflowDotPlan, sent:boolean) {
  if ("state" in row) {
    const handoff=isMaterialHandoff(row);
    if(row.state==="resolved")return "확인이 끝났습니다. 대화에서 답변과 파일을 다시 볼 수 있습니다.";
    if(row.state==="answered"){
      if(sent)return row.canResolve ? row.recipientName+"님의 답변과 요청한 자료를 대조하세요. 충분하면 ‘확인 완료’를 누르고, 보완이 필요하면 대화로 알려 주세요."
        : "답변이 도착했습니다. 확인 권한이 있는 담당자가 요청을 종료합니다.";
      return row.senderName+"님이 확인할 차례입니다. 보완 요청이 오기 전에는 할 일이 없습니다.";
    }
    if(sent)return row.recipientName+"님의 답변을 기다립니다. 답변이 오면 요청 내용과 비교해 주세요.";
    if(!row.canAnswer)return "현재 답변 권한이 없습니다. 요청 상세에서 처리 상태를 확인하세요.";
    return handoff ? "자료를 첨부해 보내세요. 점 업무는 기존 담당자가 마칩니다." : "요청에 맞춰 답변이나 파일을 보내세요. 요청자가 확인하면 끝납니다.";
  }
  if(row.done)return "점 업무가 끝났습니다. 제출한 자료는 요청에서 다시 볼 수 있습니다.";
  const replied=row.response.trim() || row.files.length>0;
  if(sent)return replied ? "제출 내용을 확인하세요. 담당자가 ‘완료’를 눌러야 점 업무가 끝납니다."
    : "담당자가 처리 중입니다. 진행 상황과 제출 자료를 요청에서 확인하세요.";
  if(!row.canWork)return "처리 권한과 배정 상태를 요청에서 확인하세요.";
  return replied ? "제출한 내용이 있습니다. 맡은 일까지 마쳤다면 ‘완료’를 누르세요."
    : "필요한 자료는 ‘요청 열기’에서 제출하세요. 일을 마치고 ‘완료’를 누르면 요청자에게 알려집니다.";
}

export function RequestSteps({row}:{row:StageHelpRequest|WorkflowDotPlan}) {
  const stage="state" in row;
  const steps=stage?["요청",isMaterialHandoff(row)?"자료 제출":"답변","요청자 확인"]:["배정","업무 처리","담당자 완료"];
  const current=stage?row.state==="resolved"?3:row.state==="answered"?2:1:row.done?3:row.response.trim()||row.files.length?2:1;
  return <div className="tt-steps">
    <div className="tt-track" role="group" aria-label="진행 단계">
      {steps.map((step,i)=><span key={step} data-finished={i<current||undefined} aria-current={i===current?"step":undefined}>
        <i aria-hidden="true">{i<current?"✓":i+1}</i>{step}
      </span>)}
    </div>
  </div>;
}
