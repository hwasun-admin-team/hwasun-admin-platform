import {expect,test} from "@playwright/test";
import {PDFDocument,rgb} from "pdf-lib";
import {readFile} from "node:fs/promises";
import {setupForms} from "./work-forms-fixture";

for (const width of [320,1149]) {
  test.describe("서식 PDF "+width+"px",()=>{
    const phone=width===320;
    test.use({viewport:{width,height:phone?740:909},hasTouch:phone,isMobile:phone});
    test("폴더의 빈 양식에 한글을 배치하고 원본 변경 없이 여러 쪽 작성본을 받는다",async({page},info)=>{
      const doc=await PDFDocument.create();
      for (let i=1;i<=2;i++) {
        const page=doc.addPage([595,842]);
        page.drawRectangle({x:55,y:630,width:490,height:52,borderWidth:1,borderColor:rgb(0,0,0),color:rgb(1,1,1)});
        page.drawText("Form "+i,{x:55,y:711,size:16});
      }
      const original=Buffer.from(await doc.save());
      const state=await setupForms(page,phone?"staff":"operator");
      const app=page.locator(".wf-app");
      const button=(name:string|RegExp)=>app.getByRole("button",{name,exact:typeof name==="string"});
      await button(phone?/내 폴더\s*\d+/:/기관 공유\s*\d+/).click();
      await button(/새 폴더/).click();
      const modal=page.getByRole("dialog");
      await modal.getByLabel("폴더 이름",{exact:true}).fill("교육 양식");
      await modal.getByRole("button",{name:"만들기",exact:true}).click();
      await expect(modal).toHaveCount(0);
      await button(/파일 올리기/).click();
      await modal.getByLabel("파일 선택").setInputFiles({name:"교육 신청 양식.pdf",mimeType:"application/pdf",buffer:original});
      if(!phone)await modal.getByRole("checkbox").check();
      await modal.getByRole("button",{name:"올리기",exact:true}).click();
      await expect(modal).toHaveCount(0);
      await app.locator(".wf-list-file").getByRole("button",{name:"PDF 작성",exact:true}).click();
      const editor=app.getByRole("dialog",{name:"PDF 작성",exact:true});
      const action=(name:string)=>editor.getByRole("button",{name,exact:true});
      const sheet=action("PDF에 글자 놓기");
      const input=editor.getByRole("textbox",{name:"입력 내용",exact:true});
      await expect(sheet).toBeVisible({timeout:20000});
      const box=(await sheet.boundingBox())!;
      const position={x:box.width*.2,y:box.height*.22};
      if(phone)await sheet.tap({position});else await sheet.click({position});
      await input.fill("교육팀 합성 자료");
      await editor.getByLabel("글자 크기").selectOption("13");
      await action("오른쪽 이동").click();
      await expect(editor).toHaveAttribute("data-dirty","true");
      await expect.poll(()=>editor.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({path:info.outputPath("pdf-"+width+".png"),animations:"disabled"});
      await action("확대").click();
      await action("폭에 맞추기").click();
      await action("글자 삭제").click();
      await action("실행 취소").click();
      await expect(input).toHaveValue("교육팀 합성 자료");
      page.once("dialog",d=>d.dismiss());
      await action("닫기").click();
      await expect(editor).toBeVisible();
      await action("다음 쪽").click();
      await action("＋ 글자 추가").click();
      await input.fill("둘째 쪽\n합성 확인");
      await action("완료").click();
      await editor.getByLabel("입력한 칸 찾기").selectOption({index:1});
      await expect(input).toHaveValue("교육팀 합성 자료");
      await action("교육팀 합성 자료").press("ArrowRight");
      const [download]=await Promise.all([page.waitForEvent("download"),action("작성본 받기").click()]);
      expect(download.suggestedFilename()).toBe("교육 신청 양식_작성본.pdf");
      const copy=await readFile(await download.path());
      expect(copy.byteLength).toBeGreaterThan(original.byteLength);
      expect((await PDFDocument.load(copy)).getPageCount()).toBe(2);
      await expect(editor).toHaveAttribute("data-dirty","false");
      await action("닫기").click();
      await expect(editor).toHaveCount(0);
      expect(state.files).toHaveLength(1);
      expect([...state.storage.values()]).toEqual([original]);
      expect(state.calls.filter(c=>c==="commit")).toHaveLength(1);
    });
  });
}
