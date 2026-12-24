import { test, expect, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { createEmptyDutyPlan } from "../../src/staff-duty-model";
import type { SharedDutyCommand } from "../../src/shared-staff-duty-api";
import type { WorkflowMapCase } from "../../src/staff-workflow-map";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, activeId, seedCase } from "./staff-workflow-fixture";
import { enterSetting, applySetting } from "./staff-duty-editor-helper";

const own = createEmptyDutyPlan().domains.find(row => row.id === "education")!.title;
const other = "공통 업무";
const trip = "12월 체험학습 준비";
const title = "버스 예약 확인";
const stage = { key: "bus", title: "교통 준비", status: "active" as const, position: 1, materialCount: 0, dots: [] };
function parent(index: number, section: string, extra: Partial<WorkflowMapCase> = {}): WorkflowMapCase {
  return {
    id: "98000000-0000-4000-8000-" + String(index).padStart(12, "0"), title: trip, section,
    assigneeId: ids.staff, assigneeName: "합성 담당자", startOn: null, dueOn: "2026-12-23",
    status: "open", revision: 7, completedAt: null, archiveClass: null, expenditure: null, recurring: false,
    purchaseLinked: false, canEdit: true, materialCount: 0, rollupMaterialCount: 0, stages: [stage], ...extra,
  };
}

async function open(page: Page, extra:WorkflowMapCase[] = [], shape: "점 업무" | "띠 업무" = "점 업무") {
  const records = [
    parent(1, other, { stages: [stage, { ...stage, key:"skip", title:"제외된 이동", status:"skipped", position:2 }] }),
    parent(2, own, { stages: [{ ...stage, key:"pay", title:"교통비 정산" }] }),
    parent(3, "읽기 전용 분류", { title:"권한 밖 업무", canEdit:false }),
    parent(4, own, { title:"이미 종료", status:"closed" }),
    parent(5, own, { title:"생략 단계뿐", stages:[{ ...stage, status:"not_applicable" }] }),
    ...extra,
  ];
  const writes: SharedDutyCommand[] = [];
  await scenario(page, "staff", []);
  if (shape === "띠 업무") {
    // This fixture has no published board procedures. Resolve the optional read
    // as empty rather than treating an unhandled RPC as a broken procedure.
    await page.route("**/rest/v1/rpc/portal_staff_workflow_procedure_list_v1", route =>
      route.fulfill({json:{procedures:[]}}));
    await page.reload();
  }
  let maps = 0;
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route => {
    maps++;
    return route.fulfill({json:{cases:records, links:[]}});
  });
  await page.route(/\/rpc\/portal_staff_duty_(?:create_link|command)_v1$/, route => {
    writes.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:activeId,revision:1}});
  });
  await page.getByRole("button", {name:"이 날짜에 업무 등록", exact:true}).click();
  const editor = page.getByRole("dialog", { name:"새 업무", exact:true });
  const name = editor.getByRole("textbox", {name:"업무 명",exact:true});
  await name.fill(title);
  await editor.getByRole("button", {name:shape,exact:true}).click();
  return {editor, records, writes, maps: () => maps};
}

async function capture(editor: Locator, name: string) {
  const directory = process.env.CALENDAR_EDITOR_SCREENSHOTS;
  if (directory) await editor.screenshot({ path: join(directory, name + ".png") });
}

test("a single action can be saved directly, without completing a wizard or opening the workflow map", async ({page}) => {
  await page.setViewportSize({width:360,height:760});
  const { editor, writes, maps } = await open(page);
  const initial = maps();
  const nav = editor.getByRole("navigation", {name:"등록 순서"});
  await expect(nav.getByRole("button")).toHaveText(["1기본","2분류","3일정","4구성","5담당","6지출","7메모"]);
  await expect(editor).toContainText("한 번에 끝낼 일");
  await capture(editor,"점-기본");
  await editor.getByRole("button",{name:"저장", exact:true}).click();
  await expect(editor).toHaveCount(0);
  expect(maps()).toBe(initial);
  expect(writes).toEqual([expect.objectContaining({op:"create", title, visibility:"private", calendar:expect.objectContaining({importance:"low"})})]);
  expect(writes[0]).not.toHaveProperty("linkToStage");
});

