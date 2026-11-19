import { test, expect, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
async function lifecycleHarness(page: Page) {
  await page.goto("/?view=travel");
  await page.evaluate(async () => {
    const path = "/src/hr-workspace.ts";
    const { HrWorkspace } = await import(path);
    const state = (userId = "synthetic-user") => {
      const profile = {
        userId,
        name: userId === "synthetic-user" ? "합성 이전직원" : "합성 신규직원",
        department: "합성 부서",
        position: "합성 직위",
        hireDate: "2024-01-01",
        phone: "합성 연락처",
        revision: 1,
      };
      return {
        projectId: "synthetic-project",
        actorId: userId,
        hr: true,
        admin: true,
        coordinator: true,
        profiles: [profile],
        directory: [profile],
        grants: [],
        leaves: [],
        trips: [],
        roles: [],
      };
    };
    const control: any = { block: false, queued: [], state };
    const repository = {
      read: async (scope: any) =>
        control.block
          ? new Promise((resolve) => {
              control.queued.push(() =>
                resolve(structuredClone(state(scope.userId))),
              );
            })
          : structuredClone(state(scope.userId)),
      command: async () => ({ saved: true }),
      attachment: async () => ({ name: "synthetic.pdf", base64: "" }),
    };
    const workspace = new HrWorkspace(repository);
    control.workspace = workspace;
    (window as any).__hrLifecycle = control;
    workspace.connect({
      userId: "synthetic-user",
      projectId: "synthetic-project",
    });
    workspace.mount(document.querySelector("#hr-workspace"), "trip");
  });
  await expect(page.locator("[name=person]")).toContainText("합성 이전직원");
}
test("trip and legacy HR settings drafts survive revalidation and block accidental navigation", async ({
  page,
}) => {
  await lifecycleHarness(page);
  await page.locator("[name=destination]").fill("합성 미저장 출장지");
  expect(
    await page.evaluate(
      () => (window as any).__hrLifecycle.workspace.hasPendingWork,
    ),
  ).toBe(true);
  await page.evaluate(() => (window as any).__hrLifecycle.workspace.mount(document.querySelector("#hr-workspace"), "leave"));
  await page.getByRole("tab", { name: "인사 설정" }).click();
  await expect(
    page.getByRole("heading", { name: "계정별 인사정보" }),
  ).toBeVisible();
  await page
    .locator('[data-form="profile"] [name="phone"]')
    .fill("합성 미저장 연락처");
  await page
    .locator('[data-form="role"] [name="userId"]')
    .fill("합성 담당 계정");
  await page.locator('[data-form="role"] [name="admin"]').check();
  await page.evaluate(() => (window as any).__hrLifecycle.workspace.mount(document.querySelector("#hr-workspace"), "trip"));
  await expect(page.locator("[name=destination]")).toHaveValue(
    "합성 미저장 출장지",
  );
  page.once("dialog", (dialog) => dialog.dismiss());
  expect(
    await page.evaluate(() => (window as any).__hrLifecycle.workspace.leave()),
  ).toBe(false);
  await page.evaluate(() => (window as any).__hrLifecycle.workspace.suspend());
  await expect(page.locator("#hr-workspace")).not.toContainText(
    "합성 이전직원",
  );
  await expect(page.locator("[name=destination]")).toHaveCount(0);
  await page.evaluate(() =>
    (window as any).__hrLifecycle.workspace.connect({
      userId: "synthetic-user",
      projectId: "synthetic-project",
    }),
  );
  await expect(page.locator("[name=destination]")).toHaveValue(
    "합성 미저장 출장지",
  );
  await page.evaluate(() => (window as any).__hrLifecycle.workspace.mount(document.querySelector("#hr-workspace"), "leave"));
  await page.getByRole("tab", { name: "인사 설정" }).click();
  await expect(
    page.locator('[data-form="profile"] [name="phone"]'),
  ).toHaveValue("합성 미저장 연락처");
  await expect(page.locator('[data-form="role"] [name="userId"]')).toHaveValue(
    "합성 담당 계정",
  );
  await expect(page.locator('[data-form="role"] [name="admin"]')).toBeChecked();
  await page.evaluate(() =>
    (window as any).__hrLifecycle.workspace.clearPrivate(),
  );
  expect(
    await page.evaluate(
      () => (window as any).__hrLifecycle.workspace.hasPendingWork,
    ),
  ).toBe(false);
  await page.evaluate(() => (window as any).__hrLifecycle.workspace.mount(document.querySelector("#hr-workspace"), "trip"));
  await expect(page.locator("[name=destination]")).toHaveValue("");
  await expect(page.locator("#hr-workspace")).not.toContainText(
    "합성 이전직원",
  );
});

test("late HR reads cannot restore a suspended or changed account", async ({
  page,
}) => {
  await lifecycleHarness(page);
  await page.evaluate(() => {
    const control = (window as any).__hrLifecycle;
    control.block = true;
    control.workspace.suspend();
    control.workspace.connect({
      userId: "synthetic-user",
      projectId: "synthetic-project",
    });
  });
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__hrLifecycle.queued.length),
    )
    .toBe(1);
  expect(
    await page.evaluate(() => (window as any).__hrLifecycle.workspace.leave()),
  ).toBe(false);
  await page.evaluate(() =>
    (window as any).__hrLifecycle.workspace.connect({
      userId: "synthetic-new-user",
      projectId: "synthetic-project",
    }),
  );
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__hrLifecycle.queued.length),
    )
    .toBe(2);
  await page.evaluate(() => (window as any).__hrLifecycle.queued[0]());
  await expect(page.locator("#hr-workspace")).not.toContainText(
    "합성 이전직원",
  );
  await expect(page.locator("[name=person]")).toHaveCount(0);
  await page.evaluate(() => (window as any).__hrLifecycle.queued[1]());
  await expect(page.locator("[name=person]")).toContainText("합성 신규직원");
  await expect(page.locator("[name=person]")).not.toContainText(
    "합성 이전직원",
  );
  await page
    .locator("#hr-workspace")
    .getByRole("button", { name: "새로고침", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__hrLifecycle.queued.length),
    )
    .toBe(3);
  await page.evaluate(() => {
    const control = (window as any).__hrLifecycle;
    control.workspace.clearPrivate();
    control.queued[2]();
  });
  await expect(page.locator("[name=person]")).not.toContainText(
    "합성 신규직원",
  );
});
test("travel has four tabs and keeps canonical leave separate", async ({
  page,
}) => {
  await page.goto("/?view=travel");
  await expect(
    page.getByRole("heading", { name: "출장 신청서", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("출장 첨부 PDF 등록")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "결재 올리기", exact: true }),
  ).toBeDisabled();
  await page.getByRole("tab", { name: "출장 관리대장" }).click();
  await expect(page.getByText("행정 담당자의 권한을 확인한 뒤", { exact: false })).toBeVisible();
  await expect(page.getByRole("tab", { name: "인사 설정" })).toHaveCount(0);
  await page.getByRole("tab", { name: "결재요청", exact: true }).click();
  await expect(page.getByText("제출한 출장 신청서가 없습니다.", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "여비 신청", exact: true }).click();
  await expect(page.getByRole("heading", { name: "여비정산신청서", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "현지 증빙영수증 사진 넣기", exact: false })).toBeVisible();
  if (test.info().project.name === "mobile") {
    const sheet = page.locator(".settlement-scroll");
    expect(await sheet.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      await page.evaluate(() => innerWidth + 1),
    );
    await page
      .getByRole("button", { name: "전체 메뉴 열기", exact: true })
      .click();
  }
  await page
    .locator("#admin-sidebar")
    .getByRole("button", { name: "연차·복무", exact: true })
    .click();
  await expect(page.locator("#leave-workspace")).toBeVisible();
  await expect(page.locator("#hr-workspace")).toHaveCount(0);
});
test("synthetic account submits leave, reviews it, lists usage, and sends trip with merged attachment", async ({
  page,
}) => {
  await page.goto("/?view=travel");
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
    .getByRole("button", { name: "결재 올리기", exact: true })
    .click();
  await expect(page.getByRole("tab", { name: "결재요청", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".hr-request-list")).toContainText("합성 출장");
  await page.getByRole("button", { name: "신청서 보기", exact: true }).click();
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
