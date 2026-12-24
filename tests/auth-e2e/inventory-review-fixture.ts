import { randomUUID } from "node:crypto";
import { expect, type Page, type Route } from "@playwright/test";
import type { InventoryCatalogCommand, InventoryCommand, InventoryReceipt, InventorySnapshot } from "../../src/smart-inventory-types";
import { inventoryOrderRows, readOrderClosureNote } from "../../src/inventory-orders";
import { categoryForSave, parseInventoryCategory } from "../../src/inventory-stock-model";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { replyRolePageRead } from "../role-page-fixture";
import { mockDocuments } from "./document-fixture";
import { mockInventoryDashboardReads } from "./inventory-dashboard-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

export const reviewItems = [1, 2, 3].map(n => `81000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
export const reviewNames = ["합성 가위 A", "합성 종이 B", "합성 보관 C"];
const clone = <T>(value: T): T => structuredClone(value);
const stamp = "2026-11-18T02:00:00.000Z";
type ReviewSnapshot = InventorySnapshot & Required<Pick<InventorySnapshot, "groups" | "quarterlyAudits" | "itemRegistrations" | "labels" | "inspections" | "itemNumbers" | "reorderIntents" | "purposeGroups" | "itemPurposes">>;
type ReviewCommand = InventoryCatalogCommand | Extract<InventoryCommand,
  { type: "saveReorderIntent" | "saveItem" | "setShortageAlert" } | { type: "correctTransactionLine"; entity: "purchase" }>;
export function reviewStock(state: InventorySnapshot, itemId: string): number {
  return state.operations.purchases.flatMap(row => row.data.lines).filter(row => row.itemId === itemId).reduce((n, row) => n + row.quantity, 0)
    + state.operations.movements.filter(row => row.data.itemId === itemId).reduce((n, row) => n + (row.data.kind === "issue" ? -row.data.quantity : row.data.quantity), 0);
}
function initial(projectId: string): ReviewSnapshot {
  const items = reviewItems.map((id, i) => ({ id, revision: 1, updatedAt: stamp, updatedBy: actors.a,
    data: { name: projectId === projects.first ? reviewNames[i] : `합성 다른 기관 ${i + 1}`, spec: "합성 규격", unit: "개", kind: "consumable" as const,
      location: i < 2 ? "합성 선반 A" : "", minimumQuantity: 1, active: true, notes: "" } }));
  const purchase = { id: "84000000-0000-4000-8000-000000000001", revision: 1, updatedAt: stamp, updatedBy: actors.a,
    data: { date: "2026-11-18", vendor: "합성 공급처", documentType: "manual" as const, evidenceId: null, reference: "", notes: "",
      lines: items.slice(0, 2).map((item, i) => ({ itemId: item.id, quantity: i ? 8 : 5, unitPrice: 100 })) } };
  return { contractVersion: "smart-inventory-1", projectId, actorId: actors.a, revision: 1,
    permissions: { read: true, write: true, recipients: false },
    operations: { contractVersion: "operations-ledger-1", projectId, role: "operator", programs: [], learners: [], enrollments: [], items, purchases: [purchase], movements: [] },
    itemMetadata: items.map((item, i) => ({ itemId: item.id, category: i < 2 ? "교육 > 수업 > 소모품" : "행정 > 공통 > 비품" })), recipients: [],
    transactions: [{ entity: "purchase", record: clone(purchase), voided: false, priceKnown: [true, true] }], events: [], labels: [], inspections: [],
    purposeGroups: [], itemPurposes: [], shortageAlertExclusions: [], shortageAlertTrash: [], itemTrash: [],
    groups: [{ id: "87000000-0000-4000-8000-000000000001", kind: "location", value: "합성 새 선반", revision: 1 }], quarterlyAudits: [],
    itemRegistrations: items.map((item, i) => ({ itemId: item.id, registeredAt: i === 2 ? null : "2026-11-17T16:20:00.000Z" })),
    itemNumbers: items.map((item, i) => ({ itemId: item.id, serial: 41 + i, productCode: `2611${String(41 + i).padStart(4, "0")}` })), reorderIntents: [] };
}

/** Generated HTTP responses exercise the real login, routing and repository parser. No operating service is contacted. */
export async function mockInventoryReview(page: Page, writable = true, shared?: { actorId: string; data: Map<string, ReviewSnapshot> }) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost"].includes(url.hostname) || url.origin === educationOrigin || !["http:", "https:"].includes(url.protocol)) return route.fallback();
    throw new Error(`Unexpected inventory review destination: ${url.origin}${url.pathname}`);
  });
  const documents = await mockDocuments(page);
  const data = shared?.data ?? new Map([projects.first, projects.second].map(id => [id, initial(id)]));
  const expectedActor = shared?.actorId ?? actors.a;
  const reads: string[] = [], attempts: ReviewCommand[] = [];
  const receipts = new Map<string, { payload: string; receipt: InventoryReceipt }>();
  let denied = false;
  const ok = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const error = (route: Route, code = "42501", status = 403) => ok(route, { code, message: "Synthetic inventory review response" }, status);
  const actor = (route: Route) => {
    const token = route.request().headers().authorization?.replace(/^Bearer /i, "");
    expect(token).toBeTruthy();
    return JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub as string;
  };
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_account_entry`, route => ok(route, {
    contractVersion: "account-access-1", actorId: actor(route), institutions: [], projects: [], requests: [],
  }));
  const canReadProject = (actorId: string, projectId: string) => actorId === expectedActor && data.has(projectId) &&
    (expectedActor === actors.a || projectId === projects.first);
  await mockInventoryDashboardReads(page, { actorId: expectedActor, canReadProject, operations: false });
  if (expectedActor !== actors.a) {
    // Additional inventory accounts belong to the first project only in this fixture.
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_role_page_read_v5`, route => {
      const body = route.request().postDataJSON(), actorId = actor(route);
      if (body.p_expected_actor_id !== actorId || !canReadProject(actorId, body.p_project_id)) return error(route);
      return replyRolePageRead(route, { actorId, projectId: body.p_project_id, role: "staff", canManage: false, allowedPages: ["dashboard-staff", "operations-inventory"] });
    });
    await page.route(`${educationOrigin}/rest/v1/portal_memberships*`, route => ok(route, [{ project_id: projects.first, role: "coordinator" }]));
    await page.route(`${educationOrigin}/rest/v1/portal_projects*`, route => ok(route, [{ id: projects.first, name: "교육 DEV 첫 프로젝트" }]));
  }
  await page.route(`${educationOrigin}/rest/v1/rpc/portal_inventory_*`, async route => {
    const body = route.request().postDataJSON(), actorId = actor(route), projectId = body.p_project_id as string;
    expect(body.p_expected_actor_id).toBe(actorId);
    if (denied || !canReadProject(actorId, projectId)) return error(route);
    const state = data.get(projectId)!, path = new URL(route.request().url()).pathname;
    if (path.endsWith("portal_inventory_read_v1") || path.endsWith("portal_inventory_field_read_v1")) {
      expect(body.p_include_catalog).toBe(true); reads.push(projectId);
      expect(body.p_include_item_trash).toBe(true);
      expect(body.p_include_shortage_alerts).toBe(true);
      expect(body.p_include_alert_trash).toBe(true);
      return ok(route, { ...clone(state), actorId, canTrashItems: writable && actorId === actors.a, permissions: { ...state.permissions, write: writable } });
    }
    const command = body.p_command as ReviewCommand;
    const purposeCommands = ["createPurposeGroup", "assignItemPurpose", "formalizeQuickItem"];
    if (purposeCommands.includes(command.type)) expect(path).toBe("/rest/v1/rpc/portal_inventory_purpose_command_v1");
    else if (command.type === "trashItems" || command.type === "restoreItems") expect(path).toBe("/rest/v1/rpc/portal_inventory_trash_command_v1");
    else if (command.type === "setShortageAlert") expect(path).toBe("/rest/v1/rpc/portal_inventory_shortage_alert_command_v1");
    else if (command.type === "saveItem" || command.type === "correctTransactionLine") expect(path).toBe("/rest/v1/rpc/portal_inventory_command_v1");
    else expect(path).toMatch(/\/portal_inventory_(field_)?command_v1$/);
    expect(["saveItem", "correctTransactionLine", "createGroup", "renameGroup", "moveCategoryGroup", "moveItems", "quarterAudit", "saveReorderIntent", "setShortageAlert", "trashItems", "restoreItems", ...purposeCommands]).toContain(command.type);
    attempts.push(clone(command));
    if (!writable) return error(route);
    const key = `${actorId}:${projectId}:${body.p_request_id}`, payload = JSON.stringify(command), old = receipts.get(key);
    if (old) { expect(payload).toBe(old.payload); return ok(route, old.receipt); }
    if ("expectedInventoryRevision" in command && command.expectedInventoryRevision !== state.revision) return error(route, "40001", 409);
    const receipt: InventoryReceipt = { contractVersion: "smart-inventory-1", actorId, projectId, requestId: body.p_request_id,
      id: command.id, revision: 1, qrToken: null, entity: command.type === "saveReorderIntent" ? "reorderIntent" : command.type === "quarterAudit" ? "quarterlyAudit" : command.type === "moveItems" ? "bulkMove" : "group" };
    if (command.type === "saveItem") {
      const item = state.operations.items.find(row => row.id === command.id);
      if (!item || item.revision !== command.expectedRevision) return error(route, "40001", 409);
      item.data = clone(command.data);
      item.revision++;
      // saveItem updates the record and inventory_category separately, each firing inventory_revision_changed.
      state.revision++;
      state.itemMetadata.find(row => row.itemId === item.id)!.category = command.category;
      receipt.entity = "item";
      receipt.revision = item.revision;
    } else if (command.type === "correctTransactionLine") {
      const tx = state.transactions.find(row => row.entity === "purchase" && row.record.id === command.id);
      if (!state.lineCorrections || tx?.entity !== "purchase" || tx.voided || tx.record.revision !== command.expectedRevision)
        return error(route, "40001", 409);
      const line = tx.record.data.lines[command.lineIndex];
      expect(command.entity).toBe("purchase");
      expect(command.reason.trim()).not.toBe("");
      expect(line).toMatchObject({ itemId: command.itemId, quantity: command.quantity });
      line.unitPrice = command.unitPrice ?? 0;
      tx.priceKnown[command.lineIndex] = command.unitPrice !== null;
      tx.record.revision++;
      state.operations.purchases = state.operations.purchases.map(row => row.id === command.id ? clone(tx.record) : row);
      receipt.entity = "purchase";
      receipt.revision = tx.record.revision;
    } else if (command.type === "trashItems" || command.type === "restoreItems") {
      if (actorId !== actors.a || !state.itemTrash) return error(route);
      expect(command.itemIds[0]).toBe(command.id);
      for (const id of command.itemIds) {
        const item = state.operations.items.find(row => row.id === id)!;
        if (command.type === "trashItems") {
          state.itemTrash.push({ itemId: id, expiresAt: new Date(Date.now() + 72 * 3600000).toISOString() });
          item.data.active = false;
        } else {
          state.itemTrash = state.itemTrash.filter(row => row.itemId !== id);
          item.data.active = true;
        }
        item.revision++;
      }
      receipt.entity = "itemTrash";
      state.revision += command.itemIds.length - 1;
    } else if (command.type === "setShortageAlert") {
      if (!state.shortageAlertExclusions || !state.operations.items.some(item => item.id === command.id)) return error(route);
      const excluded = new Set(state.shortageAlertExclusions);
      if (state.revision !== command.expectedInventoryRevision || !state.shortageAlertTrash) return error(route, "40001", 409);
      if (command.excluded) state.shortageAlertTrash.push({ itemId: command.id, expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString() });
      else state.shortageAlertTrash = state.shortageAlertTrash.filter(entry => entry.itemId !== command.id);
      if (command.excluded) excluded.add(command.id); else excluded.delete(command.id);
      state.shortageAlertExclusions = [...excluded];
      receipt.entity = "shortageAlert";
      receipt.revision = state.revision + 1;
    } else if (command.type === "saveReorderIntent") {
      const old = state.reorderIntents.find(intent => intent.itemId === command.id);
      if (command.expectedRevision !== (old?.revision ?? 0)) return error(route, "40001", 409);
      const closure = readOrderClosureNote(command.note);
      if (closure) {
        const current = inventoryOrderRows(state).find(row => row.current && row.order.id === closure.id);
        if (!state.closedOrders || !current || !current.remaining || current.received !== closure.receivedQuantity || !old)
          return error(route, "40001", 409);
        state.closedOrders.push({ orderId: closure.id, itemId: command.id, orderNote: old.note.replace("HEDU-PO!1 ", "HEDU-PO/1 "),
          reason: closure.reason, actorId, closedAt: stamp, receivedQuantity: closure.receivedQuantity });
      }
      const intent = { itemId: command.id, status: command.status, note: command.note, actorId, at: stamp, revision: command.expectedRevision + 1 };
      state.reorderIntents = [...state.reorderIntents.filter(row => row.itemId !== command.id), intent]; receipt.revision = intent.revision;
    } else if (command.type === "createPurposeGroup") {
      expect(state.purposeGroups.some(group => group.name === command.name)).toBe(false);
      state.purposeGroups.push({ id: command.id, name: command.name });
      receipt.revision = state.revision + 1;
    } else if (command.type === "assignItemPurpose") {
      expect(command.purposeId === null || state.purposeGroups.some(group => group.id === command.purposeId)).toBe(true);
      for (const itemId of command.itemIds) {
        expect(state.operations.items.some(item => item.id === itemId)).toBe(true);
        const previous = state.itemPurposes.find(row => row.itemId === itemId);
        if (previous && command.purposeId === null && !previous.quickPurchaseId) {
          state.itemPurposes = state.itemPurposes.filter(row => row !== previous);
        } else if (previous) previous.purposeId = command.purposeId;
        else if (command.purposeId !== null) state.itemPurposes.push({ itemId, purposeId: command.purposeId, quickPurchaseId: null, formalizedAt: null });
      }
      receipt.entity = "bulkMove";
      receipt.revision = state.revision + 1;
    } else if (command.type === "formalizeQuickItem") {
      const row = state.itemPurposes.find(row => row.itemId === command.id);
      if (!row?.quickPurchaseId || row.formalizedAt) return error(route, "40001", 409);
      row.formalizedAt = stamp;
      receipt.entity = "item";
      receipt.revision = state.revision + 1;
    } else if (command.type === "createGroup") {
      expect(state.groups.some(row => row.kind === command.kind && row.value === command.value)).toBe(false);
      state.groups.push({ id: command.id, kind: command.kind, value: command.value, revision: 1 });
    } else if (command.type === "renameGroup" || command.type === "moveCategoryGroup") {
      const kind = command.type === "moveCategoryGroup" ? "category" : command.kind;
      const replace = (value: string) => {
        if (kind === "location") return value === command.value ? command.newValue : value;
        const before = parseInventoryCategory(command.value), after = parseInventoryCategory(command.newValue), parts = parseInventoryCategory(value);
        const levels = ["gwan", "hang", "mok"] as const, end = levels.indexOf(command.level!);
        const prefix = levels.slice(0, end + 1);
        if (!prefix.every(level => parts[level] === before[level])) return value;
        for (const level of prefix) parts[level] = after[level];
        return categoryForSave(parts);
      };
      for (const group of state.groups) if (group.kind === kind) { const value = replace(group.value); if (value !== group.value) { group.value = value; group.revision++; } }
      for (const item of state.operations.items) {
        const metadata = state.itemMetadata.find(row => row.itemId === item.id)!;
        const before = kind === "location" ? item.data.location : metadata.category, after = replace(before);
        if (before !== after) { if (kind === "location") item.data.location = after; else metadata.category = after; item.revision++; }
      }
    } else if (command.type === "moveItems") {
      for (const selected of command.items) expect(state.operations.items.find(item => item.id === selected.itemId)?.revision).toBe(selected.expectedItemRevision);
      for (const selected of command.items) { const item = state.operations.items.find(row => row.id === selected.itemId)!; item.revision++;
        if (command.kind === "location") item.data.location = command.value; else state.itemMetadata.find(row => row.itemId === item.id)!.category = command.value; }
    } else {
      const item = state.operations.items.find(row => row.id === command.itemId)!;
      expect(item.revision).toBe(command.expectedItemRevision); expect(reviewStock(state, item.id)).toBe(command.bookQuantity);
      expect(command.countedQuantity).toBeGreaterThanOrEqual(0);
      const difference = command.countedQuantity - command.bookQuantity;
      if (difference || item.data.location !== command.location) expect(command.reason.trim()).not.toBe("");
      state.quarterlyAudits.push({ id: command.id, itemId: item.id, year: command.year, quarter: command.quarter, bookQuantity: command.bookQuantity,
        ...(command.method && { method: command.method, auditScope: command.auditScope, presenceOnly: command.presenceOnly }),
        countedQuantity: command.countedQuantity, previousLocation: item.data.location, location: command.location, reason: command.reason, actorId,
        at: new Date(Date.parse(stamp) + state.revision * 1000).toISOString() });
      item.data.location = command.location; item.revision++;
      if (difference) { const movement = { id: randomUUID(), revision: 1, updatedAt: stamp, updatedBy: actorId,
        data: { date: "2026-11-18", itemId: item.id, learnerId: null, kind: "adjust" as const, quantity: difference, reason: command.reason } };
        state.operations.movements.push(movement); state.transactions.push({ entity: "movement", record: clone(movement), voided: false }); }
    }
    state.revision++; receipts.set(key, { payload, receipt: clone(receipt) }); return ok(route, receipt);
  });
  await page.routeWebSocket(`${educationOrigin.replace("https:", "wss:")}/realtime/v1/websocket*`, socket => socket.onMessage(message => {
    const [joinRef, ref, topic, event, payload] = JSON.parse(String(message));
    if (["phx_join", "phx_leave", "heartbeat"].includes(event)) socket.send(JSON.stringify([joinRef, ref, topic, "phx_reply", {
      status: "ok", response: event === "phx_join" ? { postgres_changes: [{ id: 1, ...payload.config.postgres_changes[0] }] } : {},
    }]));
  }));
  return { data, reads, attempts, deny: () => { denied = true; }, unexpected: () => [...documents.unexpected, ...documents.portal.unexpected], educationReads: documents.portal.operationsReads };
}

export async function openInventoryWorkbench(page: Page, account: keyof typeof actors = "a") {
  await page.goto("/?view=account"); await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill(`${account}@example.invalid`);
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-review-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  // A single membership goes directly to the dashboard without a project picker.
  await expect(page.locator("#project-select:visible, #admin-menu-toggle:visible, #admin-menu-search:visible").first()).toBeVisible();
  if (await page.locator("#project-select").isVisible()) await chooseProject(page, projects.first);
  await goTo(page, "구매·물품");
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
}

export async function openInventoryReview(page: Page, account: "a" | "b" = "a") {
  await openInventoryWorkbench(page, account);
  await page.getByRole("tab", { name: "물품 대장", exact: true }).click();
  await expect(page.locator(".si-stock-browser")).toBeVisible();
}
