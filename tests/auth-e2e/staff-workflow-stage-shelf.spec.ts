import { createHash } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { unzipSync } from "fflate";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { activeId, earlierId, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

async function checkStageCount(stage: Locator, title: string, count: number, shelfOpen = false) {
  const more = stage.getByRole("button", { name: title + " 단계 더보기", exact: true });
  const label = "첨부파일 " + count + "개" + (shelfOpen ? " · 자료함 닫기" : "");
  const clip = stage.getByRole("button", { name: title + " " + label, exact: true });
  await more.click();
  await expect(clip).toBeVisible();
  await expect(clip).toHaveText(label);
  await more.click();
  await expect(clip).toBeHidden();
}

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
  const finish = drawer.locator('[data-workflow-step="finish"]');
  const more = stage.getByRole("button", { name: "진행 단계 더보기", exact: true });
  await more.press("Enter");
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
  // The same original remains available through the DOT. Losing the selected link must still block its download.
  linkedFiles.shift();
  await shelf.getByRole("button", { name: external.name + " 다운로드" }).click();
  await expect(drawer.getByRole("alert").filter({ hasText: "현재 이 단계에서 열람할 수 없는 자료" })).toBeVisible();
  expect(requests).toHaveLength(0);
  linkedFiles.unshift(external);
  await shelf.getByRole("button",{name:"진행 자료함 닫기"}).press("Enter");
  await expect(more).toBeFocused();
  await expect(clip).toBeHidden();
  await more.press("Space");
  await clip.press("Space");
  await expect(shelf.getByRole("button", { name: selected.name + " 다운로드" })).toBeVisible();

  linkedFiles.pop();
  await shelf.getByRole("button",{name: selected.name+" 다운로드"}).click();
  await expect(shelf.getByRole("button",{name:selected.name+" 다운로드"})).toHaveCount(0);
  await checkStageCount(stage, "진행", 2, true);
  direct.stepKey = "finish";
  await shelf.getByRole("button",{name:direct.name+" 다운로드"}).click();
  await checkStageCount(stage, "진행", 1, true);
  await expect(shelf.getByRole("button",{name:direct.name+" 다운로드"})).toHaveCount(0);
  await checkStageCount(finish, "결과", 1);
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
  await checkStageCount(finish, "결과", 2);
  expect(requests).toHaveLength(1);
  expect(downloads).toBe(0);
});

test("stage shelf selects visible originals and withholds the whole archive when an earlier file leaves the stage", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const current = seedCase(false);
  current.dueOn = seoulToday();
  current.steps = [
    { ...seedStep, key: "work", title: "진행", subtasks: [{ key: "check", title: "검수", important: false, done: false }] },
    { ...seedStep, key: "finish", title: "결과" },
  ];
  const contents = ["공통 자료", "검수 자료", "제외한 자료"].map(value => Buffer.from(value));
  const files: StaffWorkflowFile[] = contents.map((bytes, index) => ({
    id: "98000000-0000-4000-8000-00000000000" + (index + 1), caseId: activeId, stepKey: "work", kind: "material",
    dotKey: index === 1 ? "check" : null, name: index === 2 ? "보고서.txt" : "같은 이름.txt",
    sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mime: "text/plain", uploadedAt: recordedAt, uploaderName: staffName,
  }));
  await scenario(page, "staff", [current], { files });
  let moveDuringDownload = false;
  const received: string[] = [];
  await page.route("**/storage/v1/object/**", async route => {
    const fileIndex = files.findIndex(file => route.request().url().endsWith("/" + file.id));
    expect(fileIndex).toBeGreaterThanOrEqual(0);
    received.push(files[fileIndex].id);
    if (moveDuringDownload && fileIndex === 1) files[0].stepKey = "finish";
    await route.fulfill({ body: contents[fileIndex], contentType: "text/plain" });
  });
  const drawer = await openCalendarRecord(page, current.title);
  const stage = drawer.locator('[data-workflow-step="work"]');
  await stage.getByRole("button", { name: "진행 단계 더보기", exact: true }).click();
  await stage.getByRole("button", { name: "진행 첨부파일 3개" }).click();
  const shelf = stage.getByRole("region", { name: "진행 단계 자료함" });
  await expect(shelf.getByText("단계 공통 2 · 점 업무 1")).toBeVisible();
  const search = shelf.getByRole("searchbox", { name: "자료명 또는 업무명 검색" });
  await search.fill("검수");
  await shelf.getByRole("button", { name: "자료 선택" }).press("Enter");
  await shelf.getByRole("checkbox", { name: "같은 이름.txt 선택" }).press("Space");
  await expect(shelf.getByRole("button", { name: "선택 1개 받기" })).toBeEnabled();
  await search.fill("같은 이름");
  await expect(shelf.getByRole("button", { name: "선택 0개 받기" })).toBeDisabled();
  await shelf.getByRole("button", { name: "결과 전체 선택" }).click();
  const receive = shelf.getByRole("button", { name: "선택 2개 ZIP 받기" });
  const [download] = await Promise.all([page.waitForEvent("download"), receive.click()]);
  expect(download.suggestedFilename()).toMatch(/진행\.zip$/u);
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const zip = unzipSync(Buffer.concat(chunks));
  expect(Object.keys(zip).sort()).toEqual(["증빙/01_같은 이름.txt", "증빙/02_같은 이름.txt", "증빙목록.csv"].sort());
  expect(Buffer.from(zip["증빙/01_같은 이름.txt"])).toEqual(contents[0]);
  expect(Buffer.from(zip["증빙/02_같은 이름.txt"])).toEqual(contents[1]);
  expect(received).toEqual([files[0].id, files[1].id]);
  expect(await shelf.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  moveDuringDownload = true;
  const additionalDownloads: string[] = [];
  page.on("download", item => additionalDownloads.push(item.suggestedFilename()));
  await receive.click();
  await expect(drawer.getByRole("alert").filter({ hasText: "현재 이 단계에서 열람할 수 없는 자료" })).toBeVisible();
  await checkStageCount(stage, "진행", 2, true);
  expect(received).toEqual([files[0].id, files[1].id, files[0].id, files[1].id]);
  expect(additionalDownloads).toEqual([]);
});
