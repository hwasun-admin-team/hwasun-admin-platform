import { expect, test } from "vitest";
import { expenseDraftFor } from "../src/workflow-dot-expense-fields";
import { copyOwner, favoriteMetadata } from "../src/calendar-personal-copy";
import { dotSlot, projectFavorite } from "../src/calendar-favorite-plan";
import type { CopyOutline } from "../src/calendar-copy-outline";

function source():CopyOutline {
  return {sourceId:"source",revision:42,linked:0,plan:{
    mode:"new",category:"general",year:2026,basisVersion:"1",sourceCaseId:null,
    steps:["prepare","run"].map(key=>({key,title:key,requirement:"required",subtasks:[
      {key:"monthly",title:"월별 확인",done:false,important:true,evidenceHint:"내역서"},
    ]})),
  }};
}

test("비교한 단계와 점 업무만 바뀌고 같은 키의 다른 단계와 원본은 그대로 남는다",()=>{
  const before=source(), keys=[dotSlot("run"),dotSlot("run","monthly")];
  const draft = {[keys[0]]:{title:"검토"},[keys[1]]:{title:"이달 확인",required:true,hint:"집계표"}};
  const result=projectFavorite(before,draft);
  expect([...result.changed]).toEqual(keys);
  expect(result.outstanding).toBe(1);
  expect(result.error).toBe("");
  expect(result.outline?.plan.steps[0]).toEqual(before.plan.steps[0]);
  expect(result.outline?.plan.steps[1]).toMatchObject({title:"검토",subtasks:[
    {title:"이달 확인",evidenceHint:"[자료 등록 필요] 집계표",important:true,key:"monthly"},
  ]});
  expect(before).toEqual(source());
  expect(projectFavorite(before,{}).outline).toBe(before);
  expect(projectFavorite(before,{[keys[1]]:{title:" 월별 확인 ",hint:"내역서"}}).changed.size).toBe(0);
});
test("미리보기는 자료 등록 필요까지 포함한 길이를 검증하고 빈 이름은 허용하지 않는다",()=>{
  const key=dotSlot("prepare","monthly");
  for (const edit of [{title:"  "},{hint:"가".repeat(200),required:true}])
    expect(projectFavorite(source(),{[key]:edit}).error).toContain("1단계 점 업무 1");
  expect(projectFavorite(source(),{[key]:{hint:"가".repeat(200)}}).error).toBe("");
});
test("이번에 고른 자료는 복사 명령에 섞이지 않고 정확한 점 업무로만 전송된다",()=>{
  const file=new File(["test"],"신규.txt");
  const key=dotSlot("prepare","monthly");
  const result=projectFavorite(source(),{[key]:{file,required:true}});
  expect(result.outstanding).toBe(0);
  expect(result.uploads).toEqual([{file,stepKey:"prepare",dotKey:"monthly"}]);
  expect(JSON.stringify(result.outline)).not.toContain("신규.txt");
  const next=projectFavorite(result.outline,{[key]:{required:false,hint:""}});
  expect(next.outline?.plan.steps[0].subtasks?.[0].evidenceHint).toBeUndefined();
  expect(next.uploads).toHaveLength(0);
});

test("날짜별 등록 대상은 공통 파일로 해제되지 않으며 편집과 제외, 재선택 후에도 담당과 범위를 보존한다",()=>{
  const key=dotSlot("run","monthly");
  const file=new File(["test"],"공통 안내.txt");
  const preview=projectFavorite(source(),{[key]:{file,required:true,perDay:true,byOwner:true}});
  expect(preview).toMatchObject({outstanding:1,error:"",uploads:[{stepKey:"run",dotKey:"monthly",file}]});
  const marked=preview.outline!;
  const getHint=(source:CopyOutline)=>source.plan.steps[1].subtasks?.[0].evidenceHint;
  expect(getHint(marked)).toBe("[자료 등록 필요][날짜별][요청자] 내역서");
  expect(getHint(projectFavorite(marked,{[key]:{hint:"영수증"}}).outline!)).toBe("[자료 등록 필요][날짜별][요청자] 영수증");
  expect(getHint(projectFavorite(marked,{[key]:{byOwner:false}}).outline!)).toBe("[자료 등록 필요][날짜별] 내역서");
  expect(getHint(projectFavorite(marked,{[key]:{perDay:false}}).outline!)).toBe("[자료 등록 필요][요청자] 내역서");
  expect(getHint(projectFavorite(marked,{[key]:{required:false}}).outline!)).toBe("내역서");
  expect(projectFavorite(marked,{[key]:{excluded:true,file}})).toMatchObject({outstanding:0,uploads:[]});
  expect(projectFavorite(marked,{[key]:{excluded:false}}).outline).toBe(marked);
  expect(projectFavorite(marked,{[key]:{hint:"가".repeat(190)}}).error).toContain("2단계 점 업무 1");
});

