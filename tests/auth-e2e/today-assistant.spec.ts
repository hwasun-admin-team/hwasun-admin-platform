import { test, expect, type Page } from "@playwright/test";
import { scenario, seedCase } from "./staff-workflow-fixture";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";

const today = seoulToday();
const task = { ...seedCase(false), title: "수업 출석부 대조", dueOn: today };
async function setup(page: Page) {
  await scenario(page, "staff", [task], {
    calendarOverrides: new Map([[task.dutyId, { visibility:"private" }]]),
  });
  const writes: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({ json: { cases: [] } }));
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
    writes.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:"98000000-0000-4000-8000-000000000345"}});
  });
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  return writes;
}
async function send(page: Page, text: string) {
  const input = page.getByRole("textbox", {name:"도우미에게 입력"});
  await input.fill(text);
  await input.press("Enter");
}
const openChat = (page: Page) => page.getByRole("button", {name:"업무 도우미",exact:true}).click();
const review = (page: Page) => page.getByRole("button",{name:"등록 화면에서 검토"}).click();
const heading = (page: Page) => page.getByRole("textbox", {name:"업무 명",exact:true});
const save = (page: Page) => page.getByRole("dialog",{name:"새 업무"}).getByRole("button",{name:"저장",exact:true}).click();

for (const width of [320,1149]) test("오늘 조회, 원본 검색, 제목과 일정 수정, 등록 전 검토 " + width, async ({page},info) => {
  await page.setViewportSize({width,height:width===320 ? 586 : 909});
  const writes = await setup(page);
  await openChat(page);
  const input = page.getByRole("textbox",{name:"도우미에게 입력"});
  await expect(input).toBeFocused();
  await page.screenshot({path:info.outputPath("welcome-"+width+".png")});
  await page.getByRole("button",{name:"남은 업무",exact:true}).click();
  await expect(page.locator(".ta-agenda")).toContainText(task.title);
  await send(page, "출석부 업무 찾아줘");
  const source = page.getByRole("button",{name:/수업 출석부 대조.*새 초안/}).first();
  await expect(source).toBeVisible();
  if (width===320) await send(page,"첫 번째로 내일 점 업무 만들어줘");
  else await source.click();
  await send(page,"내일로 바꿔줘");
  await send(page,"오후 3시로 변경");
  await send(page,"제목을 자료 검토로 변경");
  await send(page,"띠 업무로 변경");
  const card = page.locator(".ta-preview");
  await expect(card).toContainText("자료 검토");
  await expect(card).toContainText("15:00");
  await expect(card).toContainText(dutyDateAdd(today,1));
  await expect(card.getByRole("button",{name:"띠 업무"})).toHaveAttribute("aria-pressed","true");
  await send(page,"오늘 다른 일 점 업무 등록");
  await page.getByRole("button",{name:"기존 초안 유지"}).click();
  await input.fill("입력 중인 문장");
  await page.getByRole("button",{name:/^뒤로가기/}).click();
  await openChat(page);
  await expect(input).toHaveValue("입력 중인 문장");
  await input.clear();
  await expect(card).toContainText("자료 검토");
  await page.screenshot({path:info.outputPath("preview-"+width+".png")});
  expect(await page.locator(".today-assistant, .ta-thread, .ta-compose, .ta-preview").evaluateAll(els=>els.every(e=>e.scrollWidth<=e.clientWidth+1))).toBe(true);
  await review(page);
  await expect(heading(page)).toHaveValue("자료 검토");
  await expect(page.locator(".shared-duty-calendar-drawer[open]")).toContainText("비공개");
  await heading(page).press("Escape");
  await expect(page.getByRole("alertdialog",{name:"작성 중인 변경"})).toContainText("저장하고 닫을까요?");
  await page.keyboard.press("Escape");
  await expect(heading(page)).toHaveValue("자료 검토");
  expect(writes).toEqual([]);
  await save(page);
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({op:"create",title:"자료 검토",assigneeId:task.assigneeId,visibility:"private",
    dueOn:dutyDateAdd(today,1),calendar:{importance:"high",startTime:"15:00",recurring:false}});
  expect(writes[0]).not.toHaveProperty("referenceFiles");
  expect(writes[0]).not.toHaveProperty("coAssigneeIds");
});

test("고정 창에서 문장으로 만든 점 업무 초안을 독립 창에서 검토하고 한 번만 저장한다",async ({page}) => {
  const writes = await setup(page);
  await page.evaluate(() => {
    Object.defineProperty(window,"documentPictureInPicture",{configurable:true,value:{
      requestWindow:async () => window.open("about:blank","_blank","popup,width=370,height=630"),
    }});
  });
  const popup = page.waitForEvent("popup");
  await page.getByRole("button",{name:"항상 위에 고정"}).click();
  const pip = await popup;
  await openChat(pip);
  await pip.getByRole("button",{name:"내일 오후 2시 서류 확인 점 업무 등록"}).click();
  await expect(pip.locator(".ta-preview")).toContainText("14:00");
  await expect(pip.locator(".ta-compose")).toBeInViewport();
  expect(await pip.locator(".ta-thread").evaluate(node => node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
  const closed = pip.waitForEvent("close");
  await review(pip);
  await closed;
  await expect(heading(page)).toHaveValue("서류 확인");
  expect(writes).toEqual([]);
  await save(page);
  await expect.poll(()=>writes.length).toBe(1);
  expect(writes[0]).toMatchObject({op:"create",title:"서류 확인",visibility:"private",
    dueOn:dutyDateAdd(today,1),calendar:{importance:"low",startTime:"14:00"}});
});

test("Chrome 화면 속 화면에서 입력하던 초안이 독립 창의 편집기로 넘어간다", async ({page}) => {
  const writes = await setup(page);
  test.skip(!await page.evaluate(()=>"documentPictureInPicture" in window),"Document PiP 미지원");
  await openChat(page);
  await send(page, "내일 오후 2시 회의 준비 띠 업무 등록");
  await page.getByRole("button",{name:"항상 위에 고정",exact:true}).click();
  await expect(page.locator(".today-pin-placeholder")).toBeVisible();
  const pinned = (action:"check"|"dot"|"review") => page.evaluate(mode=>{
    const win = (window as Window & { documentPictureInPicture?:{window:Window|null} }).documentPictureInPicture?.window;
    if (!win || win.closed) return;
    const panel = win.document.querySelector<HTMLElement>(".ta-preview");
    if (!panel) return;
    const buttons = Array.from(panel.querySelectorAll("button"));
    const dot = buttons.find(node=>node.textContent==="점 업무");
    const review = buttons.find(node=>node.textContent==="등록 화면에서 검토");
    const status = { title:panel.querySelector("strong")?.textContent, display:win.getComputedStyle(panel).display,
      dot:dot?.getAttribute("aria-pressed"), ready:!!review && !review.disabled };
    if (mode==="dot") dot?.click();
    if (mode==="review") review?.click();
    return status;
  },action);
  await expect.poll(()=>pinned("check")).toMatchObject({title:"회의 준비",display:"grid",dot:"false",ready:true});
  await pinned("dot");
  await expect.poll(()=>pinned("check")).toMatchObject({dot:"true",ready:true});
  await pinned("review");
  await expect(heading(page)).toHaveValue("회의 준비");
  await expect(page.locator(".shared-duty-register-shapes").getByRole("button",{name:"점 업무",exact:true})).toHaveAttribute("aria-pressed","true");
  expect(writes).toEqual([]);
});
