import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const url = "/?view=common-staff-duties&dutyWindow=today";
const pinnable = ["협조함", "기한 지난 업무", "공유 업무"];
const tools = [...pinnable, "업무 검색"];
const features = [...tools, "업무 도우미"];
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const checkbox = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true });
const feature = (page: Page, name: string) => page.getByRole("switch", { name, exact: true });
const pin = (page: Page, name: string) => checkbox(page, name + " 상단 바로가기");
const shortcuts = (page: Page) => page.getByRole("group", { name: "추가 기능", exact: true });
const key = (actor: string) => "hwasun:staff-duty-calendar-date:" + ids.project + ":" + actor + ":today-tools:v1";
const id = (number: number) => "98000000-0000-4000-8000-0000000000" + number;
const recurring = (today: string) => ({
  visibility: "private", calendar: { importance: "normal", color: null, startOn: today, recurring: true, repeat: "daily" },
} as const);

async function checkWidth(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator(".tt-panel:visible, .tt-options:visible, .tt-shortcuts:visible").evaluateAll(nodes =>
    nodes.every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
}

async function checkSwitch(page: Page, name: string, on: boolean) {
  const control = feature(page, name);
  await expect(control).toBeChecked({ checked: on });
  const label = control.locator("xpath=ancestor-or-self::label[1]");
  await expect(label.getByText(on ? "ON" : "OFF", { exact: true })).toBeVisible();
}

async function checkSettings(page: Page, count: number) {
  const panel = page.locator(".tt-panel");
  await expect(panel.getByText("사용 중 " + count + "/5", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^(적용|취소)$/ })).toHaveCount(0);
  await expect(button(page, "뒤로가기")).toBeVisible();
}

async function checkDefaults(page: Page) {
  await checkSettings(page, 4);
  await expect(page.locator(".tt-panel").getByRole("switch")).toHaveCount(5);
  for (const name of features) await checkSwitch(page, name, name !== "업무 검색");
  for (const name of pinnable) await expect(pin(page, name)).not.toBeChecked();
  await expect(page.locator(".tt-panel").getByRole("checkbox")).toHaveCount(3);
}

async function checkEntries(page: Page, enabled: boolean) {
  for (const entry of [button(page, "협조 요청 보기"), button(page, "공유 업무 보기"), button(page, "업무 도우미"),
    page.locator(".today-late-preview"), page.locator(".tt-team")]) {
    if (enabled) await expect(entry).toBeVisible();
    else await expect(entry).toBeHidden();
  }
}

async function checkLink(page: Page, target: string, title: string) {
  const link = page.locator('.tt-panel a[href="?view=common-staff-duties&' + target + '"]');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toContainText(title);
}

