import { expect, test, type Page } from "@playwright/test";
import { backToToday, openTodaySection } from "./today-menu.fixture";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { scenario, seedCase } from "./staff-workflow-fixture";

const button = (page:Page,name:string) => page.getByRole("button",{name,exact:true});
const orbit = (page:Page) => page.getByRole("toolbar",{name:"메뉴",exact:true});

async function firstLevel(page: Page) {
  const menu = orbit(page);
  await menu.evaluate(async bar => {
    await Promise.allSettled(bar.getAnimations({subtree:true}).map(a => a.finished));
  });
  return menu.locator(".orbit-groups button").evaluateAll(buttons => buttons.map(button => {
    const {x, y, width, height} = button.getBoundingClientRect();
    return {x, y, width, height, fontSize: getComputedStyle(button).fontSize};
  }));
}

async function demo(page: Page) {
  const mine = {...seedCase(false),dueOn:seoulToday()};
  const id = "98000000-0000-4000-8000-000000000061";
  const late = {...mine, dutyId:id,id,title:"지난 업무 확인",dueOn:dutyDateAdd(mine.dueOn,-1)};
  const result=await scenario(page,"staff",[mine,late],{
    calendarOverrides:new Map([[mine.dutyId,{visibility:"private"}],[id,{visibility:"private"}]]),
  });
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  await expect(button(page,"메뉴 열기")).toBeEnabled();
  return result;
}

for(const width of [320,1149]){
  test("메뉴가 순서대로 펼쳐지고 1단은 고정되며 키보드로 단계를 돌아간다 · "+width, async ({page},info)=>{
    await page.setViewportSize({width,height:720});
    await page.emulateMedia({reducedMotion:width===320?"reduce":"no-preference"});
    await page.addInitScript(()=>{
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(frames,options){
        if(this.closest(".orbit-panel") && typeof options==="object")
          this.setAttribute("data-animation-delay",String(options.delay));
        return animate.call(this,frames,options);
      };
    });
    const {commands}=await demo(page);
    await expect(page.getByRole("link",{name:"캘린더 보기"})).toHaveAttribute("target","_blank");
    await expect(button(page,"업무 도우미")).toBeVisible();
    await expect(button(page,"새로고침")).toBeVisible();
    const stream = page.getByRole("region", { name: "업무 목록", exact: true });
    await expect(stream).toBeVisible();
    await expect(stream.locator(".mw-fold, .today-finished, .to-hidden, .today-history-switch")).toHaveCount(0);
    await expect(stream.getByRole("button",{name:/완료 내역|제외한 업무|완료한 업무/})).toHaveCount(0);
    await expect(stream.getByRole("button",{name:/ 완료$/}).first()).toBeEnabled();
    await expect(page.getByRole("progressbar",{name:"오늘 완료한 업무"})).toBeVisible();
    const open=button(page,"메뉴 열기");
    await expect(open).toHaveText("메뉴");
    const icon=open.locator('svg[aria-hidden="true"]');
    await expect(icon).toHaveCSS("width","44px");
    await expect(icon).toHaveCSS("height","44px");
    await expect(icon.locator("circle,rect")).toHaveCount(0);
    const initialIcon=await icon.boundingBox();
    await page.screenshot({path:info.outputPath("menu-"+width+".png")});
    await open.press("Enter");
    const group=button(page,"내 일정");
    await expect(group).toBeFocused();
    const close=button(page,"메뉴 닫기");
    await expect(close).toHaveText("닫기");
    expect(await close.locator("svg").boundingBox()).toEqual(initialIcon);
    const delays=await orbit(page).getByRole("button").evaluateAll(buttons=>buttons.map(b=>b.getAttribute("data-animation-delay")));
    expect(delays).toEqual(width===320?[null,null,null]:["0","60","120"]);
    const initial=await firstLevel(page);
    await page.keyboard.press("Enter");
    await expect(button(page,"내 업무 이동")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(button(page,"기한 경과 이동")).toBeFocused();
    expect(await firstLevel(page)).toEqual(initial);
    await page.screenshot({path:info.outputPath("orbit-"+width+".png")});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(group).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await open.click();
    await firstLevel(page);
    await button(page,"업무 관리").click();
    expect(await firstLevel(page)).toEqual(initial);
    for(const name of ["내가 맡은 일","완료 내역","임시 휴지통"]){
      await expect(button(page,name+" 이동")).toBeVisible();
    }
    await page.screenshot({path:info.outputPath("manage-"+width+".png")});
    await button(page,"완료 내역 이동").press("Enter");
    await expect(orbit(page)).toHaveCount(0);
    await expect(page.getByRole("group",{name:"완료 기간"})).toBeVisible();
    await backToToday(page);
    await expect(open).toBeFocused();
    await openTodaySection(page,"임시 휴지통");
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await open.click();
    await button(page,"협조·공유").click();
    expect(await firstLevel(page)).toEqual(initial);
    await button(page,"공유 업무 이동").click();
    await expect(page.locator(".today-shared")).toBeFocused();
    await open.click();
    await button(page,"내 일정").click();
    await button(page,"기한 경과 이동").click();
    await expect(page.locator(".today-late-preview")).toBeFocused();
    await open.click();
    await button(page,"내 일정").click();
    await button(page,"계획 이동").click();
    await expect(page.locator(".ta-analysis .ta-plan-item").first()).toBeVisible();
    await button(page,"뒤로가기").click();
    await expect(open).toBeFocused();
    expect(commands).toEqual([]);
  });
}

test("고정 창에서도 부채꼴 메뉴가 열리고 이동만으로 업무를 저장하지 않는다",async ({page},info)=>{
  await page.setViewportSize({width:390,height:700});
  const {commands}=await demo(page);
  // A same-origin test document lets Chromium load the pinned window's bundled font.
  await page.context().route("**/today-orbit-test.html",route=>route.fulfill({
    contentType:"text/html",body:"<!doctype html><html><body></body></html>",
  }));
  await page.evaluate(()=>{
    Object.defineProperty(window,"documentPictureInPicture",{configurable:true,
      value:{requestWindow:async()=>{
        const panel=window.open("/today-orbit-test.html","_blank","popup,width=320,height=650");
        await new Promise<void>(resolve=>window.addEventListener("orbit-ready",()=>resolve(),{once:true}));
        return panel;
      }}});
  });
  const popup=page.waitForEvent("popup");
  await button(page,"항상 위에 고정").click();
  const child=await popup;
  await child.setViewportSize({width:320,height:650});
  await child.waitForURL("**/today-orbit-test.html");
  await page.evaluate(()=>window.dispatchEvent(new Event("orbit-ready")));
  await button(child,"메뉴 열기").click();
  await button(child,"협조·공유").click();
  await expect(orbit(child)).toHaveCSS("position","absolute");
  await expect(button(child,"협조 업무 이동")).toBeFocused();
  await expect(button(child,"확인 대기 이동")).toHaveCount(0);
  await orbit(child).evaluate(async bar=>{await Promise.allSettled(bar.getAnimations({subtree:true}).map(a=>a.finished))});
  await child.screenshot({path:info.outputPath("orbit-pinned.png")});
  await button(child,"협조 업무 이동").click();
  await expect(child.locator(".today-cooperation")).toBeFocused();
  await openTodaySection(child,"완료 내역");
  await expect(child.getByRole("group",{name:"완료 기간"})).toBeVisible();
  await backToToday(child);
  await expect(button(child,"메뉴 열기")).toBeFocused();
  await button(child,"고정 해제").click();
  await expect(button(page,"메뉴 열기")).toBeVisible();
  expect(commands).toEqual([]);
});
