import { useEffect, useState, type ComponentProps } from "react";
import { CalendarCopyHistory } from "./calendar-copy-history";
import type { SharedDuty } from "./shared-staff-duty-api";

type Props = Omit<ComponentProps<typeof CalendarCopyHistory>,"sourceId"|"sourceDuty"> & {
  caseId:string; tasks: ReadonlyMap<string,SharedDuty>;
};

// No origin names or transcripts in calendar state or local storage. The server
// checks access to both cases, then the disclosure checks the original again.
export function CalendarCopyOrigin({caseId,tasks,...props}:Props) {
  const {api,active} = props;
  const [attempt, retry] = useState(0);
  const [result, set] = useState<{api:typeof api; sourceId:string|null; failed?:boolean}>();
  useEffect(()=>{
    let live = true;
    void api.calendarOrigin(caseId).then(sourceId=>{
      if(live && active()) set({api,sourceId});
    },()=>{ if(live && active()) set({api,sourceId:null,failed:true}); });
    return ()=>{ live=false; };
  },[caseId,api,active,attempt]);
  if (!active() || result?.api !== api) return null;
  if (result.failed) return <button type="button" onClick={()=>{set(undefined);retry(n=>n+1);}}>과거 기록 연결 다시 확인</button>;
  return result.sourceId ? <CalendarCopyHistory key={result.sourceId} {...props}
    sourceId={result.sourceId} sourceDuty={tasks.get(result.sourceId)} /> : null;
}
