import {describe,it,expect} from "vitest";
import {suggestVisit, AttendancePlan} from "../src/attendance-plan";
import {SupportPlan} from "../src/support-plan";
describe("attendance proposal",()=>{
 it("blocks rapid repeat scans and requires review without an arrival at day end",()=>{
 expect(suggestVisit(true,9,10,true)).toBe("blocked");
 expect(suggestVisit(true,10,10,true)).toBe("departure");
 expect(suggestVisit(true,10,20,true)).toBe("blocked");
 expect(suggestVisit(false,0,10,true)).toBe("review");
 expect(suggestVisit(false,0,10,false)).toBe("arrival");
 });
 it("keeps ten confirmed rows and four reserve rows in an unconnected form",()=>{
 const html=new AttendancePlan(()=>null).view();
 expect((html.match(/강 출석상태/g)||[]).length).toBe(140);
 expect(html).toContain("예비 4");
 expect(html).toContain("예비 명단");
 });
 it("does not imply saved support histories when disconnected",()=>{
 const html=new SupportPlan(()=>null).view();
 expect(html).toContain("서버 저장 전");
 expect(html).toContain("개인 이력 저장 · 서버 연결 준비");
 });
});
