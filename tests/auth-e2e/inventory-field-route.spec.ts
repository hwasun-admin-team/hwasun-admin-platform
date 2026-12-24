import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import JsBarcode from "jsbarcode";
import { installInventoryVoiceProbe, speechEvent, speechStats } from "../inventory-voice-fixture";
import type { OpsItem, OpsRecord } from "../../src/operations-types";
import type {
  InventoryCommand,
  InventoryReceipt,
  InventorySnapshot,
} from "../../src/smart-inventory-types";
import type {
  InventoryFieldCommand,
  InventoryFieldReceipt,
  InventoryFieldSnapshot,
  InventoryItemLabel,
} from "../../src/inventory-field-types";
import { downloadedBytes } from "../document-support/files";
import { readInventorySheetCodes } from "./inventory-sheet-codes";
import { openEvidenceFileManager } from "../document-support/open-inventory-evidence";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { blockInventoryFixtureRealtime } from "../inventory-fixture-projection";
import { mockDocuments } from "./document-fixture";
import { mockInventoryDashboardReads } from "./inventory-dashboard-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

const itemId = "a1000000-0000-4000-8000-000000000011";
const secondItemId = "a1000000-0000-4000-8000-000000000012";
const purchaseId = "a2000000-0000-4000-8000-000000000011";
const labelId = "a3000000-0000-4000-8000-000000000011";
const at = "2026-11-13T03:04:00.000Z";
const barcode = "0881234500010";
const unknownCode = "0001234500099";
const otherUnknownCode = "0012345000012";
const clone = <T>(value: T): T => structuredClone(value);
const canonical = (project = projects.first, item = itemId) =>
  `hwasun:inventory:v1:item:${project}:${item}`;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type FieldReceipt = InventoryReceipt | InventoryFieldReceipt;
type Attempt = {
  actorId: string;
  projectId: string;
  requestId: string;
  command: InventoryCommand | InventoryFieldCommand;
};
type Binding = { itemId: string; labelId: string; active: boolean };

function initial(projectId: string): InventoryFieldSnapshot {
  const records: OpsRecord<"item">[] = [itemId, secondItemId].map(
    (id, index) => ({
      id,
      revision: 1,
      updatedAt: at,
      updatedBy: actors.a,
      data: {
        name: `${projectId === projects.first ? "SYNTHETIC_FIRST" : "SYNTHETIC_SECOND"}_${index ? "OTHER" : "STOCK"}`,
        spec: "A4",
        unit: "개",
        kind: "consumable",
        location: "합성 선반 1칸",
        minimumQuantity: 1,
        active: true,
        notes: "",
      },
    }),
  );
  const purchase: OpsRecord<"purchase"> = {
    id: purchaseId,
    revision: 1,
    updatedAt: at,
    updatedBy: actors.a,
    data: {
      date: "2026-11-12",
      vendor: "SYNTHETIC_VENDOR",
      documentType: "manual",
      evidenceId: null,
      reference: "",
      notes: "",
      lines: [
        { itemId, quantity: 5, unitPrice: 100 },
        { itemId: secondItemId, quantity: 3, unitPrice: 100 },
      ],
    },
  };
  return {
    contractVersion: "smart-inventory-1",
    projectId,
    actorId: actors.a,
    revision: 1,
    permissions: { read: true, write: true, recipients: true },
    operations: {
      contractVersion: "operations-ledger-1",
      projectId,
      role: "operator",
      programs: [],
      learners: [],
      enrollments: [],
      items: records,
      purchases: [purchase],
      movements: [],
    },
    itemMetadata: records.map((item) => ({
      itemId: item.id,
      category: "사무용품",
    })),
    recipients: [],
    transactions: [
      {
        entity: "purchase",
        record: clone(purchase),
        voided: false,
        priceKnown: [true, true],
      },
    ],
    events: [],
    stockExpiries: [],
    labels: [
      {
        id: labelId,
        itemId,
        kind: "barcode",
        value: barcode,
        active: true,
        revision: 1,
        updatedAt: at,
      },
    ],
    inspections: [],
  };
}

function stock(state: InventorySnapshot, id = itemId) {
  return (
    state.operations.purchases.reduce(
      (n, purchase) =>
        n +
        purchase.data.lines
          .filter((line) => line.itemId === id)
          .reduce((q, line) => q + line.quantity, 0),
      0,
    ) +
    state.operations.movements
      .filter((row) => row.data.itemId === id)
      .reduce(
        (n, row) =>
          n +
          (row.data.kind === "issue" ? -row.data.quantity : row.data.quantity),
        0,
      )
  );
}

