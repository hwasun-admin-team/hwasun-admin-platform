import {expect,test,type Page} from "@playwright/test";
import {PDFDocument} from "pdf-lib";
import {setupLedger} from "./office-ledger-fixture";
import {readFile} from "node:fs/promises";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const open=async(page:Page)=>{
  await button(page,"공문 등록").click();
  await expect(page.getByLabel("공개 범위",{exact:true})).toHaveValue("private");
};
for (const width of [1149,320]) test("수신 제목만 접수, 팀 공개와 회신 기한, 다시 비공개 "+width,async({page},info)=>{
  await page.setViewportSize({width,height:width===320?740:909});
  const state=await setupLedger(page,"official");
  await open(page);
  const dialog=page.getByRole("dialog");
  const title=dialog.getByLabel("제목",{exact:true});
  await expect(dialog.getByLabel("문서번호")).toHaveCount(0);
  await expect(dialog.locator("[required]:visible")).toHaveCount(1);
  await expect(dialog.locator("[required]:visible")).toHaveAttribute("aria-label","제목");
  await page.screenshot({path:info.outputPath("received-"+width+".png")});
  await title.fill("공문 기한 검토");
  await button(page,"저장").click();
  await expect(dialog).toHaveCount(0);
  expect(state.records[0].values).toMatchObject({visibility:"private",status:"접수",title:"공문 기한 검토"});
  for(const visibility of ["education","admin","staff","private"]){
    await button(page,"공문 기한 검토").click();await button(page,"수정").click();
    await dialog.getByLabel("공개 범위").selectOption(visibility);
    await dialog.getByLabel("회신 기한").fill("2090-02-10");
    await dialog.getByLabel("변경 사유").fill("공개 대상 변경");
    await button(page,"저장").click();await expect(dialog).toHaveCount(0);
    expect(state.records[0].values).toMatchObject({visibility,due:"2090-02-10"});
    expect(state.records[0].assigneeId).toBeNull();
  }
  await open(page);await title.fill("다른 공문");await button(page,"저장").click();
  await expect(button(page,"다른 공문")).toBeVisible();
  expect(state.records).toHaveLength(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
});
test("PDF 끌어 놓기, 자동 제목과 사용자가 먼저 쓴 제목 보존",async({page},info)=>{
  await setupLedger(page,"official");
  await open(page);
  const doc=await PDFDocument.create();
  const pdfPage=doc.addPage();
  pdfPage.drawText("No title here");
  const sample=process.env.LEDGER_OCR_FIXTURE;
  const bytes=sample?await readFile(sample):Buffer.from(await doc.save());
  const drop=page.locator(".ol-drop");
  const transfer=await page.evaluateHandle(data=>{
    const dt=new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],"본문.pdf",{type:"application/pdf"}));
    dt.items.add(new File(["a,b\n1,2\n"],"붙임.csv",{type:"text/csv"}));return dt;
  },bytes.toString("base64"));
  await drop.dispatchEvent("drop",{dataTransfer:transfer});
  await expect(page.locator(".ol-doc-list li")).toHaveCount(2);
  const title=page.getByLabel("제목",{exact:true});
  if(sample)await expect(title).toHaveValue("2026년 평생교육 운영 실적 제출 안내",{timeout:45000});
  else await expect(page.locator(".ol-doc-scan")).toContainText("직접 입력",{timeout:45000});
  await title.fill("사용자가 수정한 제목");
  await page.screenshot({path:info.outputPath("received-files.png")});
  await page.locator("[data-incoming=replace]").setInputFiles({name:"교체.pdf",mimeType:"application/pdf",buffer:bytes});
  await expect(page.locator(".ol-doc-list")).toContainText("교체.pdf");
  await expect(button(page,"인식 중지")).toHaveCount(0,{timeout:45000});
  await expect(title).toHaveValue("사용자가 수정한 제목");
});
