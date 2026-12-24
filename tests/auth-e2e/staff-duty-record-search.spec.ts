import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { scenario, seedCase, staffName } from "./staff-workflow-fixture";

for (const width of [1149, 638, 320]) test(`calendar sidebar and completion lookup at ${width}px`, async ({ page }, info) => {
  const height = width === 638 ? 689 : 909;
  await page.setViewportSize({width, height});
  const titles = ["강사비 정산", "12월 교육 프로그램 준비와 강사 출석부 확인을 위한 부서별 증빙 자료 정리",
    "겨울 방학 특강 안내", "명단 확인", "시설 점검", "지출 결의서 정리", "주간 회의 준비", "결과 보고서 제출", "강의실 예약"];
  const closed = titles.map((title,i) => {
    const id = "98000000-0000-4000-8000-0000000001" + String(i).padStart(2,"0");
    return {...seedCase(true), id, dutyId:id, title};
  });
  const active = {...seedCase(false),title:"학기말 발표회 준비",dueOn:seoulToday()};
  const child = "초대장 발송";
  const overrides = new Map<string,Partial<SharedDuty>>(closed.map((row,i) => [row.id, {
    completedAt: i === 0 ? "2026-11-30T15:10:00Z" : `2026-11-${30-i}T11:00:00Z`,
    structure:{ section:i === 0 ? "예산·회계" : "교육 운영",workType:null,checklist:i === 0 ? [{title:"명세서 인쇄",workType:null}] : [] },
    completedByName:staffName,
  }]));
  overrides.set(active.id,{structure:{section:"행사 운영",workType:null,checklist:[
    {title:child,workType:null},{title:"현수막 게시",workType:null},
  ]},completedSubtasks:[{index:0,completedAt:"2026-11-30T14:10:00Z",completedByName:staffName}]});
  await page.route("**/rest/v1/rpc/portal_staff_duty_memo_read_v1", route =>
    route.fulfill({json:{stickers:[],memos:[]}}));
  const {commands}=await scenario(page,"staff",[active,...closed],{calendarOverrides:overrides,browserContext:page.context()});
  const sidebar = page.locator(".shared-calendar-sidebar");
  const widgets = sidebar.locator("[data-calendar-sidebar-widget]:visible");
  await expect(widgets).toHaveCount(4);
  expect(await widgets.evaluateAll(rows=>rows.map(row=>row.getAttribute("data-calendar-sidebar-widget"))))
    .toEqual(["memo","cooperation","shared","recurring"]);
  await expect(sidebar.getByRole("button",{name:"스티커 메모 열기"})).toHaveAttribute("aria-expanded","false");
  await expect(sidebar.locator(".shared-calendar-sidebar-settings > summary:visible, .duty-sticker-settings:visible")).toHaveCount(1);
  await expect(page.locator(".shared-calendar-scope-toolbar .calendar-shared-summary")).toHaveCount(0);
  await expect(page.locator(".shared-calendar-signal-filters")).toBeHidden();
  const positions = await widgets.evaluateAll(rows=>rows.map(row=>row.getBoundingClientRect().top));
  expect(positions[2]).toBeGreaterThan(positions[1]);
  await page.screenshot({path:info.outputPath("calendar.png")});
  await sidebar.screenshot({path:info.outputPath("sidebar.png")});
  await page.getByRole("button", {name:"목록·완료 체크", exact:true}).click();
  const log = page.locator(".duty-log");
  const rows = log.locator(".shared-duty-record");
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toContainText("강사비 정산");
  await expect(rows.first()).toContainText("2026-12-01");
  await expect(rows.nth(1)).toContainText(child);
  await expect(rows.nth(1)).toContainText(active.title);
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:info.outputPath("records.png")});
  const checkWidth=async()=>{
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
    expect(await log.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1);
  };
  await checkWidth();
  await log.getByRole("button",{name:/완료 기록 더 보기/}).press("Enter");
  await expect(rows).toHaveCount(10);
  await expect(rows.nth(8).locator("summary")).toBeFocused();
  const find=log.getByRole("searchbox");
  await find.fill("ㄱㅅㅂ");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("강사비 정산");
  await find.fill("명세서 인쇄");
  await expect(rows).toHaveCount(1);
  await find.fill(staffName);
  await log.getByLabel("완료 월").selectOption("2026-12");
  await expect(rows).toHaveCount(1);
  await log.getByLabel("기록 유형").selectOption("child");
  await expect(log.getByText("조건에 맞는 완료 기록이 없습니다.")).toBeVisible();
  await log.getByRole("button",{name:"완료 기록 검색 초기화"}).click();
  await expect(find).toBeFocused();
  await log.getByLabel("기록 유형").selectOption("child");
  await expect(rows).toHaveCount(1);
  await rows.first().locator("summary").press("Enter");
  await checkWidth();
  await rows.first().getByRole("button",{name:"업무 열기"}).click();
  const drawer=page.getByRole("dialog",{name:child,exact:true});
  await drawer.getByRole("button",{name:"닫기",exact:true}).click();
  await expect(rows.first().getByRole("button",{name:"업무 열기"})).toBeFocused();
  await expect(log.getByLabel("기록 유형")).toHaveValue("child");
  await log.getByRole("button",{name:"진행 중 1건"}).click();
  await expect(page.locator(".duty-active-heading")).toBeFocused();
  await page.getByRole("region",{name:"오늘",exact:true}).getByRole("button",{name:"업무 상세 보기 · "+active.title}).click();
  await page.getByRole("dialog",{name:active.title,exact:true}).getByRole("button",{name:"닫기",exact:true}).click();
  if (width < 900) {
    const archive = width === 320;
    const tab = page.getByRole("tab", {name:archive ? "공유 업무 보관함" : "공유 업무 지도",exact:true});
    const row = rows.first().locator("summary");
    if (!(await rows.first().evaluate(el => (el as HTMLDetailsElement).open))) await row.click();
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected","true");
    await expect(page).toHaveURL(url => url.searchParams.get("dutyPanel") === (archive ? "archive" : "map"));
    await page.reload();
    await expect(tab).toHaveAttribute("aria-selected","true");
  }
  expect(commands).toEqual([]);
});
