import { test, expect } from "@playwright/test";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { scenario, seedCase, staffName } from "./staff-workflow-fixture";

for (const width of [1149, 320]) test(`선택일과 진행 목록의 시간순, 현재 시간대와 상세 복귀 ${width}`, async ({ page }, info) => {
  await page.clock.setFixedTime(new Date("2026-12-16T02:35:00Z")); // 서울 11:35
  await page.setViewportSize({width, height: 909});
  const day = "2026-12-16";
  const samples = [
    { title: "자료 정리", section: "교육" },
    { title: "오후 강의실 점검", section: "운영", startTime: "15:00", endTime: "16:30" },
    { title: "교육 지원 서류 확인 및 신청 내역과 세부 지출 항목 대조", section: "교육", startTime: "11:20", endTime: "12:00" },
    { title: "아침 교실 준비", section: "운영", startTime: "08:45" },
    { title: "점검 완료", section: "교육", startTime: "07:30", endTime: "12:30", done: true },
    { title: "전날 마감", section: "운영", startTime: "10:30", endTime: "15:00", dueOn: "2026-12-15" },
    { title: "마감 없는 업무", section: "교육", dueOn: null },
  ];
  const overrides = new Map<string, Partial<SharedDuty>>();
  const cases = samples.map((item, i) => {
    const id = "98000000-0000-4000-8000-00000000070" + i;
    overrides.set(id, {
      calendar: { ...defaultSharedDutyCalendar, startTime:item.startTime, endTime:item.endTime },
      structure: { section:item.section, checklist:[], workType:null }, visibility:"private",
      ...(item.done ? { completedAt: day + "T01:30:00Z", completedByName:staffName } : {}),
    });
    return { ...seedCase(!!item.done), id, dutyId:id, title:item.title, dueOn:item.dueOn === undefined ? day : item.dueOn };
  });
  const {commands} = await scenario(page, "staff", cases, {calendarOverrides:overrides});
  const agenda = page.locator(".shared-duty-calendar-agenda");
  const titles = [3, 2, 1, 0].map(i => samples[i].title);
  const checkOverflow = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  };
  await expect(agenda.locator(".shared-duty-calendar-task-trigger")).toHaveText([...titles, samples[4].title]);
  await expect(agenda.locator("[data-current-time]")).toHaveCount(1);
  await expect(agenda.locator("[data-current-time]")).toContainText(titles[1]);
  await expect(agenda.locator("[data-current-time]")).toContainText("11:20–12:00");
  await expect(agenda.getByText("현재 시간대", {exact:true})).toBeVisible();
  await checkOverflow();
  await agenda.screenshot({ path:info.outputPath("agenda-time.png") });
  await agenda.getByRole("button", {name:"미완료만 보기"}).click();
  await expect(agenda.locator(".shared-duty-calendar-task-trigger")).toHaveText(titles);
  const open = "업무 상세 보기 · " + titles[1];
  await agenda.getByRole("button", {name:open, exact:true}).click();
  await page.getByRole("dialog", {name:titles[1],exact:true}).getByRole("button", {name:"닫기",exact:true}).click();
  await page.getByRole("button", {name:"목록·완료 체크",exact:true}).click();
  const today = page.getByRole("region", {name:"오늘",exact:true});
  await expect(today.locator(".shared-duty-task-title button")).toHaveText(titles);
  await expect(today.locator(".duty-row-time")).toHaveText(["08:45 시작", "11:20–12:00", "15:00–16:30"]);
  await expect(page.getByRole("region", {name:"기한 지남·누락",exact:true})).toContainText("10:30–15:00");
  await expect(page.getByRole("region", {name:"마감 미정",exact:true})).toContainText(samples[6].title);
  await checkOverflow();
  await today.screenshot({ path:info.outputPath("list-time.png") });
  await today.getByRole("button", {name:open,exact:true}).press("Enter");
  await page.getByRole("dialog", {name:titles[1],exact:true}).getByRole("button", {name:"닫기",exact:true}).click();
  await expect(today.getByRole("button", {name:open,exact:true})).toBeFocused();
  expect(commands).toEqual([]);
});