test("320px에서 목록 복귀·Esc 모두 설정을 유지하고 반복 종료 확인과 다른 계정의 설정을 보존한다", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const mine = { ...seedCase(false), dueOn: seoulToday() };
  const { commands } = await scenario(page, "staff", [mine], {
    calendarOverrides: new Map([[mine.id, recurring(mine.dueOn)]]),
  });
  await page.evaluate(other => localStorage.setItem(other, '["late"]'), key(ids.operator));
  await page.goto(url);
  const open = button(page, "오늘의 업무 설정");
  const confirm = button(page, "반복 종료 및 완료");
  await expect(open).toBeEnabled();
  await expect(shortcuts(page)).toHaveCount(0);
  await button(page, mine.title + " 완료").click();
  await expect(confirm).toBeVisible();
  await open.press("Enter");
  await expect(page.getByRole("heading", { name: "오늘의 업무 설정" })).toBeFocused();
  await checkDefaults(page);
  await pin(page, "협조함").check();
  await feature(page, "업무 도우미").click();
  await checkSwitch(page, "업무 도우미", false);
  await checkSettings(page, 3);
  await button(page, "뒤로가기").click();
  await expect(open).toBeFocused();
  await expect(confirm).toBeVisible();
  await expect(shortcuts(page).getByRole("button")).toHaveText(["협조함"]);
  await expect(button(page, "협조 요청 보기")).toBeHidden();
  await expect(button(page, "공유 업무 보기")).toBeVisible();
  await expect(button(page, "업무 도우미")).toBeHidden();
  await open.click();
  await checkSettings(page, 3);
  await expect(pin(page, "협조함")).toBeChecked();
  await feature(page, "협조함").press("Space");
  await expect(feature(page, "협조함")).toBeFocused();
  await checkSwitch(page, "협조함", false);
  await checkSettings(page, 2);
  await expect(pin(page, "협조함")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(button(page, "협조 요청 보기")).toBeHidden();
  await expect(shortcuts(page)).toHaveCount(0);
  await expect(confirm).toBeVisible();
  await open.click();
  await checkSettings(page, 2);
  await checkSwitch(page, "협조함", false);
  await button(page, "기본값으로").click();
  await checkDefaults(page);
  await feature(page, "업무 검색").click();
  await checkSwitch(page, "업무 검색", true);
  await checkSettings(page, 5);
  await expect(pin(page, "업무 검색")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(button(page, "협조 요청 보기")).toBeVisible();
  await expect(button(page, "업무 도우미")).toBeVisible();
  await expect(shortcuts(page).getByRole("button")).toHaveText(["업무 검색"]);
  await button(page, "업무 검색").press("Enter");
  await page.getByRole("searchbox").press("Escape");
  await expect(button(page, "업무 검색")).toBeFocused();
  await expect(confirm).toBeEnabled();
  await button(page, "취소").click();
  await page.reload();
  await expect(shortcuts(page).getByRole("button")).toHaveText(["업무 검색"]);
  await open.click();
  await checkSwitch(page, "업무 검색", true);
  await button(page, "기본값으로").click();
  await checkDefaults(page);
  // Leave settings open to prove reset is saved without a separate confirmation.
  await page.reload();
  await expect(open).toBeEnabled();
  await expect(shortcuts(page)).toHaveCount(0);
  expect(await page.evaluate(other => localStorage.getItem(other), key(ids.operator))).toBe('["late"]');
  expect(commands).toEqual([]);
});

test("기존 v1 바로가기를 이전하고 설정 화면을 닫기 전에도 스위치와 바로가기 변경을 저장한다", async ({ page }) => {
  const { commands } = await scenario(page, "staff", []);
  await page.evaluate(oldKey => localStorage.setItem(oldKey, JSON.stringify(["search", "shared", "inbox"])), key(ids.staff));
  await page.goto(url);
  const open = button(page, "오늘의 업무 설정");
  await expect(shortcuts(page).getByRole("button")).toHaveText(["협조함", "공유 업무", "업무 검색"]);
  await expect(button(page, "협조 요청 보기")).toBeHidden();
  await expect(button(page, "공유 업무 보기")).toBeHidden();
  await expect(page.locator(".today-late-preview")).toBeVisible();
  await expect(button(page, "업무 도우미")).toBeVisible();
  await open.click();
  for (const name of features) await checkSwitch(page, name, true);
  await expect(pin(page, "협조함")).toBeChecked();
  await expect(pin(page, "공유 업무")).toBeChecked();
  await expect(pin(page, "기한 지난 업무")).not.toBeChecked();
  await pin(page, "공유 업무").uncheck();
  await feature(page, "업무 검색").click();
  await checkSettings(page, 4);
  await page.reload();
  await expect(shortcuts(page).getByRole("button")).toHaveText(["협조함"]);
  await expect(button(page, "협조 요청 보기")).toBeHidden();
  await expect(button(page, "공유 업무 보기")).toBeVisible();
  await open.click();
  await checkSwitch(page, "공유 업무", true);
  await expect(pin(page, "공유 업무")).not.toBeChecked();
  await checkSwitch(page, "업무 검색", false);
  expect(commands).toEqual([]);
});

test("저장 실패 시 설정 화면에 안내하고 변경값을 그대로 다시 저장한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const { commands } = await scenario(page, "staff", []);
  await page.goto(url);
  const open = button(page, "오늘의 업무 설정");
  await open.click();
  await page.evaluate(() => {
    const write = Storage.prototype.setItem;
    let fail = true;
    Storage.prototype.setItem = function (key, value) {
      if (fail && key.endsWith(":today-tools:v2")) {
        fail = false;
        throw new DOMException("full", "QuotaExceededError");
      }
      return write.call(this, key, value);
    };
  });
  await feature(page, "기한 지난 업무").press("Space");
  await checkSettings(page, 3);
  const warning = page.locator(".tt-panel").getByText(/설정을 저장하지 못해/);
  await expect(warning).toBeVisible();
  const retry = button(page, "다시 저장");
  await expect(retry).toBeEnabled();
  await checkWidth(page);
  await page.screenshot({ path: testInfo.outputPath("today-settings-retry-320.png") });
  await checkSwitch(page, "기한 지난 업무", false);
  await retry.click();
  await expect(warning).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await checkSettings(page, 3);
  await checkSwitch(page, "기한 지난 업무", false);
  await button(page, "뒤로가기").click();
  await expect(open).toBeFocused();
  await expect(page.locator(".today-late-preview")).toHaveCount(0);
  await page.reload();
  await expect(open).toBeEnabled();
  await expect(page.locator(".today-late-preview")).toHaveCount(0);
  expect(commands).toEqual([]);
});

