import { expect, type Page } from "@playwright/test";
import { opsDate } from "../../src/operations-model";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

export async function mockInventoryDashboardReads(page: Page, options: {
  operations?: boolean;
  actorId?: string;
  canReadProject?: (actorId: string, projectId: string) => boolean;
} = {}) {
  // First project selection opens the director dashboard before the inventory route.
  const actorId = options.actorId ?? actors.a;
  const reads = ["portal_leave_read_v4", "portal_attendance_today_count", "portal_institution_calendar_read_v1"];
  if (options.operations !== false) reads.push("portal_operations_read");
  for (const rpc of reads) {
    await page.route(`${educationOrigin}/rest/v1/rpc/${rpc}`, route => {
      const view = new URL(page.url()).searchParams.get("view");
      if (view !== "dashboard-director" && view !== "dashboard-staff" && view !== "home" && view !== "account") return route.fallback();
      const request = route.request(), token = request.headers().authorization?.replace(/^Bearer /i, "");
      expect(request.method()).toBe("POST");
      expect(token).toBeTruthy();
      expect(JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub).toBe(actorId);
      const body = request.postDataJSON(), projectId = body.p_project_id;
      expect(options.canReadProject?.(actorId, projectId) ?? projectId === projects.first).toBe(true);
      if (rpc === "portal_attendance_today_count") {
        expect(body).toEqual({ p_project_id: projectId, p_actor_id: actorId });
        return route.fulfill({ json: 0 });
      }
      const scope = { p_project_id: projectId, p_expected_actor_id: actorId };
      if (rpc === "portal_institution_calendar_read_v1") {
        const { p_from, p_to } = body;
        expect(body).toEqual({ ...scope, p_from, p_to });
        expect(opsDate(p_from) && opsDate(p_to) && p_from <= p_to && Date.parse(p_to) - Date.parse(p_from) <= 370 * 86400000).toBe(true);
        return route.fulfill({ json: { projectId, actorId, canManage: false, events: [] } });
      }
      expect(body).toEqual(scope);
      return route.fulfill({ json: rpc === "portal_leave_read_v4" ? {
        contractVersion: "leave-2", directoryApplicant: null, directoryContact: null, projectId, actorId,
        initialized: true, canInitialize: false, canManage: false, canReview: false,
        approvers: [], managerIds: [], profiles: [], grants: [], requests: [], events: [],
      } : {
        contractVersion: "operations-ledger-1", projectId, role: "operator",
        programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [],
      } });
    });
  }
}
