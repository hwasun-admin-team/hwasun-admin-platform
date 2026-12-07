import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { activeId, earlierId, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("stage materials deduplicate original files and recheck revoked links and moved files before download", async ({ page }) => {
  const current = seedCase(false);
  const prior = seedCase(true);
  current.dueOn = seoulToday();
  current.steps = [
    { ...seedStep, key: "work", title: "진행", subtasks: [{ key: "check", title: "차량 확인", important: false, done: false }] },
    { ...seedStep, key: "finish", title: "결과" },
  ];
  const bytes = Buffer.from("X");
  function file(index: number, title: string, caseId = activeId): StaffWorkflowFile {
    return { id: `98000000-0000-4000-8000-00000000000${index}`, caseId, stepKey: "work", kind: "material", name: title,
      sha256: createHash("sha256").update(bytes).digest("hex"), mime: "text/plain", size: 1, uploadedAt: recordedAt, uploaderName: staffName };
  }
  const direct = file(1, "회의안.txt");
  const external = file(2, "차량 계약.txt", earlierId);
  const selected = file(3, "검수 규칙.txt", earlierId);
  const unrelated = file(4, "선택 외 자료.txt", earlierId);
  const copied = { ...external, id: file(5, "").id, caseId: activeId, dotKey: "check",
    originalFileId: external.id, originalCaseId: earlierId, originalCaseTitle: prior.title };
  const linkedFiles = [external, selected];
  const link = { id: "98000000-0000-4000-8000-000000000090", caseId: activeId, caseTitle: current.title, stepKey: "work", stepTitle: "진행",
    dutyId: prior.dutyId, childIndex: null, title: "받은 업무", sourceCaseId: earlierId, linkedAt: recordedAt, occurrenceOn: null,
    completedAt: null, hasWorkflow: true, canShareFiles: false, files: linkedFiles };
  const requests: string[] = [];
  page.on("request", req => { if (req.url().includes("/storage/v1/object/")) requests.push(req.url()); });
  await scenario(page, "staff", [current, prior], { files: [direct, copied, external, selected, unrelated],
    flowRpc: async route => { await route.fulfill({ json: { links: route.request().postDataJSON().p_case_id === activeId ? [link] : [],
      handoffs: [], recipients: [] } }); } });
  const drawer = await openCalendarRecord(page, current.title);
  const stage = drawer.locator('[data-workflow-step="work"]');
  const clip = stage.getByRole("button", { name: "진행 첨부파일 3개" });
  await clip.focus();
  await clip.press("Enter");
  const shelf = stage.getByRole("region", { name: "진행 단계 자료함" });
  await expect(shelf.getByRole("heading", { name:"단계 자료함" })).toBeFocused();
  await expect(shelf.getByRole("button", { name: /다운로드$/ })).toHaveCount(3);
  await expect(shelf.getByText(unrelated.name)).toHaveCount(0);
  await shelf.getByRole("combobox",{name:"자료 위치"}).selectOption("link:" + link.id);
  await expect(shelf.getByRole("button",{name:/다운로드$/})).toHaveCount(2);
  await expect(shelf.getByRole("region",{name:"연결 업무 · 받은 업무"}).getByText("점 업무 · 차량 확인")).toBeVisible();
  await shelf.getByRole("button",{name:"진행 자료함 닫기"}).press("Enter");
  await expect(clip).toBeFocused();
  await clip.press("Space");
  await expect(shelf.getByRole("button", { name: selected.name + " 다운로드" })).toBeVisible();

  linkedFiles.pop();
  await shelf.getByRole("button",{name: selected.name+" 다운로드"}).click();
  await expect(shelf.getByRole("button",{name:selected.name+" 다운로드"})).toHaveCount(0);
  await expect(stage.getByRole("button",{name:"진행 첨부파일 2개"})).toBeVisible();
  direct.stepKey = "finish";
  await shelf.getByRole("button",{name:direct.name+" 다운로드"}).click();
  await expect(stage.getByRole("button",{name:"진행 첨부파일 1개"})).toBeVisible();
  await expect(shelf.getByRole("button",{name:direct.name+" 다운로드"})).toHaveCount(0);
  await expect(drawer.locator('[data-workflow-step="finish"]').getByRole("button", {name:"결과 첨부파일 1개"})).toBeVisible();
  expect(requests).toEqual([]);

  let downloads = 0;
  page.on("download", () => { downloads++; });
  await page.route("**/storage/v1/object/**", async route => {
    // The original remains readable through its source case, but leaves this stage during the transfer.
    copied.stepKey = "finish";
    linkedFiles.length = 0;
    await route.fulfill({body:bytes, contentType:"text/plain"});
  });
  await shelf.getByRole("button",{name:external.name+" 다운로드"}).click();
  await expect(shelf.getByRole("button",{name:/다운로드$/})).toHaveCount(0);
  await expect(drawer.locator('[data-workflow-step="finish"]').getByRole("button", {name:"결과 첨부파일 2개"})).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(downloads).toBe(0);
});
