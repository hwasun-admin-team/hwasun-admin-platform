import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { readFileSync } from "node:fs";
test("contract ledger matches instructor IDs and creates complete signature bundle", async ({
  page,
}, info) => {
  await page.route("https://*.supabase.co/**", (r) => r.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  const original = await PDFDocument.create();
  original.addPage([595.28, 841.89]);
  const journal = Array.from(await original.save());
  await page.evaluate(async (journal) => {
    const url = "/src/instructor-payment-workspace.ts";
    const { InstructorPaymentWorkspace } = await import(/* @vite-ignore */ url);
    const person = "a3000000-0000-4000-8000-000000000001",
      program = "a4000000-0000-4000-8000-000000000001",
      project = "a1000000-0000-4000-8000-000000000001",
      actor = "a2000000-0000-4000-8000-000000000001";
    const contract = {
      year: 2026,
      semester: 2,
      start: "2026-09-01",
      end: "2026-12-31",
      programIds: [program],
      firstRate: 50000,
      extraRate: 20000,
      bank: "시험은행",
      account: "000000",
      holder: "가상강사",
      state: "active",
      taxMode: "manual",
    };
    const record = (id: string, kind: string, data: object) => ({
      project_id: project,
      id,
      instructor_id: person,
      kind,
      revision: 1,
      data,
      updated_by: actor,
      updated_at: "2026-11-17T00:00:00Z",
    });
    const files = [
      "contract",
      "consent",
      "identity",
      "bank",
      "residence",
      "journal",
    ].map((category, i) =>
      record("a6000000-0000-4000-8000-00000000000" + i, "file", {
        year: 2026,
        semester: 2,
        category,
        filename: "합성-" + category + ".pdf",
        mime: "application/pdf",
        size: journal.length,
        state: "committed",
        review: "accepted",
        path: "synthetic",
        sha256: "a".repeat(64),
      }),
    );
    const records = [
      record("a5000000-0000-4000-8000-000000000001", "contract", contract),
      ...files,
      record("a7000000-0000-4000-8000-000000000001", "session", {
        year: 2026,
        semester: 2,
        programId: program,
        date: "2026-09-01",
        minutes: 90,
        confirmed: true,
        journalFileId: files[5].id,
        incomeTax: 1000,
        localTax: 100,
        content: "합성 수업",
      }),
    ];
    const ctx = {
      key: "synthetic",
      scope: { userId: actor, projectId: project },
      people: {
        people: [
          {
            id: person,
            kind: "instructor",
            data: {
              name: "가상강사",
              engagementType: "external",
              birthDate: "1990-01-01",
              phone: "01012345678",
              address: "합성주소",
            },
          },
        ],
        assignments: [{ programId: program, instructorId: person }],
      },
      operations: {
        programs: [
          {
            id: program,
            data: {
              title: "합성과목",
              active: true,
              room: "강의실1",
              category: "기초문해",
              academicYear: 2026,
              semester: 2,
            },
          },
        ],
      },
    };
    (ctx.people.people as any[]).push({
      ...ctx.people.people[0],
      id: "a3000000-0000-4000-8000-000000000002",
      data: {
        ...ctx.people.people[0].data,
        name: "합성내부강사",
        engagementType: "internal",
      },
    });
    (ctx.operations.programs as any[]).push({
      ...ctx.operations.programs[0],
      id: "a4000000-0000-4000-8000-000000000002",
      data: { ...ctx.operations.programs[0].data, title: "내부과목" },
    });
    ctx.people.assignments.push({
      programId: "a4000000-0000-4000-8000-000000000002",
      instructorId: "a3000000-0000-4000-8000-000000000002",
    });
    const repository = {
      read: async () => records,
      execute: async (_scope: any, _request: any, cmd: any) => {
        const d =
          cmd.type === "linkJournal"
            ? {
                year: 2026,
                semester: 2,
                category: "journal",
                source: "document-library",
                sourceDocumentId: cmd.data.documentId,
                sourceVersionId: cmd.data.versionId,
                filename: "서버-교육일지.pdf",
                mime: "application/pdf",
                state: "committed",
                review: "pending",
                programId: cmd.data.programId,
              }
            : cmd.data;
        const row = record(cmd.id, cmd.kind, d);
        (row as any).revision = cmd.expectedRevision + 1;
        return row;
      },
      download: async () => new Uint8Array(journal),
    };
    document.body.innerHTML = '<main id="payment-test"></main>';
    const workspace = new InstructorPaymentWorkspace(
      repository as any,
      () => ctx as any,
      {
        list: async () => [
          {
            id: "a8000000-0000-4000-8000-000000000001",
            filename: "서버-교육일지.pdf",
            revision: 1,
            currentVersionId: "a9000000-0000-4000-8000-000000000001",
          },
        ],
      } as any,
    );
    workspace.mount(document.querySelector("#payment-test")!);
    (window as any).paymentFixture = { workspace, ctx, records };
  }, journal);
  await page
    .getByRole("button", { name: "보호 원장 새로고침", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("보호 원장");
  await expect(page.locator(".il-ledger")).toContainText("가상강사");
  await expect(page.locator(".il-ledger")).not.toContainText("합성내부강사");
  await page.locator(".il-scroll").screenshot({
    path:
      "test-results/education-review/instructor-ledger-" +
      info.project.name +
      ".png",
  });
  await page
    .getByRole("button", { name: "전체 지급대장", exact: true })
    .click();
  await expect(page.locator(".il-payments")).toContainText("58,900");
  if(info.project.name==='desktop'){
    await page.locator('.ip-workspace').evaluate(e=>{e.style.width='970px';e.style.maxWidth='970px';});
    expect(await page.locator('.il-scroll').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);
    await page.locator('.il-scroll').screenshot({path:'test-results/education-review/payroll-fit-desktop.png'});
    await page.locator('.ip-workspace').evaluate(e=>{e.style.width='';e.style.maxWidth='';});
  }
  await page
    .getByRole("button", { name: "과목별 A4 서식", exact: true })
    .click();
  await expect(page.locator(".il-a4")).toContainText("강 의 확 인 서");
  await expect(page.locator(".il-a4")).toContainText("010-1234-5678");
  await expect(page.locator(".il-approval")).toContainText("부원장");
  await page.locator("#il-income-type").selectOption("other");
  await expect(page.locator(".il-tax-note")).toContainText("8.8%");
  await page.locator("#il-income-type").selectOption("business");
  await expect(page.locator(".il-tax-note")).toContainText("3.3%");
  expect(
    await page
      .locator(".il-a4")
      .evaluate((e) => e.getBoundingClientRect().height),
  ).toBeLessThan(1125);
  await page.locator(".il-a4").screenshot({
    path:
      "test-results/education-review/course-a4-" + info.project.name + ".png",
  });
  await page.locator('#il-batch-output').click();await expect(page.locator('#ip-all')).toBeChecked();await expect(page.locator('.ip-tabs button').first()).toHaveText('학기 계약');
  await page.getByRole("button", { name: "학기 계약", exact: true }).click();
  await expect(page.locator("input[name=firstRate]")).toHaveValue("50000");
  await page.locator("input[name=firstRate]").fill("55000");
  await page
    .getByRole("button", { name: "필수서류·교육일지", exact: true })
    .click();
  await expect(page.locator("input[name=firstRate]")).toHaveValue("55000");
  await page
    .getByRole("button", { name: "미저장 입력 취소", exact: true })
    .click();
  await page
    .getByRole("button", { name: "필수서류·교육일지", exact: true })
    .click();
  await expect(page.locator(".id-documents article")).toHaveCount(5);
  await expect(page.locator('[data-ip-file="journal"]')).toHaveCount(0);
  await page
    .getByRole("button", { name: "서버 교육일지 문서 불러오기", exact: true })
    .click();
  await page
    .locator("#ip-journal-link [name=documentId]")
    .selectOption("a8000000-0000-4000-8000-000000000001");
  await page
    .getByRole("button", { name: "해당 버전 연결", exact: true })
    .click();
  await expect(page.locator(".ip-server-journals")).toContainText(
    "서버-교육일지.pdf",
  );
  await page
    .getByRole("button", { name: "지급자료·출력", exact: true })
    .click();
  await page.locator("[name=from]").fill("2026-09-01");
  await page.locator("[name=to]").fill("2026-09-30");
  await page.locator("[name=label]").fill("1차");
  await page.locator("#ip-basis").check();
  await page.locator("#ip-all").check();
  await page
    .getByRole("button", { name: "지급자료 미리보기", exact: true })
    .click();
  await expect(page.locator("#ip-preview-result")).toContainText("58,900");
  await page.locator(".ip-workspace").screenshot({
    path:
      "test-results/education-review/payment-workspace-" +
      info.project.name +
      ".png",
  });
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "검토 후 A4 합본 PDF 생성", exact: true })
    .click();
  const file = await download;
  const path =
    "test-results/education-review/payment-bundle-" +
    info.project.name +
    ".pdf";
  await file.saveAs(path);
  const pdf = await PDFDocument.load(readFileSync(path));
  expect(pdf.getPageCount()).toBe(5);
  expect(pdf.getPage(2).getWidth()).toBeCloseTo(595.28, 1);
  const courseDownload = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "과목별 A4 한 장씩 받기", exact: true })
    .click();
  const single = await courseDownload;
  await single.saveAs(
    "test-results/education-review/course-only-" + info.project.name + ".pdf",
  );
  expect(
    (
      await PDFDocument.load(
        readFileSync(
          "test-results/education-review/course-only-" +
            info.project.name +
            ".pdf",
        ),
      )
    ).getPageCount(),
  ).toBe(1);
  if (info.project.name === "desktop") {
    const fifteenDownload = page.waitForEvent("download");
    await page.evaluate(async () => {
      const url = "/src/instructor-payment-pdf.ts";
      const { createPaymentPDF } = await import(/* @vite-ignore */ url);
      const f = (window as any).paymentFixture;
      const contract = f.records.find((r: any) => r.kind === "contract").data;
      const sheets = Array.from({ length: 15 }, (_, i) => ({
        instructorId: "synthetic",
        instructorName: "가상강사",
        birthDate: "1990-01-01",
        phone: "000",
        address: "",
        programId: "synthetic-" + i,
        programTitle: "합성과목 " + (i + 1),
        contract,
        lines: [
          {
            sessionId: "s" + i,
            date: "2026-09-01",
            minutes: 90,
            first: 50000,
            extra: 10000,
            gross: 60000,
            incomeTax: 1000,
            localTax: 100,
            net: 58900,
            content: "합성수업",
            journalFileId: "j",
          },
        ],
      }));
      const bytes = await createPaymentPDF(
        sheets,
        [],
        "합성 15과목 검증",
        "2026-11-17",
        true,
      );
      const a = document.createElement("a");
      const blobURL = URL.createObjectURL(
        new Blob([bytes], { type: "application/pdf" }),
      );
      a.href = blobURL;
      a.download = "synthetic-15.pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobURL), 30000);
    });
    const fifteen = await fifteenDownload;
    await fifteen.saveAs("test-results/education-review/course-only-15.pdf");
    expect(
      (
        await PDFDocument.load(
          readFileSync("test-results/education-review/course-only-15.pdf"),
        )
      ).getPageCount(),
    ).toBe(15);
  }
  await page.evaluate(() => {
    const f = (window as any).paymentFixture;
    f.ctx.key = "other-account";
    f.ctx.scope = null;
    f.workspace.refreshContext();
  });
  await expect(page.locator(".ip-workspace")).toHaveCount(0);
});