test("search spans categories, protects names and counts, and submits only explicit parent and stage IDs", async ({page}) => {
  await page.setViewportSize({width:1149,height:909});
  const {editor, writes, records} = await open(page);
  const nav = editor.getByRole("navigation", {name:"등록 순서"});
  await nav.getByRole("button",{name:/2단계 분류/}).press("Enter");
  await editor.getByRole("combobox",{name:"대분류(선택)",exact:true}).selectOption(own);
  await editor.getByRole("radio",{name:"부업무",exact:true}).check();
  await capture(editor,"분류");
  await editor.getByRole("button",{name:"적용 후 다음",exact:true}).click();
  await expect(editor.getByRole("heading", {name:"일정·반복"})).toBeFocused();
  await nav.getByRole("button",{name:/4단계 구성 · 체크리스트/}).click();
  const picker = editor.getByRole("group",{name:"상위 업무 연결"});
  const groups = picker.locator("summary");
  await expect(groups).toHaveCount(2);
  await expect(groups.first()).toContainText(own);
  await expect(groups.first()).toContainText("1건");
  await expect(picker).not.toContainText(/권한 밖|읽기 전용|이미 종료|생략 단계뿐|제외된 이동/);
  const search = picker.getByRole("searchbox");
  await capture(editor,"구성");
  await search.fill("권한 밖");
  await expect(picker.getByText("일치하는 업무가 없습니다.",{exact:false})).toBeVisible();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.fill("ㅊㅎㅎㅅ 교통 준비");
  await search.press("Enter");
  await expect(groups).toHaveCount(2);
  await expect(picker.getByRole("button",{name:new RegExp(own + ".*" + trip + ".*교통비 정산")})).toBeVisible();
  await picker.getByRole("button",{name:new RegExp(other + ".*" + trip + ".*교통 준비")}).click();
  await expect(picker).not.toContainText("제외된 이동");
  await applySetting(editor);
  await expect(picker.getByRole("button",{name:/교통 준비/})).toBeFocused();
  await picker.getByRole("button",{name:/교통 준비/}).press("Enter");
  await capture(editor,"다른분류-연결");
  await editor.getByRole("button",{name:"체크 항목 추가"}).click();
  await editor.getByLabel("체크 항목 1",{exact:true}).fill("탑승 명단 전달");
  await applySetting(editor);
  await enterSetting(editor,"parent");
  await picker.getByRole("button",{name:"연결 해제"}).click();
  await editor.getByRole("button",{name:"취소",exact:true}).click();
  await expect(editor.locator('[data-editor-row="parent"]')).toContainText(trip);
  expect(writes).toEqual([]);
  await editor.getByRole("button",{name:"저장", exact:true}).click();
  await expect(editor).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({op:"create",title,visibility:"private",assigneeId:ids.staff,
    structure:{section:own,workType:"secondary",checklist:[{title:"탑승 명단 전달",childKind:"dot"}]},
    linkToStage:{caseId:records[0].id,stepKey:"bus",expectedRevision:7,kind:"dot"}});
});

test("a new band can join a parent on a narrow screen and keep the link with or without its own timeline",async ({page}) => {
  await page.setViewportSize({width:320,height:568});
  const {editor,writes,maps,records} = await open(page,[],"띠 업무");
  const before = maps();
  const name = "체험학습 버스 계약";
  await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill(name);
  const config = editor.getByRole("navigation",{name:"등록 순서"}).getByRole("button",{name:/4단계 구성/});
  await config.press("Enter");
  const disclosure = editor.locator("summary").filter({hasText:"상위 업무와 단계 연결"});
  await expect(disclosure).toBeVisible();
  await expect(editor.getByRole("heading",{name:"이 업무의 단계",exact:true})).toBeVisible();
  await expect(editor).toContainText("단계 없이도 상위 업무에 연결할 수 있어요.");
  await expect(editor.getByRole("button",{name:"절차 다시 조회"})).toHaveCount(0);
  await capture(editor,"띠-구성-320");
  const actions = editor.locator(".duty-editor-section-actions");
  const visibleBottom = (await actions.boundingBox())!.y;
  const modes = editor.getByRole("group",{name:"업무 시작 방식"});
  for (const control of [disclosure,modes]) {
    const box = (await control.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(visibleBottom + 1);
    expect(await control.evaluate(element => {
      const {left,top,width,height} = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(left+width/2,top+height/2));
    })).toBe(true);
  }
  expect(maps()).toBe(before);
  await disclosure.press("Enter");
  const picker = editor.getByRole("group",{name:"상위 업무 연결"});
  const search = picker.getByRole("searchbox");
  await expect(search).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(search).toBeFocused();
  await search.fill("교통준비");
  await picker.getByRole("button",{name:new RegExp(other + ".*" + trip)}).click();
  await picker.getByRole("button",{name:/교통 준비/}).click();
  await expect(disclosure).toContainText("선택함");
  await capture(editor,"띠-단계확인-320");
  await modes.getByRole("button",{name:"새로 설계"}).click();
  await editor.getByRole("button",{name:"단계 설정 해제",exact:true}).click();
  await expect(picker.getByText("진행 단계 · 교통 준비",{exact:true})).toBeVisible();
  await applySetting(editor);
  await expect(editor.locator('[data-editor-row="stages"]')).toContainText("교통 준비");
  expect(maps()).toBe(before+1);
  expect(writes).toEqual([]);
  await editor.getByRole("button",{name:"저장",exact:true}).click();
  await expect(editor).toHaveCount(0);
  expect(writes).toMatchObject([{title:name,visibility:"private",calendar:{importance:"high"},
    linkToStage:{caseId:records[0].id,stepKey:"bus",expectedRevision:7,kind:"band"}}]);
});

