import { expect, it } from "vitest";
import { encodeMaterialHint, hasDotMaterial, materialByOwner, materialHint, materialPerDay, needsNewMaterial } from "../src/duty-material-reminder";
import { validWorkflowStepPlan } from "../src/staff-workflow-model";

it("round trips a reminder independently of the preparation text", () => {
  expect(materialHint(null)).toBe("");
  expect(needsNewMaterial()).toBe(false);
  const encoded = encodeMaterialHint("  1분기 정산서  ", true);
  expect(encoded).toBe("[자료 등록 필요] 1분기 정산서");
  expect(encodeMaterialHint(encoded, true)).toBe(encoded);
  expect(encodeMaterialHint(encoded, false)).toBe("1분기 정산서");
  expect(encodeMaterialHint("", true)).toBe("[자료 등록 필요]");
  expect(materialHint("[자료 등록 필요]")).toBe("");
  expect(needsNewMaterial("과거 자료 등록 필요 여부 확인")).toBe(false);
});

it("한 번·날짜별과 업무·협조 담당 선택을 따로 보존하며 일반 안내는 요건으로 바꾸지 않는다",()=>{
  for(const perDay of [false,true]) for(const byOwner of [false,true]){
    const marker="[자료 등록 필요]"+(perDay?"[날짜별]":"")+(byOwner?"[요청자]":"");
    expect(encodeMaterialHint("",true,perDay,byOwner)).toBe(marker);
    const hint="[날짜별][요청자] 제출 파일";
    const encoded=encodeMaterialHint(hint,true,perDay,byOwner);
    expect(encoded).toBe(marker+" "+hint);
    expect(materialHint(encoded)).toBe(hint);
    expect(materialPerDay(encoded)).toBe(perDay);
    expect(materialByOwner(encoded)).toBe(byOwner);
    expect(encodeMaterialHint(encoded,true)).toBe(encoded);
    expect(encodeMaterialHint(encoded,false)).toBe(hint);
    expect(encodeMaterialHint(encoded,true,false,false)).toBe("[자료 등록 필요] "+hint);
  }
  expect(materialByOwner("[요청자] 참고")).toBe(false);
  expect(materialPerDay("[날짜별] 참고")).toBe(false);
  expect(materialPerDay("[자료 등록 필요] [날짜별] 참고")).toBe(false);
  expect(materialByOwner("[자료 등록 필요] [요청자] 참고")).toBe(false);
});

it("includes the marker in the 200-character limit without truncating input", () => {
  const dot = {key:"d",title:"확인",important:false,done:false};
  const remaining = 200 - encodeMaterialHint("가", true).length + 1;
  const fits = encodeMaterialHint("가".repeat(remaining), true);
  expect(validWorkflowStepPlan({subtasks:[{...dot, evidenceHint:fits}]})).toBe(true);
  expect(validWorkflowStepPlan({subtasks:[{...dot, evidenceHint:fits + "나"}]})).toBe(false);
});

it("distinguishes direct DOT uploads from prior links, other dots and final evidence", () => {
  const plain = {key:"first",evidenceHint:"정산서"};
  const marked = {...plain, evidenceHint:encodeMaterialHint(plain.evidenceHint, true)};
  const direct = {kind:"material",dotKey:"first"};
  const linked = {...direct,originalFileId:"prior"};
  expect(hasDotMaterial(plain,[linked])).toBe(true);
  expect(hasDotMaterial(marked,[linked,{...direct,kind:"final"},{...direct,dotKey:"second"}])).toBe(false);
  expect(hasDotMaterial(marked,[linked,direct])).toBe(true);
  expect(hasDotMaterial(marked,[])).toBe(false);
});
