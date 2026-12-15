import { expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { loginAccessActor, accessFixtureIds as ids } from "./account-access-route-fixture";
import { goTo } from "./ui-navigation";
import { workflowFixture } from "./workflow-fixture";
import type { StaffWorkflowFile, WorkflowMaterialItem } from "../src/staff-workflow-files-api";

export async function evaluationScenario(page: Page, width = 1366, deny = false) {
  await page.setViewportSize({ width, height: width < 700 ? 780 : 768 });
  const fixture = await workflowFixture(page);
  const bytes = Buffer.from("합성 교육 실적 원본");
  const file: StaffWorkflowFile = {
    caseId: "98000000-0000-4000-8000-000000000701", id: "98000000-0000-4000-8000-000000000702",
    kind: "material", name: "운영실적 확인서.txt", stepKey: "results", dotKey: null,
    size: bytes.length, mime: "text/plain", sha256: createHash("sha256").update(bytes).digest("hex"),
    uploadedAt: "2026-11-21T04:03:00.000Z", uploaderName: "숨겨야 할 제출자",
  };
  const item: WorkflowMaterialItem = { file, section: "교육 운영", caseTitle: "교육 프로그램 실적",
    originalCaseTitle: "교육 프로그램 실적", stepTitle: "결과 확인", dotTitle: null, sameDot: false };
  const status = { deny, revoked: false, listed: 0, fetched: 0, searched: 0, writes: 0 };
  await page.route("**/rpc/portal_staff_workflow_*", route => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    expect(body.p_expected_actor_id).toBe(ids.operator);
    expect(body.p_project_id).toBe(ids.project);
    if (path.endsWith("portal_staff_workflow_help_alerts_v1")) return route.fulfill({ json: { count: 0, alerts: [] } });
    if (path.endsWith("portal_staff_workflow_help_count_v1")) return route.fulfill({ json: 0 });
    if (status.deny) return route.fulfill({ status: 403, json: { code: "42501" } });
    if (path.endsWith("portal_staff_workflow_material_library_v1")) {
      status.searched++;
      const show = !status.revoked && (!body.p_query || file.name.includes(body.p_query));
      return route.fulfill({ json: { sections: status.revoked ? [] : [item.section], items: show ? [item] : [], hasMore: false } });
    }
    if (path.endsWith("portal_staff_workflow_file_list_v1")) {
      expect(body.p_case_id).toBe(file.caseId);
      status.listed++;
      return route.fulfill({ json: status.revoked ? [] : [file] });
    }
    status.writes++;
    throw new Error("검토 중 허용하지 않은 업무 호출 " + path.split("/").at(-1));
  });
  await page.route("**/storage/v1/object/**", route => {
    expect(route.request().method()).toBe("GET");
    expect(new URL(route.request().url()).pathname.endsWith("/" + [ids.project, file.caseId, file.id].join("/"))).toBe(true);
    status.fetched++;
    return route.fulfill({ contentType: "text/plain", body: bytes });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "평가증빙");
  const screen = page.locator("#evaluation-review");
  const pick = screen.getByRole("button", { name: file.name + " 검토표에 담기", exact: true });
  await expect(screen.getByRole("heading", { name: "제출 자료 찾기" })).toBeVisible();
  return { fixture, screen, status, file, bytes, pick };
}