test("returning from a similar parent keeps the expanded list, exact button and unfinished work",async ({page}) => {
  await page.setViewportSize({width:360,height:620});
  const extra = Array.from({length:6},(_,index)=>parent(21+index,other,{
    title:"체험학습 준비 "+(index+1)+"회차", stages:[stage,{...stage,key:"cost",position:2,title:"마지막 정산"}],
  }));
  const {editor,writes} = await open(page,extra);
  await enterSetting(editor,"parent");
  await editor.getByRole("button",{name:"체크 항목 추가"}).click();
  const detail = editor.getByRole("textbox",{name:"체크 항목 1",exact:true});
  await detail.fill("예약서 확인");
  const picker = editor.getByRole("group",{name:"상위 업무 연결"});
  await picker.locator("summary").filter({hasText:other}).click();
  await picker.getByRole("button",{name:/더 보기/}).click();
  await expect(picker.getByRole("button",{name:/체험학습 준비 4회차/})).toBeFocused();
  const last = picker.getByRole("button",{name:/체험학습 준비 6회차/});
  await last.press("Enter");
  await picker.getByRole("button",{name:"목록으로"}).press("Enter");
  await expect(last).toBeFocused({timeout:1800});
  await expect(last).toBeInViewport();
  await last.press("Enter");
  await picker.getByRole("button",{name:/교통 준비/}).press("Escape");
  await expect(last).toBeFocused();
  await expect(detail).toHaveValue("예약서 확인");
  await picker.getByRole("searchbox").fill("5회차 마지막정산");
  await expect(picker.getByRole("button",{name:/체험학습 준비 5회차.*마지막 정산/})).toBeVisible();
  await expect(editor.getByRole("navigation",{name:"등록 순서"}).getByRole("button",{name:/4단계 구성/})).toBeVisible();
  expect(writes).toEqual([]);
});

test("an obsolete or newly inaccessible parent requires a fresh decision before applying", async ({page}) => {
  const {editor, records, writes} = await open(page);
  await enterSetting(editor,"parent");
  const picker = editor.getByRole("group",{name:"상위 업무 연결"});
  await picker.getByRole("searchbox").fill("교통준비");
  await picker.getByRole("button",{name:new RegExp(other + ".*" + trip)}).click();
  await picker.getByRole("button",{name:/교통 준비/}).click();
  await applySetting(editor);
  records[0].canEdit = false;
  await enterSetting(editor,"parent");
  await expect(picker.getByRole("alert")).toContainText("다시 찾거나");
  await expect(picker).not.toContainText(trip);
  await applySetting(editor);
  await expect(picker.getByRole("button",{name:"다시 찾기"})).toBeFocused();
  await editor.getByRole("button",{name:"취소",exact:true}).click();
  const summary = editor.locator('[data-editor-row="parent"]');
  await expect(summary).not.toContainText(trip,{timeout:1500});
  await expect(summary).toContainText("연결 다시 확인");
  await expect(editor.getByRole("button",{name:"저장",exact:true})).toBeDisabled();
  await enterSetting(editor,"parent");
  await expect(picker.getByRole("alert")).toBeVisible();
  await picker.getByRole("button",{name:"다시 찾기"}).click();
  await applySetting(editor);
  await expect(picker.getByRole("searchbox")).toBeFocused({timeout:1800});
  await picker.getByRole("button",{name:"변경 취소"}).click();
  await picker.getByRole("button",{name:"연결 해제"}).click();
  await applySetting(editor);
  await expect(editor.locator('[data-editor-row="parent"]')).toContainText("단독 업무");
  expect(writes).toEqual([]);
});

