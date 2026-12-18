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

const own = createEmptyDutyPlan().domains.find(row => row.id === "finance")!.title;
const other = createEmptyDutyPlan().domains.find(row => row.id === "education")!.title;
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

async function open(page: Page) {
  const records = [
    parent(1, other, { stages: [stage, { ...stage, key:"skip", title:"제외된 이동", status:"skipped", position:2 }] }),
    parent(2, own, { stages: [{ ...stage, key:"pay", title:"교통비 정산" }] }),
    parent(3, "읽기 전용 분류", { title:"권한 밖 업무", canEdit:false }),
    parent(4, own, { title:"이미 종료", status:"closed" }),
    parent(5, own, { title:"생략 단계뿐", stages:[{ ...stage, status:"not_applicable" }] }),
  ];
  const writes: SharedDutyCommand[] = [];
  await scenario(page, "staff", []);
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
  await editor.getByRole("button", {name:"점 업무",exact:true}).click();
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
  await capture(editor,"분류");
  await editor.getByRole("button",{name:/^다음/}).click();
  await expect(editor.getByRole("heading", {name:"일정·반복"})).toBeFocused();
  await nav.getByRole("button",{name:/4단계 세부 할 일/}).click();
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
  await editor.getByRole("button",{name:"세부 할 일 추가"}).click();
  await editor.getByLabel("세부 할 일 2",{exact:true}).fill("탑승 명단 전달");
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
    structure:{section:own,checklist:[{title},{title:"탑승 명단 전달"}]},
    linkToStage:{caseId:records[0].id,stepKey:"bus",expectedRevision:7,kind:"dot"}});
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
  await picker.getByRole("button",{name:"연결 해제"}).click();
  await applySetting(editor);
  await expect(editor.locator('[data-editor-row="parent"]')).toContainText("단독 업무");
  expect(writes).toEqual([]);
});

test("a repeat copy needs one opening click on the next occasion and does not carry old evidence or money", async ({page}) => {
  const today = seoulToday();
  const anchor = dutyDateAdd(today,-40);
  const source = {...seedCase(false),title:anchor + " 체험학습 준비",dueOn:anchor,section:other};
  const memo = anchor + " 버스 예약 확인서 · 이전 계약 2021-01-01";
  await page.setViewportSize({width:360,height:800});
  await scenario(page,"staff",[source],{calendarOverrides:new Map([[source.id,{
    visibility:"private",revision:4,assignedAt:anchor+"T05:00:00+09:00",
    calendar:{startOn:null,importance:"high",recurring:true,color:null},
    metadata:{leadTeam:null,expenditure:true,budgetSource:"교육청",paymentMethod:"카드",amount:45000,memo},
  }]])});
  const writes:SharedDutyCommand[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1",route=>{
    writes.push(route.request().postDataJSON().p_command);
    return route.fulfill({json:{id:parent(50,other).id}});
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
  await expect(editor.getByText("메모 · " + memo.replace(anchor,today))).toBeVisible();
  const remember = editor.getByRole("checkbox",{name:/같은 원본을 다시 쓸 때 자동 적용/});
  await remember.check();
  const stored = () => page.evaluate(()=>Object.keys(localStorage).filter(key=>key.startsWith("hwasun:shared-duty-date-slots:")).map(k=>localStorage.getItem(k)));
  expect(await stored()).toEqual([]);
  expect(writes).toEqual([]);
  await editor.getByRole("button",{name:"저장",exact:true}).click();
  await expect(editor).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({op:"create",title:today + " 체험학습 준비",visibility:"private",dueOn:today,
    metadata:{memo:memo.replace(anchor,today),amount:null,expenditure:null,paymentMethod:null,budgetSource:null},
    calendar:{recurring:false}});
  for (const field of ["linkToStage","referenceFiles","datePlan","repeatSource","coAssigneeIds"]) expect(writes[0]).not.toHaveProperty(field);
  expect(await stored()).toHaveLength(1);
  expect((await stored()).join("")).not.toMatch(/체험학습|버스|2021-/);
  await page.setViewportSize({width:1149,height:909});
  await page.reload();
  await openCopy.click();
  await expect(name).toHaveValue(today + " 체험학습 준비");
  await expect(remember).toBeChecked();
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
  await editor.getByRole("button",{name:"추천 적용 · 중요도 낮음"}).click();
  await expect(editor.getByRole("combobox",{name:"중요도",exact:true})).toHaveValue("low");
  await editor.getByRole("button",{name:"취소",exact:true}).click();
  await expect(bar).toHaveAttribute("aria-pressed","true");
  await editor.getByRole("button",{name:"추천 적용 · 중요도 낮음"}).click();
  await expect(editor.getByRole("button",{name:"점 업무",exact:true})).toHaveAttribute("aria-pressed","true");
  expect(writes).toEqual([]);
});
