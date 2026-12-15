import { test, expect, type Page } from "@playwright/test";
import { staffDutyView } from "../../src/staff-duty-access";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageFixtureSnapshot } from "../role-page-fixture";
import { workflowFixture } from "../workflow-fixture";
import { goTo } from "../ui-navigation";
import { activeId, earlierId, registerWorkflowScenario } from "./staff-workflow-fixture";

async function financeGuide(page: Page, entry: "품의·지출" | "증빙·장부") {
  const { policy: service } = await workflowFixture(page);
  const purchases: string[] = [];
  const fixture = await registerWorkflowScenario(page, "operator", [], {
    existingSession: true,
    purchaseRpc: async (route, rpc) => {
      purchases.push(rpc);
      expect(rpc).toBe("portal_staff_purchase_queue_v1");
      expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator });
      await route.fulfill({ json: { cases: [
        { caseId: activeId, caseTitle: "합성 미술 교구 대조", requestId: earlierId, state: "submitted", canPay: false, canReview: true },
        { caseId: earlierId, caseTitle: "표시하면 안 되는 합성 건", requestId: activeId, state: "requested", canPay: false, canReview: false },
      ] } });
    },
  });
  await loginAccessActor(page, "operator");
  await goTo(page, entry);
  const link = page.getByRole("button", { name: "행정팀 구매 확인 열기" });
  await expect(link).toBeVisible();
  expect(purchases).toEqual([]);
  return { link, service, purchases, commands: fixture.commands };
}

test("증빙·장부에서 한 번에 내 검토 목록만 열고 원본 조회와 결제 처리를 구분한다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { link, purchases, commands } = await financeGuide(page, "증빙·장부");
  await page.evaluate(id => {
    const url = new URL(location.href);
    for (const key of ["purchaseExecution", "dutyCase"]) url.searchParams.set(key, id);
    history.replaceState(history.state, "", url.href);
  }, earlierId);
  await link.press("Enter");
  const queue = page.locator(".purchase-finance");
  await expect(queue.locator("summary")).toBeFocused();
  await expect(queue.getByRole("button", { name: /합성 미술 교구 대조/ })).toBeInViewport({ ratio: 0.98 });
  await expect(queue).toContainText("1건");
  await expect(queue).not.toContainText("표시하면 안 되는 합성 건");
  await expect(queue).not.toContainText("2건");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(page.url()).not.toContain(earlierId);
  expect(await page.evaluate(() => !!history.state?.openPurchaseQueue)).toBe(false);
  await page.goBack();
  await expect(link).toBeVisible();
  expect(purchases).toEqual(["portal_staff_purchase_queue_v1"]);
  expect(commands).toEqual([]);
});

test("품의·지출을 연 뒤 보관함 권한을 회수하면 주소 이동과 구매 조회가 모두 중단된다", async ({ page }) => {
  const { link, service, purchases, commands } = await financeGuide(page, "품의·지출");
  // This account-level restriction cannot be configured as a role's menu override.
  await page.route("**/rest/v1/rpc/portal_role_page_read_v5", route => route.fulfill({ json: rolePageFixtureSnapshot({
    actorId: ids.operator, projectId: ids.project, role: "operator", canManage: true,
    revision: service.revision + 1, blockedPages: [staffDutyView],
  }) }));
  await link.click();
  await expect(page.locator("#notice")).toContainText("공유 업무 보관함의 접근 권한");
  expect(new URL(page.url()).searchParams.has("dutyPanel")).toBe(false);
  await expect(page.locator(".purchase-finance")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "품의·지출", level: 1 })).toBeVisible();
  await goTo(page, "증빙·장부");
  await expect(page.getByRole("button", { name: "빈 양식 보기" })).toBeVisible();
  await expect(link).toHaveCount(0);
  expect(purchases).toEqual([]);
  expect(commands).toEqual([]);
});