test("a rejected link stays unresolved through cancel, retry and explicit stage reselection", async ({page}) => {
  const {editor,records,writes} = await open(page);
  const picker = editor.getByRole("group",{name:"상위 업무 연결"});
  await enterSetting(editor,"parent");
  await picker.getByRole("searchbox").fill("교통준비");
  await picker.getByRole("button",{name:new RegExp(other + ".*" + trip)}).click();
  await picker.getByRole("button",{name:/교통 준비/}).click();
  await applySetting(editor);
  const save = editor.getByRole("button",{name:"저장",exact:true});
  const rejected:SharedDutyCommand[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_create_link_v1", route => {
    rejected.push(route.request().postDataJSON().p_command);
    records[0].revision = 8;
    records[0].stages[0] = {...stage,title:"교통편 확정"};
    return route.fulfill({status:400,json:{message:"staff_duty_stage_link_changed",code:"P0001"}});
  },{times:1});
  await save.click();
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("alert")).toContainText("다시 찾거나",{timeout:1800});
  expect(rejected).toMatchObject([{linkToStage:{caseId:records[0].id,expectedRevision:7}}]);
  await editor.getByRole("button",{name:"취소",exact:true}).click();
  await expect(editor.getByRole("textbox",{name:"업무 명",exact:true})).toHaveValue(title);
  await expect(editor.locator('[data-editor-row="parent"]')).toContainText("연결 다시 확인");
  await expect(save).toBeDisabled();
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route =>
    route.fulfill({status:503,json:{message:"map_unavailable"}}),{times:1});
  await enterSetting(editor,"parent");
  const retry = editor.getByRole("button",{name:"다시 조회",exact:true});
  await expect(retry).toBeVisible();
  await applySetting(editor);
  await expect(retry).toBeFocused();
  await retry.press("Enter");
  const changed = picker.getByRole("button",{name:"변경된 단계 확인"});
  await expect(changed).toBeFocused({timeout:2000});
  await changed.press("Enter");
  await picker.getByRole("button",{name:/교통편 확정/}).click();
  await applySetting(editor);
  await expect(editor.locator('[data-editor-row="parent"]')).toContainText("교통편 확정");
  expect(writes).toEqual([]);
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(writes).toMatchObject([{title,linkToStage:{caseId:records[0].id,stepKey:"bus",expectedRevision:8,kind:"dot"}}]);
});

