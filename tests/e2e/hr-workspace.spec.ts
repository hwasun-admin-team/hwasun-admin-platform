import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
test("local menu shows leave form, calendar calculation, ledger and trip form", async ({
  page,
}) => {
  await page.goto("/?view=people-leave");
  await expect(
    page.getByRole("heading", { name: "연차 사용 신청서", exact: true }),
  ).toBeVisible();
  await page.locator("[name=kind][value=hourly]").check();
  await page.locator("[name=start]").fill("2026-11-12T15:00");
  await page.locator("[name=end]").fill("2026-11-12T16:00");
  await expect(page.locator("[data-hr-days]")).toHaveText("0.125일");
  await expect(page.locator("[data-hr-period]")).toContainText(
    "2026. 11. 12. (목) 15:00",
  );
  await expect(
    page.getByRole("button", { name: "결재 올리기", exact: true }),
  ).toBeDisabled();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF 인쇄", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("연차 사용 신청서.pdf");
  await page.getByRole("tab", { name: "연차 사용 내역 관리대장" }).click();
  await expect(
    page.getByRole("columnheader", { name: "잔여 일수" }),
  ).toBeVisible();
  if (test.info().project.name === "mobile")
    await page
      .getByRole("button", { name: "전체 메뉴 열기", exact: true })
      .click();
  await page
    .locator("#admin-sidebar")
    .getByRole("button", { name: "출장·여비", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "출장 신청서", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("출장 첨부 PDF 등록")).toBeVisible();
  await page.getByRole("tab", { name: "출장 관리대장" }).click();
  await expect(
    page.getByRole("columnheader", { name: "근태일자" }),
  ).toBeVisible();
});
test("synthetic account submits leave, reviews it, lists usage, and sends trip with merged attachment", async ({
  page,
}) => {
  await page.goto("/?view=people-leave");
  await page.evaluate(async () => {
    const path = "/src/hr-workspace.ts";
    const { HrWorkspace } = await import(path);
    const p = {
      userId: "synthetic-user",
      name: "합성직원",
      department: "시험팀",
      position: "시험직위",
      hireDate: "2024-01-01",
      phone: "010-0000-0000",
      revision: 1,
    };
    const s = {
      projectId: "synthetic-project",
      actorId: p.userId,
      hr: true,
      admin: true,
      coordinator: true,
      profiles: [p],
      directory: [p],
      grants: [{ userId: p.userId, year: 2026, days: 15 }],
      leaves: [],
      trips: [],
      roles: [],
    };
    const stored: Record<string, { name: string; base64: string }> = {};
    const repo = {
      read: async () => structuredClone(s),
      command: async (_scope: unknown, id: string, c: any) => {
        if (c.type === "leave")
          (s.leaves as any[]).push({
            ...c.data,
            id,
            userId: p.userId,
            profile: p,
            days: 0.125,
            charge: 0.125,
            status: "submitted",
            revision: 1,
            createdDate: "2026-11-12",
            reviewNote: "",
          });
        if (c.type === "review") {
          const l = (s.leaves as any[]).find((l) => l.id === c.id);
          l.status = c.status;
          l.revision++;
        }
        if (c.type === "trip") {
          const attachments = c.attachments.map((f: any) => {
            stored[f.id] = f;
            return { id: f.id, name: f.name, size: 10 };
          });
          (s.trips as any[]).push({
            ...c.data,
            id,
            userId: p.userId,
            createdDate: "2026-11-12",
            attachments,
          });
        }
        return { saved: true };
      },
      attachment: async (_s: unknown, _t: string, id: string) => stored[id],
    };
    const workspace = new HrWorkspace(repo);
    (window as any).__hrTest = workspace;
    workspace.connect({ userId: p.userId, projectId: s.projectId });
    workspace.mount(document.querySelector("#hr-workspace"), "leave");
  });
  await expect(
    page.getByText("현재 계정의 업무 자료를 불러왔습니다."),
  ).toBeVisible();
  await expect(page.locator(".hr-paper")).toContainText("합성직원");
  await page.locator("[name=kind][value=hourly]").check();
  await page.locator("[name=start]").fill("2026-11-12T15:00");
  await page.locator("[name=end]").fill("2026-11-12T16:00");
  await page.getByRole("button", { name: "결재 올리기", exact: true }).click();
  await page.getByRole("button", { name: "열기", exact: true }).click();
  await page.getByRole("button", { name: "승인", exact: true }).click();
  await expect(page.locator(".hr-approval")).toContainText("승인");
  await page.getByRole("tab", { name: "연차 사용 내역 관리대장" }).click();
  await expect(page.locator(".hr-ledger")).toContainText("14.875일");
  await page.evaluate(() => {
    const w = (window as any).__hrTest;
    w.mount(document.querySelector("#hr-workspace"), "trip");
  });
  await page.locator("[name=person]").selectOption("synthetic-user");
  await page.getByRole("button", { name: "직원 추가" }).click();
  await page.locator("[name=content]").fill("합성 출장");
  await page.locator("[name=destination]").fill("시험 장소");
  await page.locator("[name=start]").fill("2026-11-13T09:00");
  await page.locator("[name=end]").fill("2026-11-13T18:00");
  const pdf = await PDFDocument.create();
  pdf.addPage([300, 400]);
  await page.getByLabel("출장 첨부 PDF 등록").setInputFiles({
    name: "synthetic.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(await pdf.save()),
  });
  await page
    .getByRole("button", { name: "행정팀에 보내기", exact: true })
    .click();
  await expect(page.locator(".hr-ledger")).toContainText("합성 출장");
  await page.getByRole("button", { name: "열기", exact: true }).click();
  await expect(page.locator(".hr-attachments")).toContainText("synthetic.pdf");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF 인쇄 · 첨부 포함" }).click();
  expect((await download).suggestedFilename()).toBe("출장 신청서 및 첨부.pdf");
  await page.screenshot({
    path: `/tmp/hr-trip-${test.info().project.name}.png`,
    fullPage: true,
  });
  await page.evaluate(() => {
    (window as any).__hrTest.clearPrivate();
  });
  await expect(page.locator("#hr-workspace")).not.toContainText("합성직원");
});
