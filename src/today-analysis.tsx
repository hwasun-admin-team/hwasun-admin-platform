import { useEffect, useMemo, useState } from "react";
import type { CalendarTimelineSource } from "./shared-duty-calendar-timeline";
import type { WorkflowMapSnapshot } from "./staff-workflow-map";
import type { AnalysisIntent } from "./today-analysis-intent";
import { executionPlan, type AnalysisSources, type PlanItem } from "./today-execution-plan";
import { TodayEvidence } from "./today-evidence";
import { LocalChoice } from "./today-local-choice";

export type AnalysisContext = Pick<AnalysisSources,"requests"|"late"|"priority"> & {
  load:() => Promise<WorkflowMapSnapshot>; read:CalendarTimelineSource["read"]; incomplete:boolean;
};
type Props=AnalysisSources & AnalysisContext & {
  intent:AnalysisIntent; active:()=>boolean; ask:(question:string)=>void;
};
export const planQuestions=["지금 뭘 먼저 해야 해?","왜 확인 대기 중이야?","단계별로 빠진 증빙은?"];

export function TodayAnalysis(props:Props) {
  const {active,actorId,load,today,intent,ask,incomplete}=props;
  const [snapshot,setSnapshot]=useState<WorkflowMapSnapshot|null>();
  const [tries,retry]=useState(0);
  const [limit,show]=useState(4);
  useEffect(()=>{
    let live=true;
    if(!active())return;
    load().then(data=>{if(live&&active())setSnapshot(data);},()=>{if(live&&active())setSnapshot(null);});
    return ()=>{live=false;};
  },[load,tries,active]);
  const plan=useMemo(()=>executionPlan(props,intent,snapshot??undefined),
    [today,actorId,props.tasks,props.rows,props.plans,props.requests,props.priority,props.late,intent,snapshot]);
  if(!active())return null;
  const focus=intent.focus;
  const order=focus==="blockers"?plan.order.filter(item=>item.needs.length||item.review)
    :focus==="evidence"?plan.order.filter(item=>item.caseId):plan.order;
  const waiting=focus==="evidence"?plan.waiting.filter(item=>item.caseId):plan.waiting;
  const topics=intent.terms.join(" · ");
  const reviewing=order.filter(x=>x.review).length;
  const choices=order.filter(x=>!x.needs.length).slice(0,6).map(item=>({
    id:item.id,title:item.title,late:!!item.due&&item.due<today,dueToday:item.due===today,
    review:!!item.review,reminder:!!item.reminder,unlocks:item.unlocks,
  }));
  function card(item:PlanItem,index:number){
    const label=item.reminder?"재요청":item.due&&item.due<today?"기한 경과":item.review?"내 차례":item.due===today?"오늘 마감":
      item.unlocks?"연결 업무 먼저":item.important?"중요":null;
    return <article key={item.id} className="ta-plan-item" data-waiting={item.wait||undefined}>
      <div className="ta-plan-label">{!item.wait&&<b>{index+1}</b>} {item.role}
        {label&&<strong>{label}</strong>}{item.due&&<time dateTime={item.due}>{item.due.slice(5).replace("-","/")} 마감</time>}
      </div>
      <h4>{item.title}</h4>
      <p>{item.next}</p>
      {!!item.facts.length&&<ul>{item.facts.map((fact,i)=><li key={i}>{fact}</li>)}</ul>}
      {item.caseId&&<TodayEvidence caseId={item.caseId} actorId={actorId} read={props.read} active={active}/>}
      <a href={item.href} target="_blank" rel="noopener noreferrer" aria-label={item.title+" 원본 열기 (새 창)"}>원본 열기 ↗</a>
    </article>;
  }
  const review=!!waiting.length&&<section className="ta-plan-group">
    <h3>상대방 차례 · {waiting.length}건</h3>
    {waiting.slice(0,limit).map(card)}
  </section>;
  return <div className="ta-analysis">
    <h3>{focus==="blockers"?"진행이 멈춘 이유와 다음 차례":focus==="evidence"?"단계별 자료 점검":"추천 처리 순서"}</h3>
    {topics&&<small>관련 업무 · {topics}</small>}
    {snapshot===undefined?<p role="status">업무 연결과 진행 단계를 확인하고 있어요.</p>:<>
      {(!snapshot||incomplete)&&<p role="status" className="ta-plan-notice">
        일부 정보를 불러오지 못해 확인된 기록만 표시합니다. 자료가 없는지는 원본에서 확인하세요.
        {!snapshot&&<button type="button" onClick={()=>{setSnapshot(undefined);retry(n=>n+1);}}>연결 다시 조회</button>}
      </p>}
      {(order.length+waiting.length)>0?<p className="ta-plan-total">내가 확인하거나 처리할 일 {order.length}건{reviewing>0&&" · 답변 검토 "+reviewing+"건"}<br/>
        {focus==="blockers"?"대기 중인 요청은 상대방의 확인이나 답변이 오면 상태가 바뀝니다.":
          focus==="evidence"?"파일명과 자료 안내를 대조하세요. 첨부 수만으로 누락이나 적합성을 판단할 수 없습니다.":
          "미완료 연결을 먼저 살피고 재요청, 기한 경과, 답변 검토, 오늘 마감 순으로 정리했습니다."}</p>:
        <p>{!snapshot||incomplete?"조회가 끝나지 않아 해당 업무가 있는지 판단할 수 없습니다.":
          focus==="blockers"?"조회한 업무 중 답변이나 확인을 기다리거나 선행 업무가 남은 건이 없습니다.":
          focus==="evidence"?"조회한 업무 중 단계별로 자료를 대조할 수 있는 건이 없습니다.":
          topics?"조건에 맞는 업무가 없습니다. 업무명이나 자료명의 일부로 다시 물어보세요.":"현재 조회 범위에서 처리 중인 업무가 없습니다."}</p>}
      {focus==="blockers"&&review}
      {order.length>0&&<section className="ta-plan-group">
        <h3>내 차례 · {order.length}건</h3>
        {order.slice(0,limit).map(card)}
      </section>}
      {focus!=="blockers"&&review}
      {Math.max(order.length,waiting.length)>limit&&<button type="button" onClick={()=>show(n=>n+5)}>다음 업무 펼치기</button>}
      {focus==="priority"&&choices.length>=2&&<LocalChoice key={JSON.stringify(choices)} choices={choices}/>}
      <small className="ta-plan-scope">오늘 일정 · 최근 기한 경과 · 7일 안에 마감할 업무 · 주고받은 협조에서 분석합니다. 실제 저장과 완료는 원본에서 직접 진행하세요.</small>
    </>}
    <div className="ta-choices">{planQuestions.map(q=><button key={q} type="button" onClick={()=>ask(q)}>{q}</button>)}</div>
  </div>;
}
