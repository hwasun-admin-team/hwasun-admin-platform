import { expect, test } from "@playwright/test";
import { scenario, seedCase, staffName } from "./staff-workflow-fixture";

const backupId = "98000000-0000-4000-8000-000000000083";
const mainTitle = "강사비 관리";
const backupTitle = "회계 자료 정리";

for (const width of [1109, 360]) {
  test(`archive uses the available width, restores the selected result and keeps filters at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 890 });
    const archived = { ...seedCase(true), completedAt: "2025-12-03T09:00:00Z" };
    const main = { ...seedCase(false), title: mainTitle, dueOn: "2026-12-18", sourceCaseId: archived.id };
    const backup = { ...main, id: backupId, dutyId: backupId, title: backupTitle, year: 2025 };
    await scenario(page, "operator", [main, backup, archived]);
    await page.goto("/?view=common-staff-duties&dutyPanel=archive");

    const archive = page.getByRole("region", { name: "공유 업무 보관함", exact: true });
    const list = archive.getByRole("region", { name: "보관함 업무 목록" });
    const detail = archive.getByRole("region", { name: "보관함 업무 상세" });
    const search = archive.getByRole("searchbox", { name: "업무 찾기" });
    const filters = archive.getByRole("button", { name: /^상세 필터/ });
    const year = archive.getByRole("combobox", { name: "회계연도" });
    await expect(list.getByRole("status")).toHaveText("업무 2건");
    await expect(list.getByRole("listitem").first()).toContainText(mainTitle);
    await expect(detail).toHaveCount(0);
    await expect(filters).toHaveAttribute("aria-expanded", "false");
    await expect(year).toHaveCount(0);
    expect((await list.boundingBox())!.width).toBeGreaterThan((await archive.boundingBox())!.width * .95);

    await search.fill("ㄱㅅㅂ");
    await expect(list.getByRole("status")).toHaveText("업무 1건");
    await expect(list.getByRole("button", { name: new RegExp(backupTitle) })).toHaveCount(0);
    await filters.press("Enter");
    await expect(year).toBeVisible();
    await year.selectOption("2026");
    await expect(filters).toHaveText("상세 필터 1개");
    await filters.click();
    await expect(list.getByRole("status")).toHaveText("업무 1건");

    const opener = list.getByRole("button", { name: new RegExp(mainTitle) });
    await expect(opener).toContainText(staffName);
    await expect(opener).toContainText("진행 중");
    await opener.press("Enter");
    await expect(detail.getByRole("heading", { name: mainTitle, exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp("dutyCase=" + main.id));
    if (width === 360) {
      await expect(list).toBeHidden();
    } else {
      await expect(list).toBeVisible();
      expect((await list.boundingBox())!.width).toBeLessThan((await detail.boundingBox())!.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await detail.getByRole("button", { name: `지난 사례 열기 · ${archived.title}` }).click();
    await expect(detail.getByRole("heading", { name: archived.title, exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp("dutyCase=" + archived.id));
    await detail.getByRole("button", { name: "이전 회차로", exact: true }).click();
    await expect(detail.getByRole("heading", { name: mainTitle, exact: true })).toBeVisible();
    await detail.getByRole("button", { name: "보관함으로", exact: true }).click();
    await expect(opener).toBeFocused();
    await expect(search).toHaveValue("ㄱㅅㅂ");
    await filters.click();
    await expect(year).toHaveValue("2026");
    await filters.click();

    await search.fill("등록된 결과가 없는 검색어");
    await expect(list.getByText("조건에 맞는 업무가 없습니다. 검색어를 바꾸거나 초기화해 주세요.")).toBeVisible();
    await archive.getByRole("button", { name: "초기화", exact: true }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(filters).toHaveText("상세 필터");
    await expect(list.getByRole("status")).toHaveText("업무 2건");

    await page.goto("/?view=common-staff-duties&dutyPanel=archive&dutyCase=" + archived.id);
    await expect(detail.getByRole("heading", { name: archived.title, exact: true })).toBeVisible();
    await expect(archive.getByRole("button", { name: "완료 이력", exact: true })).toHaveAttribute("aria-pressed", "true");
    await detail.getByRole("button", { name: "보관함으로", exact: true }).click();
    await expect(list.getByRole("status")).toHaveText("업무 1건");
    await expect(list.getByRole("button", { name: new RegExp(archived.title) })).toBeFocused();
    await expect(list.getByText(/정리 완료/)).toBeVisible();
  });
}
