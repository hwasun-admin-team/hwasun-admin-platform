import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.route("https://*.supabase.co/**", (r) => r.abort());
});
test("attendance has one A4 page with symbols, legible metadata, and preserved local marks", async ({
  page,
}, info) => {
  await page.goto("/?view=education-attendance", { waitUntil: "networkidle" });
  const mark = page.locator("[data-ap-mark]").first();
  await mark.selectOption("absent");
  await expect(mark.locator("..").locator(".ap-print-mark")).toHaveText("/");
  await page.getByLabel("출석부 전반적인 특이사항").fill("SYNTHETIC NOTE");
  await expect(page.locator(".ap-register select")).toHaveCount(140);
  await expect(page.locator('select[aria-label$="사유"]')).toHaveCount(0);
  await page.screenshot({
    path: `test-results/education-review/attendance-${info.project.name}.png`,
    fullPage: true,
  });
  if (info.project.name === "desktop") {
    await page.evaluate(() => {
      window.print = () => {};
    });
    await page.locator("#ap-print").click();
    await page.emulateMedia({ media: "print" });
    const bytes = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      path: "test-results/education-review/attendance-a4.pdf",
    });
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(bytes) });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const p = await pdf.getPage(1);
      expect(Math.abs(p.view[2] - (210 * 72) / 25.4)).toBeLessThan(1);
      const text = (await p.getTextContent()).items
        .map((t) => ("str" in t ? t.str : ""))
        .join("");
      expect(text).toContain("SYNTHETIC NOTE");
      expect(text).toContain("10강");
      expect(text).toContain("/");
    } finally {
      await task.destroy();
    }
  }
});
test("enrollment excludes lectures and places each morning class under its classroom heading", async ({
  page,
}) => {
  await page.goto("/?view=education-enrollments", { waitUntil: "networkidle" });
  await expect(page.getByRole("checkbox", { name: /특강/ })).toHaveCount(0);
  await expect(
    page.locator(".ed-time-head").filter({ hasText: "오전" }),
  ).toHaveCount(1);
  await expect(page.locator('.ed-time-head small')).toHaveText(['10:00 ~ 11:30','13:30 ~ 15:00','15:10 ~ 15:50'], { useInnerText: true });
  const timeStyle = await page.locator('.ed-time-head small').first().evaluate(e=>({size:getComputedStyle(e).fontSize,display:getComputedStyle(e).display}));
  expect(parseFloat(timeStyle.size)).toBeGreaterThanOrEqual(12);
  expect(timeStyle.display).not.toBe('none');
  const grid = page.locator(".ed-room-grid");
  const rooms = ["강의실 1", "강의실 2", "강의실 3"];
  await expect(grid.locator("thead tr").last().getByRole("columnheader")).toHaveText(Array(5).fill(rooms).flat());
  const mondayMorning = grid.locator("tbody tr").first().locator("td:nth-of-type(-n+3)");
  await expect(mondayMorning.locator("button strong")).toHaveText(["컴퓨터 활용", "바리 스타", "자조 모임"]);
  for (const [index, room] of rooms.entries()) {
    await expect(mondayMorning.nth(index).getByRole("checkbox")).toHaveAccessibleName(new RegExp(room.replace(" ", "")));
  }
  await page.getByRole("checkbox", { name: "바리 스타", exact: false }).click();
  await expect(page.locator(".ed-choices")).toContainText("바리 스타");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("confirmation date stays editable and support choices use compact columns", async ({page}, info) => {
  await page.goto('/?view=education-enrollments', {waitUntil:'networkidle'});
  await page.getByRole('tab', {name:'신청확인서',exact:true}).click();
  const date=page.getByLabel('확인일',{exact:true});
  expect(await date.inputValue()).toBe(new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()));
  await date.fill('2026-11-15');
  await page.getByRole('tab',{name:'교육생 신청 화면',exact:true}).click();
  await page.getByRole('tab',{name:'신청확인서',exact:true}).click();
  await expect(date).toHaveValue('2026-11-15');
  await expect(page.locator('.ed-addressee')).toHaveText('화순장애인평생교육원장 귀하');
  expect(await page.locator('.ed-institution img').evaluate(e=>(e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.locator('.ed-confirm').screenshot({path:'test-results/education-review/confirmation-'+info.project.name+'.png'});
  await page.goto('/?view=education-support', {waitUntil:'networkidle'});
  const columns=await page.locator('#support-plan fieldset').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);
  expect(columns).toBe(info.project.name==='desktop'?3:1);
  const first=page.locator('#sp-none');
  await first.check();
  await page.locator('[data-sp-item]').first().check();
  await expect(first).not.toBeChecked();
  await page.locator('#support-plan fieldset').screenshot({path:'test-results/education-review/support-'+info.project.name+'.png'});
});
test("room timetable has one header row and controls share the filter row", async ({
  page,
}) => {
  await page.goto("/?view=timetable", { waitUntil: "networkidle" });
  await page.locator("#oe-room").selectOption({ label: "강의실 2" });
  await expect(page.locator(".oe-weekly-table thead tr")).toHaveCount(1);
  await expect(page.locator(".oe-filters #oe-print-timetable")).toHaveCount(1);
  await expect(page.locator(".oe-weekly-table caption")).toContainText(
    "강의실 2",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("journal groups and filters programs by weekday and instructor", async ({
  page,
}) => {
  await page.goto("/?view=education-journal", { waitUntil: "networkidle" });
  await page.locator("#sj-weekday").selectOption("2");
  const labels = await page.locator("#sj-program option").allTextContents();
  expect(labels.slice(1).every((t) => t.includes("화 "))).toBe(true);
  await page.locator("#sj-grouping").selectOption("instructor");
  await expect(page.locator("#sj-program optgroup")).toHaveAttribute(
    "label",
    "강사 연결 전",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});
test("official composer drafts, copies and imports without carrying official numbers", async ({
  page,
}, info) => {
  await page.goto("/?view=approvals-compose", { waitUntil: "networkidle" });
  await page.locator("#od-new").click();
  await page.locator("[name=title]").fill("SYNTHETIC 공문");
  await page.locator("[name=body]").fill("1. 검증 본문\n가. 검증 세부내용");
  await page.locator("[name=attachments]").fill("1. 검증 붙임 1부.");
  await page.locator("[name=kind]").selectOption("external");
  await page.locator("[name=recipient]").fill("SYNTHETIC 수신기관");
  await page
    .getByRole("button", { name: "미리보기·복사", exact: true })
    .last()
    .click();
  await expect(page.locator(".od-paper")).toContainText("문서번호 미발급");
  await expect(page.locator(".od-paper")).toContainText("SYNTHETIC 수신기관");
  await page.screenshot({
    path: `test-results/education-review/official-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "본문·붙임", exact: true }).click();
  await page.locator("#od-duplicate").click();
  await expect(page.locator("[name=title]")).toHaveValue("SYNTHETIC 공문");
  await expect(page.locator("#od-issue")).toBeDisabled();
  await page.getByRole("button", { name: "문서 선택", exact: true }).click();
  await expect(page.locator(".od-table-wrap tbody tr")).toHaveCount(2);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
  ).toBe(false);
});

test('recognition draft and horizontal kiosk keep completion separate from accreditation',async({page},info)=>{
 await page.goto('/?view=education-recognition',{waitUntil:'networkidle'});
 await expect(page.getByRole('heading',{name:'학력인정',exact:true})).toBeVisible();
 await expect(page.locator('.ar-cards')).toContainText('720시간');
 await expect(page.locator('.ar-cards')).toContainText('1,350시간');
 await expect(page.locator('.ar-workspace .ap-notice')).toContainText('60%');
 await expect(page.locator('.admin-tabs').getByRole('button',{name:'학력인정 검토',exact:true})).toBeVisible();
 await page.locator('.ar-workspace').screenshot({path:'test-results/education-review/recognition-'+info.project.name+'.png'});
 await page.goto('/?view=education-attendance',{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'기관 입·퇴실',exact:true}).click();
 const mascot = page.locator('.ap-welcome-banner').getByRole('img', { name: '웃는 거북이' });
 await expect(mascot).toBeVisible();
 expect(await mascot.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await expect(page.locator('.ap-kiosk').getByRole('heading', { name: '함께 배워요, 반갑습니다' })).toBeVisible();
 await page.locator('.ap-welcome-banner').screenshot({path:'test-results/education-review/kiosk-banner-'+info.project.name+'.png'});
 await page.getByRole('button',{name:'통계 설계',exact:true}).click();
 await expect(page.locator('#attendance-plan')).toContainText('출석률 60% 이상');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});

test('education order and instructor payment documents are visible',async({page},info)=>{
 await page.goto('/?view=education-recognition',{waitUntil:'networkidle'});
 const menu = page.getByRole('button', {name:'전체 메뉴 열기',exact:true});
 if (await menu.isVisible()) await menu.click();
 const sections = page.getByRole('group', {name:'교육운영 하위 메뉴'});
 await expect(sections.getByRole('button')).toHaveText(['학기 준비','학사','행사','수업 운영','급간식']);
 await expect(page.getByRole('navigation', {name:'학기 준비 세부 탭'}).locator('a, button')).toHaveText(['예정시간표','예비수강신청','수업계획서','교재교구신청 현황','학력인정 검토']);
 await sections.getByRole('button', {name:'수업 운영'}).click();
 await expect(page.getByRole('navigation', {name:'수업 운영 세부 탭'}).getByRole('button')).toHaveText(['시간표','출석부','교육일지','교육과정','수강배정']);
 await expect(page.getByRole('link', {name:'예정시간표'})).toHaveCount(0);
 if (await menu.isVisible()) await menu.click();
 await sections.getByRole('button', {name:'학기 준비'}).click();
 const planned = page.getByRole('navigation', {name:'학기 준비 세부 탭'}).getByRole('link', {name:'예정시간표'});
 await planned.click();
 await expect(planned).toHaveAttribute('aria-current', 'page');
 await expect(page.getByRole('heading', {name:'2027학년도 1학기 시간표'})).toBeVisible();
 await page.goto('/?view=finance-instructor-pay',{waitUntil:'networkidle'});
 await expect(page.locator('.id-documents article')).toHaveCount(6);
 await expect(page.locator('.id-documents h3')).toHaveText(['강사계약서','개인정보 수집·이용 동의서','신분증 사본','통장사본','주민등록초본','서류 검토 흐름']);
 await expect(page.locator('.id-status')).toHaveCount(5);
 await expect(page.locator('#instructor-payment-workspace [role=status]')).toContainText('로그인과 강사 업무 권한');
 await expect(page.locator('.id-documents button:enabled')).toHaveCount(0);
 await expect(page.locator('.id-workspace')).toContainText('실제 출강·교육일지');
 await page.locator('.id-workspace').screenshot({path:'test-results/education-review/payment-documents-'+info.project.name+'.png'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});
