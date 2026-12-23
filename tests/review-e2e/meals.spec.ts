import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { createCanvas } from "@napi-rs/canvas";
import { readFileSync } from "node:fs";
test("meals forms fit images, mix typed menus and preserve server archive originals", async ({
  page,
}, info) => {
  await page.route("https://*.supabase.co/**", (r) => r.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    const url = "/src/meals-workspace.ts";
    const { MealsWorkspace } = await import(/* @vite-ignore */ url);
    const shellUrl = "/src/administration-shell.ts";
    const { administrationTabs } = await import(/* @vite-ignore */ shellUrl);
    const project = "a1000000-0000-4000-8000-000000000001",
      user = "a2000000-0000-4000-8000-000000000001",
      stored = new Map<string, any>(),
      receipts = new Map<string, any>(),
      flags = { fail: false };
    const repo = {
      list: async () => ({
        items: [...stored.values()].map((v) => v.item),
        role: "operator",
      }),
      uploadNew: async (
        _scope: any,
        file: File,
        metadata: any,
        operationId: string,
      ) => {
        if (receipts.has(operationId)) return receipts.get(operationId);
        const item = {
          id: crypto.randomUUID(),
          projectId: project,
          filename: file.name,
          mime: file.type,
          currentVersionId: crypto.randomUUID(),
          metadata,
          updatedAt: "2026-11-17T00:00:00Z",
        };
        stored.set(item.id, {
          item,
          bytes: new Uint8Array(await file.arrayBuffer()),
        });
        receipts.set(operationId, item);
        if (flags.fail && file.type === "application/pdf") {
          flags.fail = false;
          throw Error("합성 결과 미확인");
        }
        return item;
      },
      download: async (_scope: any, id: string, versionId: string) => {
        const v = stored.get(id);
        if (!v || v.item.currentVersionId !== versionId)
          throw Error("Wrong version");
        return { item: v.item, version: { id: versionId }, bytes: v.bytes };
      },
    };
    const context = {
      key: "synthetic-meals",
      scope: { projectId: project, userId: user },
      canSave: true,
      people: {
        people: [
          {
            id: "synthetic-learner",
            kind: "learner",
            data: { name: "가상교육생" },
          },
        ],
      },
    };
    const tabs = administrationTabs("급간식 기록", {
      role: "director", staffFocus: "education", verified: true, developmentAccess: false,
    });
    document.body.innerHTML = `<main>${tabs}<div id="meal-test"></div></main>`;
    const workspace = new MealsWorkspace(repo as any, () => context as any);
    workspace.mount(document.querySelector("#meal-test")!);
    (window as any).mealFixture = { workspace, context, stored, flags };
  });
  await page.locator("#ml-month").fill("2026-10");
  await page.locator("#ml-month").dispatchEvent("change");
  await page.locator("#ml-learner").selectOption("synthetic-learner");
  await page.locator("#ml-add-person").click();
  await page.getByLabel("가상교육생 월 신청", { exact: true }).check();
  await page.getByLabel("가상교육생 구분", { exact: true }).selectOption("new");
  await page
    .getByLabel("가상교육생 동의서", { exact: true })
    .selectOption("yes");
  await expect(page.locator(".ml-applications")).toContainText("가상교육생");
  await page.locator("#ml-save").click();
  await expect(page.getByRole("status")).toContainText("서버 보관 완료");
  await page
    .getByRole("button", { name: "월별 급식 사진", exact: true })
    .click();
  const canvas = createCanvas(240, 160),
    ctx = canvas.getContext("2d");
  ctx.fillStyle = "#e5bd66";
  ctx.fillRect(0, 0, 240, 160);
  ctx.fillStyle = "#45876a";
  ctx.fillRect(30, 30, 180, 100);
  const bytes = canvas.toBuffer("image/png");
  await page
    .locator("#ml-photo-1")
    .setInputFiles({
      name: "synthetic-scene.png",
      mimeType: "image/png",
      buffer: bytes,
    });
  await expect(page.locator(".ml-selected img")).toHaveCount(1);
  await page
    .locator("#ml-photo-0")
    .setInputFiles({
      name: "synthetic-meal.png",
      mimeType: "image/png",
      buffer: bytes,
    });
  await expect(page.locator(".ml-selected img")).toHaveCount(2);
  await page.locator("#ml-fit").selectOption("cover");
  await page.locator("#ml-save").click();
  await expect(page.getByRole("status")).toContainText("서버 보관 완료");
  await page
    .locator(".ml-paper")
    .screenshot({
      path:
        "test-results/education-review/meals-photos-" +
        info.project.name +
        ".png",
    });
  const photoDownload = page.waitForEvent("download");
  await page.locator("#ml-pdf").click();
  const photo = await photoDownload;
  const photoPath =
    "test-results/education-review/meals-photos-" + info.project.name + ".pdf";
  await photo.saveAs(photoPath);
  expect((await PDFDocument.load(readFileSync(photoPath))).getPageCount()).toBe(
    1,
  );
  await page.getByRole("button", { name: "급식 식단표", exact: true }).click();
  await page
    .locator("#ml-menu-photo")
    .setInputFiles({
      name: "synthetic-menu.png",
      mimeType: "image/png",
      buffer: bytes,
    });
  await expect(page.locator(".ml-selected img")).toHaveCount(1);
  await page.locator("#ml-menu-text").fill("합성 메뉴\n밥\n국");
  await expect(page.locator("#ml-menu-mode")).toHaveValue("both");
  await expect(page.locator(".ml-selected")).toContainText("합성 메뉴");
  await page.locator("#ml-date").selectOption("2026-10-05");
  await page.locator("#ml-closed").check();
  await page.locator("#ml-day-note").fill("휴일");
  if (info.project.name === "desktop")
    await page.evaluate(() => {
      (window as any).mealFixture.flags.fail = true;
    });
  await page.locator("#ml-save").click();
  if (info.project.name === "desktop") {
    await expect(page.getByRole("status")).toContainText("합성 결과 미확인");
    const before = await page.evaluate(
      () => (window as any).mealFixture.stored.size,
    );
    await page.locator("#ml-save-retry").click();
    await expect(page.getByRole("status")).toContainText("서버 보관 완료");
    expect(
      await page.evaluate(() => (window as any).mealFixture.stored.size),
    ).toBe(before);
  }
  await expect(page.getByRole("status")).toContainText("서버 보관 완료");
  await page
    .locator(".ml-paper")
    .screenshot({
      path:
        "test-results/education-review/meals-menu-" +
        info.project.name +
        ".png",
    });
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.locator("#ml-print").click();
  await page.emulateMedia({ media: "print" });
  const printed = await page.pdf({
    preferCSSPageSize: true,
    printBackground: true,
    path:
      "test-results/education-review/meals-print-" + info.project.name + ".pdf",
  });
  expect((await PDFDocument.load(printed)).getPageCount()).toBe(1);
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.locator("#ml-list").click();
  const archivedPhotos = page
    .locator(".ml-archives>div")
    .filter({ hasText: "월별 급식 사진" });
  await archivedPhotos
    .getByRole("button", { name: "불러오기", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "서버 보관본을 불러왔습니다",
  );
  await expect(page.locator(".ml-calendar img")).toHaveCount(2);
  await page.evaluate(() => {
    const f = (window as any).mealFixture;
    f.context.key = "other-account";
    f.context.scope = null;
    f.workspace.refreshContext();
  });
  await expect(page.locator(".ml-workspace")).toHaveCount(0);
});

test('meals route exposes the three operational forms', async ({ page }) => {
  await page.route('https://*.supabase.co/**', route => route.abort());
  await page.goto('/?view=education-meals', { waitUntil: 'networkidle' });
  await expect(page.locator('#meals-workspace h1')).toHaveText('급간식 기록');
  const tabs = page.getByRole('navigation', { name: '급간식 세부 탭' });
  await expect(tabs.getByRole('button')).toHaveText(['급간식 신청 현황', '월별 급식 사진', '급식 식단표']);
  const menu = tabs.getByRole('button', { name: '급식 식단표', exact: true });
  await menu.click();
  await expect(menu).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.ml-paper')).toContainText('식단표');
});


test('operations meals retains contract and settlement tabs',async({page})=>{await page.route('https://*.supabase.co/**',r=>r.abort());await page.goto('/?view=operations-meals',{waitUntil:'networkidle'});await expect(page.locator('[data-admin-tab]')).toHaveText(['제공 일정','신청·제공 확인','계약·단가','월별 정산']);await page.getByRole('tab',{name:'계약·단가',exact:true}).click();await expect(page.locator('[data-admin-view-title]')).toHaveText('계약·단가');await expect(page.locator('#meals-workspace')).toHaveCount(0);});
