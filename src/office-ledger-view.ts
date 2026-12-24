import { dueDate, isDone, volunteerMinutes, type LedgerKind, type LedgerValues, type LedgerRecord } from "./office-ledger-model";

export const books = {
  official: {title:"공문수발", button:"공문 등록", icon:"📨", search:"제목, 문서번호, 기관, 담당자", date:"수발일",
    tabs:["수발신 대장","수신문서","발신문서","회신 기한"], labels:["전체","처리 중","기한 경과","처리 완료"],
    note:"회신 기한과 전달 결과를 관리합니다. 실제 발송은 승인된 경로에서 진행하세요."},
  safety: {title:"시설·안전",button:"점검 등록",icon:"🧰",search:"시설, 구역, 점검 항목, 담당자",date:"점검일",
    tabs:["시설 현황","정기 점검","수리 요청","안전 기록"], labels:["전체","미조치","기한 경과","재점검 대기"],
    note:"점검 항목별로 조치와 재점검 결과를 기록합니다. 민감한 사건 내용은 보호 기록에만 남겨 주세요."},
  volunteer: {title:"자원봉사",button:"봉사 등록",icon:"🤝",search:"관리번호, 활동 내용, 장소, 담당자",date:"활동일",
    tabs:["전체 활동","봉사자","배치 일정","활동 확인","실적·증명"], labels:["전체","배치 예정","확인 보류","확인 시간"],
    note:"승인된 관리번호로 배치와 실제 활동을 구분합니다. 이름과 연락처는 입력하지 마세요."}
};

export function duration(n:number) {
  return (n>=60 ? Math.floor(n/60)+"시간 " : "")+(n%60||!n?n%60+"분":"").trim();
}
export function stamp(iso:string) {
  const local=new Date(Date.parse(iso)+9*3600000);
  return local.toISOString().slice(0,16).replace("T"," ");
}
export const minutesOf=(rows:LedgerRecord[])=>rows.reduce((count,r)=>count+volunteerMinutes(r.values),0);
export const norm=(s:string)=>s.toLowerCase().normalize("NFC").replace(/[\s-]+/g,"");
export function matchesTab(kind:LedgerKind,tab:number,v:LedgerValues) {
  if (!tab) return true;
  if (kind==="official") return tab===1?v.direction==="수신":tab===2?v.direction==="발신":v.direction==="수신"&&!!v.due&&!isDone(kind,v);
  if (kind==="safety") return tab===1?["점검 예정","미점검","정상","해당 없음"].includes(v.status):
    tab===2?["조치 필요","수리 중","재점검 보완"].includes(v.status):["재점검 대기","재점검 완료","재점검 보완"].includes(v.status);
  if (tab===1) return true;
  return tab===2?v.status==="배치 예정":tab===3?["배치 예정","확인 보류"].includes(v.status):volunteerMinutes(v)>0;
}
export function matchesMetric(kind:LedgerKind,index:number,v:LedgerValues,today:string) {
  if(!index) return true;
  if(kind==="volunteer") return index===1?v.status==="배치 예정":index===2?v.status==="확인 보류":volunteerMinutes(v)>0;
  if(index===2) {const due=dueDate(kind,v); return !!due&&due<today;}
  if(kind==="safety") return index===1?["미점검","조치 필요","수리 중","재점검 보완"].includes(v.status):v.status==="재점검 대기";
  return index===1?!isDone(kind,v):isDone(kind,v)&&v.status!=="취소";
}
export function subline(kind:LedgerKind,v:LedgerValues) {
  if(kind==="official") return [v.direction,v.agency,v.number].filter(Boolean).join(" · ");
  return (kind==="safety"?v.facility:v.code)+" · "+v.place;
}
export function timing(kind:LedgerKind,v:LedgerValues,today:string) {
  const due=dueDate(kind,v);
  if(kind==="volunteer") {
    const minutes=volunteerMinutes(v);
    if(minutes) return [duration(minutes),v.start+" – "+v.end];
    if(v.status==="취소") return ["집계 제외",""];
    return [v.planStart?v.planStart+" – "+v.planEnd:"시간 미정",v.planStart?"예정 시간":"집계 제외"];
  }
  if(due) return [due,due<today?"기한 경과":due===today?"오늘까지":kind==="official"?"회신 기한":v.due?"조치 기한":"점검 예정"];
  if(kind==="official"&&v.sentDate) return [v.sentDate,v.status==="회신 완료"?"회신일":"전달일"];
  if(kind==="safety"&&v.next&&v.status!=="취소") return [v.next,"다음 점검"];
  if(kind==="safety"&&v.checked) return [v.checked,"재점검일"];
  return ["—",""];
}
export function tone(kind:LedgerKind,v:LedgerValues,today:string) {
  if(v.status==="취소") return "muted";
  if (isDone(kind,v)) return "done";
  const due=dueDate(kind,v);
  if(due&&due<today || ["반송","부분 발송","재점검 보완","미점검"].includes(v.status)) return "late";
  return ["확인 보류","조치 필요","재점검 대기"].includes(v.status)||due===today?"due":"open";
}
export function sortRows(rows:LedgerRecord[],kind:LedgerKind,sort:string) {
  return [...rows].sort(({values:a,updatedAt:x},{values:b,updatedAt:y})=>{
    const delta=sort==="recent"?b.date.localeCompare(a.date):sort==="due"?
      (dueDate(kind,a)||"9999-12-31").localeCompare(dueDate(kind,b)||"9999-12-31"):0;
    return delta||Date.parse(y)-Date.parse(x);
  });
}
export function newStatus(kind:LedgerKind,tab:number):LedgerValues {
  if(kind==="official"&&tab===2) return {direction:"발신",status:"발신 준비"};
  if(kind==="safety"&&tab===2) return {status:"조치 필요"};
  if(kind==="volunteer"&&(tab===3||tab===4)) return {status:"활동 확인"};
  return {};
}
