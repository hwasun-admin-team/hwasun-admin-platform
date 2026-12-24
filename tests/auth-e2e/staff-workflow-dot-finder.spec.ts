import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { seriesDotKey } from "../../src/workflow-dot-series";
import { openCalendarRecord, scenario, seedCase, type Case } from "./staff-workflow-fixture";

const recommended = "전자우편 모으기";
const latest = "안전교육 결과 제출";
const frequent = "출석부 취합";
const inaccessible = "열람 범위 밖 점 업무";

function historicalCase(n: number, section: string, month: string, subject: string, dot: string, key = "dot-" + n): Case {
  const row = seedCase(true);
  const id = "98000000-0000-4000-8000-0000000003" + String(n).padStart(2, "0");
  return {
    ...row, id, dutyId: id, section, title: month + "월 " + subject, year: 2026,
    dueOn: "2026-" + month + "-10", completedAt: "2026-" + month + "-10T02:00:00Z",
    steps: [{ ...row.steps[0], key: section === "예산·회계" ? "prepare" : "result",
      title: section === "예산·회계" ? "준비" : "결과",
      subtasks: [{ key, title: dot, important: false, done: true }] }],
  };
}

function overview(row: Case) {
  return { ...row, startOn: null, completedAt: row.completedAt ?? null, expenditure: false, archiveClass: null,
    purchaseLinked: false, recurring: false, canEdit: false, materialCount: 0, rollupMaterialCount: 0,
    stages: row.steps.map((step, i) => ({ ...step, position: i + 1, materialCount: 0,
      dots: step.subtasks?.map(dot => ({ ...dot, materialCount: 0 })) ?? [] })) };
}

async function openFinder(page: Page, extra: Case[] = []) {
  const current = seedCase(false);
  current.title = "12월 정기이체";
  current.section = "예산·회계";
  current.dueOn = seoulToday();
  current.steps[0] = { ...current.steps[0], key: "prepare", title: "준비" };

  // The list is in last-modified order. The most recently edited case has the oldest deadline.
  const edited = historicalCase(1, "기관운영", "02", "안전교육", latest);
  const similar = historicalCase(2, "예산·회계", "11", "정기이체", recommended + " · " + "거래처별전자세금계산서확인".repeat(5));
  const source = historicalCase(3, "교육운영", "04", "수업일지", frequent, "attendance");
  const august = historicalCase(4, "교육운영", "08", "수업일지", frequent, await seriesDotKey(source.id, "result", "attendance"));
  const june = historicalCase(5, "교육운영", "06", "수업일지", frequent, await seriesDotKey(source.id, "result", "attendance"));
  const unrelated = historicalCase(6, "예산·회계", "09", "정산", "정산 대장 검토");
  const unavailable = historicalCase(7, "제한 분류", "12", "열람 불가", inaccessible);
  const rows = [edited, ...extra, similar, august, june, unrelated, source, current];
  const { commands } = await scenario(page, "staff", rows);
  // Deliberately return the overview in a different order and with an extra case.
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
    route.fulfill({ json: { cases: [unavailable, ...rows.slice().reverse()].map(overview), links: [] } }));
  const drawer = await openCalendarRecord(page, current.title);
  const stage = drawer.locator('[data-workflow-step="prepare"]');
  await stage.getByRole("button", { name: "점 업무 추가" }).click();
  const form = stage.locator(".workflow-timeline-editor");
  await form.getByRole("button", { name: "기존 업무 복사", exact: true }).click();
  const finder = page.getByRole("dialog", { name: "복사할 점 업무 찾기" });
  await expect(finder).toBeVisible();
  return { finder, form, commands, similar };
}

for (const width of [1149, 320]) {
  test("복사 원본을 추천·최신·반복 순으로 좁히고 재선택을 취소해 초안을 유지한다 · " + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 320 ? 690 : 909 });
      const { finder, form, commands, similar } = await openFinder(page);
      const search = finder.getByRole("searchbox", { name: "점 업무 검색" });
      const section = finder.getByRole("combobox", { name: "업무 분류" });
      const list = finder.locator(".dot-copy-results");
      const first = list.getByRole("button").first();
      await expect(first).toContainText(recommended);
      await expect(finder).not.toContainText(inaccessible);
      await expect(section).not.toContainText("제한 분류");
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      expect(await finder.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
      expect(await list.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
      expect(await finder.evaluate(el => el.getBoundingClientRect().width)).toBeLessThanOrEqual(width);
      if (width === 1149) expect(await finder.evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(600);
      await finder.screenshot({ path: info.outputPath("finder-" + width + ".png") });

      await finder.getByRole("button", { name: /최신순/ }).click();
      await expect(first).toContainText(latest);
      await finder.getByRole("button", { name: /반복 많은 순/ }).click();
      await expect(first).toContainText(frequent);
      await finder.getByRole("button", { name: /추천순/ }).click();
      await expect(first).toContainText(recommended);

      await section.selectOption({ label: "예산·회계" });
      await expect(list).not.toContainText(frequent);
      await expect(list).not.toContainText(latest);
      await search.fill("안전교육");
      await expect(list).not.toContainText(latest);
      await section.selectOption({ label: "전체 분류" });
      await expect(first).toContainText(latest);
      await search.fill(inaccessible);
      await expect(list).not.toContainText(inaccessible);
      await search.fill("11월");
      await expect(first).toContainText(recommended);
      await expect(list).not.toContainText("정산 대장 검토");
      await search.fill("ㅈㅈㅇㅍ");
      await section.selectOption({ label: "예산·회계" });
      await expect(first).toContainText(recommended);
      await expect(list).not.toContainText("정산 대장 검토");
      await first.press("Enter");

      await expect(finder).toBeHidden();
      const title = form.getByRole("textbox", { name: "점 업무명" });
      await expect(title).toHaveValue(similar.steps[0].subtasks![0].title);
      const draft = "12월 전자우편 모으기 · 검토 중";
      await title.fill(draft);
      const reselect = form.getByRole("button", { name: "다시 선택", exact: true });
      await reselect.click();
      await expect(finder).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(finder).toBeHidden();
      await expect(reselect).toBeFocused();
      await expect(title).toHaveValue(draft);
      expect(commands).toHaveLength(0);
    });
}

