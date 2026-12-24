import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { inventoryOrderRows } from "../../src/inventory-orders";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { WorkflowFlowCommand, WorkflowHandoff } from "../../src/staff-workflow-flow";
import { purchasePlanForDraft } from "../../src/staff-workflow-purchase-preset";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryWorkbench, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";
import { openAdditionalTools, activeId, expandCalendarStage, openCalendarRecord, openCalendarTools, openDotMaterials, scenario, seedCase } from "./staff-workflow-fixture";
import { purchaseScenario } from "./staff-purchase-execution-fixture";

async function purchaseArchive(page: Page, title: string) {
  const archive = page.getByRole("region", { name: "업무 진행과 증빙", exact: true });
  await expect(archive.getByRole("heading", { name: title, exact: true })).toBeVisible();
  return archive;
}

async function openPurchaseArchive(page: Page, title: string) {
  const drawer = await openCalendarRecord(page, title);
  await expect(drawer.getByRole("button", { name: "구매 절차 추가" })).toHaveCount(0);
  await expect(drawer.locator("details.staff-purchase-execution")).toHaveCount(0);
  await openCalendarTools(drawer);
  await openAdditionalTools(drawer);
  await drawer.getByRole("button", { name: "보관함·인계", exact: true }).click();
  return purchaseArchive(page, title);
}

async function createPurchaseGoal(page: Page, title: string) {
  await page.getByRole("button", { name: "이 날짜에 업무 등록" }).click();
  await page.getByRole("textbox", { name: "업무 명", exact: true }).fill(title);
  await enterSetting(page,"stages");
  await page.getByRole("button", { name: "새로 설계", exact: true }).click();
  await page.getByRole("button", { name: "물품 구매·지출", exact: true }).click();
  await page.getByRole("button", { name: "구매 절차 적용", exact: true }).click();
  await applySetting(page);
  await page.getByRole("button", { name: "저장" }).click();
}

test("purchase execution: an unrelated new purchase starts with an editable plan, pending DOTs and evidence requirements", async ({ page }) => {
  const title = "합성 이동식 서가 구매";
  const fixture = await scenario(page, "staff", []);
  await createPurchaseGoal(page, title);
  const drawer = await openCalendarRecord(page, title);
  const creation = fixture.commands[0];
  expect(creation.op).toBe("create");
  if (!("steps" in creation)) throw new Error("Expected a new purchase plan");
  expect(creation.steps.map(step => step.key)).toEqual([
    "prepare", "purchase-request", "purchase-payment", "purchase-paperwork",
    "run", "purchase-storage", "evidence", "purchase-review",
  ]);
  const dots = creation.steps.flatMap(step => step.subtasks ?? []);
  expect(dots.length).toBeGreaterThanOrEqual(8);
  expect(dots.every(dot => !dot.done)).toBe(true);
  expect(dots.filter(dot => dot.evidenceHint).length).toBeGreaterThan(0);
  for (const pattern of [/카드/, /사진/, /QR/, /보관/, /증빙/]) {
    expect(dots.map(dot => [dot.title, dot.evidenceHint].join(" ")).join("\n")).toMatch(pattern);
  }
  await expect(drawer.locator("[data-workflow-step]")).toHaveCount(creation.steps.length);
  await expect(drawer.getByRole("button", { name: "단계 추가", exact: true })).toBeEnabled();
  expect(fixture.files).toEqual([]);
});

test("purchase execution: a worker adds selected purchase stages to an open goal without losing completed DOT records", async ({ page }) => {
  const prior = seedCase(false);
  prior.title = "합성 자조모임 물품 구매";
  prior.dueOn = seoulToday();
  prior.category = "general";
  prior.basisVersion = "general-v1";
  prior.steps[0].note = "지난 모임에서 교육생이 정한 품목";
  prior.steps[0].subtasks = [{ key: "confirmed-needs", title: "필요 물품 조사", done: true, important: true }];
  const existing = structuredClone(prior.steps[0]);
  const fixture = await scenario(page, "staff", [prior]);
  const archive = await openPurchaseArchive(page, prior.title);
  await archive.getByRole("button", { name: "구매 절차 추가", exact: true }).click();
  const picker = archive.getByRole("group", { name: "물품 구매·지출 절차" }).getByRole("checkbox");
  const selected = await picker.count();
  expect(selected).toBeGreaterThanOrEqual(8);
  for (let i = 1; i < selected; i++) await picker.nth(i).uncheck();
  await archive.getByRole("button", { name: "선택한 단계 추가", exact: true }).click();
  await expect.poll(() => fixture.cases.get(activeId)!.steps.length).toBe(2);
  expect(fixture.cases.get(activeId)!.steps[0]).toEqual(existing);
  expect(fixture.cases.get(activeId)!.steps[1]).toMatchObject({ status: "pending", subtasks: expect.any(Array) });
  await page.goto("/?view=common-staff-duties");
  const restored = await openCalendarRecord(page, prior.title);
  await expect(restored.locator("[data-workflow-step]")).toHaveCount(2);
  await expandCalendarStage(restored, existing.key);
  await expect(restored.locator('[data-workflow-subtask="confirmed-needs"]')).toContainText("필요 물품 조사");
});