/** Strict actor/project-bound synthetic service for the production main route. */
async function fieldService(page: Page) {
  await page.addInitScript(() => {
    const probe = { active: 0, stopped: 0, barcodeBits: "" };
    Object.defineProperty(window, "inventoryFieldCameraProbe", {
      value: probe,
    });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const context = canvas.getContext("2d")!;
        const draw = () => {
          context.fillStyle = "white";
          context.fillRect(0, 0, canvas.width, canvas.height);
          const { barcodeBits } = probe;
          const left = Math.floor((canvas.width - barcodeBits.length * 3) / 2);
          context.fillStyle = "black";
          for (let index = 0; index < barcodeBits.length; index++) {
            if (barcodeBits[index] === "1") context.fillRect(left + index * 3, 155, 3, 170);
          }
        };
        draw();
        const timer = window.setInterval(draw, 80);
        const stream = canvas.captureStream(12);
        for (const track of stream.getTracks()) {
          const stop = track.stop.bind(track);
          let stopped = false;
          probe.active++;
          track.stop = () => {
            if (!stopped) {
              stopped = true;
              probe.active--;
              probe.stopped++;
              window.clearInterval(timer);
            }
            stop();
          };
        }
        return stream;
      },
    });
  });
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      ["127.0.0.1", "localhost"].includes(url.hostname) ||
      url.origin === educationOrigin ||
      !["http:", "https:"].includes(url.protocol)
    )
      return route.fallback();
    throw new Error(
      `Unexpected field-test request ${url.origin}${url.pathname}`,
    );
  });
  const documents = await mockDocuments(page);
  await mockInventoryDashboardReads(page);
  await blockInventoryFixtureRealtime(page);
  const data = new Map<string, InventoryFieldSnapshot>(
    [projects.first, projects.second].map((project) => [
      project,
      initial(project),
    ]),
  );
  const bindings = new Map<string, Map<string, Binding>>(
    [...data.keys()].map((project) => [
      project,
      new Map([[barcode, { itemId, labelId, active: true }]]),
    ]),
  );
  const attempts: Attempt[] = [],
    reads: { actorId: string; projectId: string }[] = [],
    lookups: string[] = [];
  const receipts = new Map<
    string,
    { payload: string; receipt: FieldReceipt }
  >();
  const heldLookups = new Map<string, Promise<void>>();
  let denied = false,
    loseResponse = false;
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  const error = (route: Route, code = "42501", status = 403) =>
    ok(route, { code, message: "Synthetic field service result" }, status);
  function actor(route: Route) {
    const token = route
      .request()
      .headers()
      .authorization?.replace(/^Bearer /i, "");
    expect(route.request().method()).toBe("POST");
    expect(token).toBeTruthy();
    const actorId = JSON.parse(
      Buffer.from(token!.split(".")[1], "base64url").toString(),
    ).sub as string;
    expect(Object.values(actors)).toContain(actorId);
    return actorId;
  }
  await page.route(
    `${educationOrigin}/rest/v1/rpc/portal_account_entry`,
    (route) => {
      const actorId = actor(route);
      expect(route.request().postDataJSON()).toEqual({
        p_expected_actor_id: actorId,
        p_include_signups: true,
        p_include_receiving: true,
      });
      return ok(route, {
        contractVersion: "account-access-1",
        actorId,
        institutions: [],
        projects: [],
        requests: [],
      });
    },
  );
  await page.route(
    `${educationOrigin}/rest/v1/rpc/portal_inventory_*`,
    async (route) => {
      const actorId = actor(route),
        path = new URL(route.request().url()).pathname,
        body = route.request().postDataJSON();
      const projectId = String(body.p_project_id),
        state = data.get(projectId);
      expect(body.p_expected_actor_id).toBe(actorId);
      if (denied || actorId !== actors.a || !state) return error(route);
      const common = {
        contractVersion: "smart-inventory-1" as const,
        projectId,
        actorId,
      };
      const resolved = (id: string) => {
        const item = state.operations.items.find(
          (row) => row.id === id && row.data.active,
        );
        return item
          ? {
              ...common,
              kind: "item" as const,
              item: clone(item),
              category:
                state.itemMetadata.find((row) => row.itemId === id)?.category ??
                "",
              stock: stock(state, id),
            }
          : null;
      };
      if (
        path.endsWith("portal_inventory_field_read_v1") ||
        path.endsWith("portal_inventory_read_v1")
      ) {
        expect(body).toEqual({
          ...(path.endsWith("portal_inventory_field_read_v1") ? { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true, p_include_receiving: true, p_include_receiving_revocations: true, p_include_dispatch_batch: true, p_include_shortage_alerts: true, p_include_item_trash: true, p_include_alert_trash: true } : {}),
          p_project_id: projectId,
          p_expected_actor_id: actorId,
        });
        reads.push({ projectId, actorId });
        if (path.endsWith("portal_inventory_read_v1")) {
          const {
            labels: _labels,
            inspections: _inspections,
            ...legacy
          } = clone(state);
          return ok(route, legacy);
        }
        return ok(route, clone(state));
      }
      if (path.endsWith("portal_inventory_code_resolve_v1")) {
        expect(body).toEqual({
          p_project_id: projectId,
          p_expected_actor_id: actorId,
          p_code: expect.any(String),
        });
        const code = String(body.p_code);
        expect(code).toBe(code.trim());
        lookups.push(code);
        const held = heldLookups.get(code);
        if (held) await held;
        const target = bindings.get(projectId)!.get(code);
        if (target)
          return target.active
            ? ok(route, { ...resolved(target.itemId), code })
            : error(route, "22023", 400);
        if (code.startsWith("hwasun:")) {
          const match = /^hwasun:inventory:v1:item:([^:]+):([^:]+)$/.exec(code);
          if (match && match[1] === projectId && resolved(match[2]))
            return ok(route, { ...resolved(match[2]), code });
          return error(route, "22023", 400);
        }
        return ok(route, { ...common, kind: "unregistered", code });
      }
      if (path.endsWith("portal_inventory_resolve_v1")) {
        expect(body).toEqual({
          p_project_id: projectId,
          p_expected_actor_id: actorId,
          p_kind: "item",
          p_value: expect.stringMatching(uuid),
        });
        return resolved(body.p_value)
          ? ok(route, resolved(body.p_value))
          : error(route, "22023", 400);
      }
      expect(body).toEqual({
        p_project_id: projectId,
        p_expected_actor_id: actorId,
        p_request_id: expect.stringMatching(uuid),
        p_command: expect.any(Object),
      });
      const command = clone(body.p_command) as InventoryFieldCommand,
        requestId = String(body.p_request_id);
      const datedQuickReceipt = command.type === "quickReceive" && command.lines.some(line => line.expiresOn);
      expect(path).toBe(datedQuickReceipt ? "/rest/v1/rpc/portal_inventory_expiry_command_v1" : "/rest/v1/rpc/portal_inventory_field_command_v1");
      attempts.push({ projectId, actorId, requestId, command });
      if (!state.permissions.write) return error(route);
      const key = `${actorId}:${projectId}:${requestId}`,
        payload = JSON.stringify(command),
        previous = receipts.get(key);
      if (previous) {
        expect(previous.payload).toBe(payload);
        return ok(route, previous.receipt);
      }
      let entity: InventoryFieldReceipt["entity"],
        id: string,
        revision = 1;
      if (command.type === "inspect") {
        const item = state.operations.items.find(
          (row) => row.id === command.itemId && row.data.active,
        );
        if (!item || item.revision !== command.expectedItemRevision)
          return error(route, "40001", 409);
        entity = "inspection";
        id = command.id;
        const row = state.inspections.find((row) => row.itemId === item.id);
        if (row) row.lastCheckedAt = at;
        else state.inspections.push({ itemId: item.id, lastCheckedAt: at });
      } else if (command.type === "saveLabel") {
        entity = "label";
        id = command.id;
        const item = state.operations.items.find(
            (row) => row.id === command.itemId && row.data.active,
          ),
          old = state.labels.find((row) => row.id === id);
        if (
          !item ||
          item.revision !== command.expectedItemRevision ||
          (old?.revision ?? 0) !== command.expectedRevision ||
          (old && old.itemId !== item.id)
        )
          return error(route, "40001", 409);
        const value =
          command.value ??
          (command.kind === "barcode"
            ? "HWI1-" + id.replaceAll("-", "")
            : `hwasun:inventory:v1:label:${projectId}:${id}`);
        const taken = bindings.get(projectId)!.get(value);
        if (
          (taken && taken.labelId !== id) ||
          (taken && !taken.active) ||
          (value.startsWith("hwasun:") && command.value !== null)
        )
          return error(route, "23514", 400);
        if (old && old.value !== value)
          bindings.get(projectId)!.get(old.value)!.active = false;
        revision = (old?.revision ?? 0) + 1;
        const label: InventoryItemLabel = {
          id,
          itemId: item.id,
          kind: command.kind,
          value,
          active: true,
          revision,
          updatedAt: at,
        };
        if (old) Object.assign(old, label);
        else state.labels.push(label);
        bindings
          .get(projectId)!
          .set(value, { itemId: item.id, labelId: id, active: true });
      } else if (command.type === "revokeLabel") {
        entity = "label";
        id = command.id;
        const label = state.labels.find((row) => row.id === id);
        if (
          !label ||
          label.revision !== command.expectedRevision ||
          !label.active
        )
          return error(route, "40001", 409);
        label.active = false;
        revision = ++label.revision;
        bindings.get(projectId)!.get(label.value)!.active = false;
      } else if (command.type === "quickReceive") {
        entity = "purchase";
        id = command.id;
        expect(state.operations.purchases.some((row) => row.id === id)).toBe(
          false,
        );
        expect(new Set(command.lines.map((line) => line.code)).size).toBe(
          command.lines.length,
        );
        for (const line of command.lines) {
          const old = state.operations.items.find(
              (item) => item.id === line.itemId,
            ),
            binding = bindings.get(projectId)!.get(line.code);
          if (
            (old?.revision ?? 0) !== line.expectedItemRevision ||
            (binding && (!binding.active || binding.itemId !== line.itemId))
          )
            return error(route, "40001", 409);
        }
        for (const line of command.lines) {
          const existing = state.operations.items.find((item) => item.id === line.itemId);
          if (existing && line.correctedName !== undefined) {
            expect(line.item).toBeNull();
            existing.data.name = line.correctedName;
            existing.revision++;
          }
          if (!existing) {
            expect(line.item).not.toBeNull();
            state.operations.items.push({
              id: line.itemId,
              revision: 1,
              data: clone(line.item as OpsItem),
              updatedAt: at,
              updatedBy: actorId,
            });
            state.itemMetadata.push({
              itemId: line.itemId,
              category: line.category,
            });
          }
          if (!bindings.get(projectId)!.has(line.code)) {
            const label: InventoryItemLabel = {
              id: randomUUID(),
              itemId: line.itemId,
              kind: line.kind,
              value: line.code,
              active: true,
              revision: 1,
              updatedAt: at,
            };
            state.labels.push(label);
            bindings.get(projectId)!.set(line.code, {
              itemId: line.itemId,
              labelId: label.id,
              active: true,
            });
          }
        }
        const record: OpsRecord<"purchase"> = {
          id,
          revision,
          updatedAt: at,
          updatedBy: actorId,
          data: {
            date: command.date,
            vendor: "",
            documentType: "manual",
            evidenceId: null,
            reference: "",
            notes: command.notes,
            lines: command.lines.map((line) => ({
              itemId: line.itemId,
              quantity: line.quantity,
              unitPrice: line.unitPrice ?? 0,
            })),
          },
        };
        state.operations.purchases.push(record);
        command.lines.forEach((line, lineIndex) => {
          if (line.expiresOn) state.stockExpiries!.push({ itemId: line.itemId, purchaseId: id, lineIndex, expiresOn: line.expiresOn });
        });
        state.transactions.push({
          entity: "purchase",
          record: clone(record),
          voided: false,
          priceKnown: command.lines.map((line) => line.unitPrice !== null),
        });
        state.events.push({
          requestId,
          entity,
          id,
          revision,
          action: command.type,
          actorId,
          at,
          reason: command.notes,
        });
      } else throw new Error("Unknown field command");
      state.revision++;
      const receipt: InventoryFieldReceipt = {
        ...common,
        requestId,
        entity,
        id,
        revision,
        qrToken: null,
      };
      receipts.set(key, { payload, receipt: clone(receipt) });
      if (loseResponse) {
        loseResponse = false;
        return route.abort("failed");
      }
      return ok(route, receipt);
    },
  );
  return {
    data,
    attempts,
    reads,
    lookups,
    documents,
    deny: (value = true) => {
      denied = value;
    },
    holdLookup(code: string) {
      let release!: () => void;
      heldLookups.set(code, new Promise<void>(resolve => { release = resolve; }));
      return () => {
        heldLookups.delete(code);
        release();
      };
    },
    loseNextResponse: () => {
      loseResponse = true;
    },
    noUnexpected: () => {
      expect(documents.unexpected).toEqual([]);
      expect(documents.portal.unexpected).toEqual([]);
      expect(documents.portal.operationsReads).toEqual([]);
    },
  };
}

