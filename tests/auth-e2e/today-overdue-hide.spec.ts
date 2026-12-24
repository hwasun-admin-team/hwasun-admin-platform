import { expect, test, type Page } from "@playwright/test";
import { backToToday, openTodaySection } from "./today-menu.fixture";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar } from "../../src/shared-staff-duty-api";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const url = "/?view=common-staff-duties&dutyWindow=today";
const key = (actor: string) => "hwasun:staff-duty-calendar-date:"+ids.project+":"+actor+":overdue-hidden";
const id = (n: number) => "98000000-0000-4000-8000-0000000005"+String(n).padStart(2,"0");
const date = (days: number) => dutyDateAdd(seoulToday(), -days);
const preview = (page: Page) => page.locator(".today-late-preview");
const minus = (days: number) => "목록에서 제외 · 매일 출입문 점검 · "+date(days);

async function setup(page: Page) {
  const duty = (n: number, title: string, days: number) => ({ ...seedCase(false), id:id(n), dutyId:id(n), title, dueOn:date(days) });
  const repeat = duty(1,"매일 출입문 점검",2);
  const dot = {
    id:id(5), caseId:id(4), dutyId:id(4), caseTitle:"교육원 겨울방학 프로그램", stepKey:seedStep.key,
    stepTitle:seedStep.title, dotKey:"room", dotTitle:"교육실별 수업 좌석 수와 보조기기 배치도 재확인", occurrenceOn:null,
    startOn:date(9), dueOn:date(8), requesterId:ids.operator, requesterName:managerName,
    assigneeId:ids.staff, assigneeName:staffName, note:"합성 요청", response:"", done:false,
    revision:1, canManage:false, canWork:true, metadata:emptyDutyMetadata, files:[], sharedFiles:[],
  };
  const {commands}=await scenario(page,"staff",[repeat, duty(2,"학습 자료 제출",6),duty(3,"회의 준비",4)], {
    calendarOverrides:new Map([[repeat.id,{ visibility:"private", calendar:{...defaultSharedDutyCalendar,recurring:true,repeat:"daily"} }]]),
    dotPlanRpc:(route,rpc)=>{
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      return route.fulfill({json:{rows:[dot]}});
    },
  });
  await page.goto(url);
  await expect(preview(page).getByRole("heading")).toContainText("5");
  return {dot,commands};
}

for(const width of [320,1149]) test("도우미가 메인과 같은 지연 업무와 원본을 조회한다 · "+width,async({page},info)=>{
  await page.setViewportSize({width,height:width===320?640:909});
  const {dot,commands}=await setup(page);
  const original=await preview(page).getByRole("link",{name:/교육실별/}).getAttribute("href");
  await page.getByRole("button",{name:"업무 도우미",exact:true}).click();
  const input=page.getByRole("textbox",{name:"도우미에게 입력"});
  await input.fill("기한 지난 업무 보여줘");
  await input.press("Enter");
  await expect(page.locator(".ta-reply")).toContainText("기한 지난 업무 5건");
  const row=page.locator(".ta-agenda").filter({hasText:dot.dotTitle});
  expect(original).toBeTruthy();
  await expect(row).toHaveAttribute("href",original!);
  expect(await page.locator(".ta-agenda, .ta-reply").evaluateAll(els=>els.every(e=>e.scrollWidth<=e.clientWidth+1))).toBe(true);
  await page.screenshot({path:info.outputPath("query-"+width+".png")});
  await input.fill("오늘 마감인 협조만 보여줘");
  await input.press("Enter");
  await expect(page.locator(".ta-reply")).toContainText("오늘 마감인 협조 0건");
  await input.fill("지난달 완료한 업무 찾아줘");
  await input.press("Enter");
  await expect(page.locator(".ta-reply")).toContainText("지난달 완료한 업무 0건");
  expect(commands).toHaveLength(0);
});

