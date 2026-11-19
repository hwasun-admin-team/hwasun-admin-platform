import {describe,it,expect} from 'vitest';
import {plannedProgramSessions,withProgramSessionPlan,programNotesWithoutPlan} from '../src/program-session-plan';
describe('program semester session plan',()=>{
it('round trips the plan in the existing record without overwriting the memo',()=>{const notes=withProgramSessionPlan('기존 편성 메모',14);expect(plannedProgramSessions({notes})).toBe(14);expect(programNotesWithoutPlan(notes)).toBe('기존 편성 메모');expect(plannedProgramSessions({notes:withProgramSessionPlan(notes,20)})).toBe(20);expect(withProgramSessionPlan(notes,null)).toBe('기존 편성 메모');});
it('does not infer counts from unrelated text or ambiguous plans',()=>{for(const notes of ['총 14강 예정','학기 계획 강의 수: 14강\n학기 계획 강의 수: 20강','학기 계획 강의 수: 501강'])expect(plannedProgramSessions({notes})).toBe(null);});
it('rejects invalid input',()=>{for(const n of [0,501,1.5,NaN])expect(()=>withProgramSessionPlan('',n)).toThrow();});
});