test("discards a protected original that finishes after an account change", async ({ page }) => {
  await page.route("https://*.supabase.co/**", (route) => route.abort());
  await page.goto("/", { waitUntil: "networkidle" });
  await page.evaluate(async () => {
    const url = "/src/instructor-payment-workspace.ts";
    const { InstructorPaymentWorkspace } = await import(/* @vite-ignore */ url);
    const project = "a1000000-0000-4000-8000-000000000001";
    const actor = "a2000000-0000-4000-8000-000000000001";
    const person = "a3000000-0000-4000-8000-000000000001";
    const fileId = "a6000000-0000-4000-8000-000000000001";
    const context = {
      key: `${actor}:${project}`,
      scope: { userId: actor, projectId: project },
      people: {
        people: [{ id: person, kind: "instructor", data: { name: "합성강사", engagementType: "external" } }],
        assignments: [],
      },
      operations: null,
    };
    const fixture = {
      started: false,
      attempts: [] as string[],
      resolve: (_bytes: Uint8Array) => {},
      context,
      workspace: null as any,
    };
    const deferred = new Promise<Uint8Array>((resolve) => { fixture.resolve = resolve; });
    const repository = {
      read: async () => [{
        project_id: project, id: fileId, instructor_id: person, kind: "file", revision: 1,
        data: {
          year: 2026, semester: 2, category: "identity", filename: "synthetic-identity.pdf",
          mime: "application/pdf", state: "committed", review: "accepted",
        },
      }],
      download: async () => { fixture.started = true; return deferred; },
    };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) fixture.attempts.push(this.download);
    };
    document.body.innerHTML = '<main id="late-original-test"></main>';
    fixture.workspace = new InstructorPaymentWorkspace(repository as any, () => context as any);
    fixture.workspace.mount(document.querySelector("#late-original-test")!);
    (window as any).lateOriginalFixture = fixture;
  });
  await page.getByRole("button", { name: "보호 원장 새로고침", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("보호 원장을 확인했습니다");
  await page.getByRole("button", { name: "필수서류·교육일지", exact: true }).click();
  await page.getByRole("button", { name: "원본 받기", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).lateOriginalFixture.started)).toBe(true);
  await page.evaluate(() => {
    const fixture = (window as any).lateOriginalFixture;
    fixture.context.scope.userId = "a2000000-0000-4000-8000-000000000002";
    fixture.context.key = `${fixture.context.scope.userId}:${fixture.context.scope.projectId}`;
    fixture.workspace.refreshContext();
  });
  await expect(page.locator(".ip-workspace")).toHaveCount(0);
  const attempts = await page.evaluate(async () => {
    const fixture = (window as any).lateOriginalFixture;
    fixture.resolve(new Uint8Array([37, 80, 68, 70, 45]));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    return fixture.attempts;
  });
  expect(attempts).toEqual([]);
});
