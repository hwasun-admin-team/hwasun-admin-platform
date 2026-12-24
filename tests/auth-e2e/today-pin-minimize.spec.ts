import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase } from "./staff-workflow-fixture";

// Only a recurring duty has an unfinished confirmation to carry between windows.
const recurring = (today: string) => ({
  visibility:"private", calendar:{ importance:"normal", color:null, startOn:today, recurring:true, repeat:"daily" },
} as const);

async function openToday(page:Page, width:number){
  await page.setViewportSize({width,height:780});
  const task = { ...seedCase(false), title: "오늘 고정할 업무", dueOn: seoulToday() };
  const { commands } = await scenario(page, "staff", [task], {
    browserContext: page.context(),
    calendarOverrides: new Map([[task.dutyId, recurring(task.dueOn)]]),
  });
  await page.context().route("**/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({ json: { cases: [] } }));
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  const panel=page.getByRole("region",{name:"오늘 내 업무 타임라인",exact:true});
  await panel.getByRole("button",{name:task.title+" 완료",exact:true}).click();
  const choice=panel.getByRole("button",{name:"반복 종료 및 완료",exact:true});
  await expect(choice).toBeVisible();
  return { panel, choice, commands };
}

test("두 창이 함께 숨겨질 때만 한 번 복귀를 시도하고 선택한 업무를 독립 창으로 가져온다", async ({ page, context }) => {
  const { panel, choice, commands } = await openToday(page,1149);
  const original = await panel.elementHandle();
  if (!original) throw new Error("오늘의 업무 창이 없습니다.");
  await page.clock.install();
  await page.evaluate(() => {
    let pip: Window | null = null;
    Object.defineProperty(window, "documentPictureInPicture", { configurable: true, value: {
      get window() { return pip?.closed ? null : pip; },
      requestWindow: async () => {
        const child = window.open("about:blank", "_blank", "popup,width=380,height=650")!;
        pip = child;
        let calls = 0;
        child.focus = () => { child.document.body.dataset.focusCalls = String(++calls); };
        child.document.body.dataset.focusCalls = "0";
        return child;
      },
    } });
  });
  const popup = page.waitForEvent("popup");
  await panel.getByRole("button",{name:"항상 위에 고정"}).click();
  const floating = await popup;
  await expect(panel).toBeHidden();
  await expect(floating.getByRole("button",{name:"반복 종료 및 완료",exact:true})).toBeVisible();
  const visibility = (state: "host" | "both" | "restored") => page.evaluate(mode => {
    const child = (window as Window & {documentPictureInPicture?:{window:Window}}).documentPictureInPicture?.window;
    if (!child) throw new Error("고정 창이 없습니다.");
    function set(doc: Document, hidden: boolean) {
      Object.defineProperties(doc, {
        hidden: { configurable:true, value:hidden },
        visibilityState: { configurable:true, value:hidden ? "hidden" : "visible" },
      });
    }
    set(document,mode !== "restored");
    set(child.document,mode === "both");
    document.dispatchEvent(new Event("visibilitychange"));
    if (mode === "both") child.document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  const body = floating.locator("body");
  await visibility("host");
  await page.clock.runFor(1000);
  await expect(body).toHaveAttribute("data-focus-calls","0");
  await visibility("restored");
  await visibility("both");
  await page.clock.runFor(1000);
  await expect(body).toHaveAttribute("data-focus-calls","1");
  expect(context.pages()).toHaveLength(2);
  await visibility("restored");
  await page.bringToFront();
  const recover = page.getByRole("button",{name:"고정 해제하고 이 창에서 보기", exact:true});
  await recover.click();
  await expect.poll(()=>floating.isClosed()).toBe(true);
  await expect(panel).toBeVisible();
  expect(await original.evaluate(el=>el.isConnected)).toBe(true);
  await expect(choice).toBeVisible();
  await expect(panel.getByRole("button",{name:"항상 위에 고정", exact:true})).toHaveAttribute("aria-pressed","false");
  await expect(recover).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
  expect(commands).toHaveLength(0);
});

test("독립 창에서 고정한 뒤 캘린더를 최소화해도 업무가 남고 고정 창을 다시 찾는다",async ({page,context,browserName},info)=>{
  test.skip(browserName!=="chromium","Chromium 창 상태 확인용");
  const task = { ...seedCase(false), title:"독립 창에 남을 업무", dueOn:seoulToday() };
  const {commands} = await scenario(page,"staff",[task],{browserContext:context,
    calendarOverrides:new Map([[task.dutyId,recurring(task.dueOn)]])});
  await context.route("**/rest/v1/rpc/portal_staff_workflow_list_v1",r=>r.fulfill({json:{cases:[]}}));
  await page.reload();
  const opened=context.waitForEvent("page");
  await page.getByRole("link",{name:"오늘의 업무",exact:true}).click();
  const host=await opened;
  await host.getByRole("button",{name:task.title+" 완료",exact:true}).click();
  const item=host.getByRole("button",{name:"반복 종료 및 완료",exact:true});
  await expect(item).toBeVisible();
  expect(await host.evaluate(()=>window.opener===null)).toBe(true);
  test.skip(!await host.evaluate(()=>"documentPictureInPicture" in window),"Document PiP 미지원");
  await host.getByRole("button",{name:"항상 위에 고정"}).click();
  const find=host.getByRole("button",{name:"고정 창 찾기",exact:true});
  await expect(find).toBeVisible();
  await host.screenshot({path:info.outputPath("today-independent.png")});
  const status=()=>host.evaluate(()=>{
    const pip=(window as Window & {documentPictureInPicture?:{window:Window|null}}).documentPictureInPicture?.window;
    return pip && !pip.closed && !pip.document.hidden && pip.document.querySelector(".today-save")?.textContent==="반복 종료 및 완료";
  });
  const session=await context.newCDPSession(page);
  const {windowId}=await session.send("Browser.getWindowForTarget");
  try {
    await session.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"minimized"}});
    await expect.poll(async()=>(await session.send("Browser.getWindowBounds",{windowId})).bounds.windowState).toBe("minimized");
    await expect.poll(status).toBe(true);
    await find.click();
    await expect.poll(status).toBe(true);
    await host.getByRole("button",{name:"고정 해제하고 이 창에서 보기"}).click();
    await expect(item).toBeVisible();
  } finally {
    await session.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"normal"}});
    await session.detach();
  }
  expect(commands).toHaveLength(0);
});

