import { openLegacyWorkroom } from "../ui-navigation";
import { expect, test, type Page } from "@playwright/test";
import {
  downloadedBytes,
  hangulFixture,
  pdfFormFixture,
} from "../document-support/files";

type FixtureFile = { name: string; mimeType: string; buffer: Buffer };
const pdf = (name: string, value: string): FixtureFile => ({
  name,
  mimeType: "application/pdf",
  buffer: pdfFormFixture(value),
});
const field = (page: Page) =>
  page.locator('.annotationLayer input[name="journal_note"]');

/** Browser File/DataTransfer objects are generated in the test, never in production storage. */
async function dropFiles(
  page: Page,
  files: FixtureFile[],
  selector = "#document-dropzone",
) {
  return page.evaluate(
    ({ files, selector }) => {
      const transfer = new DataTransfer();
      for (const file of files)
        transfer.items.add(
          new File([new Uint8Array(file.bytes)], file.name, {
            type: file.mime,
          }),
        );
      const target = document.querySelector(selector)!;
      target.dispatchEvent(
        new DragEvent("dragenter", {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: transfer,
        }),
      );
      target.dispatchEvent(
        new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: transfer,
        }),
      );
      const drop = new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        composed: true,
        dataTransfer: transfer,
      });
      target.dispatchEvent(drop);
      return drop.defaultPrevented;
    },
    {
      selector,
      files: files.map((f) => ({
        name: f.name,
        mime: f.mimeType,
        bytes: Array.from(f.buffer),
      })),
    },
  );
}

async function standalone(
  page: Page,
  shared = false,
  role: "developer" | "reviewer" = "reviewer",
) {
  await page.route("**/document-batch-test", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><section id="workroom"></section></body></html>',
    }),
  );
  await page.goto("/document-batch-test");
  await page.evaluate(
    async ({ data, shared, role }) => {
      const url = "/src/document-workroom.ts";
      const { DocumentWorkroom } = await import(url);
      const scope = {
        userId: "11000000-0000-4000-8000-000000000001",
        projectId: "22000000-0000-4000-8000-000000000001",
      };
      const record = {
        id: "33000000-0000-4000-8000-000000000001",
        projectId: scope.projectId,
        filename: "shared-readonly.pdf",
        mime: "application/pdf",
        size: data.length,
        revision: 1,
        originalVersionId: "44000000-0000-4000-8000-000000000001",
        currentVersionId: "44000000-0000-4000-8000-000000000001",
        createdAt: "2026-11-06T01:00:00Z",
        updatedAt: "2026-11-06T01:00:00Z",
        createdBy: scope.userId,
      };
      const version = {
        id: record.currentVersionId,
        documentId: record.id,
        version: 1,
        filename: record.filename,
        mime: record.mime,
        size: data.length,
        sha256: "b".repeat(64),
        createdAt: record.createdAt,
        createdBy: scope.userId,
        path: `${scope.projectId}/${scope.userId}/${record.id}/${record.currentVersionId}`,
      };
      const state = window as unknown as {
        batchWorkroom: {
          connect(
            scope: { userId: string; projectId: string },
            role: string,
          ): void;
          refresh(): Promise<void>;
        };
        batchScope: typeof scope;
        batchCloudWrites: number;
      };
      state.batchCloudWrites = 0;
      const repository = {
        list: async () => (shared ? [record] : []),
        load: async () => ({
          document: record,
          version,
          bytes: new Uint8Array(data),
        }),
        history: async () => [version],
        upload: async () => {
          state.batchCloudWrites++;
          throw new Error("Unexpected cloud upload in an import test");
        },
        save: async () => {
          state.batchCloudWrites++;
          throw new Error("Unexpected cloud save in an import test");
        },
        invalidate() {},
        dispose() {},
      };
      const workroom = new DocumentWorkroom(repository);
      state.batchWorkroom = workroom;
      state.batchScope = scope;
      workroom.connect(scope, shared ? role : "developer");
      workroom.mount(document.getElementById("workroom")!);
      if (shared) await workroom.refresh();
    },
    { shared, role, data: Array.from(pdfFormFixture("READ_ONLY_ORIGINAL")) },
  );
}