test("5개 중 1·3·5번을 고르면 제외한 점의 수정, 자료와 미등록 표시도 사본에서 빠진다",()=>{
  const original=source();
  const first=original.plan.steps[0];
  first.subtasks=Array.from({length:4},(_,i)=>({
    key:"item"+(i+1),title:"검토 "+(i+1),done:false,important:false,
    evidenceHint:i===3?"[자료 등록 필요] 원본 내역":"확인서",
  }));
  const originalText=JSON.stringify(original);
  const file=new File(["test"],"초안.txt");
  const second=dotSlot(first.key,"item2");
  const third=dotSlot(first.key,"item3");
  const fourth=dotSlot(first.key,"item4");
  const draft = {
    [second]:{excluded:true,file,title:"",required:true},
    [third]:{title:"세 번째 검토",required:true,hint:"이번 달 자료"},
    [fourth]:{excluded:true},
  };
  const preview=projectFavorite(original,draft);
  expect(preview).toMatchObject({included:3,total:5,outstanding:1,error:"",uploads:[]});
  expect([...preview.excluded]).toEqual([second,fourth]);
  expect(preview.outline?.plan.steps[0].subtasks).toMatchObject([
    {key:"item1",title:"검토 1"},
    {key:"item3",title:"세 번째 검토",evidenceHint:"[자료 등록 필요] 이번 달 자료"},
  ]);
  expect(preview.outline?.plan.steps[1]).toEqual(original.plan.steps[1]);
  expect(JSON.stringify(original)).toBe(originalText);
  const restored=projectFavorite(original,{...draft,[second]:{...draft[second],excluded:false}});
  expect(restored.error).toContain("1단계 점 업무 2 이름");
  expect(restored.uploads).toEqual([{stepKey:first.key,dotKey:"item2",file}]);
});

test("점 업무를 모두 제외해도 필수 단계와 순서가 유지되고 같은 키의 다른 단계에는 영향을 주지 않는다",()=>{
  const original=source();
  const prepare=dotSlot("prepare","monthly");
  const run=dotSlot("run","monthly");
  const excluded={excluded:true};
  const one=projectFavorite(original,{[prepare]:excluded});
  expect(one.outline?.plan.steps[0].subtasks).toEqual([]);
  expect(one.outline?.plan.steps[1]).toEqual(original.plan.steps[1]);
  const none=projectFavorite(original,{[prepare]:excluded,[run]:excluded});
  expect(none).toMatchObject({included:0,total:2,outstanding:0,error:""});
  expect(none.outline?.plan.steps).toMatchObject([
    {key:"prepare",requirement:"required",subtasks:[]},
    {key:"run",requirement:"required",subtasks:[]},
  ]);
  expect(projectFavorite(original,{[prepare]:{excluded:false}}).outline).toBe(original);
});

test("빈 금액, 0원, 유효하지 않은 금액, 제외한 원본 참조를 구별한다",()=>{
  const input=source();
  const key=dotSlot("run","monthly");
  const place={stepKey:"run",dotKey:"monthly",fileId:"file",sourceCaseId:"case"};
  const materials=new Map([[key,[place]]]);
  const expense=expenseDraftFor({budgetSource:"지자체",paymentMethod:"계좌이체",amount:0});
  const project=()=>projectFavorite(input,{[key]:{expense,omitFiles:[JSON.stringify(place)]}},materials);
  expect(project().outline?.selectedMaterials).toEqual([]);
  expect(project().outline?.plan.steps[1].subtasks![0].expense?.amount).toBe(0);
  expense.fields.amount=null;
  expect(project().error).toBe("");
  expect(project().outline?.plan.steps[1].subtasks![0].expense?.amount).toBeUndefined();
  for (const invalid of [-1,Number.MAX_SAFE_INTEGER+1,2.5,NaN]) {
    expense.fields.amount=invalid;
    expect(project().error).toContain("금액");
  }
  expect(input).toEqual(source());
});

test("주관 팀은 허용된 범위에서만 이어지며 다른 담당자의 메모와 권한을 가져오지 않는다",()=>{
  const source={assigneeId:"peer",visibility:"team",calendar:{bandScope:"administration"},metadata:{leadTeam:"행정팀",memo:"타인 메모"}} as import("../src/shared-staff-duty-api").SharedDuty;
  expect(copyOwner(source,"교육팀")).toMatchObject({scope:"personal",fallback:true,allowed:["personal","education"]});
  expect(copyOwner(source,"행정팀")).toMatchObject({scope:"administration",fallback:false});
  expect(copyOwner(source,null,true)).toMatchObject({scope:"administration",fallback:false});
  expect(favoriteMetadata(source,"actor","administration")).toMatchObject({memo:"",leadTeam:"행정팀"});
});
