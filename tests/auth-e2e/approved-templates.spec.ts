import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { approvedSample, templateScenario } from "../template-scenario";
import { revealAccount } from "../ui-navigation";

test("승인된 빈 양식 찾기부터 사본 받기까지 원본 쓰기나 별도 파일 전송 없이 진행한다", async ({ page }) => {
  const { shelf, copy, reads, files, mutations, flags, bytes } = await templateScenario(page);
  await expect(shelf.locator("[data-copy-template]")).toHaveCount(1);
  await expect(shelf).not.toContainText(/미검토 양식|서명 원문|지난 자료|검토 메모 제외/);
  await expect(shelf).toContainText("개정 2025-02-20");
  expect(flags.fetched).toBe(0);
  const input = shelf.getByRole("searchbox");
  await input.fill("맞지 않는 분야");
  await expect(shelf).toContainText("조건에 맞는 양식이 없습니다.");
  await input.fill("운영 지원");
  await expect(copy).toBeVisible();
  expect(reads).toHaveLength(1);
  const receiving = page.waitForEvent("download");
  await copy.focus();
  await page.keyboard.press("Enter");
  const download = await receiving;
  expect(download.suggestedFilename()).toBe("시설 점검표_00000001_2판_작성용.pdf");
  expect(await readFile(await download.path())).toEqual(bytes);
  await expect(shelf.getByRole("status")).toContainText("작성용 사본 받기를 시작했습니다");
  expect(flags).toMatchObject({ details: 2, fetched: 1, downloads: 1 });
  expect([files, mutations]).toEqual([[], []]);
  await revealAccount(page);
  await page.locator("#logout").click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  await expect(page.locator("body")).not.toContainText("시설 점검표");
});

test("처리 전후의 승인 변경과 손상된 파일을 차단하고 검색을 다시 할 수 있다", async ({ page }) => {
  const { shelf, copy, mutations, flags, all } = await templateScenario(page, 360,
    [approvedSample(5, "현장 실습 <확인> " + "연속문구".repeat(25))]);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 760 });
    expect(await shelf.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect((await copy.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  const refresh = shelf.getByRole("button", { name: "새로고침" });
  flags.change = "before";
  await copy.click();
  await expect(shelf).toContainText("승인 상태나 원본이 바뀌었습니다");
  await expect(shelf).not.toContainText("시설 점검표");
  expect(flags.fetched).toBe(0);
  await refresh.click();
  flags.change = "after";
  await copy.click();
  await expect(shelf).toContainText("승인 상태나 원본이 바뀌었습니다");
  expect(flags.fetched).toBe(1);
  await refresh.click();
  flags.change = "corrupt";
  await copy.click();
  await expect(shelf).toContainText("양식을 확인하지 못했습니다");
  all.length = 0;
  await refresh.click();
  await expect(shelf).toContainText("지금 사용할 수 있는 승인 양식이 없습니다");
  expect(flags.downloads).toBe(0);
  expect(mutations).toEqual([]);
});

test("페이지 열람 권한을 다시 확인할 수 없으면 사본 받기를 시작하지 않는다", async ({ page }) => {
  const { policy, copy, flags, mutations } = await templateScenario(page);
  policy.failRead(ids.operator, "42501");
  await copy.click();
  await expect(page.locator("body")).not.toContainText("시설 점검표");
  expect(flags).toMatchObject({ details: 0, fetched: 0, downloads: 0 });
  expect(mutations).toEqual([]);
});