test("purchase execution: inventory staff link an existing grouped request back to a later calendar goal without receiving goods", async ({ page }) => {
  const ledger = await mockInventoryReview(page);
  await page.route(educationOrigin + "/rest/v1/portal_memberships*", route =>
    route.fulfill({ json: [{ project_id: projects.first, role: "coordinator" }] }));
  const state = ledger.data.get(projects.first)!;
  const before = reviewItems.map(id => reviewStock(state, id));
  await openInventoryWorkbench(page);
  expect(ledger.reads).toContain(projects.first);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  await page.getByRole("button", { name: "발주 등록", exact: true }).click();
  const form = page.getByRole("dialog", { name: "발주 등록" });
  await form.getByRole("button", { name: "서식 외 구입신청서" }).click();
  await form.getByLabel("신청자", { exact: true }).fill("합성 교육 담당자");
  await form.getByLabel("1번 품명", { exact: true }).selectOption(reviewItems[0]);
  await form.getByLabel("1번 신청 수량", { exact: true }).fill("2");
  await form.getByLabel("1번 단가", { exact: true }).fill("1000");
  await form.getByLabel("1번 구입처", { exact: true }).fill("합성 교육상사");
  await form.getByRole("button", { name: "발주 내용 확인" }).click();
  await form.getByRole("button", { name: "발주 등록 확정" }).click();
  await expect(form).toHaveCount(0);
  const order = inventoryOrderRows(state).find(item => item.order.request)!;
  const requestId = order.order.request!.id;
  expect(order).toMatchObject({ received: 0, order: { quantity: 2 } });
  const source = structuredClone(order.order.request);
  const purchase = purchaseScenario({ caseId: activeId, caseTitle: "합성 자조모임 준비",
    requestId, projectId: projects.first, educationId: actors.a, financeId: actors.b, lines: [
      { itemId: reviewItems[0], itemName: order.itemName, orderId: order.order.id, quantity: 2, received: 0, closed: false },
    ] });
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_purchase_*", route =>
    purchase.rpc(route, new URL(route.request().url()).pathname.split("/").pop()!, actors.a));
  const existing = { ...seedCase(false), title: "합성 자조모임 준비",
    category: "general", basisVersion: "general-v1", assigneeId: actors.a, dueOn: seoulToday() };
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({ json: { cases: [existing] } }));
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_workflow_get_v1", route => {
    expect(route.request().postDataJSON().p_case_id).toBe(activeId);
    return route.fulfill({ json: { case: existing, history: [], canEdit: true, canManage: false, workCompletedAt: null } });
  });
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_duty_list_v1", route =>
    route.fulfill({ json: { actorName: "합성 교육 담당자", actorTeam: "교육팀", canManage: true, assignees: [], tasks: [{
      id: activeId, title: existing.title, assigneeId: actors.a, assigneeName: "합성 교육 담당자", assignedByName: "합성 담당자",
      assignedAt: "2026-12-01T01:00:00Z", dueOn: existing.dueOn, completedAt: null, completedByName: null, visibility: "team", structure: null,
    }] } }));
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_workflow_flow_v1", route =>
    route.fulfill({ json: { links: [], handoffs: [], recipients: [] } }));
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_workflow_file_list_v1", route => route.fulfill({ json: [] }));
  const orders = page.getByRole("tabpanel", { name: "발주 관리", exact: true });
  await orders.getByRole("row").filter({ hasText: reviewNames[0] }).getByRole("button", { name: "상세" }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세" });
  await detail.getByText("캘린더 구매 업무", { exact: true }).click();
  await detail.getByRole("combobox", { name: "연결할 캘린더 업무", exact: true }).selectOption(activeId);
  await detail.getByRole("combobox", { name: "구매 방식", exact: true }).selectOption("offline");
  await detail.getByRole("button", { name: "구입신청서 연결", exact: true }).click();
  await expect.poll(() => purchase.row?.state).toBe("requested");
  expect(purchase.commands[0].command).toEqual({ op: "link", caseId: activeId, requestId, channel: "offline" });
  const returnLink = detail.getByRole("link", { name: "캘린더로 돌아가기", exact: true });
  await expect(returnLink).toHaveAttribute("href", new RegExp("dutyCase=" + activeId));
  await expect(detail.getByRole("link", { name: "카드결제일 기록 열기" })).toHaveCount(0);
  await returnLink.click();
  await expect(page).toHaveURL(new RegExp("dutyCase=" + activeId));
  const archive = page.getByRole("region", { name: "업무 진행과 증빙", exact: true });
  await expect(archive.getByRole("heading", { name: existing.title, exact: true })).toBeVisible();
  await archive.getByText("구매·지출 원장", { exact: true }).click();
  // The same link becomes actionable only when the server returns permission to record payment.
  await page.route(educationOrigin + "/rest/v1/rpc/portal_staff_purchase_execution_v1", route => route.fulfill({
    json: { execution: { ...purchase.row, canPay: true }, canLink: false },
  }));
  await archive.getByRole("link", { name: /발주·입고 열기/ }).click();
  await expect(page).toHaveURL(new RegExp("purchaseOrder=" + order.order.id));
  await expect(page.getByRole("dialog", { name: "발주 상세" })).toContainText(order.itemName);
  const financeLink = detail.getByRole("link", { name: "카드결제일 기록 열기" });
  await expect(financeLink).toHaveAttribute("href", "?view=common-staff-duties&purchaseExecution=" + activeId);
  await financeLink.click();
  await expect(page.getByRole("dialog", { name: "구매 처리 · " + existing.title })).toContainText("실제 결제일을 기록하세요");
  expect(purchase.commands).toHaveLength(1);
  expect(ledger.attempts.map(command => command.type)).toEqual(["saveReorderIntent"]);
  expect(reviewItems.map(id => reviewStock(state, id))).toEqual(before);
  expect(inventoryOrderRows(state).find(item => item.order.id === order.order.id)?.order.request).toEqual(source);
});

