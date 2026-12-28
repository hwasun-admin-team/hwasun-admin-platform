import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds } from "../account-access-route-fixture";
import { setupForms } from "./work-forms-fixture";
import { workTemplates } from "../../src/work-forms-catalog";

async function setup(page:Page, role:"operator"|"staff"="operator"){
  await page.setViewportSize({width:1149,height:909});
  const state=await setupForms(page,role);
  await expect(page.locator(".wf-grid")).toBeVisible();
  for(const [i,title] of ["방문자 출입 기록부","교직원 연수 참석 확인서","하반기 교육 프로그램 운영 실적 및 지역사회 연계 활동 결과보고서"].entries()){
    const versions=[2,1].map(version=>{
      const id=randomUUID(),name=title+" "+version+"판.pdf";
      const data=Buffer.from("%PDF-1.7\nSYNTHETIC "+version+"\n%%EOF\n");
      const file={id,name,title,folderId:state.staging.id,path:accessFixtureIds.project+"/"+id,
        size:data.length,mime:"application/pdf",sha256:createHash("sha256").update(data).digest("hex"),
        uploadedAt:"2026-12-"+(version===1?"10":"2"+(i+1))+"T15:12:00.000Z",revision:1};
      state.catalogFiles.push(file);
      state.storage.set(file.path,data);
      return {version,file};
    });
    state.catalog.push({id:randomUUID(),title,group:i===0?"기관운영":"교육운영",rank:1,revision:2,description:"교육 활동에 쓰는 공통 서식입니다.",versions});
  }
  state.catalog.push({id:"trip",title:"출장결과보고서",group:"인사·복무",description:"파일 없이 설명만 변경",rank:32000,revision:1,versions:[]});
  await page.reload();
  await expect(page.locator(".wf-grid")).toBeVisible();
  return state;
}
const tab=(page:Page)=>page.getByRole("button",{name:"요약",exact:true});
const fit=async(page:Page)=>expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
test("최근 등록 일시·미등록 구분, 행에서 미리보기, 수정과 원본 복사",async({page},info)=>{
  await setup(page);
  await tab(page).click();
  const list=page.locator(".wf-overview-line");
  await expect(list).toHaveCount(workTemplates.length+3);
  await expect(list.first()).toContainText("2026-12-24 00:12");
  await expect(page.locator(".wf-latest")).toContainText("2026-12-24 00:12");
  await expect(page.locator(".wf-registration")).toContainText("등록됨 3");
  await expect(list.filter({hasText:"출장결과보고서"})).toContainText("미등록");
  await page.evaluate(()=>document.fonts.ready);
  await fit(page);
  await page.screenshot({path:info.outputPath("forms-summary.png"),animations:"disabled"});
  await list.first().getByRole("button",{name:/더보기/}).click();
  const actions=page.locator(".wf-overview-detail");
  await expect(actions).toContainText("2판.pdf");
  await expect(actions.getByRole("button",{name:"수정"})).toBeVisible();
  await page.screenshot({path:info.outputPath("forms-actions.png"),animations:"disabled"});
  await actions.getByRole("button",{name:"내 폴더에 복사"}).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(actions.getByRole("button",{name:"내 폴더에 복사"})).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(actions).toHaveCount(0);
  await expect(list.first().getByRole("button",{name:/더보기/})).toBeFocused();
  await page.getByRole("button",{name:/미등록\s*\d+/}).click();
  await expect(list).toHaveCount(workTemplates.length);
  const row=list.filter({hasText:"연차 사용 신청서"});
  await row.getByRole("button",{name:/미리보기/}).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await row.getByRole("button",{name:/더보기/}).click();
  await actions.getByRole("button",{name:"파일 등록"}).click();
  await expect(page.getByRole("dialog").getByLabel("서식 파일",{exact:true})).toBeVisible();
});
test("카드는 화면당 네 줄로 다음·이전 이동하며 필터와 혼합 초성 검색은 전체 서식에 적용한다",async({page},info)=>{
  await setup(page);
  const cards=page.locator(".wf-grid .wf-card");
  const top=page.locator(".wf-pager").first();
  await expect(cards).toHaveCount(8);
  await page.screenshot({path:info.outputPath("forms-cards.png"),animations:"disabled"});
  const title=await cards.first().locator("h3").innerText();
  await top.getByRole("button",{name:/다음/}).click();
  await expect(cards.first().locator("h3")).not.toHaveText(title);
  await top.getByRole("button",{name:/이전/}).click();
  await expect(cards.first().locator("h3")).toHaveText(title);
  await top.getByRole("button",{name:/다음/}).click();
  const input=page.getByRole("searchbox",{name:"서식 검색"});
  await input.fill("연ㅊ사ㅇ신청서");
  await expect(cards).toHaveCount(1);
  await tab(page).click();
  await expect(page.locator(".wf-overview-line")).toHaveCount(1);
  await expect(input).toHaveValue("연ㅊ사ㅇ신청서");
  await input.fill("존재하지 않는 서식 324");
  await expect(page.locator(".wf-empty")).toBeVisible();
  await page.getByRole("button",{name:"검색어 지우기",exact:true}).click();
  await page.getByRole("button",{name:/기본 서식\s*\d+/}).click();
  await page.setViewportSize({width:320,height:836});
  await expect(cards).toHaveCount(4);
  await fit(page);
  await page.setViewportSize({width:1580,height:990});
  await expect.poll(()=>cards.evaluateAll(nodes=>new Set(nodes.map(n=>n.getBoundingClientRect().top)).size)).toBe(4);
});
test("직원 요약은 한 줄씩 최신판을 받고 좁은 화면에서도 관리자 동작은 숨긴다",async({page},info)=>{
  await setup(page,"staff");
  await tab(page).click();
  const list=page.locator(".wf-overview-line");
  await list.first().getByRole("button",{name:/더보기/}).click();
  const actions=page.locator(".wf-overview-detail");
  await expect(actions.getByRole("button",{name:"수정"})).toHaveCount(0);
  const [download]=await Promise.all([page.waitForEvent("download"),actions.getByRole("button",{name:"다운로드 받기"}).click()]);
  expect(download.suggestedFilename()).toContain("2판.pdf");
  for(const width of [900,768,390,320]){
    await page.setViewportSize({width,height:870});
    await fit(page);
  }
  await page.screenshot({path:info.outputPath("forms-summary-320.png"),animations:"disabled"});
  await page.getByRole("button",{name:/미등록\s*\d+/}).click();
  await list.first().getByRole("button",{name:/더보기/}).click();
  await expect(actions.getByRole("button",{name:"파일 등록"})).toHaveCount(0);
});