test("both file pickers import every selected actual format and same-name files remain distinct", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (["POST", "PUT", "PATCH", "DELETE"].includes(r.method()))
      writes.push(r.url());
  });
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  for (const id of ["#document-upload", "#document-library-upload"]) {
    await expect(page.locator(id)).toHaveAttribute("multiple", "");
    await expect(page.locator(id)).toHaveAttribute("accept", ".hwp,.hwpx,.pdf");
  }
  await page.locator("#document-upload").setInputFiles([
    pdf("first.pdf", "FIRST_BATCH_PDF"),
    {
      name: "lesson.hwp",
      mimeType: "application/octet-stream",
      buffer: hangulFixture("hwp"),
    },
    {
      name: "lesson.hwpx",
      mimeType: "application/octet-stream",
      buffer: hangulFixture("hwpx"),
    },
  ]);
  await expect(page.locator("[data-local-document]")).toHaveCount(3);
  await expect(field(page)).toHaveValue("FIRST_BATCH_PDF");
  await page
    .locator("#document-library-upload")
    .setInputFiles([
      pdf("same.pdf", "SAME_NAME_LEFT"),
      pdf("same.pdf", "SAME_NAME_RIGHT"),
    ]);
  await expect(page.locator("[data-local-document]")).toHaveCount(5);
  const same = page
    .locator("[data-local-document]")
    .filter({ hasText: "same.pdf" });
  await expect(same).toHaveCount(2);
  await expect(field(page)).toHaveValue("SAME_NAME_LEFT");
  const keys = await same.evaluateAll((nodes) =>
    nodes.map((n) => (n as HTMLElement).dataset.localDocument),
  );
  expect(new Set(keys).size).toBe(2);
  await same.nth(1).click();
  await expect(field(page)).toHaveValue("SAME_NAME_RIGHT");
  await expect(page.locator("#document-save")).toBeDisabled();
  expect(writes).toEqual([]);
});

test("multiple dropped files preserve the prior unsaved document and its exact original", async ({
  page,
}) => {
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  const original = pdfFormFixture("BEFORE_BATCH_DROP");
  await page.locator("#document-upload").setInputFiles({
    name: "working.pdf",
    mimeType: "application/pdf",
    buffer: original,
  });
  await expect(field(page)).toHaveValue("BEFORE_BATCH_DROP");
  await field(page).fill("분류 전에도 보존해야 하는 수정 내용");
  expect(
    await dropFiles(
      page,
      [
        pdf("drop-one.pdf", "FIRST_DROPPED"),
        pdf("drop-two.pdf", "SECOND_DROPPED"),
      ],
      "#document-list",
    ),
  ).toBe(true);
  await expect(page.locator("[data-local-document]")).toHaveCount(3);
  await expect(field(page)).toHaveValue("FIRST_DROPPED");
  await page
    .locator("[data-local-document]")
    .filter({ hasText: "working.pdf" })
    .click();
  await expect(field(page)).toHaveValue("분류 전에도 보존해야 하는 수정 내용");
  const download = page.waitForEvent("download");
  await page.locator("#document-original").click();
  expect(await downloadedBytes(await download)).toEqual(original);
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-document-library")),
  ).toBeNull();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("invalid siblings are reported safely while valid files from the same batch remain usable", async ({
  page,
}) => {
  const dialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    dialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  const suspicious = "<img src=x onerror=alert(1)>.pdf";
  await page.locator("#document-library-upload").setInputFiles([
    {
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("NOT_A_DOCUMENT"),
    },
    pdf("valid-one.pdf", "VALID_SIBLING_ONE"),
    {
      name: suspicious,
      mimeType: "application/pdf",
      buffer: Buffer.from("NOT_A_PDF"),
    },
    {
      name: "empty.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(0),
    },
    {
      name: "oversize.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
    },
    pdf("valid-two.pdf", "VALID_SIBLING_TWO"),
  ]);
  await expect(page.locator("[data-local-document]")).toHaveCount(2);
  await expect(field(page)).toHaveValue("VALID_SIBLING_ONE");
  const report = page.locator("#document-import-report");
  for (const name of ["notes.txt", suspicious, "empty.pdf", "oversize.pdf"])
    await expect(report).toContainText(name);
  await expect(report.locator("img,script")).toHaveCount(0);
  expect(dialogs).toEqual([]);
  await page
    .locator("[data-local-document]")
    .filter({ hasText: "valid-two.pdf" })
    .click();
  await expect(field(page)).toHaveValue("VALID_SIBLING_TWO");
});

test("library drop area keeps a keyboard file path and ignores dragged links", async ({
  page,
}) => {
  await page.goto("/?view=education-journal");
  await openLegacyWorkroom(page);
  const zone = page.locator("#document-dropzone");
  await expect(zone).toHaveAttribute("tabindex", "0");
  await expect(zone).toHaveAttribute("aria-describedby", /\S+/);
  await expect(zone.locator("#document-library-upload")).toHaveCount(1);
  await zone.focus();
  await expect(zone).toBeFocused();
  const result = await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/uri-list", "https://not-an-upload.invalid/file.pdf");
    const event = new DragEvent("drop", {
      dataTransfer: data,
      bubbles: true,
      composed: true,
      cancelable: true,
    });
    document.getElementById("document-dropzone")!.dispatchEvent(event);
    return { prevented: event.defaultPrevented, href: location.href };
  });
  expect(result.prevented).toBe(false);
  expect(result.href).toContain("view=education-journal");
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await expect(page.locator("#document-canvas")).toBeEmpty();
});