test("기한 지난 목록의 협조는 요약 확인 후 개인 목록에서만 제거하고 다시 열어 복원한다", async ({page}, info)=>{
  await page.setViewportSize({width:320,height:700});
  const {dot,commands}=await setup(page);
  const list=preview(page);
  const trigger=list.getByRole("button",{name:/목록에서 제외 · 교육실별/});
  const dialog=page.getByRole("alertdialog");
  const storage=(actor:string)=>page.evaluate(k=>localStorage.getItem(k),key(actor));
  await trigger.press("Enter");
  await expect(dialog).toContainText(dot.dotTitle);
  await expect(dialog).toContainText(managerName);
  await expect(dialog).toContainText("8일 경과");
  await expect(dialog).toContainText("내 캘린더");
  expect(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth && node.getBoundingClientRect().right<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("overdue-confirm.png")});
  await dialog.getByRole("button",{name:"취소"}).click();
  await expect(trigger).toBeFocused();
  expect(await storage(ids.staff)).toBeNull();
  await trigger.click();
  await dialog.getByRole("button",{name:"제거",exact:true}).click();
  await expect(list.getByRole("heading")).toContainText("4");
  await expect(trigger).toHaveCount(0);
  expect(await storage(ids.staff)).toBe(JSON.stringify([dot.dueOn+":dot:"+dot.id]));
  expect(await storage(ids.operator)).toBeNull();
  await page.reload();
  await expect(list.getByRole("heading")).toContainText("4");
  await expect(list.getByRole("button",{name:/제외한 업무/})).toHaveCount(0);
  await openTodaySection(page, "임시 휴지통");
  await expect(page.getByRole("heading",{name:"제외한 업무 1건"})).toBeVisible();
  await expect(page.getByRole("button",{name:/삭제한 업무/})).toHaveCount(0);
  const cooperation = page.getByRole("region", {name:"협조 업무", exact:true});
  await cooperation.getByRole("button",{name:/복원 · 교육실별/}).click();
  await expect(page.getByText("제외한 업무가 없습니다.",{exact:true})).toBeVisible();
  await backToToday(page);
  await expect(trigger).toBeVisible();
  await expect(list.getByRole("heading")).toContainText("5");
  expect(commands).toEqual([]);
});

test("전체 보기에서 반복 회차별로 제거하고 다른 창에서 복원한 내역을 즉시 반영한다",async({page,context})=>{
  const {commands}=await setup(page);
  await preview(page).getByRole("button",{name:"전체 보기"}).click();
  const panel=page.locator(".tt-late");
  const trigger=panel.getByRole("button",{name:minus(1)});
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(trigger).toBeVisible();
  await trigger.click();
  await page.getByRole("alertdialog").getByRole("button",{name:"제거",exact:true}).click();
  await expect(trigger).toHaveCount(0);
  await expect(panel.getByRole("button",{name:minus(2)})).toBeVisible();
  await context.route("**/test-other-tab.html",route=>route.fulfill({contentType:"text/html",body:"<!doctype html>"}));
  const other=await context.newPage();
  await other.goto("/test-other-tab.html");
  await other.evaluate(k=>localStorage.removeItem(k),key(ids.staff));
  await other.close();
  await expect(trigger).toBeVisible();
  await expect(panel.getByRole("button",{name:/제외한 업무/})).toHaveCount(0);
  expect(commands).toEqual([]);
});

test("고정 창에서 마감 목록을 제외하고 고정을 풀어도 반영된다",async({page})=>{
  const {commands}=await setup(page);
  await page.evaluate(()=>{
    Object.defineProperty(window,"documentPictureInPicture",{configurable:true,value:{
      requestWindow:async()=>window.open("about:blank","_blank","popup,width=320,height=660"),
    }});
  });
  const opened=page.waitForEvent("popup");
  await page.getByRole("button",{name:"항상 위에 고정"}).click();
  const floating=await opened;
  await preview(floating).getByRole("button",{name:/목록에서 제외 · 회의 준비/}).click();
  await floating.getByRole("alertdialog").getByRole("button",{name:"제거",exact:true}).click();
  await expect(preview(floating).getByRole("heading")).toContainText("4");
  await floating.getByRole("button",{name:"고정 해제"}).click();
  await expect(preview(page).getByRole("heading")).toContainText("4");
  expect(commands).toEqual([]);
});
