import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const widget = "/?view=common-staff-duties&dutyWindow=today";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");

function monitor(page: Page) {
  const cases: string[] = [], files: string[] = [], writes: string[] = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.includes("/storage/v1/")) writes.push(path);
    if (!path.includes("/rest/v1/rpc/portal_staff_") || request.method() !== "POST") return;
    if (path.endsWith("/portal_staff_workflow_get_v1")) cases.push(request.postDataJSON().p_case_id);
    if (path.endsWith("/portal_staff_workflow_file_list_v1")) files.push(request.postDataJSON().p_case_id);
    if (/_(command|prepare|commit|ack|save|upload)_v\d+$/.test(path)) writes.push(path);
  });
  return { cases, files, writes };
}

for (const width of [320, 1149]) {
  test("실제 연결 순서로 실행안을 만들고 펼친 업무의 자료명만 조회한다 · " + width, async ({ page }, testInfo) => {
    const today = seoulToday();
    const dot = { key: "proof", title: "정산 증빙 대조", important: true, done: false, evidenceHint: "거래명세서, 이체확인증" };
    const stage = { ...seedStep, title: "정산 검토", status: "active" as const, subtasks: [dot] };
    const task = { ...seedCase(false), title: "교육운영비 지출결의서 검토 및 정산", dueOn: today, steps: [stage] };
    const prior = { ...seedCase(false), id: id(921), dutyId: id(921), title: "거래처 입금 내역 확인", dueOn: dutyDateAdd(today, 1) };
    const name = "합성_거래명세서_교육운영비.pdf";
    const { commands } = await scenario(page, "staff", [task, prior], {
      files: [{ id: id(922), caseId: task.id, kind: "material", name, dotKey: dot.key, stepKey: stage.key,
        mime: "application/pdf", size: 80, sha256: "a".repeat(64), uploadedAt: recordedAt, uploaderName: staffName }],
    });
    await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route => route.fulfill({ json: {
      cases: [{ id: task.id, title: task.title, section: "교육운영", assigneeId: ids.staff, assigneeName: staffName,
        startOn: null, dueOn: today, status: "open", revision: 1, completedAt: null, archiveClass: null,
        expenditure: true, purchaseLinked: false, recurring: false, canEdit: true, materialCount: 1, rollupMaterialCount: 1,
        stages: [{ key: stage.key, title: stage.title, status: stage.status, position: 1, materialCount: 1,
          dots: [{ key: dot.key, title: dot.title, important: true, done: false, materialCount: 1 }] }] }],
      links: [{ id: id(923), caseId: task.id, stepKey: stage.key, dutyId: prior.id, title: prior.title, childIndex: null,
        occurrenceOn: null, hasWorkflow: false, wholeCase: false, sourceRevision: 1, revision: 1, recurring: false,
        canMove: false, completedAt: null, startOn: null, dueOn: prior.dueOn, materialCount: 0 }],
    } }));
    await page.setViewportSize({ width, height: 900 });
    const audit = monitor(page);
    await page.goto(widget);
    await page.getByRole("button", { name: "업무 도우미", exact: true }).click();
    await page.getByRole("button", { name: "지금 뭘 먼저 해야 해?", exact: true }).click();
    const plan = page.locator(".ta-analysis");
    await expect(plan.locator(".ta-plan-item h4")).toHaveText([prior.title, task.title]);
    const item = plan.locator(".ta-plan-item").filter({ has: page.getByRole("heading", {name: task.title, exact: true}) });
    await expect(item).toContainText("미완료로 연결");
    await expect(item).toContainText("남은 점 업무 1건");
    const evidence = item.locator(".ta-evidence");
    const toggle = evidence.getByText("단계별 자료 대조", { exact: true });
    await expect(toggle).toBeVisible();
    await expect(plan).not.toContainText(name);
    expect(audit).toEqual({ cases: [], files: [], writes: [] });
    await toggle.press("Enter");
    await expect(evidence).toContainText(name);
    await expect(evidence).toContainText(dot.evidenceHint);
    await expect(evidence).toContainText("정산 검토 · 진행 중");
    await expect(evidence.locator(".ta-evidence-next")).toContainText(dot.title);
    await expect(evidence.locator(".ta-evidence-match")).toContainText("안내 문구 포함");
    await expect(evidence.locator(".ta-plan-notice")).toContainText("이체확인증");
    await expect(evidence).not.toContainText("a".repeat(64));
    expect(audit).toEqual({ cases: [task.id], files: [task.id], writes: [] });
    const panes = page.locator(".ta-thread, .ta-analysis, .ta-plan-item, .ta-evidence[open]");
    expect(await panes.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
    await toggle.evaluate(node => node.scrollIntoView({block: "center"}));
    await page.screenshot({path: testInfo.outputPath("today-analysis-" + width + ".png")});

    await toggle.click();
    await expect(evidence).not.toContainText(name);
    // The previous result must not survive changed permissions on the next opening.
    await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route => route.fulfill({status: 403, json: {code: "42501"}}));
    await toggle.click();
    await expect(evidence.getByRole("alert")).toContainText("권한과 연결");
    await expect(evidence).not.toContainText(name);
    expect(audit).toEqual({ cases: [task.id, task.id], files: [task.id], writes: [] });
    expect(commands).toEqual([]);
  });
}