test("a repeat copy keeps the source steps and editable estimates while remembering only chosen date slots", async ({page}) => {
  const today = seoulToday();
  const anchor = dutyDateAdd(today,-40);
  const start = dutyDateAdd(anchor,-2);
  const copyStart = dutyDateAdd(today,-2);
  const source = {...seedCase(false),title:anchor + " 체험학습 준비",dueOn:anchor,section:other};
  const memo = start + " 명단 확인 · " + anchor + " 버스 예약 확인서 · 이전 계약 2021-01-01";
  const expectedMemo = memo.replace(start,copyStart).replace(anchor,today);
  await page.setViewportSize({width:360,height:800});
  await scenario(page,"staff",[source],{calendarOverrides:new Map([[source.id,{
    visibility:"private",revision:4,assignedAt:anchor+"T05:00:00+09:00",
    calendar:{startOn:start,importance:"high",recurring:true,color:null},
    metadata:{leadTeam:null,expenditure:true,budgetSource:"교육청",paymentMethod:"카드",amount:45000,memo},
  }]])});
  const writes:SharedDutyCommand[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_calendar_copy_v1",route=>{
    const {p_source_id,p_source_revision,p_command}=route.request().postDataJSON();
    expect(p_source_id).toBe(source.id);
    expect(p_source_revision).toBe(source.revision);
    expect(p_command.steps[0]).toMatchObject({key:source.steps[0].key,title:source.steps[0].title});
    writes.push(p_command.task);
    return route.fulfill({json:{id:parent(50,other).id,revision:1}});
  });
  const rail = page.getByRole("complementary",{name:"반복 업무",exact:true});
  const expand = rail.getByRole("button",{name:"반복 업무",exact:true});
  const openCopy = rail.getByRole("button",{name:"수정 후 사용 · " + source.title,exact:true});
  if (await expand.getAttribute("aria-expanded")==="false") await expand.click();
  await openCopy.click();
  const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
  const name = editor.getByRole("textbox",{name:"업무 명",exact:true});
  await expect(name).toHaveValue(source.title);
  await editor.getByText(/바꿀 곳 선택/).click();
  await capture(editor,"사본-바꿀곳");
  await editor.getByRole("button",{name:"선택일로 바꾸기"}).click();
  await expect(name).toHaveValue(today + " 체험학습 준비");
  await expect(editor.getByText("메모 · " + expectedMemo)).toBeVisible();
  const remember = editor.getByRole("checkbox",{name:/같은 원본을 다시 쓸 때 자동 적용/});
  await remember.check();
  const stored = () => page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith("hwasun:shared-duty-date-slots:")).map(k=>localStorage.getItem(k)));
  expect(await stored()).toEqual([]);
  expect(writes).toEqual([]);
  await editor.getByRole("button",{name:"저장",exact:true}).click();
  await expect(editor).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({op:"create",title:today + " 체험학습 준비",visibility:"private",dueOn:today,
    metadata:{memo:expectedMemo,amount:45000,expenditure:true,paymentMethod:"카드",budgetSource:"교육청"},
    calendar:{startOn:copyStart,recurring:false}});
  for (const field of ["linkToStage","referenceFiles","datePlan","repeatSource","coAssigneeIds"]) expect(writes[0]).not.toHaveProperty(field);
  expect(await stored()).toHaveLength(1);
  expect((await stored()).join("")).not.toMatch(/체험학습|버스|2021-/);
  await page.setViewportSize({width:1149,height:909});
  await page.reload();
  await openCopy.click();
  await expect(name).toHaveValue(today + " 체험학습 준비");
  await expect(remember).toBeChecked();
  await expect(editor.getByText("메모 · " + expectedMemo)).toBeVisible();
  await capture(editor,"사본-자동채움");
  await name.fill("직접 고친 제목");
  await editor.getByRole("button",{name:"날짜 되돌리기"}).click();
  await expect(name).toHaveValue("직접 고친 제목");
  await enterSetting(editor,"notes");
  await expect(editor.getByRole("textbox",{name:"업무 메모"})).toHaveValue(memo);
  expect(writes).toHaveLength(1);
});

