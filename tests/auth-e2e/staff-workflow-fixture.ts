import { createHash } from "node:crypto";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import type { SharedDuty, SharedDutyCommand } from "../../src/shared-staff-duty-api";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { WorkflowCommand, WorkflowDetails, WorkflowStep } from "../../src/staff-workflow-model";
import { staffDutyView } from "../../src/staff-duty-access";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";

export const earlierId = "98000000-0000-4000-8000-000000000081";
export const activeId = "98000000-0000-4000-8000-000000000082";
export const recordedAt = "2026-11-30T02:01:00Z";
export const earlierNote = "합성 지난 회차에서만 기록한 메모";
export const earlierTitle = "합성 지난 회차 점검";
export const activeTitle = "합성 올해 점검";
export const staffName = "합성 담당자";
export const managerName = "합성 관리자";

export type Case = WorkflowDetails["case"];
type Entry = WorkflowDetails["history"][number];
export const seedStep: WorkflowStep = { key: "prior-custom", title: "합성 자료 확인", requirement: "required", status: "pending", note: "", followUpOn: null };
export const material = { name: "synthetic-delivery.txt", mimeType: "text/plain", buffer: Buffer.from("Demo delivery records: 4 packages.") };
export const finalFile = { name: "synthetic-result.txt", mimeType: "text/plain", buffer: Buffer.from("Demo inspection outcome: accepted 4 packages.") };

export function seedCase(closed: boolean): Case {
  const id = closed ? earlierId : activeId;
  return {
    id, dutyId: id, title: closed ? earlierTitle : activeTitle, assigneeId: ids.staff, assigneeName: staffName,
    dueOn: null, year: closed ? 2025 : 2026, category: "inspection", mode: "new",
    basisVersion: "inspection-v1", sourceCaseId: null, status: closed ? "closed" : "open", revision: 1,
    steps: [{ ...seedStep, status: closed ? "done" : "pending", note: closed ? earlierNote : "" }],
    outcome: closed ? "합성 지난 회차 정리" : "",
  };
}