test("고정 실패 시 독립 창에서 선택을 유지하며 안내를 닫은 뒤 캘린더를 열 수 있다",async ({page},info)=>{
  const {panel,choice,commands}=await openToday(page,320);
  await page.evaluate(()=>Object.defineProperty(window, "documentPictureInPicture",{configurable:true,value:undefined}));
  await panel.getByRole("button",{name:"항상 위에 고정"}).click();
  await expect(panel.getByRole("status").filter({hasText:"고정할 수 없습니다"})).toBeVisible();
  await expect(choice).toBeVisible();
  await page.screenshot({path:info.outputPath("today-320.png")});
  await panel.getByRole("button",{name:"고정 안내 닫기",exact:true}).press("Enter");
  await expect(panel.getByRole("button",{name:"항상 위에 고정",exact:true})).toBeFocused();
  await expect(choice).toBeVisible();
  const original=page.url();
  const calendarLink=panel.getByRole("link",{name:"캘린더 보기",exact:true});
  await expect(calendarLink).toHaveAttribute("href",/[?&]dutyWindow=calendar(?:&|$)/);
  const popup=page.waitForEvent("popup");
  await calendarLink.press("Enter");
  const calendar=await popup;
  await expect(calendar).toHaveURL(/[?&]dutyWindow=calendar(?:&|$)/);
  await expect(calendar.getByRole("region",{name:"업무 캘린더",exact:true})).toBeVisible();
  await expect(page).toHaveURL(original);
  await expect(choice).toBeVisible();
  expect(commands).toHaveLength(0);
  expect(page.context().pages()).toHaveLength(2);
});

test("오늘의 업무 독립 창을 최소화한 후에도 사용자 선택과 고정 창이 유지된다", async({page,browserName},info)=>{
  test.skip(browserName!=="chromium","Chromium 창 상태 확인용");
  const {panel}=await openToday(page,1149);
  await page.screenshot({path:info.outputPath("today-1149.png")});
  test.skip(!await page.evaluate(()=>"documentPictureInPicture" in window),"Document PiP 미지원");
  await panel.getByRole("button",{name:"항상 위에 고정"}).click();
  await expect(panel).toBeHidden();
  const status=()=>page.evaluate(()=>{
    const pip = (window as Window & {documentPictureInPicture?:{window: Window | null}}).documentPictureInPicture?.window;
    return pip && !pip.closed ? {
      visible:pip.document.visibilityState,
      confirming:pip.document.querySelector(".today-save")?.textContent==="반복 종료 및 완료",
      state:pip.document.querySelector('.today-pin')?.getAttribute('aria-pressed'),
    } : null;
  });
  const pinned={visible:"visible",confirming:true,state:"true"};
  await expect.poll(status).toEqual(pinned);
  const session=await page.context().newCDPSession(page);
  const {windowId}=await session.send("Browser.getWindowForTarget");
  try{
    await session.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"minimized"}});
    await expect.poll(async()=>(await session.send("Browser.getWindowBounds",{windowId})).bounds.windowState).toBe("minimized");
    // Edge can keep the opener document "visible" while its PiP is showing.
    // Check the actual browser window state above, and the floating view separately.
    const targets = await session.send("Target.getTargets");
    const floating = targets.targetInfos.find(t=>t.type==="page" && t.title==="오늘 내 업무");
    expect(floating).toBeDefined();
    const win = await session.send("Browser.getWindowForTarget",{targetId:floating!.targetId});
    expect(win.windowId).not.toBe(windowId);
    expect(win.bounds.windowState).toBe("normal");
    await expect.poll(status).toEqual(pinned);
  }finally{
    await session.send("Browser.setWindowBounds",{windowId,bounds:{windowState:"normal"}});
    await session.detach();
  }
  await expect.poll(status).toEqual(pinned);
});
