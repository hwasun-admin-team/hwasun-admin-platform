import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDutyCommand } from "../../src/shared-staff-duty-api";
import type { WorkflowMaterialItem } from "../../src/staff-workflow-files-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { applySetting, enterSetting } from "./staff-duty-editor-helper";
import { earlierNote, scenario, seedCase, staffName } from "./staff-workflow-fixture";

async function findMaterial(page: Page, revoke = false) {
  await page.setViewportSize({ width: revoke ? 390 : 1149, height: 820 });
  const source = seedCase(true);
  const { cases, commands } = await scenario(page, "staff", [source]);
  const item: WorkflowMaterialItem = {
    file: {
      id: randomUUID(), caseId: source.id, name: "합성 출석부.txt", kind: "material", stepKey: source.steps[0].key,
      uploadedAt: "2026-11-30T14:59:00Z", uploaderName: staffName, mime: "text/plain", size: 21, sha256: "a".repeat(64),
    },
    caseTitle: source.title, originalCaseTitle: source.title, section: "교육 운영", stepTitle: source.steps[0].title,
    dotTitle: "합성 서명 받기", sameDot: false,
  };
  const other = { ...item, file: { ...item.file, id: randomUUID(), name: "다른 원본.txt" } };
  const writes: SharedDutyCommand[] = [];
  const storage: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/storage/v1/object/")) storage.push(request.method());
  });
  const scope = { p_project_id: ids.project, p_expected_actor_id: ids.staff };
  await page.route("**/rpc/portal_staff_workflow_material_library_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({ ...scope, p_query: "", p_offset: 0 });
    return route.fulfill({ json: { items: [other, item], hasMore: false, sections: [item.section] } });
  });
  const checks: unknown[] = [];
  await page.route("**/rpc/portal_staff_workflow_map_files_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject(scope);
    checks.push(body.p_context);
    if (revoke) return route.fulfill({ status: 403, json: { code: "42501", message: "access revoked" } });
    return route.fulfill({ json: { hasMore: false, items: [other, item].map(row => ({
      ...row, usedAt: row.file.uploadedAt, sourceTitle: source.title, isDefault: false, canSetDefault: false,
    })) } });
  });
  await page.route("**/rpc/portal_staff_duty_command_v1", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject(scope);
    const command: SharedDutyCommand = body.p_command;
    writes.push(command);
    if (command.op !== "create") throw new Error("Unexpected duty command");
    const id = randomUUID();
    cases.set(id, { ...seedCase(false), id, dutyId: id, title: command.title, dueOn: command.dueOn });
    return route.fulfill({ json: { id } });
  });
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  const panel = page.getByRole("region", { name: "오늘 내 업무 타임라인", exact: true });
  await panel.getByRole("button", { name: "업무 도우미" }).click();
  const input = panel.getByRole("textbox", { name: "도우미에게 입력" });
  await input.fill(revoke ? "2026년 11월 ㅊㅅㅂ 자료 찾아줘" : "2026년 11월 ㅊㅅㅂ 자료 찾아서 오늘 점 업무로 등록해줘");
  await input.press("Enter");
  const result = panel.getByRole("button", { name: /합성 출석부\.txt/ });
  await expect(result).toBeVisible();
  await expect(panel).not.toContainText(other.file.name);
  await expect(panel).not.toContainText(earlierNote);
  expect(checks).toHaveLength(0);
  if (revoke) await result.click();
  else {
    await input.fill("2번 선택");
    await input.press("Enter");
    await expect(panel.getByRole("alert")).toContainText("현재 보이는 결과");
    await input.fill("1번으로 오후 2시 등록");
    await input.press("Enter");
    await expect(panel.locator(".ta-preview")).toContainText("14:00");
    await input.fill("제목을 출석 확인으로 변경");
    await input.press("Enter");
    await expect(panel.locator(".ta-preview")).toContainText("출석 확인");
    await expect(panel.locator(".ta-preview")).toContainText(item.file.name);
  }
  const review = panel.getByRole("button", { name: "등록 화면에서 검토" });
  await review.click();
  await expect.poll(() => checks).toContainEqual({ caseId: source.id, originalsOnly: true });
  const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
  expect(writes).toEqual([]);
  expect(commands).toEqual([]);
  expect(storage).toEqual([]);
  return { editor, panel, item, other, writes, storage, commands };
}

test("도우미에서 고른 원본만 비공개 초안에 연결하고 저장할 때만 새 업무를 만든다", async ({ page }) => {
  const { editor, item, other, writes, storage, commands } = await findMaterial(page);
  await expect(editor).toBeVisible();
  await expect(editor.getByRole("button", { name: "메모·첨부", exact: true })).toContainText("파일 1개");
  await enterSetting(editor, "notes");
  const picker = editor.locator("details.workflow-reference-files");
  await expect(picker.locator("summary")).toContainText("1개 선택");
  await picker.locator("summary").click();
  await expect(picker.getByRole("checkbox", { name: item.file.name, exact: true })).toBeChecked();
  await expect(picker.getByRole("checkbox", { name: other.file.name, exact: true })).not.toBeChecked();
  await applySetting(editor);
  const title = editor.getByRole("textbox", { name: "업무 명", exact: true });
  await title.fill("새 출석부 확인");
  expect(writes).toEqual([]);
  await editor.getByRole("button", { name: "저장", exact: true }).click();
  await expect(editor).toBeHidden();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    op: "create", title: "새 출석부 확인", assigneeId: ids.staff, dueOn: seoulToday(), visibility: "private",
    calendar: { importance: "low", startTime: "14:00" },
    referenceFiles: [{ sourceCaseId: item.file.caseId, fileId: item.file.id }],
  });
  for (const key of ["coAssigneeIds", "linkToStage", "boardSource", "copyFrom", "completedAt", "response"])
    expect(writes[0]).not.toHaveProperty(key);
  expect(JSON.stringify(writes)).not.toContain(earlierNote);
  expect(commands).toEqual([]);
  expect(storage).toEqual([]);
});

test("검색 뒤 열람 권한이 회수되면 새 업무를 열거나 원본을 읽지 않는다", async ({ page }) => {
  const { editor, panel, writes, commands, storage } = await findMaterial(page, true);
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(editor).toBeHidden();
  expect(writes).toEqual([]);
  expect(commands).toEqual([]);
  expect(storage).toEqual([]);
});