export async function scenario(page: Page, actor: "operator" | "staff" | "applicant", initial: Case[],
  options: {
    browserContext?: ReturnType<Page["context"]>;
    staffRole?: "education" | "education-lead";
    institutionRpc?: (route: Route) => Promise<void>;
    calendarOverrides?: ReadonlyMap<string, Partial<SharedDuty>>;
    files?: StaffWorkflowFile[];
    uploadFiles?: (typeof material)[];
    purchaseRpc?: (route: Route, rpc: string, actorId: string) => Promise<void>;
    dotPlanRpc?: (route: Route, rpc: string, actorId: string) => Promise<void>;
    flowRpc?: (route: Route, rpc: string, actorId: string) => Promise<void>;
    helpRpc?: (route: Route, rpc: string, actorId: string) => Promise<void>;
    helpAlertsRpc?: (route: Route) => Promise<void>;
    memoPreviewsRpc?: (route: Route) => Promise<void>;
  } = {}) {
  const service = rolePageRouteService(options.staffRole ?? "education", true);
  const network = options.browserContext ?? page;
  await service.attach(network);
  const manager = actor === "operator", owner = actor === "staff";
  const actorName = manager ? managerName : owner ? staffName : "합성 동료";
  const commands: (WorkflowCommand | SharedDutyCommand)[] = [];
  const files: StaffWorkflowFile[] = options.files ?? [];
  const stagedFiles = new Map<string, StaffWorkflowFile>();
  const cases = new Map(initial.map(row => [row.id, row]));
  const histories = new Map<string, Entry[]>();
  const checkedWithStep = new Map<string, Set<string>>();
  const workComplete = new Map(initial.filter(row => row.status === "closed").map(row => [row.dutyId, recordedAt]));
  const people = [{ id: ids.operator, name: managerName, team: null }, { id: ids.staff, name: staffName, team: "교육팀" }];
  function record(id: string, action: string, stepKey: string | null, note: string, previousStatus: Entry["previousStatus"] = null, resultingStatus: Entry["resultingStatus"] = null) {
    const history = histories.get(id) ?? [];
    history.push({ action, actorName, recordedAt, stepKey, note, previousStatus, resultingStatus });
    histories.set(id, history);
  }
  await network.route("**/rest/v1/rpc/portal_institution_calendar_*", async route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
    if (options.institutionRpc) return options.institutionRpc(route);
    expect(route.request().url()).toMatch(/_read_v1$/);
    return route.fulfill({ json: { projectId: ids.project, actorId: ids[actor], canManage: manager, events: [] } });
  });
  await network.route("**/storage/v1/object/**", async route => {
    if (!new URL(route.request().url()).pathname.includes("/hwasun-staff-workflow/")) return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").pop()!;
    if (route.request().method() === "GET") {
      const record = files.find(file => file.id === id);
      const file = options.uploadFiles?.find(entry => entry.name === record?.name);
      expect(file).toBeDefined();
      return route.fulfill({ body: file!.buffer, contentType: file!.mimeType });
    }
    expect(stagedFiles.has(id)).toBe(true);
    expect(route.request().method()).toBe("POST");
    return route.fulfill({ json: { Id: id, Key: [ids.project, activeId, id].join("/") } });
  });
  await network.route("**/rest/v1/rpc/portal_staff_*", async route => {
    const rpc = new URL(route.request().url()).pathname.split("/").pop();
    const body = route.request().postDataJSON();
    if (rpc === "portal_staff_work_receipts_v1") {
      if(body.p_command.op==="inbox")return route.fulfill({json:{rows:[],fromDate:"2026-11-24",toDate:"2026-12-23",nextDate:null}});
      expect(body).toMatchObject({p_actor_id:ids[actor],p_project_id:ids.project,p_command:{op:"list"}});
      return route.fulfill({json:{rows:[]}});
    }
    expect(body).toMatchObject({ p_expected_actor_id: ids[actor], p_project_id: ids.project });
    if (rpc === "portal_staff_dot_adjustments_v1" && body.p_command?.op === "notices") {
      return route.fulfill({json:{rows:[]}});
    }
    const visible = [...cases.values()].filter(row => owner || manager || row.status === "open");
    const duty = (c: Case) => ({
      id: c.dutyId, title: c.title, assigneeId: c.assigneeId, assigneeName: staffName, assignedAt: recordedAt,
      dueOn: c.dueOn, visibility: "team", assignedByName: managerName, structure: null,
      completedAt: workComplete.get(c.dutyId) ?? null, completedByName: workComplete.has(c.dutyId) ? staffName : null,
      dotExpenses: c.steps.flatMap(({ subtasks }) => subtasks ?? []).flatMap(({ expense }) =>
        expense ? [{ budgetSource: expense.budgetSource, paymentMethod: expense.paymentMethod }] : []),
      ...options.calendarOverrides?.get(c.dutyId),
    });
    if (rpc?.startsWith("portal_staff_purchase_")) {
      if (options.purchaseRpc) return options.purchaseRpc(route, rpc, ids[actor]);
      if (rpc === "portal_staff_purchase_queue_v1") return route.fulfill({ json: { cases: [] } });
      if (rpc === "portal_staff_purchase_execution_v1") return route.fulfill({ json: { execution: null, canLink: false } });
      throw new Error("Unexpected purchase RPC " + rpc);
    }
    if (rpc === "portal_staff_workflow_dot_plans_v1" || rpc === "portal_staff_workflow_dot_plan_command_v1") {
      if (options.dotPlanRpc) return options.dotPlanRpc(route, rpc, ids[actor]);
      if (rpc === "portal_staff_workflow_dot_plans_v1") return route.fulfill({ json: { rows: [] } });
      throw new Error("Unexpected DOT plan command");
    }
    switch (rpc) {
      case "portal_staff_workflow_dot_references_v1":
        return route.fulfill({ json: { items: [] } });
      case "portal_staff_calendar_progress_v1":
        return route.fulfill({ status: 404, json: { code: "PGRST202", message: "Legacy deployment" } });
      case "portal_staff_workflow_map_v2":
        return route.fulfill({ json: { cases: [], links: [] } });
      case "portal_staff_workflow_map_files_v1":
        if (body.p_context?.referencesOnly) return route.fulfill({ json: { items: [], hasMore: false } });
        return route.fallback();
      case "portal_staff_workflow_material_library_v1":
        return route.fulfill({ json: { sections: [], items: [], hasMore: false } });
      case "portal_staff_workflow_stage_references_v1":
        if(body.p_command.op!=="list")throw new Error("Unexpected stage reference command");
        return route.fulfill({json:{items:[],canEdit:owner||manager}});
      case "portal_staff_stage_memo_previews_v1":
        return options.memoPreviewsRpc ? options.memoPreviewsRpc(route) : route.fulfill({ json: { previews: [] } });
      case "portal_staff_workflow_stage_memos_v1":
        return route.fulfill({ json: { memos: [] } });
      case "portal_staff_workflow_help_history_v1":
        return route.fulfill({ json: [] });
      case "portal_staff_workflow_help_count_v1":
        return options.helpRpc ? options.helpRpc(route, rpc, ids[actor]) : route.fulfill({ json: 0 });
      case "portal_staff_workflow_help_alerts_v1":
        return options.helpAlertsRpc ? options.helpAlertsRpc(route) : route.fulfill({ status: 404, json: { code: "PGRST202" } });
      case "portal_staff_workflow_help_v1":
      case "portal_staff_workflow_help_ack_v1":
      case "portal_staff_workflow_help_command_v1":
        if (options.helpRpc) return options.helpRpc(route, rpc, ids[actor]);
        if (rpc.endsWith("command_v1")) throw new Error("Unexpected stage request");
        return route.fulfill({ json: [] });
      case "portal_staff_workflow_flow_v1":
      case "portal_staff_workflow_flow_command_v1":
        if (options.flowRpc) return options.flowRpc(route, rpc, ids[actor]);
        if (rpc.endsWith("command_v1")) throw new Error("Unexpected workflow link or handoff write");
        return route.fulfill({ json: { links: [], handoffs: [], recipients: [] } });
      case "portal_staff_duty_list_v1":
        return route.fulfill({ json: { canManage: manager, actorName, actorTeam: "교육팀",
          assignees: manager ? people : [], tasks: visible.map(duty) } });
      case "portal_staff_workflow_list_v1":
        return route.fulfill({ json: { cases: visible.map(({ steps, outcome, ...summary }) => summary) } });
      case "portal_staff_workflow_get_v1": {
        const row = visible.find(c => c.id === body.p_case_id);
        if (!row) return route.fulfill({ status: 403, json: { code: "42501" } });
        return route.fulfill({ json: { case: row, history: histories.get(row.id) ?? [],
          canManage: manager, canEdit: owner && row.status === "open", workCompletedAt: workComplete.get(row.dutyId) ?? null } });
      }
      case "portal_staff_workflow_file_list_v1":
        return route.fulfill({ json: files.filter(file => file.caseId === body.p_case_id) });
      case "portal_staff_workflow_dot_plan_file_prepare_v1":
      case "portal_staff_workflow_dot_file_prepare_v1":
      case "portal_staff_workflow_file_prepare_v1": {
        const forDot = rpc === "portal_staff_workflow_dot_file_prepare_v1" || rpc === "portal_staff_workflow_dot_plan_file_prepare_v1";
        const file = options.uploadFiles?.find(entry => entry.name === body.p_name) ??
          (forDot || body.p_kind === "material" ? material : finalFile);
        expect(body).toMatchObject({ p_case_id: activeId, p_name: file.name, p_mime: file.mimeType,
          p_sha256: createHash("sha256").update(file.buffer).digest("hex"), p_size: file.buffer.length });
        stagedFiles.set(body.p_file_id, {
          id: body.p_file_id, caseId: body.p_case_id, kind: forDot ? "material" : body.p_kind, stepKey: body.p_step_key,
          ...(forDot ? { dotKey: body.p_dot_key } : {}),
          name: body.p_name, mime: body.p_mime, size: body.p_size, sha256: body.p_sha256, uploadedAt: recordedAt, uploaderName: actorName,
        });
        return route.fulfill({ json: { path: [ids.project, activeId, body.p_file_id].join("/"), file: null } });
      }
      case "portal_staff_workflow_file_commit_v1": {
        const file = stagedFiles.get(body.p_file_id)!;
        files.push(file);
        return route.fulfill({ json: file });
      }
      case "portal_staff_duty_command_v1":
      case "portal_staff_workflow_reuse_dot_v1":
      case "portal_staff_workflow_command_v1": {
        expect(body.p_request_id).toMatch(/^[0-9a-f-]{36}$/i);
        const command = body.p_command;
        commands.push(command);
        if (command.op === "create") {
          const row = { ...seedCase(false), ...command,
            title: command.task.title, dueOn: command.task.dueOn, assigneeId: command.task.assigneeId,
            steps: command.steps.map((step: Pick<WorkflowStep, "key" | "title" | "requirement">) => (
              { ...step, status: "pending", note: "", followUpOn: null }
            )) };
          cases.set(row.id, row);
          return route.fulfill({ json: { id: row.id, revision: row.revision } });
        }
        const row = cases.get(command.id)!;
        if (rpc === "portal_staff_duty_command_v1" && command.op === "complete") {
          workComplete.set(command.id, new Date().toISOString());
          return route.fulfill({ json: { id: command.id } });
        }
        if (command.expectedRevision !== row.revision) {
          return route.fulfill({ status: 409, json: { code: "40001", message: "staff_workflow_revision_conflict" } });
        }
        if (command.op === "setExpenditure") {
          row.expenditure = command.expenditure;
          record(row.id, command.op, null, command.expenditure ? "지출 있음" : "지출 없음");
        } else if (command.op === "step") {
          const step = row.steps.find(s => s.key === command.stepKey)!;
          const target = row.id + "/" + step.key;
          if (command.status === "done" && step.status !== "done") {
            checkedWithStep.set(target, new Set(step.subtasks?.filter(dot => !dot.done).map(dot => dot.key)));
            step.subtasks = step.subtasks?.map(dot => ({ ...dot, done: true }));
          } else if (command.status !== "done" && checkedWithStep.has(target)) {
            step.subtasks = step.subtasks?.map(dot => checkedWithStep.get(target)?.has(dot.key) ? { ...dot, done: false } : dot);
            checkedWithStep.delete(target);
          }
          record(row.id, command.op, step.key, command.note, step.status, command.status);
          Object.assign(step, { status: command.status, note: command.note, followUpOn: command.followUpOn });
        } else if (command.op === "approveSkip") {
          const step = row.steps.find(s => s.key === command.stepKey)!;
          record(row.id, command.op, step.key, command.note, step.status, "skipped");
          Object.assign(step, { status: "skipped", note: command.note });
        } else if (command.op === "editTimeline") {
          const changes = {
            ...(command.title !== undefined ? { title: command.title } : {}),
            ...(command.estimatedMinutes !== undefined ? { estimatedMinutes: command.estimatedMinutes } : {}),
            ...(command.subtasks !== undefined ? { subtasks: command.subtasks } : {}),
            ...(command.requirement !== undefined ? { requirement: command.requirement } : {}),
          };
          if (command.action === "add") {
            row.steps.push({ key: command.stepKey, title: command.title, status: "pending", requirement: "optional", note: "", followUpOn: null, ...changes });
          } else if (command.action === "update") {
            Object.assign(row.steps.find(step => step.key === command.stepKey)!, changes);
          } else if (command.action === "move") {
            const index = row.steps.findIndex(step => step.key === command.stepKey);
            expect(index).toBeGreaterThanOrEqual(0);
            expect(command.position).toBeGreaterThanOrEqual(1);
            expect(command.position).toBeLessThanOrEqual(row.steps.length);
            const [moved] = row.steps.splice(index, 1);
            row.steps.splice(command.position - 1, 0, moved);
          } else {
            row.steps = row.steps.filter(step => step.key !== command.stepKey);
          }
        } else {
          expect(command.op).toBe("finish");
          record(row.id, command.op, null, command.outcome);
          row.status = "closed";
          row.outcome = command.outcome;
        }
        row.revision++;
        return route.fulfill({ json: { id: row.id, revision: row.revision } });
      }
      default: return route.fallback();
    }
  });
  await loginAccessActor(page, actor);
  await page.goto("/?view=" + staffDutyView);
  await expect(page.getByRole("region", { name: "업무 캘린더" })).toBeVisible();
  return { commands, files, cases };
}

