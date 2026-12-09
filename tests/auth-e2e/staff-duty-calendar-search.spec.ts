import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase } from "./staff-workflow-fixture";

for (const width of [598, 1109]) {
  test(`calendar search accepts initials and short queries above the calendar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 901 });
    const work = { ...seedCase(false), title: "합성 강사비 결제 확인", dueOn: seoulToday() };
    const other = { ...work, id: "98000000-0000-4000-8000-000000000099",
      dutyId: "98000000-0000-4000-8000-000000000099", title: "합성 장비 점검" };
    await scenario(page, "staff", [work, other]);
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    const search = calendar.getByRole("region", { name: "캘린더 업무 검색", exact: true });
    const input = search.getByRole("searchbox", { name: "업무 검색", exact: true });
    await expect(input).toBeVisible();
    const searchBounds = (await search.boundingBox())!;
    const calendarBounds = (await calendar.locator(".shared-duty-calendar-grid").boundingBox())!;
    expect(searchBounds.y + searchBounds.height).toBeLessThan(calendarBounds.y);

    const result = search.getByRole("button", { name: "업무 상세 보기 · " + work.title, exact: true });
    for (const query of ["ㄱㅅㅂ", "강사비결제", "ㄱㅅㅂ 확인"]) {
      await input.fill(query);
      await expect(result).toBeVisible();
      await expect(search.getByRole("button", { name: "업무 상세 보기 · " + other.title, exact: true })).toHaveCount(0);
    }
    await result.click();
    const drawer = page.getByRole("dialog", { name: work.title, exact: true });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "닫기", exact: true }).click();
    await expect(result).toBeFocused();
    await input.fill("없는 합성 업무");
    await expect(search.getByRole("status")).toHaveText("검색 0건");
    await search.getByRole("button", { name: "초기화", exact: true }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
  });
}
