import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { activeTitle, expandCalendarStage, openCalendarRecord, openDotMaterials, scenario, seedCase } from "./staff-workflow-fixture";

const originals = [
  { name: "교재 구매 증빙.hwp", mimeType: "application/x-hwp", buffer: Buffer.from([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1,0,1]) },
  { name: "단계 기록.txt", mimeType: "text/plain", buffer: Buffer.from("검수 완료 · 합성 원본") },
];

test("native picker returns to the same stage and DOT after policy checks, retries and downloads both originals", async ({ page }) => {
  const entry = seedCase(false);
  entry.dueOn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  entry.steps[0].subtasks = [{ key: "document", title: "서류 확인", done: false, important: false }];
  const { files } = await scenario(page, "staff", [entry], { uploadFiles: originals });
  const stored = new Map<string, { bytes: Buffer; mime: string }>();
  await page.route("**/storage/v1/object/**", async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (!path.includes("/hwasun-staff-workflow/")) return route.fallback();
    const id = path.split("/").at(-1)!;
    if (req.method() === "GET") {
      const original = stored.get(id)!;
      return route.fulfill({ body: original.bytes, contentType: original.mime });
    }
    if (stored.has(id)) return route.fulfill({ status: 409, json: { statusCode: "409", error: "Duplicate", message: "Already exists" } });
    const data = await new Response(Uint8Array.from(req.postDataBuffer()!), { headers: { "Content-Type": req.headers()["content-type"] } }).formData();
    const blob = data.get("");
    if (!blob || typeof blob === "string") throw Error("Missing original upload");
    stored.set(id, { bytes: Buffer.from(await blob.arrayBuffer()), mime: blob.type });
    return route.fulfill({ json: { Id: id, Key: id } });
  });
  let drawer = await openCalendarRecord(page, activeTitle);
  const stage = await expandCalendarStage(drawer, "prior-custom");
  for (const [index, file] of originals.entries()) {
    const dot = stage.locator('[data-workflow-subtask="document"]');
    if (index === 0) await openDotMaterials(dot);
    else await stage.getByRole("button", { name: /합성 자료 확인 자료함 열기/ }).click();
    const field = index === 0 ? dot : stage.locator(".workflow-calendar-uploader");
    const location = index === 0 ? "합성 자료 확인 › 서류 확인 점업무 제출 자료" : "합성 자료 확인 단계 공통 자료";
    await expect(field.getByRole("group", { name: location, exact: true })).toBeVisible();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), field.getByRole("button", { name: /파일 선택$/ }).click()]);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const request = page.waitForRequest("**/rest/v1/rpc/portal_role_page_read_v5");
    await page.route("**/rest/v1/rpc/portal_role_page_read_v5", async route => { await gate; await route.fallback(); }, { times: 1 });
    if (index === 1) await chooser.setFiles(file);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await request;
    const hold = page.locator(".shared-duty-calendar-drawer.workflow-permission-check");
    await expect(hold).toHaveCount(1);
    await expect(hold).toHaveAttribute("inert", "");
    if (index === 0) await chooser.setFiles(file);
    release();
    await expect(field.getByText(file.name, { exact: true })).toBeVisible();
    const bounds = await drawer.boundingBox();
    if (!bounds) throw Error("Calendar drawer not visible");
    await page.mouse.click(bounds.x - 4, bounds.y + 48);
    const leave = drawer.getByRole("alertdialog", { name: "작성 중인 변경" });
    await expect(leave.getByRole("button", { name: index === 0 ? "점 업무 자료 저장" : "진행 자료 저장" })).toBeEnabled();
    await leave.getByRole("button", { name: "계속 작성" }).click();
    await expect(field.getByText(file.name, { exact: true })).toBeVisible();
    expect(stored.size).toBe(index);
    if (index === 0) await page.route("**/rest/v1/rpc/portal_staff_workflow_file_commit_v1",
      route => route.fulfill({ status: 503, json: { code: "PGRST000" } }), { times: 1 });
    await field.getByRole("button", { name: index === 0 ? "점 업무 자료 저장" : "진행 자료 저장" }).click();
    if (index === 0) {
      await expect(field.getByRole("alert")).toBeVisible();
      await field.getByRole("button", { name: "파일 저장 다시 시도" }).click();
    }
    await expect.poll(() => files.length).toBe(index + 1);
    const ownFiles = index === 0 ? dot : stage.getByRole("region", { name: "단계 공통 자료" });
    await expect(ownFiles.getByRole("button", { name: file.name + " 다운로드" })).toBeVisible();
    if (index === 1) {
      await expect(ownFiles.getByText(originals[0].name, { exact: true })).toHaveCount(0);
      await expect(dot.getByText(originals[1].name, { exact: true })).toHaveCount(0);
    }
  }
  expect(stored.size).toBe(2);
  expect(files.map(file => [file.stepKey, file.dotKey ?? null])).toEqual([["prior-custom", "document"], ["prior-custom", null]]);
  await page.reload();
  drawer = await openCalendarRecord(page, activeTitle);
  const savedStage = await expandCalendarStage(drawer, "prior-custom");
  await savedStage.getByRole("button", { name: "합성 자료 확인 첨부파일 2개", exact: true }).click();
  const shelf = savedStage.getByRole("region", { name: "합성 자료 확인 단계 자료함", exact: true });
  for (const file of originals) {
    const [download] = await Promise.all([page.waitForEvent("download"), shelf.getByRole("button", { name: file.name + " 다운로드", exact: true }).click()]);
    expect(download.suggestedFilename()).toBe(file.name);
    expect(await readFile((await download.path())!)).toEqual(file.buffer);
  }
});

test("a denied refocus clears the chosen original and closes the former staff drawer", async ({ page }) => {
  const entry = seedCase(false);
  entry.dueOn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  const { files } = await scenario(page, "staff", [entry]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const step = await expandCalendarStage(drawer, "prior-custom");
  await step.getByRole("button", { name: /합성 자료 확인 자료 추가/ }).click();
  const field = step.locator(".workflow-calendar-uploader");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), field.getByRole("button", { name: /파일 선택$/ }).click()]);
  await chooser.setFiles(originals[1]);
  await expect(field.getByText(originals[1].name)).toBeVisible();
  await page.route("**/rest/v1/rpc/portal_role_page_read_v5", route =>
    route.fulfill({ status: 403, json: { code: "42501" } }));
  const prepareCalls: string[] = [];
  page.on("request", req => {
    if (req.url().includes("file_prepare_v1")) prepareCalls.push(req.url());
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".shared-duty-calendar-drawer")).toHaveCount(0);
  await expect(page.locator("input[data-workflow-file-choice]")).toHaveCount(0);
  expect(files).toEqual([]);
  expect(prepareCalls).toEqual([]);
});