test("협조함·공유 업무 바로가기를 하나씩 켜고 끌 때 중복 버튼만 숨기고 팀 업무 미리보기를 유지한다", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const today = seoulToday();
  const team = [81, 82, 83, 84].map(n => ({
    ...seedCase(false), id: id(n), dutyId: id(n), dueOn: today, title: "공유 자료 확인 " + n,
  }));
  const { commands } = await scenario(page, "operator", team);
  await page.goto(url);
  const open = button(page, "오늘의 업무 설정");
  const preview = page.locator(".tt-team");
  await expect(preview.locator("a")).toHaveCount(3);
  const titles = await preview.locator("a").allTextContents();
  async function checkActions(inbox: boolean, shared: boolean) {
    const expected = ["협조함", "공유 업무"].filter(name => name === "협조함" ? inbox : shared);
    if (expected.length) await expect(shortcuts(page).getByRole("button")).toHaveText(expected);
    else await expect(shortcuts(page)).toHaveCount(0);
    await expect(button(page, "협조 요청 보기")).toHaveCount(inbox ? 0 : 1);
    await expect(button(page, "공유 업무 보기")).toHaveCount(shared ? 0 : 1);
    await expect(button(page, "공유 목록 더 보기")).toHaveCount(0);
    await expect(preview.getByRole("heading")).toHaveText("팀 공유 · 열람 4건 중 3건");
    await expect(preview).toBeVisible();
    await expect(preview.locator("a")).toHaveText(titles);
  }
  await checkActions(false, false);
  for (const [name, inbox, shared] of [
    ["공유 업무", false, true],
    ["협조함", true, true],
    ["공유 업무", true, false],
    ["협조함", false, false],
  ] as const) {
    await open.click();
    await pin(page, name).press("Space");
    await expect(pin(page, name)).toBeFocused();
    await checkSettings(page, 4);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await checkActions(inbox, shared);
    if (inbox && shared) await page.screenshot({ path: testInfo.outputPath("today-team-shortcuts-1149.png") });
  }
  expect(commands).toEqual([]);
});