test("library file drop works beside a read-only PDF without becoming an annotation or cloud write", async ({
  page,
}) => {
  await standalone(page, true, "developer");
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("READ_ONLY_ORIGINAL");
  await page.evaluate(() => {
    const state = window as unknown as {
      batchWorkroom: {
        connect(
          scope: { userId: string; projectId: string },
          role: string,
        ): void;
      };
      batchScope: { userId: string; projectId: string };
    };
    state.batchWorkroom.connect(state.batchScope, "reviewer");
  });
  await expect(page.locator(".document-pdf-editor")).toBeVisible();
  // A dynamic downgrade retains PDF.js's annotation manager and its document
  // capture listener, unlike an initially read-only viewer with no manager.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const data = new DataTransfer();
        data.items.add(
          new File(["not imported"], "guard.pdf", { type: "application/pdf" }),
        );
        const event = new DragEvent("dragover", {
          bubbles: true,
          cancelable: true,
          dataTransfer: data,
        });
        document.body.dispatchEvent(event);
        return event.defaultPrevented;
      }),
    )
    .toBe(true);
  expect(
    await dropFiles(
      page,
      [pdf("outside.pdf", "MUST_NOT_IMPORT")],
      ".document-pdf-editor",
    ),
  ).toBe(true);
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  expect(
    await dropFiles(page, [
      pdf("inside-one.pdf", "IMPORT_BESIDE_READONLY"),
      pdf("inside-two.pdf", "SECOND_PRIVATE_FILE"),
    ]),
  ).toBe(true);
  await expect(page.locator("[data-local-document]")).toHaveCount(2);
  await expect(field(page)).toHaveValue("IMPORT_BESIDE_READONLY");
  await expect(page.locator("[data-shared-document]")).toHaveCount(1);
  await expect(page.locator(".stampEditor,.imageEditor")).toHaveCount(0);
  await expect(page.locator("#document-save")).toBeDisabled();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { batchCloudWrites: number }).batchCloudWrites,
    ),
  ).toBe(0);
});

