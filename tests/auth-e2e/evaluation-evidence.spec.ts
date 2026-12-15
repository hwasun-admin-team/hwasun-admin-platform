import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { evaluationScenario } from "../evaluation-scenario";
import { revealAccount } from "../ui-navigation";
import { registerWorkflowScenario, seedCase } from "./staff-workflow-fixture";

test("평가 지표의 빈 항목과 원본 위치를 확인하고 열람 회수 후 이름·링크·건수 모두 제외한다", async ({ page }) => {
  const { screen, status, file, pick, fixture } = await evaluationScenario(page);
  await expect(pick).toBeVisible();
  await expect(screen).not.toContainText("숨겨야 할 제출자");
  await screen.locator("summary").focus();
  await page.keyboard.press("Enter");
  const name = screen.getByLabel("검토할 지표");
  await name.fill("지표 1 운영 실적");
  await name.press("Enter");
  await expect(screen.getByText("자료 필요", { exact: true })).toBeVisible();
  await pick.click();
  const rows = screen.locator(".ev-rows");
  await expect(rows).toContainText("교육 프로그램 실적 › 결과 확인");
  await expect(rows).toContainText(file.sha256.slice(0, 10));
  const source = rows.getByRole("link", { name: /원본 업무 열기/ });
  await expect(source).toHaveAttribute("href", "?view=common-staff-duties&dutyPanel=archive&dutyCase=" + file.caseId);
  await expect(screen.getByRole("button", { name: file.name + " 검토표에 담음" })).toBeDisabled();
  expect(status).toMatchObject({ listed: 1, fetched: 0, writes: 0 });
  status.revoked = true;
  await screen.getByRole("button", { name: "원본 다시 확인" }).click();
  await expect(screen).toContainText("원본 재확인 필요");
  await expect(screen).toContainText("열람할 수 있는 제출 자료가 없습니다");
  await expect(screen).not.toContainText(/운영실적 확인서|교육 프로그램 실적|제출 자료 1건/);
  await expect(source).toHaveCount(0);
  expect(status).toMatchObject({ listed: 2, fetched: 0, writes: 0 });
  expect([fixture.files, fixture.mutations]).toEqual([[], []]);
});