async function openInventory(page: Page) {
  await page.goto("/?view=account");
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-field-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await chooseProject(page, projects.first);
  await expect(page.locator("#ae-refresh")).toBeEnabled();
  await goTo(page, "구매·물품");
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await page.locator("#si-tab-items").click();
  await expect(page.locator("#oi-search")).toBeVisible();
}
async function fieldScan(page: Page, code: string) {
  await page.locator("#si-field-code-input").fill(code);
  await page.locator("#si-field-code-confirm").click();
}
async function quickScan(page: Page, code: string) {
  let input = page.locator("#si-quick-code");
  if (!(await input.isVisible())) {
    await page.locator("#si-quick-add").click();
    await expect(page.locator("[data-quick-name]").last()).toBeFocused();
    input = page.locator("[data-quick-manual-code]").last();
  }
  await input.fill(code);
  await input.press("Enter");
}
async function expandQuickDetails(row: Locator) {
  const toggle = row.locator(".si-quick-details-toggle");
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
}
async function showCameraBarcode(page: Page, code: string) {
  const barcode: { encodings?: { data: string }[] } = {};
  JsBarcode(barcode as unknown as SVGElement, code, { format: "CODE128", displayValue: false });
  const bits = barcode.encodings!.map(row => row.data).join("");
  await page.evaluate(bits => {
    (window as unknown as { inventoryFieldCameraProbe: { barcodeBits: string } }).inventoryFieldCameraProbe.barcodeBits = bits;
  }, bits);
}
async function openQuick(page: Page) {
  await page.locator("#si-tab-receive").click();
  await page.locator("#si-quick-open").click();
}
test("간편 등록은 첫 화면에서 열리며 저장 응답을 기다릴 때 한 번만 입고한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const api = await fieldService(page);
  await openInventory(page);
  await page.locator("#si-tab-receive").click();
  const quick = page.getByRole("button", { name: "간편 물품 등록", exact: true });
  await expect(quick).toBeInViewport({ ratio: 1 });
  await quick.click();
  const save = page.locator("#si-quick-save");
  await expect(save).toHaveAccessibleName("입고 확정 · 라벨 PDF 받기");
  await expect(save).toBeDisabled();
  await page.locator("#si-quick-add").click();
  await page.locator("[data-quick-name]").fill("합성 입고 대기 물품");
  await page.locator("#si-quick-product-option").check();
  await expect(save).toHaveAccessibleName("입고 확정 · 인쇄 창 열기");
  await page.locator("#si-quick-product-option").uncheck();

  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let hits = 0;
  await page.route("**/rest/v1/rpc/portal_inventory_field_command_v1", async route => {
    hits++;
    await held;
    await route.fallback();
  });
  const download = page.waitForEvent("download");
  try {
    await save.dblclick();
    await expect(save).toBeDisabled();
    await expect(save).toHaveAttribute("aria-busy", "true");
    await expect(save).toHaveAccessibleName("입고 저장 중…");
    await expect.poll(() => hits).toBe(1);
    expect(api.attempts).toHaveLength(0);
  } finally { release(); }
  await download;
  expect(hits).toBe(1);
  expect(api.attempts.map(attempt => attempt.command.type)).toEqual(["quickReceive"]);
  const ledgerLink = page.locator("#si-saved-ledger");
  await expect(ledgerLink).toBeEnabled();
  await ledgerLink.click();
  const received = page.locator("#si-panel-stock .si-stock-item > summary").filter({ hasText: "합성 입고 대기 물품" });
  await expect(received).toBeFocused();
  await expect(received).toBeInViewport({ ratio: 1 });
  expect(api.attempts).toHaveLength(1);
  api.noUnexpected();
});