test("묶음에서 다른 달을 고르고 작성 중인 내용은 확인 후에만 교체한다", async ({page}) => {
  const { finder, form, commands } = await openFinder(page);
  const stage = finder.getByRole("combobox", { name: "진행 단계" });
  await stage.selectOption({label:"결과"});
  await finder.getByRole("button", {name:"반복 많은 순"}).click();
  await expect(finder.getByRole("button", {name:/출석부 취합.*08월 수업일지/})).toContainText("묶음 3회");
  await finder.getByText("다른 2건 보기").click();
  await finder.getByRole("button", {name:/출석부 취합.*06월 수업일지/}).click();
  await expect(form.locator(".dot-copy-origin")).toContainText("06월 수업일지");
  const title = form.getByRole("textbox", {name:"점 업무명"});
  await title.fill("12월 출석 정리");
  for (const replace of [false, true]) {
    await form.getByRole("button", {name:"다시 선택"}).click();
    await expect(stage).toHaveValue("결과");
    await expect(finder.getByRole("button", {name:"반복 많은 순"})).toHaveAttribute("aria-pressed","true");
    await finder.getByRole("button", {name:"초기화"}).click();
    await finder.getByRole("button", {name:/안전교육 결과 제출/}).click();
    const confirm = finder.getByRole("alertdialog");
    await expect(confirm.getByRole("button", {name:"초안 유지"})).toBeFocused();
    await confirm.getByRole("button", {name:replace ? "새 원본 적용" : "초안 유지"}).click();
    await expect(finder).toBeHidden();
    await expect(title).toHaveValue(replace ? latest : "12월 출석 정리");
  }
  expect(commands).toHaveLength(0);
});

for (const width of [1149,320]) {
  test("같은 분류의 반복 횟수, 날짜 구분선, 업무별 단계 요약과 원본 선택 · "+width, async ({page},info)=>{
    await page.setViewportSize({width,height:width===320 ? 610 : 909});
    const project = historicalCase(8,"예산·회계","02","정산","정산 대장 검토");
    const step = project.steps[0];
    project.steps.push(
      {...step, key:"collect", title:"증빙 취합", subtasks:[]},
      {...step, key:"review", title:"부서별 검토 및 확인", subtasks:[
        {key:"a",title:"영수증 확인",done:true,important:false},
        {key:"b",title:"결재 자료 검토",done:true,important:false},
      ]},
      {...step,key:"finish", title:"마무리",subtasks:[{key:"archive",title:"정산 자료 정리",done:true,important:false}]}
    );
    const {finder,form,commands} = await openFinder(page,[project]);
    const list = finder.locator(".dot-copy-results");
    const first = list.getByRole("button").first();
    // A different section has three occurrences. A closer title in this one has only one.
    await expect(first).toContainText("정산 대장 검토");
    await expect(first).toContainText("같은 이름 2건");
    await finder.getByRole("button",{name:"최신순"}).click();
    await expect(first).toContainText(latest);
    await expect(finder.locator(".dot-find-hint")).toHaveCount(0);
    await expect(list.getByRole("heading",{name:"2026년 2월 10일 마감"})).toHaveCount(1);
    await expect(list.getByRole("heading",{name:"2026년 11월 10일 마감"})).toHaveCount(1);
    await finder.screenshot({path:info.outputPath("dated-"+width+".png")});
    await finder.getByRole("button",{name:"업무별로 찾기"}).click();
    const card = finder.getByRole("article",{name:project.title});
    await expect(card).toContainText("점 업무 4건");
    await expect(card).not.toContainText("마무리");
    await expect(card.getByRole("button",{name:/증빙 취합/})).toBeDisabled();
    await expect(finder).not.toContainText("열람 불가");
    await card.getByRole("button",{name:"전체 4단계 보기"}).click();
    await expect(card).toContainText("마무리");
    await expect(card.getByRole("button",{name:/부서별 검토 및 확인.*2건/})).toBeEnabled();
    await list.evaluate(el=>el.scrollTop=0);
    for(const target of [finder,list,card]) expect(await target.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
    await finder.screenshot({path:info.outputPath("overview-"+width+".png")});
    await finder.getByRole("searchbox").fill("영수증");
    await expect(list.getByRole("article")).toHaveCount(1);
    await card.getByRole("button",{name:/부서별 검토 및 확인/}).click();
    await expect(list.getByRole("button")).toHaveCount(2);
    await expect(list).not.toContainText("정산 대장 검토");
    await finder.getByRole("button",{name:"업무 변경"}).click();
    await expect(finder.getByRole("searchbox")).toHaveValue("영수증");
    await card.getByRole("button",{name:/02월 정산/}).click();
    await expect(list.getByRole("button")).toHaveCount(4);
    await list.getByRole("button",{name:/영수증 확인/}).click();
    await expect(form.getByRole("textbox",{name:"점 업무명"})).toHaveValue("영수증 확인");
    expect(commands).toHaveLength(0);
  });
}
