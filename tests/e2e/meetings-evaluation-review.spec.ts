import { test, expect } from "@playwright/test";
import {
  satisfactionHeaders,
  monitoringHeaders,
} from "../../src/evaluation-schema";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
test("meeting agenda, A4 pair and one-package scan archive roundtrip", async ({
  page,
}) => {
  await page.goto("/?view=operations-meetings", { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { name: "주간회의", exact: true }),
  ).toBeVisible();
  await page.locator("[data-mw-field=round]").selectOption("44");
  await page.locator("[data-mw-field=date]").fill("2026-11-09");
  await page.locator(".mw-people-settings > summary").click();
  await page.getByText("기존 명단 붙여넣기",{exact:true}).click();
  await page
    .locator("[data-mw-field=participants]")
    .fill("SYNTHETIC A\t직원\nSYNTHETIC B\t직원");
  await page.locator("#mw-add").click();
  await expect(page.locator("[data-key=author]")).toHaveCount(0);
  await page.locator("[data-key=title]").fill("SYNTHETIC AGENDA");
  await page.locator("[data-key=content]").fill("SYNTHETIC MEETING CONTENT");
  await page.locator("#mw-add").click();

  await page.locator("[data-key=title]").last().fill("SECOND AGENDA");
  await page.locator("[data-key=content]").last().fill("SECOND CONTENT");
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.locator("[data-mw-print=all]").click();
  await page.emulateMedia({ media: "print" });
  const bytes = await page.pdf({
    path: ".cache/meeting-print-preview.pdf",
    preferCSSPageSize: true,
    printBackground: true,
  });
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes) });
  try {
    const pdf = await task.promise;
    const diagnostics = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const pg = await pdf.getPage(n),
        c = await pg.getTextContent();
      diagnostics.push({
        n,
        box: pg.view,
        text: c.items
          .map((x) => ("str" in x ? x.str : ""))
          .join("")
          .slice(0, 200),
      });
    }
    expect(pdf.numPages, JSON.stringify(diagnostics)).toBe(2);
    for (let i = 1; i <= 2; i++) {
      const p = await pdf.getPage(i);
      expect(Math.abs(p.view[2] - (210 * 72) / 25.4)).toBeLessThan(1);
      expect(Math.abs(p.view[3] - (297 * 72) / 25.4)).toBeLessThan(1);
      const content = await p.getTextContent();
      expect(
        content.items.map((x) => ("str" in x ? x.str : "")).join(""),
      ).toContain(i === 1 ? "SYNTHETIC MEETING CONTENT" : "SYNTHETIC A");
    }
  } finally {
    await task.destroy();
  }
  await page.emulateMedia({ media: "screen" });
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 200;
    c.height = 100;
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator("#mw-files").setInputFiles([
    { name: "synthetic-scan.pdf", mimeType: "application/pdf", buffer: bytes },
    {
      name: "synthetic-photo.png",
      mimeType: "image/png",
      buffer: Buffer.from(png, "base64"),
    },
  ]);
  await expect(page.locator(".mw-attachment")).toHaveCount(2);
  await page.locator("[data-mw-role]").first().selectOption("combined");
  await expect(page.locator(".mw-checks")).toHaveText(
    "✓ 회의록✓ 서명부✓ 회의사진",
  );
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#mw-export").click();
  const download = await downloadPromise,
    path = await download.path();
  const archive = unzipSync(new Uint8Array(await readFile(path!))),
    manifest = JSON.parse(strFromU8(archive["meeting.json"]));
  expect(manifest.meeting.agendas).toHaveLength(2);
  expect(manifest.attachments).toHaveLength(2);
  await page.locator("#mw-next").click();
  await expect(page.locator("[data-mw-field=round]")).toHaveValue("45");
  await expect(page.locator("[data-mw-field=date]")).toHaveValue("2026-11-16");
  await expect(page.locator("[data-mw-field=participants]")).toHaveValue("SYNTHETIC A\t직원\nSYNTHETIC B\t직원");
  await expect(page.locator(".mw-people-settings")).not.toHaveAttribute("open");
  await page.locator("#mw-import").setInputFiles(path!);
  await expect(page.locator("[data-mw-field=round]")).toHaveValue("44");
  await expect(page.locator(".mw-attachment")).toHaveCount(2);
  await expect(page.locator("[data-key=title]").first()).toHaveValue(
    "SYNTHETIC AGENDA",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("evaluation imports actual schema, keeps multiline responses and automatically groups file ranks and follows the selected tab", async ({
  page,
}) => {
  await page.goto("/?view=evaluation-feedback", { waitUntil: "networkidle" });
  await expect(page.locator("#evaluation-workspace h1")).toHaveText(
    "만족도·모니터링",
  );
  await page.locator("#ew-start").fill("2026-11-01T09:00");
  await page.locator("#ew-end").fill("2026-11-30T18:00");
  await page.locator("#ew-popup").click();
  await expect(page.getByRole("dialog")).toContainText("미응시");
  await page.locator("#ew-close").click();
  const row = [
    "time",
    "SYNTHETIC COURSE",
    "여",
    "40대",
    "5",
    "4",
    "3",
    "5",
    "4",
    "3",
    "없음",
    '"two\nlines"',
    "그렇다",
  ];
  await page
    .locator("[data-ew-import=satisfaction]")
    .setInputFiles({
      name: "synthetic-satisfaction.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(
        satisfactionHeaders.join("\t") + "\n" + row.join("\t"),
      ),
    });
  await expect(page.locator(".ew-metrics")).toContainText("1건");
  await expect(page.locator(".ew-metrics")).toContainText("4.00");
  await page.locator("[data-ew-tab=monitoring]").click();
  await expect(page.locator("#ew-lock, [data-ew-member], #ew-report-mode")).toHaveCount(0);
  await expect(page.locator(".ew-report-preview h2")).toContainText("중간 모니터링 점수");
  await expect(page.locator("[data-ew-import=satisfaction]")).toHaveCount(0);
  const monitor = [
    "time",
    "SYNTHETIC COURSE",
    "SYNTHETIC TEACHER",
    "date",
    "7강",
    "5명",
    "(부원장) SYNTHETIC 0",
    ...Array(10).fill("8"),
    "없음",
    "synthetic note",
  ];
  await page
    .locator("[data-ew-import=monitoring]")
    .setInputFiles({
      name: "synthetic-monitor.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(
        monitoringHeaders.join("\t") + "\n" + monitor.join("\t"),
      ),
    });
  await expect(page.locator(".ew-metrics")).toContainText("80.00");
  await page.locator("#ew-semester").selectOption("1");
  await expect(page.locator(".ew-metrics")).toHaveCount(0);
  await expect(page.locator(".ew-report-preview")).not.toContainText("SYNTHETIC COURSE");
  await page.locator("#ew-semester").selectOption("2");
  await expect(page.locator(".ew-metrics")).toContainText("80.00");
  await expect(page.locator(".ew-report-preview thead").first()).toContainText("부원장");
  await expect(page.locator(".ew-report-preview tbody").first()).toContainText("80.0");
  await page.locator("[data-ew-tab=combined]").click();
  await expect(page.locator(".ew-report-preview h2")).toContainText("수업 평가 종합점수");
  await expect(page.locator(".ew-report-preview tbody").first()).toContainText("80.0");
  await expect(page.locator("[data-ew-import]")).toHaveCount(0);
  await page.locator("[data-ew-tab=satisfaction]").click();
  await expect(page.locator(".ew-report-preview h2")).toContainText("수업 만족도 조사");
  await expect(page.locator(".ew-metrics")).toContainText("4.00");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});