test("purchase execution: actual payment, physical delivery, and finance sign-off remain separate across an evidence correction", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const current = seedCase(false), title = "합성 자조모임 물품 구매";
  const plan = purchasePlanForDraft(null, 2026)!;
  Object.assign(current, plan, { title, dueOn: seoulToday(),
    steps: plan.steps.map(step => ({ ...step, status: "pending", note: "", followUpOn: null })) });
  const requestId = "83000000-0000-4000-8000-000000000144";
  const line = { itemId: reviewItems[0], itemName: "합성 자조모임 가위", orderId: "83000000-0000-4000-8000-000000000145",
    quantity: 2, received: 0, closed: false };
  const handoffs: WorkflowHandoff[] = [];
  const purchase = purchaseScenario({ projectId: ids.project, caseId: activeId, caseTitle: title, requestId,
    educationId: ids.staff, financeId: ids.operator, lines: [line], eligibleHandoffs: () => handoffs.filter(h => h.state === "sent").map(h => h.id) });
  const receipt = { name: "card-receipt.txt", mimeType: "text/plain", buffer: Buffer.from("Demo paid receipt 2 x 1000 KRW.") };
  const correction = { name: "corrected-statement.txt", mimeType: "text/plain", buffer: Buffer.from("Demo corrected quantity 2.") };
  const photo = { name: "inspection-photo.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO5fZCkAAAAASUVORK5CYII=", "base64") };
  const staffOnly = "private-planning.txt";
  const files: StaffWorkflowFile[] = [{ id: "83000000-0000-4000-8000-000000000146", caseId: activeId, kind: "material",
    name: staffOnly, stepKey: "prepare", mime: "text/plain", size: 8, sha256: "4".repeat(64),
    uploadedAt: "2026-12-01T01:00:00Z", uploaderName: "합성 교육 담당자" }];
  async function flowRpc(route: Route, rpc: string, actorId: string) {
    const body = route.request().postDataJSON();
    if (rpc === "portal_staff_workflow_flow_v1") {
      if (purchase.row?.state === "returned" && handoffs.length === 1) {
        Object.assign(handoffs[0], { state: "returned", responseNote: purchase.row.reviewNote, respondedAt: "2026-12-02T03:00:00Z" });
      }
      const readable = handoffs.filter(h => body.p_case_id ? h.caseId === body.p_case_id : actorId === h.recipientId);
      return route.fulfill({ json: { links: [], handoffs: readable, recipients: actorId === ids.staff
        ? [{ id: ids.operator, name: "합성 행정 담당자", team: "행정팀" }] : [] } });
    }
    const command = body.p_command as WorkflowFlowCommand;
    if (command.op !== "send") throw new Error("Unexpected handoff " + command.op);
    expect(actorId).toBe(ids.staff);
    expect(command).toMatchObject({ caseId: activeId, stepKey: "evidence", recipientId: ids.operator, fileScope: "case" });
    if (handoffs.length) expect(command.replacesId).toBe(handoffs[0].id);
    const selected = files.filter(file => command.fileIds?.includes(file.id));
    expect(selected.map(file => file.name)).not.toContain(staffOnly);
    expect(selected).toHaveLength(handoffs.length ? 3 : 2);
    handoffs.push({ id: body.p_request_id, caseId: activeId, caseTitle: title, stepKey: "evidence", stepTitle: "지출 증빙 편철과 인계",
      senderId: ids.staff, senderName: "합성 교육 담당자", recipientId: ids.operator, recipientName: "합성 행정 담당자",
      state: "sent", sentAt: "2026-12-02T02:00:00Z", respondedAt: null, responseNote: "", note: command.note, fileScope: "case", replacesId: command.replacesId, files: selected });
    return route.fulfill({ json: { id: body.p_request_id } });
  }
  const options = { files, flowRpc, purchaseRpc: purchase.rpc, uploadFiles: [receipt, photo, correction] };
  await scenario(page, "staff", [current], options);
  let archivePanel = await openPurchaseArchive(page, title);
  const book = (panel: Locator) => panel.locator("details.staff-purchase-execution");
  let ledger = book(archivePanel);
  await ledger.getByRole("combobox", { name: "구입신청서", exact: true }).selectOption(requestId);
  await ledger.getByRole("button", { name: "구입신청 연결", exact: true }).click();
  await expect(ledger.getByText(/^입고 전 · 0\/1품목/)).toBeVisible();
  await expect(ledger.getByRole("button", { name: "실제 카드결제 확인" })).toHaveCount(0);
  const financeContext = await browser.newContext({ viewport: { width: 1109, height: 901 } });
  try {
    const finance = await financeContext.newPage();
    await scenario(finance, "operator", [current], options);
    async function openFinance(stateLabel: string) {
      await finance.goto("/?view=common-staff-duties");
      await expect(finance.getByRole("region", { name: "업무 캘린더", exact: true })).toBeVisible();
      await expect(finance.getByText("행정팀 구매 확인", { exact: true })).toHaveCount(0);
      await finance.getByRole("tab", { name: "공유 업무 보관함", exact: true }).click();
      await expect(finance.getByText("카드결제일 기록 · 지출 증빙 검토", { exact: true })).toBeVisible();
      await finance.getByText("행정팀 구매 확인", { exact: true }).click();
      const task = stateLabel === "결제 대기" ? "카드결제일 기록" : "지출 증빙 검토";
      const group = finance.getByRole("region", { name: task, exact: true });
      await expect(group.getByRole("heading")).toContainText("1건");
      await group.getByRole("button", { name: title + " · " + stateLabel, exact: true }).click();
      return finance.getByRole("region", { name: "구매 처리 · " + title, exact: true });
    }
    let review = await openFinance("결제 대기");
    await expect(finance).toHaveURL(new RegExp("purchaseExecution=" + activeId));
    await finance.goto("/?view=common-staff-duties&purchaseExecution=" + activeId);
    await expect(review).toBeVisible();
    const width = await finance.getByRole("dialog", { name: "구매 처리 · " + title }).evaluate(node => node.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(420);
    expect(await finance.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1110);
    await expect(review.getByText("2,000원", { exact: true })).toBeVisible();
    await expect(review.getByRole("region", { name: "지금 할 일" })).toContainText("카드 승인 내역과 대조");
    await expect(review.getByRole("button", { name: "실제 카드결제 확인" })).toHaveAccessibleDescription(/결제일과 메모가 저장/);
    await expect(review).toContainText("합성 교육상사");
    await expect(review.getByRole("link", { name: /발주·입고 열기/ })).toHaveCount(0);
    await review.getByLabel("실제 카드결제일").fill(seoulToday());
    await review.getByRole("textbox", { name: "결제 메모" }).fill("합성 카드승인 확인");
    await review.getByRole("button", { name: "실제 카드결제 확인" }).click();
    await expect.poll(() => purchase.row?.state).toBe("paid");
    await expect(review).toContainText("물품 담당자가 입고·검수 후");
    await page.reload();
    archivePanel = await purchaseArchive(page, title);
    ledger = book(archivePanel);
    await expect(ledger.getByText(/^입고 전 · 0\/1품목/)).toBeVisible();
    async function attach(stageKey: string, dotKey: string, file: typeof receipt) {
      const stage = archivePanel.locator('[data-workflow-step="' + stageKey + '"]');
      const dot = stage.locator('[data-workflow-subtask="' + dotKey + '"]');
      await openDotMaterials(dot);
      await dot.locator('input[type=file]').setInputFiles(file);
      await dot.getByRole("button", { name: "점 업무 자료 저장" }).click();
      await expect(dot.getByRole("button", { name: file.name + " 다운로드" })).toBeVisible();
    }
    await attach("purchase-paperwork", "purchase-paperwork-receipt", receipt);
    const fileId = (name: string) => files.find(file => file.name === name)!.id;
    await ledger.getByRole("combobox", { name: "사전등록 근거 · 영수증 또는 거래명세서" }).selectOption(fileId(receipt.name));
    await ledger.getByRole("button", { name: "물품관리 사전등록 확인", exact: true }).click();
    await expect.poll(() => purchase.row?.preregistration).toBe("before_delivery");
    await expect(ledger.getByRole("button", { name: "실물 검수 기록", exact: true })).toBeDisabled();
    await expect(ledger.getByText(/^입고 전 · 0\/1품목/)).toBeVisible();
    // The independent inventory ledger reports arrival only after its actual receipt is posted.
    line.received = 2;
    await page.reload();
    archivePanel = await purchaseArchive(page, title); ledger = book(archivePanel);
    await expect(ledger.getByText(/^전체 입고 · 1\/1품목/)).toBeVisible();
    await attach("run", "purchase-inspection-photo", photo);
    await ledger.getByRole("combobox", { name: "실물 검수 사진", exact: true }).selectOption(fileId(photo.name));
    await ledger.getByRole("button", { name: "실물 검수 기록", exact: true }).click();
    await ledger.getByRole("textbox", { name: "QR을 부착한 보관 위치" }).fill("교육자료실 2번 선반");
    await ledger.getByRole("button", { name: "QR 출력·부착 및 물품 배치 확인" }).click();
    await expect(ledger).toContainText("교육자료실 2번 선반");
    async function sendBundle(attachments: string[], note: string) {
      const revised = handoffs.length > 0;
      await archivePanel.getByRole("button", { name: revised ? "보완하여 다시 인계" : "증빙 파일철 인계", exact: true }).click();
      const form = archivePanel.getByRole("region", { name: "단계 연결과 인계" }).locator("form.workflow-flow-form");
      if (!revised) {
        await form.getByRole("combobox", { name: "인계할 단계" }).selectOption("evidence");
        await form.getByRole("combobox", { name: "받는 담당자" }).selectOption(ids.operator);
      }
      await form.getByLabel("인계 메모", { exact: true }).fill(note);
      for (const fileName of attachments) await form.getByRole("checkbox", { name: fileName }).check();
      await form.getByRole("button", { name: revised ? "보완본 인계" : "파일철 인계 보내기" }).click();
      await expect(form).toHaveCount(0);
      await page.reload(); archivePanel = await purchaseArchive(page, title); ledger = book(archivePanel);
      await ledger.getByRole("combobox", { name: "행정팀에 보낸 증빙 파일철" }).selectOption(handoffs.at(-1)!.id);
      await ledger.getByRole("combobox", { name: "영수증", exact: true }).selectOption(fileId(receipt.name));
      if (revised) await ledger.getByRole("combobox", { name: "거래명세서", exact: true }).selectOption(fileId(correction.name));
      await ledger.getByRole("button", { name: revised ? "보완 증빙 재제출" : "지출 증빙 제출" }).click();
      await expect.poll(() => purchase.row?.state).toBe("submitted");
    }
    await sendBundle([receipt.name, photo.name], "합성 구매 1차 증빙");
    review = await openFinance("행정 검토 중");
    await expect(review.getByRole("region", { name: "지금 할 일" })).toContainText("검수 사진");
    await expect(review.getByText("2,000원", { exact: true })).toBeVisible();
    await expect(review.getByLabel("행정 검토 의견")).toHaveAccessibleDescription(/의견에 사유를 적고/);
    await finance.setViewportSize({ width: 360, height: 740 });
    expect(await review.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const offeredPhoto = review.getByRole("button", { name: photo.name, exact: true });
    await expect(offeredPhoto).toBeVisible();
    const [downloadedPhoto] = await Promise.all([finance.waitForEvent("download"), offeredPhoto.click()]);
    expect(downloadedPhoto.suggestedFilename()).toBe(photo.name);
    expect(await readFile((await downloadedPhoto.path())!)).toEqual(photo.buffer);
    const [bundle] = await Promise.all([finance.waitForEvent("download"),
      review.getByRole("button", { name: "증빙 파일철 ZIP 받기" }).click()]);
    const archive = unzipSync(await readFile((await bundle.path())!));
    const paths = ["증빙/01_" + receipt.name, "증빙/02_" + photo.name, "증빙목록.csv"];
    expect(Object.keys(archive).sort()).toEqual(paths.sort());
    expect(Buffer.from(archive["증빙/01_" + receipt.name])).toEqual(receipt.buffer);
    expect(Buffer.from(archive["증빙/02_" + photo.name])).toEqual(photo.buffer);
    expect(strFromU8(archive["증빙목록.csv"])).not.toContain(staffOnly);
    await expect(review.getByText(staffOnly, { exact: true })).toHaveCount(0);
    await expect(review.getByRole("button", { name: "보완 요청", exact: true })).toBeDisabled();
    await review.getByRole("textbox", { name: "행정 검토 의견" }).fill("합성 거래명세서의 수량을 다시 확인하세요.");
    await review.getByRole("button", { name: "보완 요청", exact: true }).click();
    await expect.poll(() => purchase.row?.state).toBe("returned");
    await expect(review).toContainText("보완한 증빙을 다시 제출");
    await page.reload(); archivePanel = await purchaseArchive(page, title); ledger = book(archivePanel);
    await expect(ledger).toContainText("합성 거래명세서의 수량을 다시 확인하세요.");
    await expect(ledger.getByRole("button", { name: "지출 증빙 확인 완료", exact: true })).toHaveCount(0);
    await attach("purchase-paperwork", "purchase-paperwork-statement", correction);
    await sendBundle([receipt.name, photo.name, correction.name], "합성 수량 보완");
    review = await openFinance("행정 검토 중");
    await expect(review.getByRole("button", { name: correction.name, exact: true })).toBeVisible();
    await review.getByRole("textbox", { name: "행정 검토 의견" }).fill("합성 결제·입고·정정 내역 확인");
    await review.getByRole("button", { name: "지출 증빙 확인 완료", exact: true }).click();
    await expect.poll(() => purchase.row?.state).toBe("approved");
    await expect(review).toContainText("지출 증빙 검토가 끝났습니다.");
    await page.reload(); archivePanel = await purchaseArchive(page, title); ledger = book(archivePanel);
    await expect(ledger.getByText("확인 완료", { exact: true })).toBeVisible();
    await expect(ledger.getByLabel("실제 카드결제일")).toHaveCount(0);
    expect(purchase.commands.map(({ command }) => command.op)).toEqual(["link", "pay", "preregister", "inspect", "place", "submit", "return", "submit", "approve"]);
    expect(purchase.row).toMatchObject({ preregistration: "before_delivery", photoFileId: fileId(photo.name),
      receiptFileId: fileId(receipt.name), statementFileId: fileId(correction.name), location: "교육자료실 2번 선반" });
    expect(handoffs[0].files.map(file => file.name)).toEqual([receipt.name, photo.name]);
  } finally { await financeContext.close(); }
});
