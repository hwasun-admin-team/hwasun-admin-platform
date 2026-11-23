import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import type { OpsMovement, OpsRecord } from "../../src/operations-types";
import type { InventorySnapshot } from "../../src/smart-inventory-types";
import { actors, educationOrigin, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryWorkbench, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";

const learners = ["85000000-0000-4000-8000-000000000041", "85000000-0000-4000-8000-000000000042"];
const names = ["합성 수령인 가", "합성 수령인 나"];
const stamp = "2026-11-18T02:00:00Z";

function addMovement(snapshot: InventorySnapshot, data: OpsMovement, id = randomUUID() as string) {
  const record: OpsRecord<"movement"> = { id, revision: 1, updatedBy: actors.a, updatedAt: stamp, data };
  snapshot.operations.movements.push(record);
  snapshot.transactions.push({ entity: "movement", record: structuredClone(record), voided: false });
  return record;
}

async function loanLedger(page: Page, writable = true) {
  const fixture = await mockInventoryReview(page, writable);
  const snapshot = fixture.data.get(projects.first)!;
  snapshot.permissions.recipients = true;
  snapshot.recipients = learners.map((id, i) => ({
    id, name: names[i], institutionNumber: "LOAN-" + i, qrToken: null, qrRevision: 0,
  }));
  snapshot.operations.items[0].data.kind = "loan";
  snapshot.operations.learners = learners.map((id, i) => ({
    id, revision: 1, updatedBy: actors.a, updatedAt: stamp, data: {
      institutionNumber: "LOAN-" + i, name: names[i],
      phone: "", guardianPhone: "", guardianName: "", notes: "", status: "active",
    },
  }));
  const movement = (itemId: string, learnerId: string, kind: "issue" | "return", quantity: number) =>
    addMovement(snapshot, { itemId, learnerId, kind, quantity, date: "2026-11-18", reason: "합성 대여·반납" });
  movement(reviewItems[0], learners[0], "issue", 4);
  movement(reviewItems[0], learners[0], "return", 1);
  movement(reviewItems[0], learners[1], "issue", 1);
  movement(reviewItems[0], learners[1], "return", 1);
  movement(reviewItems[1], learners[0], "issue", 2);
  await openInventoryWorkbench(page);
  await page.locator("#si-tab-history").click();
  return { fixture, snapshot, list: page.locator(".si-loan-balances") };
}

test("an outstanding loan opens the matching borrower and item, bounds a partial return and reconciles the final balance", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { list, snapshot } = await loanLedger(page);
  const submitted: OpsMovement[] = [];
  await page.route(educationOrigin + "/rest/v1/rpc/portal_inventory_command_v1", async route => {
    const body = route.request().postDataJSON();
    const cmd = body.p_command;
    expect(body.p_expected_actor_id).toBe(actors.a);
    expect(body.p_project_id).toBe(projects.first);
    expect(cmd).toMatchObject({ type: "saveMovement", expectedRevision: 0, data: { kind: "return", itemId: reviewItems[0], learnerId: learners[0] } });
    submitted.push(cmd.data);
    const row = addMovement(snapshot, cmd.data, cmd.id);
    snapshot.revision++;
    await route.fulfill({ json: { contractVersion: snapshot.contractVersion, actorId: actors.a, projectId: projects.first,
      requestId: body.p_request_id, entity: "movement", id: row.id, revision: row.revision, qrToken: null } });
  });
  await list.locator("summary").click();
  const balances = list.getByRole("listitem");
  await expect(balances).toHaveCount(1);
  await expect(balances).toContainText([reviewNames[0]]);
  await expect(balances.first()).toContainText(names[0] + " · 미반납 3개");
  await expect(list).not.toContainText(names[1]);         // fully returned
  await expect(list).not.toContainText(reviewNames[1]); // consumable issue
  const search = list.getByLabel("수령인·대여품 찾기");
  await search.fill(names[1]);
  await expect(list).toContainText("검색 조건에 맞는 대여품이 없습니다.");
  await search.fill(names[0]);
  const editor = page.getByRole("dialog", { name: "반납·재고 정정" });
  for (const quantity of [1, 2]) {
    await list.getByRole("button", { name: "반납 등록" }).click();
    await expect(editor.getByRole("combobox", { name: "물품", exact: true })).toHaveValue(reviewItems[0]);
    await expect(editor.getByRole("combobox", { name: "수령인", exact: true })).toHaveValue(learners[0]);
    await expect(editor.getByRole("combobox", { name: "처리 구분", exact: true })).toHaveValue("return");
    const count = editor.getByLabel("반납 수량"), save = editor.getByRole("button", { name: "반납·정정 저장" });
    const remaining = quantity === 1 ? 3 : 2;
    await expect(count).toHaveAttribute("max", String(remaining));
    await expect(count).toHaveValue("1");
    await editor.getByLabel("사유").fill("합성 반납 확인");
    await count.fill(String(remaining + 1));
    await expect(save).toBeDisabled();
    await count.fill(String(quantity));
    await save.click();
    await expect(editor).toBeHidden();
    if (quantity === 1) await expect(balances.first()).toContainText(names[0] + " · 미반납 2개");
  }
  await expect(list).toContainText("현재 미반납 대여품이 없습니다.");
  expect(submitted.map(row => row.quantity)).toEqual([1, 2]);
  expect(reviewStock(snapshot, reviewItems[0])).toBe(5);
});

test("read-only inventory can review outstanding returns while a role without recipient access cannot open the list", async ({ page }) => {
  const { list, snapshot, fixture } = await loanLedger(page, false);
  await list.locator("summary").click();
  await expect(list).toContainText(names[0] + " · 미반납 3개");
  await expect(list.getByRole("button", { name: "반납 등록" })).toBeDisabled();
  snapshot.permissions.recipients = false;
  snapshot.recipients = [];
  for (const person of snapshot.operations.learners) {
    person.data.name = "수령인"; person.data.institutionNumber = "";
  }
  await page.locator("#oi-refresh").click();
  await expect(page.locator("#si-panel-history")).toBeVisible();
  await expect(list).toHaveCount(0);
  await expect(page.locator("#si-panel-history")).not.toContainText(names[0]);
  await expect(page.getByRole("button", { name: "반납 등록", exact: true })).toHaveCount(0);
  expect(fixture.attempts).toHaveLength(0);
});