export async function openCalendarRecord(page: Page, title: string) {
  await page.locator(".shared-duty-calendar-agenda").getByRole("button", { name: "업무 상세 보기 · " + title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: title, exact: true });
  await expect(drawer).toBeVisible();
  return drawer;
}

export async function openCalendarTools(drawer: Locator) {
  const toggle = drawer.getByRole("button", { name: "업무 도구", exact: true });
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  return toggle;
}

export async function openAdditionalTools(drawer: Locator) {
  const more = drawer.getByRole("button", { name: "추가 기능", exact: true });
  await expect(more).toBeVisible();
  if (await more.getAttribute("aria-expanded") === "false") await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  return more;
}

export async function openCalendarTool(drawer: Locator,
  name: "단계 연결" | "체크 항목" | "업무 원본 첨부" | "연결된 참고 자료" | "지출·증빙" | "변경 이력" | "최종업무 연결") {
  const toggle = await openCalendarTools(drawer);
  if (["단계 연결", "최종업무 연결", "변경 이력"].includes(name)) await openAdditionalTools(drawer);
  await drawer.getByRole("button", { name, exact: true }).click();
  return toggle;
}

export async function openCalendarRelations(page: Page, drawer: Locator) {
  await openCalendarTool(drawer, "단계 연결");
  const relations = page.getByRole("dialog", { name: "단계 연결", exact: true });
  await expect(relations).toBeVisible();
  return relations;
}

