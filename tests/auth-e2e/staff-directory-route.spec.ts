import { expect, test } from "@playwright/test";
import type { StaffData, StaffDirectoryCommand, StaffRecord } from "../../src/staff-directory-types";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

// Synthetic HTTP responses exercise main navigation, authentication and the real
// staff repository together. No production accounts or uploaded files are read.
for (const mobile of [false, true]) {
  test(`internal staff basics use the selected authenticated institution through the real menu (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const docs = await mockDocuments(page, "coordinator");
    // This actor can open the HR workspace in both institutions.
    docs.portal.setPersonalPages(actors.a, projects.second, ["people-staff"]);
    const values: StaffData = { employeeNumber: "SYNTHETIC-STAFF-001", name: "SYNTHETIC_INTERNAL_STAFF", department: "SYNTHETIC_EDUCATION_TEAM", position: "", hireDate: "2024-02-29", email: "staff@example.invalid", phone: "", notes: "", status: "unknown" };
    const record: StaffRecord = { id: "b3000000-0000-4000-8000-000000000001", revision: 1, data: values, source: null, accountUserId: null, archivedAt: null, updatedAt: "2026-11-13T00:00:00Z", updatedBy: actors.a };
    const reads: { projectId: string; actorId: string }[] = [], commands: { projectId: string; actorId: string; command: StaffDirectoryCommand }[] = [], errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_account_entry`, route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ contractVersion: "account-access-1", actorId: actors.a, institutions: [], projects: [], requests: [] }) }));
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_staff_directory_*`, route => {
      const body = route.request().postDataJSON();
      expect(body.p_expected_actor_id).toBe(actors.a);
      expect([projects.first, projects.second]).toContain(body.p_project_id);
      if (route.request().url().endsWith("_read")) {
        reads.push({ projectId: body.p_project_id, actorId: body.p_expected_actor_id });
        return route.fulfill({ contentType: "application/json", body: JSON.stringify({ contractVersion: "staff-directory-1", projectId: body.p_project_id, actorId: actors.a, staff: body.p_project_id === projects.first ? [structuredClone(record)] : [] }) });
      }
      const command = body.p_command as StaffDirectoryCommand;
      expect(command.type).toBe("saveStaff");
      if (command.type !== "saveStaff") throw new Error("Unexpected synthetic staff command");
      expect(body.p_project_id).toBe(projects.first); expect(command.expectedRevision).toBe(record.revision);
      commands.push({ projectId: body.p_project_id, actorId: body.p_expected_actor_id, command: structuredClone(command) });
      record.data = structuredClone(command.data); record.revision++;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ contractVersion: "staff-directory-1", requestId: body.p_request_id, saved: true, id: record.id, revision: record.revision, imported: 0, skipped: 0 }) });
    });
    await page.goto("/?view=people-staff");
    expect(reads).toEqual([]);
    await revealAccount(page);
    await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
    await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await chooseProject(page, projects.first);
    await goTo(page, "직원·업무분장");
    const workspace = page.locator("#staff-directory-workspace");
    await workspace.getByRole("tab", { name: "직원 명부", exact: true }).click();
    await expect(workspace.getByRole("table", { name: "내부 직원 기본정보" })).toContainText("SYNTHETIC_INTERNAL_STAFF");
    expect(reads.at(-1)).toEqual({ projectId: projects.first, actorId: actors.a });
    await workspace.getByRole("button", { name: "상세·수정", exact: true }).click();
    await workspace.getByRole("textbox", { name: "업무 메모", exact: true }).fill("SYNTHETIC_UPDATED_DUTY");
    await workspace.getByRole("button", { name: "기본정보 저장", exact: true }).click();
    await expect(workspace.getByRole("status")).toContainText("직원 기본정보 저장을 서버에서 확인했습니다.");
    await workspace.getByRole("button", { name: "상세·수정", exact: true }).click();
    await expect(workspace.getByRole("textbox", { name: "업무 메모", exact: true })).toHaveValue("SYNTHETIC_UPDATED_DUTY");
    expect(commands).toHaveLength(1); expect(commands[0]).toMatchObject({ projectId: projects.first, actorId: actors.a, command: { type: "saveStaff", id: record.id, expectedRevision: 1 } });
    expect(record.accountUserId).toBeNull();
    await chooseProject(page, projects.second);
    await goTo(page, "직원·업무분장");
    await workspace.getByRole("tab", { name: "직원 명부", exact: true }).click();
    await expect(workspace).toContainText("등록된 직원 정보가 없습니다.");
    await expect(workspace).not.toContainText("SYNTHETIC_INTERNAL_STAFF");
    expect(reads.at(-1)).toEqual({ projectId: projects.second, actorId: actors.a });
    expect(docs.portal.unexpected).toEqual([]); expect(docs.unexpected).toEqual([]); expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });
}