test("an all-invalid batch keeps the active shared draft without creating copies, then a valid batch preserves one working copy", async ({
  page,
}) => {
  await standalone(page, true, "developer");
  await page.locator("[data-shared-document]").click();
  await expect(field(page)).toHaveValue("READ_ONLY_ORIGINAL");
  await field(page).fill("공동 문서의 아직 저장하지 않은 수정");
  expect(
    await dropFiles(page, [
      {
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("NOT_A_DOCUMENT"),
      },
    ]),
  ).toBe(true);
  await expect(page.locator("#document-import-report")).toContainText(
    "notes.txt",
  );
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await expect(field(page)).toHaveValue("공동 문서의 아직 저장하지 않은 수정");
  await expect(page.locator("#document-selected")).toContainText(
    "저장하지 않은 수정",
  );
  expect(
    await dropFiles(page, [pdf("new-private.pdf", "NEW_PRIVATE_DOCUMENT")]),
  ).toBe(true);
  await expect(page.locator("[data-local-document]")).toHaveCount(2);
  await expect(field(page)).toHaveValue("NEW_PRIVATE_DOCUMENT");
  await page
    .locator("[data-local-document]")
    .filter({ hasText: "shared-readonly.pdf" })
    .click();
  await expect(field(page)).toHaveValue("공동 문서의 아직 저장하지 않은 수정");
  const download = page.waitForEvent("download");
  await page.locator("#document-original").click();
  expect(await downloadedBytes(await download)).toEqual(
    pdfFormFixture("READ_ONLY_ORIGINAL"),
  );
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { batchCloudWrites: number }).batchCloudWrites,
    ),
  ).toBe(0);
});

test("a project switch discards late file reads without unlocking a newer import", async ({
  page,
}) => {
  await standalone(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    const state = window as unknown as {
      batchReads: string[];
      batchRelease: Record<string, () => Promise<void>>;
    };
    state.batchReads = [];
    state.batchRelease = {};
    File.prototype.arrayBuffer = function () {
      if (!this.name.startsWith("delayed-")) return read.call(this);
      state.batchReads.push(this.name);
      return new Promise<ArrayBuffer>((resolve) => {
        state.batchRelease[this.name] = async () => {
          resolve(await read.call(this));
          // Wait through the importer continuation before observing its newer-operation lock.
          await new Promise<void>((completed) => setTimeout(completed, 0));
        };
      });
    };
  });
  await page
    .locator("#document-library-upload")
    .setInputFiles(pdf("delayed-old.pdf", "OLD_PROJECT_FILE"));
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { batchReads: string[] }).batchReads,
      ),
    )
    .toContain("delayed-old.pdf");
  await page.evaluate(() => {
    const state = window as unknown as {
      batchWorkroom: {
        connect(
          scope: { userId: string; projectId: string },
          role: string,
        ): void;
      };
      batchScope: { userId: string; projectId: string };
    };
    state.batchWorkroom.connect(
      {
        ...state.batchScope,
        projectId: "22000000-0000-4000-8000-000000000002",
      },
      "developer",
    );
  });
  await expect(page.locator("#document-library-upload")).toBeEnabled();
  await page
    .locator("#document-library-upload")
    .setInputFiles(pdf("delayed-new.pdf", "NEW_PROJECT_FILE"));
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as { batchReads: string[] }).batchReads,
      ),
    )
    .toContain("delayed-new.pdf");
  await page.evaluate(() =>
    (
      window as unknown as { batchRelease: Record<string, () => Promise<void>> }
    ).batchRelease["delayed-old.pdf"](),
  );
  await expect(page.locator("#document-library-upload")).toBeDisabled();
  await expect(page.locator("[data-local-document]")).toHaveCount(0);
  await page.evaluate(() =>
    (
      window as unknown as { batchRelease: Record<string, () => Promise<void>> }
    ).batchRelease["delayed-new.pdf"](),
  );
  await expect(field(page)).toHaveValue("NEW_PROJECT_FILE");
  await expect(page.locator("[data-local-document]")).toHaveCount(1);
  await expect(page.locator("#document-list")).not.toContainText(
    "delayed-old.pdf",
  );
});