export async function openArchiveInbox(page: Page) {
  const inbox = page.getByRole("region", { name: "받은 업무 인계", exact: true });
  await expect(inbox).toHaveCount(0);
  await page.getByRole("tab", { name: "공유 업무 보관함", exact: true }).click();
  const archive = page.getByRole("region", { name: "공유 업무 보관함", exact: true });
  await expect(archive.getByRole("region", { name: "받은 업무 인계", exact: true })).toBeVisible();
  const toggle = inbox.getByRole("button", { name: /^받은 업무 인계/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  return inbox;
}

export async function expandCalendarStage(drawer: Locator, key: string) {
  const stage = drawer.locator(`[data-workflow-step="${key}"]`);
  const toggle = stage.locator("button.workflow-stage-toggle");
  await expect(toggle).toBeVisible();
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  return stage;
}

export async function openDotMaterials(dot: Locator) {
  const panel = dot.locator(".workflow-dot-materials");
  const summary = panel.locator(":scope > summary");
  await expect(summary).toBeAttached();
  await expect(summary).not.toContainText("자료 확인 중");
  if (!(await panel.evaluate(node => (node as HTMLDetailsElement).open))) {
    if (await summary.isVisible()) await summary.click();
    else {
      await dot.getByRole("button", {name:/^점 업무 더보기 · /}).click();
      await dot.getByRole("menuitem", {name:/^점 업무 자료 열기 · /}).click();
    }
  }
  await expect(panel).toHaveJSProperty("open",true);
  return panel;
}
