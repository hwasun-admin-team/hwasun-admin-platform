import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { downloadedBytes, pdfFormFixture } from "../document-support/files";
import { activeId, activeTitle, earlierId, recordedAt, scenario, seedCase, seedStep, staffName, type Case } from "./staff-workflow-fixture";

const priorTitle = "합성 지난 도서 검토";
const unrelatedTitle = "합성 다른 대여 행사";
const laterTitle = "합성 이후 도서 검토";
const uuid = (n: number) => "97000000-0000-4000-8000-" + String(n).padStart(12, "0");

function file(n: number, name: string, stepKey: string | null, dotKey: string | null = null): StaffWorkflowFile {
  return {
    id: uuid(n), caseId: activeId, kind: "material", name, stepKey, dotKey,
    mime: name.endsWith(".pdf") ? "application/pdf" : "text/csv", size: 2, sha256: "a".repeat(64),
    uploadedAt: recordedAt, uploaderName: staffName, visibilityMode: "selected",
  };
}

const common = file(501, "합성 공통 안내.pdf", null);
const stage = file(502, "합성 단계 검토.pdf", "review");
const dot = file(503, "합성 수량 집계.csv", "review", "count");
const final: StaffWorkflowFile = { ...file(504, "합성 확정 결과.pdf", null), kind: "final" };
const reference = { ...file(505, "합성 원본 안내.pdf", "review"), caseId: earlierId };

async function openArchive(page: Page, actor: "staff" | "applicant") {
  const registrationSource = { sourceDutyId: uuid(701), nodeId: "duty:" + uuid(701), period: "month" as const, anchorOn: "2026-06-01" };
  const work: Case = { ...seedCase(false), mode: "repeat", sourceCaseId: earlierId, dueOn: seoulToday(), section: "도서 등록",
    registrationSource,
    steps: [{ ...seedStep, key: "review", title: "구입 검토", status: "active",
      subtasks: [{ key: "count", title: "수량 집계", important: false, done: false }] }] };
  const prior: Case = { ...seedCase(true), title: priorTitle, section: work.section };
  const unrelated: Case = { ...prior, id: uuid(991), dutyId: uuid(991), title: unrelatedTitle, assigneeId: uuid(992) };
  const later: Case = { ...prior, id: uuid(993), dutyId: uuid(993), title: laterTitle, year: 2026,
    registrationSource: { ...registrationSource, anchorOn: "2026-07-01" } };
  await scenario(page, actor, [work, prior, unrelated, later], { files: [stage, dot, common, final, reference] });
  await page.route("**/rpc/portal_staff_workflow_dot_references_v1", route => route.fulfill({ json: { items: [] } }));
  let revoke = false;
  await page.route("**/rpc/portal_staff_workflow_map_files_v1", route => {
    const args = route.request().postDataJSON();
    if (revoke && args.p_file_id === reference.id)
      return route.fulfill({ status: 403, json: { code: "42501" } });
    const visible = actor === "staff" && args.p_context.referencesOnly && args.p_context.caseId === activeId;
    return route.fulfill({ json: { hasMore: false, items: visible ? [{
      file: reference, caseTitle: priorTitle, sourceTitle: priorTitle, stepTitle: "구입 검토", dotTitle: null,
      usedAt: recordedAt, isDefault: false, canSetDefault: false,
    }] : [] } });
  });
  await page.getByRole("button", { name: "공유 업무 보관함", exact: true }).click();
  await page.locator('[data-archive-case="' + activeId + '"]').click();
  const detail = page.getByRole("region", { name: "업무 진행과 증빙", exact: true });
  await expect(detail.getByRole("heading", { name: activeTitle, exact: true })).toBeVisible();
  return { detail, references: detail.getByRole("region", { name: "참고 자료", exact: true }),
    materials: detail.getByRole("region", { name: "업무 자료", exact: true }),
    previous: detail.getByRole("region", { name: "지난 완료 사례", exact: true }),
    revokeReference: () => { revoke = true; } };
}