test('long Korean meeting content continues on A4 without clipping the last lines',async({page})=>{
 await page.goto('/?view=operations-meetings',{waitUntil:'networkidle'});await page.locator('#mw-add').click();await page.locator('[data-key=title]').fill('LONG SYNTHETIC');await page.locator('[data-key=content]').fill('시작\n'+'가'.repeat(2000)+'\n마지막 끝');await page.evaluate(()=>{window.print=()=>{};});await page.locator('[data-mw-print=minutes]').click();await page.emulateMedia({media:'print'});const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs'),task=getDocument({data:new Uint8Array(await page.pdf({preferCSSPageSize:true,printBackground:true}))});try{const pdf=await task.promise;expect(pdf.numPages).toBe(3);let text='';for(let n=1;n<=pdf.numPages;n++){const p=await pdf.getPage(n),c=await p.getTextContent();text+=c.items.map(x=>'str'in x?x.str:'').join('');}expect((text.match(/가/g)||[]).length).toBe(2000);expect(text).toContain('마지막 끝');}finally{await task.destroy();}
});

test('meeting fields update the adjacent A4 instantly with correctly separated attendees and supplied logo',async({page})=>{
 await page.goto('/?view=operations-meetings',{waitUntil:'networkidle'});
 await page.locator('.mw-people-settings > summary').click();
 await page.getByText('기존 명단 붙여넣기',{exact:true}).click();await page.locator('[data-mw-field=participants]').fill('교육원장, SYNTHETIC A\nSYNTHETIC B\t직원');await expect(page.getByLabel('참석자 1 성명',{exact:true})).toHaveValue('SYNTHETIC A');await expect(page.getByLabel('참석자 1 직위',{exact:true})).toHaveValue('교육원장');await expect(page.locator('.mw-preview .mw-signatures tbody tr').first().locator('td').nth(1)).toHaveText('SYNTHETIC A');await expect(page.locator('.mw-preview .mw-signatures tbody tr').first().locator('td').nth(2)).toHaveText('교육원장');await page.getByLabel('참석자 1 성명',{exact:true}).fill('SYNTHETIC UPDATED');await expect(page.locator('.mw-preview .mw-signatures')).toContainText('SYNTHETIC UPDATED');await expect(page.locator('.mw-preview .mw-institution-logo')).toBeVisible();await expect(page.locator('.mw-preview .mw-institution-logo')).toHaveAttribute('src',/institution-logo\.png/);
 await page.getByText('시간·장소·목적 수정', { exact: true }).click();
 await page.locator('[data-mw-field=place]').fill('SYNTHETIC ROOM LIVE');await expect(page.locator('.mw-preview .mw-minutes')).toContainText('SYNTHETIC ROOM LIVE');await page.locator('#mw-add').click();const retained=await page.locator('[data-key=content]').evaluate((el:HTMLTextAreaElement)=>{el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));el.value='합성 내용';el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'합성 내용'}));return el===document.querySelector('[data-key=content]');});expect(retained).toBe(true);await expect(page.locator('.mw-preview .mw-minutes')).toContainText('합성 내용');expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});
