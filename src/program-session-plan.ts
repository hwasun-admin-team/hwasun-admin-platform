import type {OpsProgram} from './operations-types';
// Preserve the existing server record contract. The plan is an explicit readable
// line in its program memo, owned by the same immutable program and semester.
const marker=/^학기 계획 강의 수: ([1-9]\d{0,2})강$/gm;
export function plannedProgramSessions(program:Pick<OpsProgram,'notes'>):number|null{
 const rows=[...program.notes.matchAll(marker)];if(rows.length!==1)return null;
 const count=Number(rows[0][1]);return count<=500?count:null;
}
export function programNotesWithoutPlan(notes:string):string{return notes.replace(marker,'').replace(/\n{3,}/g,'\n\n').trim();}
export function withProgramSessionPlan(notes:string,count:number|null):string{
 if(count!==null&&(!Number.isInteger(count)||count<1||count>500))throw Error('학기 계획 강의 수는 1~500 사이 정수로 입력하세요.');
 return [programNotesWithoutPlan(notes),count===null?'':'학기 계획 강의 수: '+count+'강'].filter(Boolean).join('\n');
}