for (const width of [320, 1149]) {
  test("today tools link to received and sent requests, overdue, shared and searched work at " + width + "px", async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width === 320 ? 700 : 909 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const today = seoulToday();
    const mine = { ...seedCase(false), title: "출석부 점검", assigneeId: ids.operator, assigneeName: managerName, dueOn: today };
    const late = { ...mine, id: id(91), dutyId: id(91), title: "회의자료 정리", dueOn: dutyDateAdd(today, -1) };
    const shared = { ...seedCase(false), id: id(92), dutyId: id(92), dueOn: today,
      title: "겨울방학 교육원 프로그램별 강의실과 공동 사용 물품 대여 현황 확인" };
    const done = { ...seedCase(true), assigneeId: ids.operator, assigneeName: managerName, dueOn: late.dueOn };
    const dot = {
      id: id(93), caseId: shared.id, dutyId: shared.id, caseTitle: shared.title, stepKey: seedStep.key,
      stepTitle: seedStep.title, dotKey: "assigned", dotTitle: "비품 대조 요청", occurrenceOn: null,
      startOn: today, dueOn: today, requesterId: ids.staff, requesterName: staffName,
      assigneeId: ids.operator, assigneeName: managerName, note: "합성 요청", response: "", done: false,
      revision: 1, canManage: false, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
    };
    const sent = {
      id: id(94), caseId: mine.id, caseTitle: mine.title, stepKey: seedStep.key, stepTitle: seedStep.title,
      dotKey: null, dotTitle: null, senderId: ids.operator, senderName: managerName, recipientId: ids.staff,
      recipientName: staffName, note: "합성 자료 요청", response: "", material: "", state: "requested",
      requestedAt: recordedAt, answeredAt: null, resolvedAt: null, resolverName: null, files: [],
      canAnswer: false, canResolve: false, canOpenCase: true,
    };
    const { commands } = await scenario(page, "operator", [mine, late, shared, done], {
      calendarOverrides: new Map([[mine.id, { ...recurring(today), assigneeName: managerName }]]),
      dotPlanRpc: (route, rpc) => {
        expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
        return route.fulfill({ json: { rows: [dot] } });
      },
      helpRpc: (route, rpc) => route.fulfill({
        json: rpc.endsWith("_count_v1") ? 0 : rpc.endsWith("_messages_v1") || rpc.endsWith("_history_v1") ? [] : [sent],
      }),
    });
    await page.goto(url);
    const open = button(page, "오늘의 업무 설정");
    await checkEntries(page, true);
    await expect(page.locator(".today-late-preview")).toContainText(late.title);
    await expect(page.locator(".tt-team")).toContainText(shared.title);
    await expect(shortcuts(page)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("today-default-" + width + ".png") });
    await open.click();
    await checkDefaults(page);
    await checkWidth(page);
    await page.screenshot({ path: testInfo.outputPath("today-settings-" + width + ".png") });
    for (const name of pinnable) await pin(page, name).check();
    await feature(page, "업무 검색").click();
    await checkSwitch(page, "업무 검색", true);
    await checkSettings(page, 5);
    await checkWidth(page);
    await page.screenshot({ path: testInfo.outputPath("today-settings-edited-" + width + ".png") });
    const back = button(page, "뒤로가기");
    await back.click();
    await expect(open).toBeFocused();
    await expect(shortcuts(page).getByRole("button")).toHaveText(tools);
    await expect(button(page, "협조 요청 보기")).toHaveCount(0);
    await expect(button(page, "공유 업무 보기")).toHaveCount(0);
    await expect(page.locator(".tt-team")).toContainText(shared.title);
    await checkWidth(page);
    await page.screenshot({ path: testInfo.outputPath("today-shortcuts-" + width + ".png") });

    const panel = page.locator(".tt-panel");
    await button(page, "협조함").click();
    await expect(button(page, "받은 요청")).toHaveAttribute("aria-pressed", "true");
    await checkLink(page, "dotAssignment=" + dot.id, dot.dotTitle);
    await expect(panel.locator("a[href*='stageHelp=']")).toHaveCount(0);
    await button(page, "보낸 요청").click();
    await checkLink(page, "stageHelp=" + sent.id, sent.caseTitle);
    await expect(panel.locator("a[href*='dotAssignment=']")).toHaveCount(0);
    await back.click();
    await expect(button(page, "협조함")).toBeFocused();

    await button(page, "기한 지난 업무").click();
    await checkLink(page, "resultDuty=" + late.id, late.title);
    await expect(panel.getByText("1일 경과", { exact: true })).toBeVisible();
    await expect(panel.locator("a[href*='resultDuty=']")).toHaveCount(1);
    await back.click();

    await button(page, "공유 업무").click();
    await checkLink(page, "resultDuty=" + shared.id, shared.title);
    await expect(panel.locator("a[href*='resultDuty=']")).toHaveCount(1);
    await checkWidth(page);
    await back.click();

    await button(page, "업무 검색").click();
    const search = page.getByRole("searchbox", { name: "업무명 또는 초성" });
    await search.fill("ㅊㅅㅂ");
    await checkLink(page, "resultDuty=" + mine.id, mine.title);
    await search.fill("겨울방학");
    await checkLink(page, "resultDuty=" + shared.id, shared.title);
    await search.fill("비품 대조");
    await checkLink(page, "dotAssignment=" + dot.id, dot.dotTitle);
    await search.fill("존재하지않는업무");
    await expect(page.getByText("일치하는 업무가 없습니다.")).toBeVisible();
    await back.click();
    await expect(shortcuts(page)).toBeVisible();

    const pending = page.locator(".today-personal").getByRole("button", { name: mine.title + " 완료", exact: true });
    const assigned = page.getByRole("region", { name: "협조 업무", exact: true }).getByRole("button", { name: dot.dotTitle + " 협조 완료", exact: true });
    await expect(assigned).toBeEnabled();
    await pending.click();
    await expect(button(page, "반복 종료 및 완료")).toBeVisible();
    await open.click();
    for (const name of features) {
      await feature(page, name).click();
      await checkSwitch(page, name, false);
    }
    for (const name of pinnable) await expect(pin(page, name)).toBeHidden();
    await checkSettings(page, 0);
    await checkWidth(page);
    if (width === 320) await page.screenshot({ path: testInfo.outputPath("today-settings-off-320.png") });
    await back.click();
    await expect(open).toBeFocused();
    await expect(shortcuts(page)).toHaveCount(0);
    await checkEntries(page, false);
    await expect(pending).toBeVisible();
    await expect(assigned).toBeVisible();
    await expect(button(page, "반복 종료 및 완료")).toBeVisible();
    await button(page, "취소").click();
    await page.reload();
    await expect(pending).toBeEnabled();
    await expect(assigned).toBeEnabled();
    await checkEntries(page, false);
    await expect(shortcuts(page)).toHaveCount(0);
    await open.click();
    for (const name of features) await checkSwitch(page, name, false);
    await button(page, "기본값으로").click();
    await checkDefaults(page);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await checkEntries(page, true);
    await expect(shortcuts(page)).toHaveCount(0);
    await page.reload();
    await checkEntries(page, true);
    await expect(page.locator(".today-late-preview")).toContainText(late.title);
    await expect(page.locator(".tt-team")).toContainText(shared.title);
    await expect(shortcuts(page)).toHaveCount(0);
    await expect(pending).toBeEnabled();
    await checkWidth(page);
    expect(commands).toEqual([]);
  });
}