test("회수된 자료를 다시 담았을 때 현재 지표에 남은 원본을 직접 재확인할 수 있다", async ({ page }) => {
  const { screen, status, file, pick, fixture } = await evaluationScenario(page, 320);
  const rows = screen.locator(".ev-rows");
  const review = rows.getByRole("button", { name: "현재 자료로 다시 확인" });
  const refresh = screen.getByRole("button", { name: "원본 다시 확인" });
  await screen.locator("summary").click();
  await screen.getByLabel("검토할 지표").fill("지표 가");
  await pick.click();
  await expect(rows).toContainText(file.name);
  await expect(review).toHaveCount(0);
  status.revoked = true;
  await refresh.click();
  await expect(screen).toContainText("열람할 수 있는 제출 자료가 없습니다");
  await expect(rows).toContainText("원본 재확인 필요");
  await expect(review).toHaveCount(0);
  status.revoked = false;
  await refresh.click();
  await pick.click();
  await expect(review).toBeVisible();
  await expect(rows).toContainText("원본 재확인 필요");
  status.revoked = true;
  await review.click();
  await expect(screen).toContainText("열람할 수 있는 제출 자료가 없습니다");
  await expect(rows).not.toContainText(file.name);
  await expect(rows).toContainText("원본 재확인 필요");
  status.revoked = false;
  await refresh.click();
  await pick.click();
  await expect(review).toBeEnabled();
  await review.press("Enter");
  const indicator = rows.getByRole("button", { name: "지표 가" });
  await expect(indicator).toBeFocused();
  await expect(rows).not.toContainText("원본 재확인 필요");
  await expect(rows).toContainText(file.name);
  await expect(review).toHaveCount(0);
  await expect(screen.getByRole("status").filter({ hasText: "선택한 지표" })).toBeVisible();
  expect(await screen.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect([status.fetched, status.writes, fixture.files, fixture.mutations]).toEqual([0, 0, [], []]);
});

test("모바일에서 지표를 입력하지 않고 원본을 확인할 수 있고 검토표 제외는 원본을 바꾸지 않는다", async ({ page }) => {
  const { screen, pick, status, file, bytes } = await evaluationScenario(page, 360);
  await pick.click();
  await expect(screen.getByRole("button", { name: "지표 미지정" })).toBeVisible();
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await screen.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await screen.getByRole("button", { name: file.name + " 검토표에서 제외" }).click();
  await expect(screen.locator(".ev-source")).toHaveCount(0);
  await expect(pick).toBeEnabled();
  const requested = page.waitForEvent("download");
  await screen.getByRole("button", { name: file.name + " 원본 받기" }).click();
  expect(await readFile(await (await requested).path())).toEqual(bytes);
  expect(status).toMatchObject({ fetched: 1, writes: 0 });
  await revealAccount(page);
  await page.locator("#logout").click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  await expect(page.locator("body")).not.toContainText("운영실적 확인서");
});

test("권한 거부와 빈 목록을 구별하며 검색·인쇄로 보호된 이름이나 건수를 노출하지 않는다", async ({ page }) => {
  const { screen, status, pick } = await evaluationScenario(page, 1366, true);
  await expect(screen.getByRole("alert")).toContainText("권한");
  await expect(screen).not.toContainText(/제출 자료가 없습니다|운영실적 확인서|교육 프로그램 실적|제출 자료 1건/);
  expect(status.fetched).toBe(0);
  status.deny = false;
  await screen.getByRole("button", { name: "다시 조회" }).click();
  await expect(pick).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(screen).toBeHidden();
});

test("평가증빙에서 원본의 완료 업무를 열고 같은 검토표로 돌아온다", async ({ page }) => {
  const { screen, status, file, pick } = await evaluationScenario(page);
  const seed = seedCase(true);
  const origin = { ...seed, id: file.caseId, dutyId: file.caseId, title: "교육 프로그램 실적",
    steps: [{ ...seed.steps[0], key: "results", title: "결과 확인" }] };
  const { commands } = await registerWorkflowScenario(page, "operator", [origin], {
    browserContext: page.context(), files: [file], existingSession: true,
  });
  await pick.click();
  const newTab = page.waitForEvent("popup");
  await screen.getByRole("link", { name: /원본 업무 열기/ }).click();
  const original = await newTab;
  const details = original.getByRole("region", { name: "보관함 업무 상세" });
  await expect(details.getByRole("heading", { name: origin.title, exact: true })).toBeVisible();
  await expect(original).toHaveURL(new RegExp("dutyCase=" + origin.id));
  await original.close();
  await expect(screen.locator(".ev-source")).toContainText(file.name);
  expect(commands).toEqual([]);
  expect(status.writes).toBe(0);
});

test("조회 중 읽기 권한이 사라지면 앞서 담은 원본과 분류·이름·건수를 지운다", async ({ page }) => {
  const { screen, status, file, pick } = await evaluationScenario(page);
  await pick.click();
  const sources = screen.locator(".ev-source");
  await expect(sources).toContainText(file.name);
  await screen.getByLabel("업무 분류").selectOption("교육 운영");
  await expect(screen.getByText("제출 자료 1건")).toBeVisible();
  status.deny = true;
  await screen.getByLabel("자료 검색").fill("실적");
  await expect(screen.getByRole("alert")).toContainText("권한");
  await expect(sources).toHaveCount(0);
  await expect(screen).not.toContainText(/운영실적 확인서|교육 프로그램 실적|교육 운영|제출 자료 1건/);
  await expect(screen.locator("[href*='dutyCase=']")).toHaveCount(0);
  expect(status).toMatchObject({ writes: 0, fetched: 0 });
});

test("권한 거부 후 늦게 끝난 이전 검토 요청은 원본 제목과 링크를 되살리지 않는다", async ({ page }) => {
  const { screen, status, file, pick } = await evaluationScenario(page);
  let resume!: () => void;
  let entered!: () => void;
  const ready = new Promise<void>(resolve => { entered = resolve; });
  const pause = new Promise<void>(resolve => { resume = resolve; });
  await page.route("**/rpc/portal_staff_workflow_file_list_v1", async route => {
    entered();
    await pause;
    await route.fulfill({ json: [file] });
  });
  await pick.click();
  await ready;
  try {
    status.deny = true;
    await screen.getByLabel("자료 검색").fill("발견");
    await expect(screen.getByRole("alert")).toContainText("권한");
  } finally {
    resume();
  }
  await expect(screen.getByRole("button", { name: "원본 다시 확인" })).toBeEnabled();
  await expect(screen).not.toContainText(/운영실적 확인서|교육 프로그램 실적|제출 자료 1건/);
  await expect(screen.locator("[href*='dutyCase=']")).toHaveCount(0);
  expect(status).toMatchObject({ writes: 0, fetched: 0 });
});
