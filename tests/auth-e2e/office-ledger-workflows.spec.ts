import {test,expect,type Page,type TestInfo} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {unzipSync} from "fflate";
import {setupLedger} from "./office-ledger-fixture";

const app=(page:Page)=>page.locator(".ol-app");
const dialog=(page:Page)=>page.getByRole("dialog");
const button=(page:Page,name:string)=>app(page).getByRole("button",{name,exact:true});
const click=(page:Page,name:string)=>button(page,name).click();
const field=(page:Page,label:string)=>dialog(page).getByLabel(label,{exact:true});
const setStatus=(page:Page,status:string)=>field(page,"처리 상태").selectOption(status);
async function fill(page:Page,details:Record<string,string>){
  for(const [key,value] of Object.entries(details)) await field(page,key).fill(value);
}
async function save(page:Page) {
  await click(page,"저장");
  await expect(dialog(page)).toHaveCount(0);
}
async function capture(page:Page,info:TestInfo,label:string) {
  await page.evaluate(()=>document.fonts.ready);
  const tab=page.locator("#main > .admin-tabs [aria-current=page]");
  await expect.poll(()=>tab.evaluate(el=>{
    const a=el.getBoundingClientRect(), b=el.parentElement!.getBoundingClientRect();
    return a.left>=b.left-1&&a.right<=b.right+1;
  })).toBe(true);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  if(await dialog(page).count())expect(await dialog(page).evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({path:info.outputPath(label+".png"),animations:"disabled"});
}
async function download(page:Page,needle:string) {
  const [file]=await Promise.all([page.waitForEvent("download"),click(page,"엑셀 받기")]);
  expect(file.suggestedFilename()).toContain(".xlsx");
  const contents=unzipSync(await readFile(await file.path()));
  expect(new TextDecoder().decode(contents["xl/worksheets/sheet1.xml"])).toContain(needle);
}
test("목록 인쇄는 검색한 모든 쪽, 상세 인쇄는 현재 기록만 포함한다",async({page})=>{
  const state=await setupLedger(page,"official");
  for(let i=1;i<=23;i++) state.seed({title:(i===23?"제외":"인쇄검증")+i,owner:"부서",date:"2025-10-02",
    number:"합성-번호-"+i,direction:"수신",agency:"합성 기관",status:"접수",note:"내부 메모 제외"});
  await click(page,"새로고침");
  await app(page).getByRole("searchbox").fill("인쇄검증");
  await expect(app(page).locator(".ol-table tbody tr")).toHaveCount(20);
  async function preview(selector:string) {
    await page.emulateMedia({media:"print"});
    await page.locator(selector).getByText("인쇄",{exact:true}).evaluate(el=>{
      document.body.removeAttribute("data-printed");
      window.print=()=>document.body.setAttribute("data-printed",document.body.innerText);
      (el as HTMLButtonElement).click();
    });
    await expect(page.locator("body")).toHaveAttribute("data-printed",/인쇄검증/);
    await page.emulateMedia({media:"screen"});
    return await page.locator("body").getAttribute("data-printed")??"";
  }
  const printed=await preview(".ol-out");
  expect(printed.match(/인쇄검증\d+/g)).toHaveLength(22);
  expect(printed).not.toContain("제외23");
  await app(page).locator(".ol-subject button").first().click();
  const ref=await dialog(page).locator(".ol-detail-head strong").innerText();
  await click(page,"변경 이력");await expect(dialog(page).locator(".ol-history details")).toHaveCount(1);
  const detail=await preview(".ol-dialog footer");
  expect(detail).not.toMatch(/변경 이력|추가 열람 담당자|수발신 대장|내부 메모 제외/);
  expect(new Set(detail.match(/인쇄검증\d+/g)).size).toBe(1);
  expect(detail).toContain(ref);
  await click(page,"닫기");
  await app(page).getByRole("searchbox").fill(ref);
  await expect(app(page).locator(".ol-table tbody tr")).toHaveCount(1);
  await download(page,ref);
});
for(const width of [1149,320]) {
  test.describe(width+"px",()=>{
    test.use({viewport:{width,height:width===320?740:909},hasTouch:width===320});
    test("공문 수신·배부와 회신 근거, 중복 방지, 변경 이력",async({page},info)=>{
      const state=await setupLedger(page,"official");
      const title="평생교육 운영 결과와 교육과정별 지원 신청 안내";
      const doc={"수발일":"2025-03-02","문서번호":"교육-123","상대 기관":"지역 교육지원센터","담당자":"행정팀","제목":title,"회신 기한":"2025-03-14"};
      await click(page,"공문 등록");await dialog(page).getByRole("button",{name:/추가 정보/}).click();await fill(page,doc);
      await field(page,"공개 범위").selectOption("individual");
      await field(page,"추가 열람 담당자").selectOption({label:"합성 담당자"});
      await save(page);await expect(button(page,title)).toBeVisible();
      expect(state.records[0].assigneeId).toBeTruthy();
      await page.reload();await expect(button(page,title)).toBeVisible();
      await click(page,"회신 기한");
      await expect(app(page).locator(".ol-table tbody")).toContainText("기한 경과");
      await capture(page,info,"official-"+width);
      await click(page,"공문 등록");await dialog(page).getByRole("button",{name:/추가 정보/}).click();await fill(page,doc);await click(page,"저장");
      await expect(dialog(page)).toContainText("이 문서번호가 있습니다.");
      page.once("dialog",d=>d.accept());await click(page,"취소");
      expect(state.records).toHaveLength(1);
      await click(page,title);await click(page,"수정");await setStatus(page,"회신 완료");
      await click(page,"저장");
      await expect(field(page,"근거 자료")).toHaveAttribute("aria-invalid","true");
      await fill(page,{"회신 문서번호":"회신-88","전달일":"2025-03-12","전달 시각":"10:45","근거 자료":"전송 결과 001","변경 사유":"회신 전달 확인"});
      await save(page);await expect(app(page).locator("tbody")).toContainText("회신 완료");
      await click(page,title);await click(page,"변경 이력");
      await expect(dialog(page).locator(".ol-history details")).toHaveCount(2);
      await expect(dialog(page)).toContainText("회신 전달 확인");
      await click(page,"닫기");await download(page,"회신-88");
      await click(page,"회신 기한");await expect(button(page,title)).toHaveCount(0);
      expect(state.records).toHaveLength(1);
    });
    test("시설 이상·수리·보완 후 재점검 완료까지 추적",async({page},info)=>{
      const state=await setupLedger(page,"safety");
      await expect(page.locator(".foundation-context")).toHaveCount(0);
      await app(page).locator("summary").click();
      await expect(button(page,"운영 지원 자료 준비")).toBeVisible();
      await app(page).locator("summary").click();
      const title="출입구 안내 표지와 안내판 고정 상태 점검";
      await click(page,"점검 등록");await setStatus(page,"조치 필요");
      await fill(page,{"시설 번호·명":"본관 A","장소·구역":"1층 로비","점검 항목":title,"점검일":"2025-05-01","담당자":"시설팀","조치 기한":"2025-05-04"});
      await save(page);await click(page,"수리 요청");await click(page,title);await click(page,"수정");
      await setStatus(page,"재점검 대기");await fill(page,{"조치일":"2025-05-02","조치 내용":"표지 교체","변경 사유":"조치 결과 확인"});
      await save(page);await expect(app(page).locator("tbody")).toContainText("재점검 대기");
      await click(page,title);await click(page,"수정");await setStatus(page,"재점검 보완");
      await fill(page,{"재점검일":"2025-05-03","재점검자":"안전 담당","근거 자료":"사진 기록 A","변경 사유":"고정 상태 재확인 필요"});
      await save(page);await page.reload();await click(page,"수리 요청");await expect(button(page,title)).toBeVisible();
      await capture(page,info,"safety-"+width);
      await click(page,title);await click(page,"수정");await setStatus(page,"재점검 완료");
      await fill(page,{"재점검일":"2025-05-06","근거 자료":"사진 기록 B","변경 사유":"현장 재확인 완료"});
      await save(page);await expect(app(page).locator("tbody")).toContainText("재점검 완료");
      await download(page,"사진 기록 B");await click(page,"수리 요청");await expect(button(page,title)).toHaveCount(0);
      expect(state.records[0].revision).toBe(4);
    });
    test("봉사 배치와 휴게·확인 시간, 겹침 차단 및 실적 분리",async({page},info)=>{
      const state=await setupLedger(page,"volunteer");
      const title="자료실 도서 정리 및 독서 프로그램 준비 지원";
      const initial={"봉사자 관리번호":"V-102","활동일":"2025-06-03","장소":"자료실","활동 내용":title,"담당자":"현장 확인팀"};
      await click(page,"봉사 등록");await fill(page,{...initial,"예정 시작":"09:00","예정 종료":"13:00"});
      await save(page);await expect(app(page).locator(".ol-bar")).toContainText("확인 0분");
      await click(page,title);await click(page,"수정");await setStatus(page,"활동 확인");
      await expect(field(page,"실제 시작")).toHaveValue("");
      await fill(page,{"실제 시작":"09:00","실제 종료":"11:00","제외 시간(분)":"15","확인일":"2025-06-03","근거 자료":"활동일지 V1","변경 사유":"현장 확인"});
      await capture(page,info,"volunteer-editor-"+width);await save(page);
      await expect(app(page).locator(".ol-bar")).toContainText("확인 105분");
      await click(page,"봉사 등록");await setStatus(page,"활동 확인");
      await fill(page,{...initial,"활동 내용":"행사 안내","봉사자 관리번호":"v102","실제 시작":"10:45","실제 종료":"12:00","제외 시간(분)":"0","확인일":"2025-06-03","근거 자료":"활동일지 V2"});
      await click(page,"저장");await expect(dialog(page)).toContainText("겹칩니다.");
      await field(page,"실제 시작").fill("11:00");await save(page);await page.reload();
      await expect(app(page).locator(".ol-bar")).toContainText("확인 165분");
      await click(page,"봉사자");await expect(app(page).locator(".ol-people button")).toHaveCount(1);
      await click(page,"실적·증명");await expect(app(page).locator("tbody tr")).toHaveCount(2);
      await capture(page,info,"volunteer-"+width);await download(page,"활동일지 V2");
      await app(page).getByRole("searchbox").fill("행사 안내");
      await expect(app(page).locator(".ol-bar")).toContainText("확인 60분");
      expect(state.records).toHaveLength(2);
    });
  });
}

for (const [kind,form,name,count] of [["official","공문 수발 대장","공문수발",1],["safety","시설 안전 점검표","시설·안전",1],["volunteer","자원봉사 활동일지","자원봉사",2]] as const) {
  test(name+" 대장과 해당 서식 간 왕복",async({page})=>{
    await setupLedger(page,kind);
    const link=app(page).getByRole("link",{name:/관련 서식/});
    await expect(link).toHaveAttribute("target","_blank");
    const href=await link.getAttribute("href");
    await page.goto("/"+href);
    await expect(page.locator(".wf-card")).toHaveCount(count);
    const card=page.locator(".wf-card").filter({hasText:form});
    const target=await card.getByRole("link",{name:name+" 대장 열기 ↗"}).getAttribute("href");
    await page.goto("/"+target);
    await expect(app(page).getByRole("heading",{name,exact:true})).toBeVisible();
    await expect(button(page,"새로고침")).toBeVisible();
  });
}