test("상위 업무를 열 수 없는 협조는 요청자 차례로 분리하고 연결 조회 실패 후 복구한다", async ({page}) => {
  const request = {
    id: id(931), caseId: id(932), caseTitle: "합성 직무 연수 결과", stepKey: seedStep.key, stepTitle: seedStep.title,
    senderId: ids.operator, senderName: managerName, recipientId: ids.staff, recipientName: staffName,
    material: "교육 확인증", state: "answered", note: "교육 확인증을 보내주세요.", response: "아직 발급 전입니다.",
    requestedAt: recordedAt, answeredAt: recordedAt, resolvedAt: null, resolverName: null, files: [],
    canAnswer: false, canResolve: false, canOpenCase: false,
  };
  const { commands } = await scenario(page, "staff", [], {
    helpRpc: (route, rpc) => route.fulfill({ json: rpc.endsWith("_count_v1") ? 0 : rpc.endsWith("_help_v1") ? [request] : [] }),
  });
  let unavailable = true;
  await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route => unavailable
    ? route.fulfill({ status: 503, json: { code: "unavailable" } })
    : route.fulfill({ json: { cases: [], links: [] } }));
  const audit = monitor(page);
  await page.goto(widget);
  await expect(page.locator(".today-help-waiting")).toBeVisible();
  await page.getByRole("button", { name: "업무 도우미", exact: true }).click();
  const question = page.getByRole("textbox", {name: "도우미에게 입력"});
  await question.fill("왜 확인 대기 중이야?");
  await question.press("Enter");
  const plan = page.locator(".ta-analysis");
  await expect(plan).toContainText("일부 정보를 불러오지 못해 확인된 기록만 표시합니다.");
  const waiting = plan.locator(".ta-plan-item[data-waiting]");
  await expect(waiting).toContainText(request.caseTitle);
  await expect(waiting).toContainText("요청자 확인 대기");
  await expect(waiting).toContainText(request.response);
  await expect(waiting.locator("a")).toHaveAttribute("href", "?view=common-staff-duties&stageHelp=" + request.id);
  await expect(plan.locator(".ta-evidence")).toHaveCount(0);
  unavailable = false;
  await plan.getByRole("button", { name: "연결 다시 조회" }).click();
  await expect(waiting).toContainText(request.caseTitle);
  await expect(plan.getByRole("button", { name: "연결 다시 조회" })).toHaveCount(0);
  await expect(plan.locator(".ta-evidence")).toHaveCount(0);
  expect(audit).toEqual({ cases: [], files: [], writes: [] });
  expect(commands).toEqual([]);
});