test("archive identifies stage and DOT materials, rechecks reference access and opens the authorized previous case", async ({ page }) => {
  const { detail, materials, references, previous, revokeReference } = await openArchive(page, "staff");
  const group = materials.locator("details").filter({ has: page.locator("summary", { hasText: "단계 자료 · 구입 검토" }) });
  await expect(group.locator("summary")).toContainText("2건 · 점 업무 1건");
  await group.locator("summary").press("Enter");
  await expect(group.getByText(stage.name, { exact: true })).toBeVisible();
  await expect(group.getByText("점 업무 · 수량 집계", { exact: true })).toBeVisible();
  await expect(group.getByText(dot.name, { exact: true })).toBeVisible();
  await expect(materials.getByText(final.name, { exact: true })).toBeVisible();
  await expect(references.getByText(reference.name, { exact: true })).toBeVisible();
  await expect(references).toContainText(priorTitle);
  await expect(references).toContainText("일부 공개");
  revokeReference();
  await references.getByRole("button", { name: reference.name + " 원본 받기", exact: true }).click();
  await expect(references.getByRole("alert")).toBeVisible();
  await expect(references.getByText(reference.name, { exact: true })).toHaveCount(0);
  await expect(previous).not.toContainText(unrelatedTitle);
  await expect(previous).not.toContainText(laterTitle);
  await previous.getByRole("button", { name: /지난 사례 열기/ }).click();
  await expect(detail.getByRole("heading", { name: priorTitle, exact: true })).toBeVisible();
  await detail.getByRole("button", { name: "이전 회차로", exact: true }).click();
  await expect(detail.getByRole("heading", { name: activeTitle, exact: true })).toBeVisible();
});

test("teammate sees only permitted archive totals and no inaccessible final file or closed source case", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 891 });
  const { materials, references, previous } = await openArchive(page, "applicant");
  await expect(materials).toContainText("3개 파일");
  await expect(materials.getByText(final.name, { exact: true })).toHaveCount(0);
  await expect(materials.getByRole("region", { name: "확정 결과", exact: true })).toHaveCount(0);
  await expect(references.getByRole("button", { name: "기존 자료 연결", exact: true })).toHaveCount(0);
  await expect(references.getByText(reference.name, { exact: true })).toHaveCount(0);
  await expect(previous).not.toContainText(priorTitle);
  await expect(previous.getByRole("button")).toHaveCount(0);
});

test("archive loads registration originals on demand and refreshes their access when reopened", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/portal_staff_duty_originals_v1")) {
      requests.push(request.postDataJSON().p_duty_id);
    }
  });

  const { detail } = await openArchive(page, "staff");
  const summary = detail.locator("summary").filter({ hasText: "업무 원본 첨부" });
  await expect(summary).toBeVisible();
  expect(requests).toEqual([]);

  const contents = pdfFormFixture("SYNTHETIC_ARCHIVE_ORIGINAL");
  const original = {
    id: uuid(506), name: "합성 등록 원본.pdf", mime: "application/pdf", size: contents.length,
    sha256: createHash("sha256").update(contents).digest("hex"), uploadedAt: recordedAt,
  };
  let revoked = false;
  await page.route("**/rpc/portal_staff_duty_originals_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({
      p_project_id: ids.project, p_expected_actor_id: ids.staff, p_duty_id: activeId, p_op: "list",
    });
    return revoked ? route.fulfill({ status: 403, json: { code: "42501" } }) : route.fulfill({ json: [original] });
  });
  await page.route("**/storage/v1/object/**hwasun-staff-duty/**", route => {
    expect(route.request().method()).toBe("GET");
    const path = new URL(route.request().url()).pathname.split("/hwasun-staff-duty/")[1];
    expect(path).toBe([ids.project, activeId, original.id].join("/"));
    return route.fulfill({ body: contents, contentType: original.mime });
  });

  await summary.press("Enter");
  const button = detail.getByRole("button", { name: original.name, exact: true });
  await expect(button).toBeVisible();
  expect(requests).toEqual([activeId]);
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toBe(original.name);
  expect(await downloadedBytes(download)).toEqual(contents);
  expect(requests).toEqual([activeId, activeId]);

  await summary.press("Enter");
  await expect(detail.getByText(original.name, { exact: true })).toHaveCount(0);
  revoked = true;
  await summary.press("Enter");
  await expect(detail.getByText("첨부 자료를 조회할 수 없습니다.", { exact: false })).toBeVisible();
  await expect(button).toHaveCount(0);
});
