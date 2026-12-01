import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { bookTitle, borrower, copyIds, libraryFixture } from "./library-fixture";

test("an interrupted checkout is reconciled from its own receipt after reloading", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await libraryFixture(page);
  let requestId: string | undefined;
  let writes = 0;
  let reads = 0;
  await page.route("**/rpc/portal_library_command_v1", async route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({
      p_project_id: ids.project, p_expected_actor_id: ids.operator,
      p_command: { op: "loan", id: copyIds[0], borrowerId: borrower.id, bookSelection: "serial", approverName: "가상 승인자" },
    });
    writes++;
    requestId = body.p_request_id;
    fixture.books[0].loaned = true;
    fixture.books[0].revision++;
    fixture.history.set(copyIds[0], [{
      id: randomUUID(), borrowerName: borrower.name, loanedAt: new Date().toISOString(),
      returnedAt: null, bookSelection: "serial",
    }]);
    await route.abort("connectionreset");
  });
  await page.route("**/rpc/portal_library_circulation_lookup_v1", async route => {
    reads++;
    expect(route.request().postDataJSON()).toEqual({
      p_project_id: ids.project, p_expected_actor_id: ids.operator, p_request_id: requestId,
    });
    await route.fulfill({ json: { projectId: ids.project, actorId: ids.operator, requestId, id: copyIds[0], operation: "loan" } });
  });

  await loginAccessActor(page, "operator");
  await page.goto("/?view=operations-library");
  const desk = page.getByRole("button", { name: "대여·반납", exact: true });
  await desk.click();
  const field = page.getByRole("textbox", { name: "도서 번호·도서명·초성" });
  const search = page.getByRole("button", { name: "도서 조회" });
  await field.fill("1");
  await search.click();
  await expect(page.getByRole("heading", { name: bookTitle })).toBeVisible();
  await page.getByRole("radio", { name: new RegExp(borrower.name) }).check();
  await page.getByLabel("승인자 이름", { exact: true }).fill("가상 승인자");
  await page.getByRole("button", { name: "대여 확정", exact: true }).click();
  const check = page.getByRole("button", { name: "이전 요청 결과 조회" });
  await expect(check).toBeVisible();
  await expect(page.locator(".lib-circ-success")).toHaveCount(0);
  const markers = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("hwasun.library-circulation.v1.")));
  const saved = await markers();
  expect(saved).toHaveLength(1);
  expect(saved[0][0]).toMatch(/^hwasun\.library-circulation\.v1\.[a-f0-9]{64}\.[a-f0-9-]{36}$/);
  expect(saved[0][0]).toContain(requestId);
  expect(saved[0][0]).not.toContain(copyIds[0]);
  expect(saved[0][1]).toBe("1");

  await page.reload();
  await desk.click();
  await expect(check).toBeVisible();
  await field.fill("1");
  await search.click();
  await expect(page.getByRole("button", { name: "반납 확정", exact: true })).toBeDisabled();
  expect(writes).toBe(1);
  await check.click();
  await expect(page.getByText("이전 대여 요청이 공동 원장에 저장됐습니다.", { exact: true })).toBeVisible();
  await expect(page.locator(".lib-circ-success")).toContainText("도서 번호 1");
  await expect(check).toHaveCount(0);
  expect(await markers()).toEqual([]);
  expect(reads).toBe(1);
  expect(writes).toBe(1);
  expect(fixture.history.get(copyIds[0])).toHaveLength(1);
  expect(fixture.books[1].loaned).toBe(false);
});
