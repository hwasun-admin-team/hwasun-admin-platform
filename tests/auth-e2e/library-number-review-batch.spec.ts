import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { libraryFixture } from "./library-fixture";

test("existing labels are compared in one request and exceptions can be found beyond the first result page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const service = await libraryFixture(page);
  const serials = Array.from({ length: 60 }, (_, index) => index + 1);
  let reviewCalls = 0;
  await page.route("**/rpc/portal_library_copy_number_review_v1", route => {
    reviewCalls++;
    expect(route.request().postDataJSON()).toEqual({
      p_project_id: ids.project, p_expected_actor_id: ids.operator, p_serials: serials,
    });
    return route.fulfill({ json: { copies: serials.map(number => ({
      serial: number, title: "합성 책 " + number, barcode: "BK-" + number, verified: true,
    })) } });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "도서관리");
  await expect(page.getByText(/검색 결과/)).toBeVisible();
  const previousReads = service.catalogQueries.length;
  await page.getByRole("button", { name: "기존 번호표 대조" }).click();
  const dialog = page.getByRole("dialog", { name: "기존 번호표 대조" });
  const rows = serials.map(number => String(number).padStart(4, "0") + "\t" + (number === 60 ? "MISMATCH" : "BK-" + number));
  await dialog.getByRole("textbox", { name: "소장번호·실물 바코드" }).fill(rows.join("\n"));
  await dialog.getByRole("button", { name: "대조 결과 보기" }).click();
  await expect(dialog.getByRole("status")).toHaveText("60행 · 재확인 1행 · 검토용");
  await expect(dialog.getByRole("listitem")).toHaveCount(50);
  await dialog.getByRole("checkbox", { name: "재확인만 보기" }).check();
  await expect(dialog.getByRole("listitem")).toHaveCount(1);
  await expect(dialog.getByRole("listitem")).toContainText("실물 바코드 불일치");
  await dialog.getByRole("checkbox", { name: "재확인만 보기" }).uncheck();
  await dialog.getByRole("button", { name: "다음 10행 보기" }).click();
  await expect(dialog.getByRole("listitem")).toHaveCount(60);
  expect(reviewCalls).toBe(1);
  expect(service.catalogQueries).toHaveLength(previousReads);
  expect(service.commands).toEqual([]);
});