test.describe("field controls", () => {
  test.use({ hasTouch: true });
  test("작은 휴대폰에서 주요 탭과 간편 등록을 바로 열고 품명과 수량 단위를 함께 본다", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const api = await fieldService(page);
    await openInventory(page);
    await page.locator("#si-tab-receive").tap();
    for (const entry of ["tab-home", "tab-scan", "tab-stock", "tab-receive", "tab-items", "quick-open"]) {
      const button = page.locator("#si-" + entry);
      await expect(button).toBeInViewport({ ratio: 1 });
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await expect(page.locator(".si-registration-entry")).toContainText("입고를 확정");
    await page.locator("#si-quick-open").tap();
    await page.locator("#si-quick-add").tap();
    const name = page.locator("[data-quick-name]");
    await name.fill("합성 봉투");
    await page.setViewportSize({ width: 320, height: 372 });
    await name.evaluate(input => input.scrollIntoView({ block: "center" }));
    const shortcut = page.getByRole("button", { name: "1행 입고 수량 1 개 수정" });
    await expect(shortcut).toBeInViewport({ ratio: 1 });
    await shortcut.tap();
    const quantity = page.locator(".si-quick-quantity-field input");
    await expect(quantity).toBeFocused();
    await quantity.evaluate(input => input.scrollIntoView({ block: "center" }));
    await expect(page.getByText("합성 봉투", { exact: true })).toBeInViewport({ ratio: 1 });
    const unit = page.getByLabel("단위", { exact: true });
    await expect(unit).toBeInViewport({ ratio: 1 });
    await quantity.fill("2");
    await unit.fill("BOX");
    await page.setViewportSize({ width: 320, height: 640 });
    await page.locator(".si-quick-details-toggle").tap();
    await expect(quantity).toBeHidden();
    const collapsed = page.getByRole("button", { name: "1행 입고 수량 2 BOX 수정" });
    await expect(collapsed).toHaveText("수량2 BOX");
    await expect.poll(() => page.locator("#si-quick-save").evaluate(button => {
      const rect = button.getBoundingClientRect();
      return [rect.top + 2, rect.bottom - 2].every(y => button.contains(document.elementFromPoint(rect.left + rect.width / 2, y)));
    })).toBe(true);
    await expect(collapsed).toBeInViewport({ ratio: 1 });
    await expect(name).toBeInViewport({ ratio: 1 });
    expect(api.attempts).toEqual([]);
    api.noUnexpected();
  });

  test("quick intake controls support touch and keyboard at field widths without a separate confirmation", async ({ page }) => {
    const api = await fieldService(page);
    await openInventory(page);
    await openQuick(page);
    const mode = page.getByRole("switch", { name: "연속 스캔", exact: true });
    const print = page.getByRole("checkbox", { name: "제품 부착용 라벨도 인쇄" });
    const submit = page.locator("#si-quick-save");
    await expect(page.locator("#si-quick-confirm")).toHaveCount(0);
    await expect(print).not.toBeChecked();
    await expect(submit).toBeDisabled();

    await mode.focus();
    await page.keyboard.press("Space");
    await expect(mode).not.toBeChecked();
    await expect(mode.locator("..")).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Space");
    await expect(mode).toBeChecked();

    await quickScan(page, barcode);
    await expect(submit).toBeEnabled();
    const scanned = page.locator(`[data-quick-code="${barcode}"]`);
    const quantityShortcut = scanned.getByRole("button", { name: /^1행 입고 수량 .* 수정$/ });
    await expect(quantityShortcut).toHaveText("수량1 개");
    await quantityShortcut.press("Enter");
    const quantity = scanned.getByLabel("입고 수량", { exact: true });
    await expect(quantity).toBeFocused();
    await quantity.fill("3");
    await scanned.locator(".si-quick-details-toggle").click();
    await quickScan(page, barcode);
    await expect(scanned).toHaveCount(1);
    await expect(quantityShortcut).toHaveText("수량3 개");
    await expect(quantity).toBeHidden();
    await expect(page.locator("#si-quick-code-toggle")).toHaveCount(0);
    const pending = page.getByLabel("다음 QR·바코드", { exact: true });
    await pending.fill(unknownCode);
    await submit.click();
    await expect(page.locator("#si-notice")).toContainText("입력 중인 다음 코드");
    await expect(pending).toHaveValue(unknownCode);
    await expect(page.locator("[data-quick-code]")).toHaveCount(1);
    expect(api.attempts).toEqual([]);
    await pending.clear();
    await print.focus();
    await page.keyboard.press("Space");
    await expect(print).toBeChecked();
    for (const width of [320, 360, 390, 768, 1109]) {
      await page.setViewportSize({ width, height: 900 });
      for (const control of [mode, print]) {
        const target = await control.locator("..").boundingBox();
        expect(target).not.toBeNull();
        expect(target!.height).toBeGreaterThanOrEqual(44);
        expect(target!.x).toBeGreaterThanOrEqual(0);
        expect(target!.x + target!.width).toBeLessThanOrEqual(width);
      }
      const quickQuantity = (await quantityShortcut.boundingBox())!;
      expect(quickQuantity.x).toBeGreaterThanOrEqual(0);
      expect(quickQuantity.x + quickQuantity.width).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await print.locator("..").tap({ position: { x: 48, y: 23 } });
    await expect(print).not.toBeChecked();
    await expect(submit).toBeEnabled();
    expect(api.attempts).toEqual([]);
  });
});

for (const [viewport, mobile] of [
  ["desktop", false],
  ["mobile", true],
] as const) {
  test.describe(viewport, () => {
    test.use({
      viewport: { width: mobile ? 390 : 1440, height: mobile ? 844 : 1000 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    test(`stock QR lookup shows registration without an inspection or a write (${viewport})`, async ({ page }, testInfo) => {
      const api = await fieldService(page);
      const state = api.data.get(projects.first)!;
      if (mobile) state.permissions = { read: true, write: false, recipients: false };
      state.itemNumbers = [{ itemId, serial: 41, productCode: "26110041" }, { itemId: secondItemId, serial: 42, productCode: "26110042" }];
      state.reorderIntents = [];
      state.labels.push({ ...state.labels[0], id: randomUUID(), value: "RETIRED-01", active: false });
      const before = clone(state);
      await openInventory(page);
      await page.locator("#si-tab-stock").click();
      const search = page.locator("#si-stock-search");
      await search.fill("SYNTHETIC_FIRST_OTHER");
      await page.locator("#si-panel-stock").getByRole("button", { name: "더보기", exact: true }).click();
      await page.locator("#si-stock-lookup-open").click();
      const dialog = page.getByRole("dialog", { name: "QR·바코드 등록 확인", exact: true });
      const input = dialog.locator("#si-stock-lookup-code");
      const result = dialog.locator("#si-stock-lookup-result");
      await input.fill(canonical());
      await input.press("Enter");
      await expect(result).toHaveAttribute("data-lookup-state", "registered");
      for (const text of ["SYNTHETIC_FIRST_STOCK", "26110041", "A4", "합성 선반 1칸", "사무용품", canonical()]) {
        await expect(result).toContainText(text);
      }
      await expect(result).toContainText(/5\s*개/);
      const history = dialog.getByRole("button", { name: "이 물품 입출고 이력" });
      await expect(history).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`inventory-field-lookup-${viewport}.png`), fullPage: true });
      for (const [code, status] of [[unknownCode, "unregistered"], ["RETIRED-01", "inactive"], [canonical(projects.second), "error"]]) {
        await dialog.locator("#si-stock-lookup-clear").click();
        await input.fill(code);
        await dialog.locator("#si-stock-lookup-submit").click();
        await expect(result).toHaveAttribute("data-lookup-state", status);
        await expect(result).not.toContainText("SYNTHETIC_FIRST_STOCK");
        await expect(history).toBeHidden();
      }
      await expect(search).toHaveValue("SYNTHETIC_FIRST_OTHER");
      await dialog.locator("#si-stock-lookup-clear").click();
      await showCameraBarcode(page, barcode);
      await dialog.locator("#si-stock-lookup-camera").click();
      await expect(result).toHaveAttribute("data-lookup-state", "registered");
      await expect(result).toContainText(barcode);
      await history.click();
      await expect(dialog).toBeHidden();
      await expect(page.locator("#si-panel-history")).toBeFocused();
      await expect(page.locator(".si-journal-scope")).toContainText("SYNTHETIC_FIRST_STOCK");
      await expect.poll(() => page.evaluate(() => (window as unknown as {
        inventoryFieldCameraProbe: { active: number };
      }).inventoryFieldCameraProbe.active)).toBe(0);
      expect(api.lookups).toEqual([canonical(), unknownCode, barcode]);
      expect(api.attempts).toEqual([]);
      expect(state).toEqual(before);
      api.noUnexpected();
    });

    test(`physical inspection accepts item QR and barcode, records only server check date and rejects unrelated scans (${viewport})`, async ({
      page,
    }) => {
      if (mobile) await page.setViewportSize({ width: 390, height: 844 });
      const api = await fieldService(page);
      await openInventory(page);
      const before = clone(api.data.get(projects.first)!.operations);
      await page.locator("#si-inspect-open").click();
      await fieldScan(
        page,
        `hwasun:inventory:v1:recipient:${projects.first}:b1000000-0000-4000-8000-000000000001`,
      );
      await fieldScan(page, canonical(projects.second));
      expect(api.attempts).toEqual([]);
      await fieldScan(page, canonical());
      await expect.poll(() => api.attempts.length).toBe(1);
      expect(api.attempts[0].command).toMatchObject({
        type: "inspect",
        itemId,
        expectedItemRevision: 1,
      });
      expect(api.data.get(projects.first)!.inspections).toEqual([
        { itemId, lastCheckedAt: at },
      ]);
      await expect(page.locator("#si-notice")).toContainText("검수일");
      await fieldScan(page, barcode);
      expect(api.attempts).toHaveLength(1);
      await fieldScan(page, unknownCode);
      expect(api.attempts).toHaveLength(1);
      expect(api.data.get(projects.first)!.operations).toEqual(before);
      await page.getByRole("button", { name: "간편 실물 확인 닫기", exact: true }).click();
      const row = page
        .getByRole("row")
        .filter({ hasText: "SYNTHETIC_FIRST_STOCK" });
      await expect(row).toContainText(/2026[.\-/년 ]+11[.\-/월 ]+13/);
      await expect(row).toContainText("5 개");
      await page.screenshot({
        path: test.info().outputPath(`inventory-field-inspection-${viewport}.png`),
        fullPage: true,
      });
      await page.getByRole("button", { name: "간편 실물 확인", exact: true }).click();
      await page.getByRole("button", { name: "연간·수시 물품 검수 열기", exact: true }).click();
      await expect(page.locator("#si-tab-quarterly")).toHaveAttribute("aria-selected", "true");
      expect(api.attempts).toHaveLength(1);
      api.noUnexpected();
    });

    test(`one label editor issues barcode, prints two A4 labels and retires a replaced code without changing stock (${viewport})`, async ({
      page,
    }) => {
      if (mobile) await page.setViewportSize({ width: 390, height: 844 });
      const api = await fieldService(page);
      await openInventory(page);
      await page.locator("#si-label-open").click();
      await page.locator("#si-label-item").selectOption(itemId);
      const initialDownload = page.waitForEvent("download");
      await page.locator("#si-label-kind-barcode").click();
      const pdf = await PDFDocument.load(
        await downloadedBytes(await initialDownload),
      );
      expect(pdf.getPageCount()).toBe(1);
      expect(pdf.getPage(0).getWidth()).toBeCloseTo((210 * 72) / 25.4, 3);
      await expect.poll(() => api.attempts.length).toBe(1);
      const command = api.attempts[0].command as Extract<
        InventoryFieldCommand,
        { type: "saveLabel" }
      >;
      expect(command).toMatchObject({
        type: "saveLabel",
        itemId,
        kind: "barcode",
        value: null,
        expectedRevision: 0,
      });
      const issued = api.data
        .get(projects.first)!
        .labels.find((row) => row.id === command.id)!;
      expect(issued.value).toMatch(/^HWI1-[a-f0-9]{32}$/);
      const retiredValue = issued.value;
      await page.locator("#si-label-existing").selectOption(issued.id);
      await page.locator("#si-label-generate").uncheck();
      await page.locator("#si-label-value").fill("SYNTHETIC-REPLACED-00001");
      const replacedDownload = page.waitForEvent("download");
      await page.locator("#si-label-save").click();
      expect(
        (
          await PDFDocument.load(await downloadedBytes(await replacedDownload))
        ).getPageCount(),
      ).toBe(1);
      await expect.poll(() => api.attempts.length).toBe(2);
      expect(api.attempts[1].command).toMatchObject({
        type: "saveLabel",
        id: issued.id,
        expectedRevision: 1,
        value: "SYNTHETIC-REPLACED-00001",
      });
      await page.getByRole("button", { name: "라벨 추가/수정 닫기", exact: true }).click();
      await page.locator("#si-inspect-open").click();
      await fieldScan(page, retiredValue);
      await expect(page.locator("#si-notice")).toHaveClass(/si-error/);
      expect(api.attempts).toHaveLength(2);
      await fieldScan(page, "SYNTHETIC-REPLACED-00001");
      await expect.poll(() => api.attempts.length).toBe(3);
      expect(api.attempts[2].command.type).toBe("inspect");
      expect(stock(api.data.get(projects.first)!)).toBe(5);
      expect(api.data.get(projects.first)!.operations.purchases).toHaveLength(
        1,
      );
      expect(api.data.get(projects.first)!.operations.movements).toEqual([]);
      api.noUnexpected();
    });

    test(`manual quick intake keeps rows compact, saves details and resets optional product labels (${viewport})`, async ({ page }, testInfo) => {
      const api = await fieldService(page);
      await openInventory(page);
      await openQuick(page);
      const add = page.locator("#si-quick-add");
      const save = page.locator("#si-quick-save");
      const print = page.locator("#si-quick-product-option");
      const rows = page.locator("[data-quick-code]");
      await expect(add).toHaveAccessibleName(/^(?:\+\s*)?입력해서 추가$/);
      await expect(page.locator("#si-quick-code-toggle")).toHaveCount(0);
      await expect(page.locator("#si-quick-code")).toBeHidden();
      await expect(print).not.toBeChecked();
      await add.click();
      const first = rows.first();
      const name = first.locator("[data-quick-name]");
      await expect(name).toBeFocused();
      await expect(name).toHaveValue("");
      await expect(save).toBeEnabled();
      await save.click();
      await expect(name).toBeFocused();
      await expect(name).toHaveAttribute("aria-invalid", "true");
      expect(api.attempts).toEqual([]);
      await name.fill("합성 노란색 공책");
      await name.press("Enter");
      await expect(rows).toHaveCount(2);
      const second = rows.nth(1);
      await expect(second.locator("[data-quick-name]")).toBeFocused();
      await second.locator("[data-quick-name]").fill("합성 연필");
      await expect(second.getByLabel("입고 수량", { exact: true })).toHaveValue("1");
      const codes = await rows.evaluateAll(elements => elements.map(el => el.getAttribute("data-quick-code")));
      expect(new Set(codes).size).toBe(2);
      for (const code of codes) {
        expect(code).toMatch(/^MANUAL-/);
        expect(code!.slice("MANUAL-".length)).toMatch(uuid);
      }
      expect(api.lookups).toEqual([]);
      const manualCode = first.getByLabel("1행 코드 입력", { exact: true });
      await expect(manualCode).toHaveValue("");
      await manualCode.fill(unknownCode);
      await expect(second.getByLabel("2행 코드 입력", { exact: true })).toHaveValue("");
      for (const row of [first, second]) {
        await expect(row.locator(".si-quick-details-toggle")).toHaveAttribute("aria-expanded", "false");
        await expect(row.getByLabel("규격(미기재 가능)", { exact: true })).toBeHidden();
        await expect(row.locator("[data-quick-name]")).toBeVisible();
        await expect(row.getByLabel("입고 수량", { exact: true })).toBeHidden();
        await expect(row.getByRole("button", { name: /행 입고 수량 1 개 수정/ })).toBeVisible();
      }
      const date = page.locator("#si-quick-date");
      await expect(date).toBeVisible();
      const lastRow = await second.boundingBox();
      expect((await date.boundingBox())!.y).toBeGreaterThanOrEqual(lastRow!.y + lastRow!.height - 1);
      if (mobile) {
        const firstRow = await first.boundingBox();
        expect(lastRow!.y + lastRow!.height - firstRow!.y).toBeLessThan(page.viewportSize()!.height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      }
      await page.screenshot({ path: testInfo.outputPath(`inventory-field-compact-${viewport}.png`), fullPage: true });
      const quantityShortcut = first.getByRole("button", { name: /^1행 입고 수량 .* 수정$/ });
      if (mobile) await quantityShortcut.tap();
      else await quantityShortcut.click();
      const quantity = first.getByLabel("입고 수량", { exact: true });
      await expect(quantity).toBeFocused();
      await quantity.fill("0");
      await first.locator(".si-quick-details-toggle").click();
      await save.click();
      await expect(quantity).toBeFocused();
      await expect(quantity).toHaveAttribute("aria-invalid", "true");
      await expect(quantity).toHaveAccessibleDescription("1~1,000,000 사이의 정수를 입력하세요.");
      expect(api.attempts).toEqual([]);
      await first.locator(".si-quick-details-toggle").click();
      await expect(quantity).toBeHidden();
      await expect(quantityShortcut).toContainText("!");
      await expect(quantityShortcut).toHaveAccessibleDescription("1~1,000,000 사이의 정수를 입력하세요.");
      await quantityShortcut.press("Enter");
      await expect(quantity).toBeFocused();
      const spec = first.getByLabel("규격(미기재 가능)", { exact: true });
      await spec.fill("A5");
      await quantity.fill("2");
      await expect(quantity).not.toHaveAttribute("aria-invalid", "true");
      await expect(quantityShortcut).toHaveText("수량2 개");
      await expect(second.locator(".si-quick-details-toggle")).toHaveAttribute("aria-expanded", "false");
      await page.screenshot({ path: testInfo.outputPath(`inventory-field-details-${viewport}.png`), fullPage: true });
      await first.locator(".si-quick-details-toggle").click();
      await expect(spec).toBeHidden();
      // Simulate one browser with a PDF viewer and one with download only.
      await page.evaluate(hasViewer => {
        Object.defineProperty(navigator, "pdfViewerEnabled", { value: hasViewer });
        const frames = HTMLIFrameElement.prototype;
        const original = Object.getOwnPropertyDescriptor(frames, "contentWindow")!.get!;
        Object.defineProperty(frames, "contentWindow", {
          configurable: true,
          get(this: HTMLIFrameElement) {
            if (this.title !== "입고 라벨 인쇄") return original.call(this);
            return { print: () => { this.dataset.printRequested = "true"; } };
          },
        });
      }, !mobile);
      await print.check();
      const download = page.waitForEvent("download");
      await save.click();
      const bytes = await downloadedBytes(await download);
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(2);
      const frame = page.locator('iframe[title="입고 라벨 인쇄"]');
      if (mobile) await expect(frame).toHaveCount(0);
      else {
        await frame.dispatchEvent("load");
        await expect(frame).toHaveAttribute("data-print-requested", "true");
      }
      expect(api.attempts).toHaveLength(1);
      const command = api.attempts[0].command;
      if (command.type !== "quickReceive") throw new Error("Expected one quick receipt");
      expect(command.lines).toMatchObject([
        { kind: "qr", code: unknownCode, item: { name: "합성 노란색 공책", spec: "A5" }, quantity: 2 },
        { kind: "qr", code: codes[1], item: { name: "합성 연필" }, quantity: 1 },
      ]);
      const expected = [unknownCode, codes[1]!].sort();
      const rack = [...expected, ...expected].sort();
      expect(await readInventorySheetCodes(bytes)).toEqual([rack, expected]);
      await page.locator("#si-tab-items").click();
      for (const title of ["합성 노란색 공책", "합성 연필"]) {
        await page.getByRole("checkbox", { name: title + " 라벨 선택", exact: true }).check();
      }
      await page.getByRole("button", { name: /출력 대상 확인/ }).click();
      const reprint = page.waitForEvent("download");
      await page.locator("#oi-print").click();
      expect(await readInventorySheetCodes(await downloadedBytes(await reprint))).toEqual([rack]);
      await page.getByRole("dialog").getByRole("button", { name: /닫기$/ }).click();
      await page.locator("#si-tab-stock").click();
      await page.locator("#si-panel-stock").getByRole("button", { name: "더보기", exact: true }).click();
      await page.locator("#si-stock-lookup-open").click();
      const lookup = page.locator("#si-stock-lookup-code");
      const result = page.locator("#si-stock-lookup-result");
      for (const line of command.lines) {
        await lookup.fill(line.code);
        await lookup.press("Enter");
        await expect(result).toHaveAttribute("data-lookup-state", "registered");
        await expect(result).toContainText(line.item!.name);
        await expect(result).toContainText(line.code);
      }
      await page.getByRole("button", { name: "QR·바코드 등록 확인 닫기" }).click();
      expect(api.attempts).toHaveLength(1);
      expect(api.data.get(projects.first)!.inspections).toEqual([]);
      await openQuick(page);
      await expect(rows).toHaveCount(0);
      await expect(print).not.toBeChecked();
      api.noUnexpected();
    });

    test(`named manual rows reject duplicate codes and codes belonging to existing items (${viewport})`, async ({ page }) => {
      const api = await fieldService(page);
      await openInventory(page);
      await openQuick(page);
      const rows = page.locator("[data-quick-code]");
      for (const title of ["합성 수기 첫째", "합성 수기 둘째"]) {
        await page.locator("#si-quick-add").click();
        await expect(rows.last().locator("[data-quick-name]")).toBeFocused();
        await rows.last().locator("[data-quick-name]").fill(title);
        await rows.last().locator("[data-quick-manual-code]").fill(unknownCode);
      }
      const save = page.locator("#si-quick-save");
      const firstCode = rows.first().locator("[data-quick-manual-code]");
      const lastCode = rows.last().locator("[data-quick-manual-code]");
      await save.click();
      await expect(firstCode).toHaveAccessibleDescription(/같은 코드가 여러 행에 있습니다/);
      await expect(firstCode).toBeFocused();
      expect(api.attempts).toHaveLength(0);
      await lastCode.fill("a".repeat(41));
      await expect(firstCode).toHaveAttribute("aria-invalid", "false");
      await save.click();
      await expect(lastCode).toHaveAccessibleDescription(/40자 이내/);
      await expect(lastCode).toBeFocused();
      await lastCode.fill(barcode);
      await save.click();
      await expect(lastCode).toHaveAccessibleDescription(/이미 등록된 코드/);
      await expect(lastCode).toHaveAttribute("aria-invalid", "true");
      await expect(rows).toHaveCount(2);
      await expect(rows.last().locator("[data-quick-name]")).toHaveValue("합성 수기 둘째");
      expect(api.attempts).toEqual([]);
      expect(stock(api.data.get(projects.first)!)).toBe(5);
      api.noUnexpected();
    });

    test(`quick scan requires a reviewed name, handles optional expiry and replays a confirmed receipt once (${viewport})`, async ({
      page,
    }, testInfo) => {
      if (mobile) await page.setViewportSize({ width: 390, height: 844 });
      await page.clock.setFixedTime(new Date("2026-11-24T03:00:00Z"));
      const api = await fieldService(page);
      await openInventory(page);
      await page.locator("#si-tab-receive").click();
      await page.locator("#oi-receipt-file").setInputFiles({
        name: "synthetic-unconfirmed-receipt.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("물품명,수량\n합성 원본 물품,2\n"),
      });
      const name = page.getByLabel("물품명", { exact: true });
      await expect(name).toHaveValue("합성 원본 물품");
      await name.fill("SYNTHETIC_ORIGINAL_OCR_DRAFT");
      await openEvidenceFileManager(page);
      await page.locator("#si-quick-open").click();
      const toggle = page.getByRole("switch", { name: "연속 스캔", exact: true });
      await expect(toggle).toBeChecked();
      await expect(page.locator(".si-field-scanner")).not.toContainText("카메라는 직접 시작하며");
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await quickScan(page, unknownCode);
      const unknown = page.locator(`[data-quick-code="${unknownCode}"]`);
      await expect(unknown).toHaveCount(1);
      await expect(unknown.locator("[data-quick-name]")).toHaveValue("");
      await expect(unknown.locator("[data-quick-name]")).toHaveAttribute("required", "");
      await expect(page.locator("#si-quick-code")).toBeDisabled();
      const save = page.locator("#si-quick-save");
      await expect(save).toBeEnabled();
      await save.click();
      await expect(unknown.locator("[data-quick-name]")).toBeFocused();
      expect(api.attempts).toEqual([]);
      await expandQuickDetails(unknown);
      await unknown.getByLabel("구분(분류)", { exact: true }).fill("주방용품");
      await page.locator("#si-quick-category-next").click();
      await expect(unknown.locator("[data-quick-name]")).toBeFocused();
      await expect(unknown.locator("[data-quick-name]")).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("#si-quick-code")).toBeDisabled();
      await unknown.locator("[data-quick-name]").fill("SYNTHETIC_REVIEWED_QUICK_ITEM");
      await page.locator("#si-quick-category-next").click();
      await toggle.click();
      await expect(toggle).toBeChecked();
      await quickScan(page, unknownCode);
      await expect(unknown).toHaveCount(1);
      await quickScan(page, otherUnknownCode);
      const other = page.locator(`[data-quick-code="${otherUnknownCode}"]`);
      await expandQuickDetails(other);
      await expect(other.getByLabel("구분(분류)", { exact: true })).toHaveValue(
        "기타",
      );
      await other
        .locator("[data-quick-name]")
        .fill("SYNTHETIC_OTHER_QUICK_ITEM");
      await other
        .getByLabel("규격(미기재 가능)", { exact: true })
        .fill("합성 2호");
      await quickScan(page, barcode);
      await expect(page.locator("[data-quick-code]")).toHaveCount(3);
      expect(api.attempts).toEqual([]);
      const knownName = page.locator(`[data-quick-code="${barcode}"] [data-quick-name]`);
      await expect(knownName).toBeEditable();
      await expect(knownName).toHaveValue("SYNTHETIC_FIRST_STOCK");
      await knownName.fill("합성 필기 연습장");
      expect(api.data.get(projects.first)!.operations.items.find(item => item.id === itemId)?.data.name)
        .toBe("SYNTHETIC_FIRST_STOCK");
      for (const invalidName of ["   ", unknownCode, "미확인 품명"]) {
        await unknown.locator("[data-quick-name]").fill(invalidName);
        await save.click();
        await expect(unknown.locator("[data-quick-name]")).toHaveAttribute("aria-invalid", "true");
        await expect(unknown.locator("[data-quick-name]")).toBeFocused();
        expect(api.attempts).toEqual([]);
      }
      await expect(
        unknown.getByLabel("입고 수량", { exact: true }),
      ).toHaveValue("1");
      await unknown
        .locator("[data-quick-name]")
        .fill("SYNTHETIC_REVIEWED_QUICK_ITEM");
      await expandQuickDetails(unknown);
      await unknown
        .getByLabel("규격(미기재 가능)", { exact: true })
        .fill("합성 1호");
      await unknown.getByLabel("입고 수량", { exact: true }).fill("2");
      await unknown.getByLabel("소비기한(선택)", { exact: true }).fill("2026-12-20");
      await page.locator("#si-quick-date").fill("2026-11-13");
      await expect(page.locator("#si-quick-product-option")).not.toBeChecked();
      await page.screenshot({
        path: testInfo.outputPath(`inventory-field-quick-review-${viewport}.png`),
        fullPage: true,
      });
      api.loseNextResponse();
      await page.locator("#si-quick-save").click();
      await expect(
        page.getByRole("button", {
          name: "같은 요청 결과 다시 확인",
          exact: true,
        }),
      ).toBeVisible();
      // Pending UI is emitted before the authenticated command reaches the
      // fixture. Confirm the aborted HTTP attempt before inspecting its body.
      await expect.poll(() => api.attempts.length).toBe(1);
      await expect(
        page.getByRole("button", {
          name: "같은 요청 결과 다시 확인",
          exact: true,
        }),
      ).toBeEnabled();
      const first = clone(api.attempts[0]);
      if (first.command.type !== "quickReceive") throw new Error("Expected a quick receipt");
      const lines = first.command.lines;
      expect(lines).toHaveLength(3);
      expect(lines.find(line => line.code === otherUnknownCode)).not.toHaveProperty("expiresOn");
      expect(lines.find((line) => line.code === unknownCode)).toMatchObject({
        kind: "qr",
        item: { name: "SYNTHETIC_REVIEWED_QUICK_ITEM" },
        category: "주방용품",
        expiresOn: "2026-12-20",
        quantity: 2,
        unitPrice: null,
      });
      expect(lines.find((line) => line.code === barcode)).toMatchObject({
        kind: "barcode",
        itemId,
        expectedItemRevision: 1,
        item: null,
        correctedName: "합성 필기 연습장",
        quantity: 1,
      });
      await expect(page.locator("#si-quick-code")).toHaveCount(0);
      const download = page.waitForEvent("download");
      await page
        .getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true })
        .click();
      const printed = [unknownCode, otherUnknownCode, canonical()];
      expect(await readInventorySheetCodes(await downloadedBytes(await download))).toEqual([[...printed, ...printed].sort()]);
      await expect(page.locator('iframe[title="입고 라벨 인쇄"]')).toHaveCount(0);
      await expect.poll(() => api.attempts.length).toBe(2);
      expect(api.attempts[1]).toEqual(first);
      const state = api.data.get(projects.first)!;
      expect(state.operations.items).toHaveLength(4);
      expect(state.operations.items.find(item => item.id === itemId)).toMatchObject({
        revision: 2, data: { name: "합성 필기 연습장", spec: "A4", location: "합성 선반 1칸" },
      });
      expect(state.operations.purchases).toHaveLength(2);
      expect(state.stockExpiries).toMatchObject([{ purchaseId: first.command.id, expiresOn: "2026-12-20" }]);
      expect(stock(state)).toBe(6);
      expect(
        state.labels.filter((label) => label.value === unknownCode),
      ).toHaveLength(1);
      await page.locator("#si-tab-home").click();
      const reminders = page.getByRole("region", { name: "소비기한 임박", exact: true });
      await expect(reminders.locator("time")).toHaveText(["2026-12-20"]);
      await expect(reminders).toContainText("SYNTHETIC_REVIEWED_QUICK_ITEM");
      await expect(reminders).not.toContainText("SYNTHETIC_OTHER_QUICK_ITEM");
      await page.locator("#si-tab-receive").click();
      await expect(page.getByLabel("물품명", { exact: true })).toHaveValue(
        "SYNTHETIC_ORIGINAL_OCR_DRAFT",
      );
      await expect(page.locator("#operations-inventory")).toContainText(
        "synthetic-unconfirmed-receipt.csv",
      );
      expect(api.documents.commands).toEqual([]);
      await page.locator("#si-tab-items").click();
      await page.screenshot({
        path: testInfo.outputPath(`inventory-field-quick-${viewport}.png`),
        fullPage: true,
      });
      api.noUnexpected();
    });

    test(`camera dictation follows the accepted barcode row and protects typed names (${viewport})`, async ({ page }) => {
      const api = await fieldService(page);
      await installInventoryVoiceProbe(page);
      await openInventory(page);
      await openQuick(page);
      const voice = page.getByRole("switch", { name: "물품명 음성 입력", exact: true });
      const name = (code: string) => page.locator(`[data-quick-code="${code}"] [data-quick-name]`);
      await expect(voice).not.toBeChecked();
      await quickScan(page, unknownCode);
      await expect(name(unknownCode)).toBeEditable();
      await voice.check();
      expect(await speechStats(page)).toMatchObject({ starts: 0, tones: 0 });
      const release = api.holdLookup(barcode);
      const pending = page.getByLabel("다음 QR·바코드", { exact: true });
      await pending.fill("PENDING-100");
      await page.locator("#si-field-camera-start").click();
      await name(unknownCode).focus();
      try {
        await showCameraBarcode(page, barcode);
        await expect.poll(() => api.lookups).toEqual([unknownCode, barcode]);
        expect(await speechStats(page)).toMatchObject({ starts: 0, tones: 0 });
        // The first row must stay editable and focused during the second lookup.
        await expect(name(unknownCode)).toBeFocused();
        await name(unknownCode).fill("직접 입력한 종이");
      } finally { release(); }
      await expect(name(barcode)).toBeEditable();
      await expect(pending).toHaveValue("PENDING-100");
      await expect.poll(() => speechStats(page)).toMatchObject({ starts: 1, tones: 0, languages: ["ko-KR"] });
      await speechEvent(page, 0, "start");
      await expect.poll(async () => (await speechStats(page)).tones).toBeGreaterThan(0);
      await showCameraBarcode(page, otherUnknownCode);
      await speechEvent(page, 0, "result", "노란색 공책");
      await speechEvent(page, 0, "end");
      await expect(name(barcode)).toHaveValue("노란색 공책");
      await expect.poll(async () => (await speechStats(page)).starts).toBe(2);
      await speechEvent(page, 1, "start");
      await name(otherUnknownCode).fill("직접 입력한 연필");
      await speechEvent(page, 1, "result", "늦게 도착한 말");
      await speechEvent(page, 1, "end");
      await expect(name(otherUnknownCode)).toHaveValue("직접 입력한 연필");
      await expect(name(unknownCode)).toHaveValue("직접 입력한 종이");
      await page.locator("#si-field-camera-stop").click();
      await expect(pending).toHaveValue("PENDING-100");
      await pending.clear();
      await quickScan(page, barcode);
      await expect(page.locator("[data-quick-code]")).toHaveCount(3);
      // An item QR can add a row without activating barcode dictation.
      await quickScan(page, canonical(projects.first, secondItemId));
      await expect(name(canonical(projects.first, secondItemId))).toHaveValue("SYNTHETIC_FIRST_OTHER");
      expect((await speechStats(page)).starts).toBe(2);
      const download = page.waitForEvent("download");
      await page.locator("#si-quick-save").click();
      await download;
      const receipt = api.attempts[0]?.command;
      if (receipt?.type !== "quickReceive") throw new Error("Expected a quick receipt");
      expect(receipt.lines.find(row => row.itemId === itemId)).toMatchObject({ item: null, correctedName: "노란색 공책" });
      expect(receipt.lines.find(row => row.itemId === secondItemId)).not.toHaveProperty("correctedName");
      expect(api.attempts).toHaveLength(1);
      api.noUnexpected();
    });

    test(`keyboard scanner dictation cancels on switch off and permits typing after denial (${viewport})`, async ({ page }) => {
      const api = await fieldService(page);
      await installInventoryVoiceProbe(page);
      await openInventory(page);
      await openQuick(page);
      const voice = page.getByRole("switch", { name: "물품명 음성 입력", exact: true });
      const name = (code: string) => page.locator(`[data-quick-code="${code}"] [data-quick-name]`);
      await voice.check();
      await quickScan(page, unknownCode);
      await expect.poll(async () => (await speechStats(page)).starts).toBe(1);
      await speechEvent(page, 0, "start");
      await speechEvent(page, 0, "result", "말로 입력한 물감");
      await expect(name(unknownCode)).toHaveValue("말로 입력한 물감");
      await expect(page.locator("#si-quick-code")).toBeFocused();
      // A hardware scanner sends these keys to the current focused input.
      await page.keyboard.type(barcode);
      await page.keyboard.press("Enter");
      await expect.poll(async () => (await speechStats(page)).starts).toBe(2);
      await speechEvent(page, 1, "start");
      const aborts = (await speechStats(page)).aborts;
      await voice.uncheck();
      await expect.poll(async () => (await speechStats(page)).aborts).toBeGreaterThan(aborts);
      await speechEvent(page, 1, "result", "취소된 음성");
      await speechEvent(page, 1, "end");
      await expect(name(barcode)).toHaveValue("SYNTHETIC_FIRST_STOCK");
      await voice.check();
      await quickScan(page, otherUnknownCode);
      await expect.poll(async () => (await speechStats(page)).starts).toBe(3);
      const tonesBeforeDenial = (await speechStats(page)).tones;
      await speechEvent(page, 2, "error", "not-allowed");
      await speechEvent(page, 2, "end");
      await expect(name(otherUnknownCode)).toBeEditable();
      await name(otherUnknownCode).fill("직접 입력한 가위");
      await expect(name(otherUnknownCode)).toHaveValue("직접 입력한 가위");
      expect((await speechStats(page)).tones).toBe(tonesBeforeDenial);
      expect(api.attempts).toEqual([]);
      api.noUnexpected();
    });

    test(`changing voice preference during lookup cannot activate a prior scan (${viewport})`, async ({ page }) => {
      const api = await fieldService(page);
      await installInventoryVoiceProbe(page);
      await openInventory(page);
      await openQuick(page);
      const voice = page.getByRole("switch", { name: "물품명 음성 입력", exact: true });
      for (const code of [unknownCode, barcode]) {
        const release = api.holdLookup(code);
        try {
          await quickScan(page, code);
          await expect.poll(() => api.lookups.includes(code)).toBe(true);
          if (code === barcode) await voice.uncheck();
          await voice.check();
        } finally { release(); }
        await expect(page.locator(`[data-quick-code="${code}"]`)).toBeVisible();
        expect((await speechStats(page)).starts).toBe(0);
      }
      // Only the third scan has a continuously enabled preference.
      await quickScan(page, otherUnknownCode);
      await expect.poll(async () => (await speechStats(page)).starts).toBe(1);
      await speechEvent(page, 0, "start");
      await page.getByRole("button", { name: "3행 간단추가 삭제" }).click();
      await speechEvent(page, 0, "result", "삭제된 행의 음성");
      await expect(page.locator("[data-quick-code]")).toHaveCount(2);
      await expect(page.locator(`[data-quick-code="${barcode}"] [data-quick-name]`)).toHaveValue("SYNTHETIC_FIRST_STOCK");
      expect(api.attempts).toEqual([]);
      api.noUnexpected();
    });

    test(`continuous camera keeps one video stream through two barcode lookups and keyboard rescans deduplicate (${viewport})`, async ({ page }) => {
      const api = await fieldService(page);
      const release = api.holdLookup(unknownCode);
      await openInventory(page);
      await openQuick(page);
      const readsBeforeScan = api.reads.length;
      const authReads: string[] = [];
      page.on("request", request => {
        if (new URL(request.url()).pathname === "/auth/v1/user") authReads.push(request.method());
      });
      await page.locator("#si-field-camera-start").click();
      await showCameraBarcode(page, unknownCode);
      try {
        await expect.poll(() => api.lookups).toEqual([unknownCode]);
        const status = page.locator(".si-quick-read-status");
        await expect(status).toContainText("코드 확인 중");
        await expect(status.locator("code")).toHaveText(unknownCode);
        await expect(page.locator("#si-field-camera-stop")).toBeEnabled();
        await showCameraBarcode(page, otherUnknownCode);
        await expect(page.locator("[data-quick-code]")).toHaveCount(0);
      } finally {
        release();
      }
      await expect(page.locator("[data-quick-code]")).toHaveCount(2);
      expect(api.lookups).toEqual([unknownCode, otherUnknownCode]);
      const camera = await page.evaluate(() => {
        const { active, stopped } = (window as unknown as {
          inventoryFieldCameraProbe: { active: number; stopped: number };
        }).inventoryFieldCameraProbe;
        return { active, stopped };
      });
      expect(camera).toEqual({ active: 1, stopped: 0 });
      await page.locator("#si-field-camera-stop").click();
      await quickScan(page, unknownCode);
      await expect(page.locator("#si-quick-code")).toHaveValue("");
      await expect(page.locator("[data-quick-code]")).toHaveCount(2);
      for (const quantity of await page.getByLabel("입고 수량", { exact: true }).all())
        await expect(quantity).toHaveValue("1");
      expect(api.lookups).toEqual([unknownCode, otherUnknownCode]);
      expect(api.reads).toHaveLength(readsBeforeScan);
      expect(authReads).toEqual([]);
      expect(api.attempts).toEqual([]);

      // Stopping during a lookup invalidates the late result, including on a touch device.
      const releaseStopped = api.holdLookup(barcode);
      await showCameraBarcode(page, barcode);
      await page.locator("#si-field-camera-start").click();
      try {
        await expect(page.locator(".si-quick-read-status code")).toHaveText(barcode);
        await page.locator("#si-field-camera-stop").click();
        await expect(page.locator(".si-quick-read-status code")).toHaveCount(0);
      } finally {
        releaseStopped();
      }
      await expect(page.locator("#si-field-camera-start")).toBeEnabled();
      await expect(page.locator("[data-quick-code]")).toHaveCount(2);

      // An all-undated batch uses the regular atomic field receipt endpoint.
      await page.locator(`[data-quick-code="${unknownCode}"] [data-quick-name]`).fill("합성 파일 철");
      await page.locator(`[data-quick-code="${otherUnknownCode}"] [data-quick-name]`).fill("합성 파일 표지");
      const download = page.waitForEvent("download");
      await page.locator("#si-quick-save").click();
      await download;
      const receipt = api.attempts[0]?.command;
      if (receipt?.type !== "quickReceive") throw new Error("Expected one undated receipt");
      expect(receipt.lines.every(line => !("expiresOn" in line))).toBe(true);
      expect(api.attempts).toHaveLength(1);
      expect(api.data.get(projects.first)!.stockExpiries).toEqual([]);
      api.noUnexpected();
    });

    test(`field scanning hides same-scope drafts while rechecking and clears code drafts and real tracks on denial and project change (${viewport})`, async ({
      page,
    }) => {
      if (mobile) await page.setViewportSize({ width: 390, height: 844 });
      const api = await fieldService(page);
      await openInventory(page);
      await openQuick(page);
      await quickScan(page, "SYNTHETIC_PRIVATE_UNCONFIRMED_CODE");
      const draft = page.locator('[data-quick-code="SYNTHETIC_PRIVATE_UNCONFIRMED_CODE"]');
      await expect(draft).toHaveCount(1);
      page.once("dialog", (dialog) => dialog.accept());
      await revealAccount(page);
      await expect(page.locator("#ae-refresh")).toBeEnabled();
      const reads = api.reads.length;
      api.documents.portal.holdNextAuthUser();
      await page.locator("#reload-data").click();
      await expect.poll(api.documents.portal.hasHeldAuthUser).toBe(true);
      expect(api.reads).toHaveLength(reads);
      await expect(page.locator("body")).not.toContainText(
        "SYNTHETIC_PRIVATE_UNCONFIRMED_CODE",
      );
      api.documents.portal.releaseAuthUser();
      await expect(page.locator("#reload-data")).toBeEnabled();
      await expect(page.locator("#ae-refresh")).toBeEnabled();
      await goTo(page, "구매·물품");
      await expect(draft).toHaveCount(1);
      if (await page.locator("#si-quick-category-next").isVisible())
        await page.locator("#si-quick-category-next").click();
      await page.locator("#si-field-camera-start").click();
      const camera = () =>
        page.evaluate(
          () =>
            (
              window as unknown as {
                inventoryFieldCameraProbe: { active: number; stopped: number };
              }
            ).inventoryFieldCameraProbe,
        );
      await expect.poll(async () => (await camera()).active).toBe(1);
      api.deny();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByRole("heading", {
          name: "물품 접근 권한을 확인해 주세요",
          exact: true,
        }),
      ).toBeVisible();
      await expect.poll(async () => (await camera()).active).toBe(0);
      await expect(page.locator("#operations-inventory")).not.toContainText(
        "SYNTHETIC_PRIVATE_UNCONFIRMED_CODE",
      );
      api.deny(false);
      await page.locator("#oi-refresh").click();
      await page.locator("#si-tab-items").click();
      await expect(page.locator("#oi-search")).toBeVisible();
      await page.locator("#si-label-open").click();
      await page.locator("#si-label-item").selectOption(itemId);
      await page.locator("#si-label-generate").uncheck();
      await page
        .locator("#si-label-value")
        .fill("SYNTHETIC_PRIVATE_UNSAVED_LABEL");
      await page.getByRole("button", { name: "라벨 추가/수정 닫기", exact: true }).click();
      page.once("dialog", (dialog) => dialog.accept());
      await chooseProject(page, projects.second);
      await expect(page.getByRole("tab", { name: "물품 라벨 인쇄", exact: true })).toHaveAttribute("aria-selected", "true");
      // Back preserves the label screen. Confirm the selected institution's inventory is mounted before checking
      // that the previous institution's data and unsaved label were cleared.
      await expect(page.locator("#operations-inventory")).toContainText(
        "SYNTHETIC_SECOND_STOCK",
      );
      await expect(page.locator("#operations-inventory")).not.toContainText(
        "SYNTHETIC_FIRST_STOCK",
      );
      await expect(page.locator("#operations-inventory")).not.toContainText(
        "SYNTHETIC_PRIVATE_UNSAVED_LABEL",
      );
      await expect(page.locator("#si-label-value")).toHaveCount(0);
      await expect.poll(async () => (await camera()).active).toBe(0);
      await page.locator("#si-label-open").click();
      await page.locator("#si-label-item").selectOption(itemId);
      await page.locator("#si-label-generate").uncheck();
      await expect(page.locator("#si-label-value")).toHaveValue("");
      await page.getByRole("button", { name: "라벨 추가/수정 닫기", exact: true }).click();
      page.once("dialog", (dialog) => dialog.accept());
      await revealAccount(page);
      await expect(page.locator("#portal-logout")).toBeEnabled();
      await page.locator("#portal-logout").click();
      await expect(page.getByLabel("이메일", { exact: true })).toBeVisible();
      await expect(page.locator("#operations-inventory")).toHaveCount(0);
      await expect.poll(async () => (await camera()).active).toBe(0);
      expect(api.attempts).toEqual([]);
      api.noUnexpected();
    });
  });
}