test("on-device suggestions require private precedent, never change the draft until applied and can be undone", async ({page}) => {
  const today = seoulToday();
  const cases = [1,2,3].map(i => {
    const id = parent(i+11,other).id;
    return {...seedCase(false),id,dutyId:id,title:i + "월 체험학습 버스 예약 확인",section:other,dueOn:today};
  });
  await scenario(page, "staff", cases,{calendarOverrides:new Map(cases.map(row=>[row.id,{
    assignedAt:today + "T00:01:00+09:00",visibility:"private",calendar:{startOn:null,importance:"low",recurring:false,color:null},
  }]))});
  const writes: string[] = [];
  page.on("request", request => {if (/command_v1$/.test(request.url())) writes.push(new URL(request.url()).pathname);});
  await page.setViewportSize({width:390,height:845});
  await page.getByRole("button",{name:"이 날짜에 업무 등록",exact:true}).click();
  const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
  const bar = editor.getByRole("button",{name:"띠 업무",exact:true});
  await bar.click();
  const name = editor.getByRole("textbox",{name:"업무 명",exact:true});
  await name.fill("체험학습과 무관한 회계 점검");
  await expect(editor.getByText(/AI 자동 추천/)).toHaveCount(0);
  await name.fill("12월 체험학습 버스 예약 확인");
  await expect(editor.getByText("AI 자동 추천 · 점 업무",{exact:true})).toBeVisible();
  await expect(bar).toHaveAttribute("aria-pressed","true");
  await capture(editor,"기기-추천");
  await enterSetting(editor,"classification");
  const suggest = editor.getByRole("button",{name:"추천 적용 · 점 업무",exact:true});
  await editor.locator(".duty-registration-display > summary").click();
  const high = editor.getByRole("group",{name:"중요도",exact:true}).getByRole("radio",{name:"높음",exact:true});
  await high.check();
  await suggest.click();
  await expect(editor.locator(".duty-registration-display > summary")).toContainText("점 업무");
  await expect(high).toBeChecked();
  await editor.getByRole("button",{name:"취소",exact:true}).click();
  await expect(bar).toHaveAttribute("aria-pressed","true");
  await suggest.press("Enter");
  await expect(editor.getByRole("button",{name:"점 업무",exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(editor.getByText("AI 자동 추천 · 점 업무",{exact:true})).toBeFocused({timeout:1800});
  expect(writes).toEqual([]);
});

test("small and enlarged registration keeps keyboard focus and actions visible through panel changes", async ({page}) => {
  await page.setViewportSize({width:320,height:568});
  const {editor,writes} = await open(page);
  const nav = editor.getByRole("navigation",{name:"등록 순서"});
  const start = nav.getByRole("button",{name:/4단계/});
  const picker = editor.getByRole("group",{name:"상위 업무 연결"});
  const back = editor.getByRole("button",{name:"뒤로가기",exact:true});
  const noOverflow = async () => {
    const widths = await editor.evaluate(node => [node.scrollWidth, node.clientWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1] + 1);
  };
  async function reachable(control:Locator) {
    await expect(control).toBeVisible();
    await expect.poll(() => control.evaluate(el => {
      const {left,top,width,height} = el.getBoundingClientRect();
      return height >= 43 && el.contains(document.elementFromPoint(left + width/2, top + height/2));
    }),{timeout:1800}).toBe(true);
  }
  await noOverflow();
  await reachable(start);
  await start.press("Enter");
  await expect(editor.getByRole("heading",{name:"체크리스트·상위 업무"})).toBeFocused();
  await expect(picker.getByRole("searchbox")).toBeVisible();
  await noOverflow();
  await reachable(back);
  await reachable(editor.getByRole("button",{name:"건너뛰기",exact:true}));
  await expect(picker.getByRole("searchbox")).toBeInViewport({ratio:1});
  expect((await picker.getByRole("searchbox").boundingBox())!.y + 44).toBeLessThanOrEqual(
    (await editor.locator(".duty-editor-section-actions").boundingBox())!.y + 1);
  await capture(editor,"구성-320");
  await page.setViewportSize({width:360,height:430});
  const query = picker.getByRole("searchbox");
  await query.fill("교통 준비");
  await expect(query).toBeFocused();
  await reachable(query);
  await noOverflow();
  await capture(editor,"구성-짧은화면");
  await query.press("Tab");
  await page.keyboard.press("Tab");
  const candidate = picker.getByRole("button",{name:new RegExp(other + ".*" + trip)});
  await expect(candidate).toBeFocused();
  await reachable(candidate);
  await candidate.press("Enter");
  await page.keyboard.press("Tab");
  const choice = picker.getByRole("button",{name:/교통 준비/});
  await expect(choice).toBeFocused();
  await reachable(choice);
  await choice.press("Enter");
  const selection = picker.getByText("상위 업무 · " + trip);
  await expect(selection).toBeFocused();
  await expect(selection).toBeInViewport();
  await noOverflow();
  await editor.getByRole("button",{name:"초안 적용",exact:true}).press("Enter");
  await expect(start).toBeFocused();
  await expect(editor.locator('[data-editor-row="parent"]')).toContainText("교통 준비");
  await page.setViewportSize({width:390,height:844});
  await page.addStyleTag({content:"html {font-size: 125% !important}"});
  await noOverflow();
  await start.click();
  await expect(picker.getByText("상위 업무 · " + trip)).toBeVisible();
  await noOverflow();
  await reachable(editor.getByRole("button",{name:"초안 적용",exact:true}));
  await capture(editor,"구성-390-확대");
  await back.click();
  await page.setViewportSize({width:1366,height:768});
  await noOverflow();
  await nav.getByRole("button",{name:/2단계/}).press("Enter");
  await noOverflow();
  await reachable(back);
  await editor.getByRole("combobox",{name:"대분류(선택)"}).press("Escape");
  await expect(nav.getByRole("button",{name:/2단계/})).toBeFocused();
  expect(writes).toEqual([]);
});
