import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
  type WebSocketRoute,
} from "@playwright/test";
import { expectInventorySheets } from "../document-support/inventory-label-sheets";
import QRCode from "qrcode";
import type { OpsItem, OpsRecord } from "../../src/operations-types";
import type {
  InventoryCommand,
  InventoryReceipt,
  InventoryRecipient,
  InventorySnapshot,
  InventoryTransaction,
} from "../../src/smart-inventory-types";
import { downloadedBytes } from "../document-support/files";
import { syntheticStatementPdf } from "../document-support/inventory-evidence-fixtures";
import { mockReceiptArchive } from "../document-support/workday-archive";
import { goToReceiptConfirmation, pasteInventoryEvidence } from "../document-support/open-inventory-evidence";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

const itemId = "81000000-0000-4000-8000-000000000011";
const purchaseId = "84000000-0000-4000-8000-000000000011";
const learnerId = "85000000-0000-4000-8000-000000000011";
const recipientToken = "86000000-0000-4000-8000-000000000011";
const at = "2026-11-12T07:00:00.000Z";
const contractVersion = "smart-inventory-1" as const;
const itemBarcode = "0881234000001";
const clone = <T>(value: T): T => structuredClone(value);
const itemQr = (projectId = projects.first, id = itemId) =>
  `hwasun:inventory:v1:item:${projectId}:${id}`;
const recipientQr = (projectId = projects.first) =>
  `hwasun:inventory:v1:recipient:${projectId}:${recipientToken}`;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
type Attempt = {
  projectId: string;
  actorId: string;
  requestId: string;
  command: InventoryCommand;
};

function initial(projectId: string): InventorySnapshot {
  const privateName =
    projectId === projects.first
      ? "SYNTHETIC_PRIVATE_FIRST_ITEM"
      : "SYNTHETIC_PRIVATE_SECOND_ITEM";
  const item: OpsRecord<"item"> = {
    id: itemId,
    revision: 1,
    updatedAt: at,
    updatedBy: actors.a,
    data: {
      name: privateName,
      spec: "A4",
      unit: "개",
      kind: "consumable",
      location: "시험 선반",
      minimumQuantity: 1,
      active: true,
      notes: "",
    },
  };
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
      lines: [{ itemId, quantity: 5, unitPrice: 100 }],
    },
  };
  const recipient: InventoryRecipient = {
    id: learnerId,
    name: "SYNTHETIC_PRIVATE_RECIPIENT",
    institutionNumber: "TEST-ONLY-11",
    qrToken: recipientToken,
    qrRevision: 1,
  };
  return {
    contractVersion,
    projectId,
    actorId: actors.a,
    revision: 1,
    permissions: { read: true, write: true, recipients: true },
    operations: {
      contractVersion: "operations-ledger-1",
      projectId,
      role: "operator",
      programs: [],
      enrollments: [],
      learners: [
        {
          id: learnerId,
          revision: 1,
          updatedAt: at,
          updatedBy: actors.a,
          data: {
            institutionNumber: recipient.institutionNumber,
            name: recipient.name,
            phone: "",
            guardianName: "",
            guardianPhone: "",
            status: "active",
            notes: "",
          },
        },
      ],
      items: [item],
      purchases: [purchase],
      movements: [],
    },
    itemMetadata: [{ itemId, category: "사무용품" }],
    recipients: [recipient],
    transactions: [
      {
        entity: "purchase",
        record: clone(purchase),
        voided: false,
        priceKnown: [true],
      },
    ],
    events: [],
  };
}

function stock(snapshot: InventorySnapshot, id = itemId): number {
  return (
    snapshot.operations.purchases.reduce(
      (sum, row) =>
        sum +
        row.data.lines
          .filter((line) => line.itemId === id)
          .reduce((n, line) => n + line.quantity, 0),
      0,
    ) +
    snapshot.operations.movements
      .filter((row) => row.data.itemId === id)
      .reduce(
        (sum, row) =>
          sum +
          (row.data.kind === "issue" ? -row.data.quantity : row.data.quantity),
        0,
      )
  );
}

type CameraFailure = "NotAllowedError" | "NotFoundError";
type CameraProbe = {
  attempts: number; started: number; stopped: number; active: number;
  failure: CameraFailure | null; showFrame: (url: string) => Promise<void>;
};
type CameraWindow = Window & { inventoryCameraProbe: CameraProbe };

function cameraState(page: Page) {
  return page.evaluate(() => {
    const { attempts, started, stopped, active } = (window as unknown as CameraWindow).inventoryCameraProbe;
    return { attempts, started, stopped, active };
  });
}

async function showCameraCode(page: Page, text: string) {
  const code = await QRCode.toDataURL(text, { width: 384, margin: 4 });
  await page.evaluate(url => (window as unknown as CameraWindow).inventoryCameraProbe.showFrame(url), code);
}

/** Strict synthetic service for the real application entry point; no remote service is contacted. */
async function mockInventory(page: Page, initialFailure: CameraFailure | null = null) {
  await page.addInitScript((failure: CameraFailure | null) => {
    const probe: CameraProbe = { attempts: 0, started: 0, stopped: 0, active: 0, failure, async showFrame() {} };
    Object.defineProperty(window, "inventoryCameraProbe", { value: probe });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        probe.attempts++;
        if (probe.failure) throw new DOMException("Synthetic camera failure", probe.failure);
        const canvas = document.createElement("canvas");
        canvas.width = 640;
        canvas.height = 480;
        const context = canvas.getContext("2d")!;
        context.fillStyle = "white";
        context.fillRect(0, 0, 640, 480);
        const stream = canvas.captureStream(8);
        let frame = 0;
        probe.showFrame = async (url: string) => {
          const image = new Image();
          image.src = url;
          await image.decode();
          const draw = () => {
            context.drawImage(image, 128, 48, 384, 384);
            frame = requestAnimationFrame(draw);
          };
          draw();
        };
        for (const track of stream.getTracks()) {
          const stop = track.stop.bind(track);
          let stopped = false;
          track.stop = () => {
            if (!stopped) {
              stopped = true;
              cancelAnimationFrame(frame);
              probe.stopped++;
              probe.active--;
            }
            stop();
          };
          probe.started++;
          probe.active++;
        }
        return stream;
      },
    });
  }, initialFailure);
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      ["127.0.0.1", "localhost"].includes(url.hostname) ||
      url.origin === educationOrigin ||
      !["http:", "https:"].includes(url.protocol)
    )
      return route.fallback();
    throw new Error(
      `Unexpected external request: ${url.origin}${url.pathname}`,
    );
  });
  const documents = await mockDocuments(page);
  const data = new Map<string, InventorySnapshot>(
    [projects.first, projects.second].map((project) => [
      project,
      initial(project),
    ]),
  );
  const reads: { projectId: string; actorId: string }[] = [],
    attempts: Attempt[] = [],
    resolves: { projectId: string; kind: string; value: string }[] = [];
  const acknowledgements = new Map<
    string,
    { payload: string; receipt: InventoryReceipt }
  >();
  const dispatchLookups: string[] = [];
  const activeTopics = new Map<string, WebSocketRoute>();
  const joins: { projectId: string; filter: unknown }[] = [];
  let denied = false,
    loseResponse = false,
    holdResponse = false,
    heldResponse: (() => void) | null = null;
  let holdRead = false,
    heldRead: (() => void) | null = null;
  const ok = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  const error = (route: Route, code = "42501", status = 403) =>
    ok(route, { code, message: "Synthetic inventory service result" }, status);
  const actor = (route: Route) => {
    const request = route.request(),
      token = request.headers().authorization?.replace(/^Bearer /i, "");
    expect(request.method()).toBe("POST");
    expect(token).toBeTruthy();
    const actorId = JSON.parse(
      Buffer.from(token!.split(".")[1], "base64url").toString(),
    ).sub as string;
    expect(Object.values(actors)).toContain(actorId);
    return actorId;
  };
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
        path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON(),
        projectId = body.p_project_id as string;
      expect(body.p_expected_actor_id).toBe(actorId);
      if (denied || actorId !== actors.a || !data.has(projectId))
        return error(route);
      const state = data.get(projectId)!;
      if (path.endsWith("portal_inventory_read_v1") || path.endsWith("portal_inventory_field_read_v1")) {
        expect(body).toEqual({
          ...(path.endsWith("portal_inventory_field_read_v1") ? { p_include_catalog: true, p_include_closed_orders: true, p_include_category_moves: true, p_include_stock_expiries: true, p_include_audit_methods: true, p_include_actor_labels: true, p_include_item_purposes: true, p_include_receiving: true, p_include_receiving_revocations: true, p_include_dispatch_batch: true, p_include_shortage_alerts: true, p_include_item_trash: true, p_include_alert_trash: true } : {}),
          p_project_id: projectId,
          p_expected_actor_id: actorId,
        });
        reads.push({ projectId, actorId });
        const captured = clone(state);
        if (holdRead) {
          holdRead = false;
          await new Promise<void>((resolve) => {
            heldRead = resolve;
          });
        }
        return ok(route, path.endsWith("portal_inventory_field_read_v1") ? { ...captured, labels: captured.operations.items.some(row => row.id === itemId) ? [{ id: "87000000-0000-4000-8000-000000000011", itemId, kind: "barcode", value: itemBarcode, active: true, revision: 1, updatedAt: at }] : [], inspections: [] } : captured);
      }
      if (path.endsWith("portal_inventory_code_resolve_v1")) {
        expect(body).toEqual({ p_project_id: projectId, p_expected_actor_id: actorId, p_code: itemBarcode });
        resolves.push({ projectId, kind: "item", value: body.p_code });
        const item = state.operations.items.find(row => row.id === itemId && row.data.active);
        return item ? ok(route, { contractVersion, projectId, actorId, kind: "item", item, category: state.itemMetadata.find(row => row.itemId === itemId)?.category ?? "", stock: stock(state), code: body.p_code }) : error(route, "22023", 400);
      }
      if (path.endsWith("portal_inventory_dispatch_lookup_v1")) {
        expect(body).toEqual({ p_project_id: projectId, p_expected_actor_id: actorId, p_request_id: expect.stringMatching(uuid) });
        if (!state.permissions.read || !state.permissions.write || !state.permissions.recipients) return error(route);
        dispatchLookups.push(body.p_request_id);
        const event = state.events.find(row => row.requestId === body.p_request_id && row.actorId === actorId && row.action === "dispatch");
        const batch = acknowledgements.get(`${actorId}|${projectId}|${body.p_request_id}`)?.receipt;
        return ok(route, { projectId, actorId, requestId: body.p_request_id, movementId: event?.id ?? batch?.movementIds?.[0] ?? null });
      }
      if (path.endsWith("portal_inventory_resolve_v1")) {
        expect(body).toEqual({
          p_project_id: projectId,
          p_expected_actor_id: actorId,
          p_kind: expect.stringMatching(/^(item|recipient)$/),
          p_value: expect.stringMatching(uuid),
        });
        resolves.push({ projectId, kind: body.p_kind, value: body.p_value });
        const bound = { contractVersion, projectId, actorId };
        if (body.p_kind === "item") {
          const item = state.operations.items.find(
            (row) => row.id === body.p_value && row.data.active,
          );
          return item
            ? ok(route, {
                ...bound,
                kind: "item",
                item,
                category:
                  state.itemMetadata.find((row) => row.itemId === item.id)
                    ?.category ?? "",
                stock: stock(state, item.id),
              })
            : error(route, "22023", 400);
        }
        const recipient = state.recipients.find(
          (row) => row.qrToken === body.p_value,
        );
        return recipient
          ? ok(route, { ...bound, kind: "recipient", recipient })
          : error(route, "22023", 400);
      }
      const reorder = body.p_command?.type === "saveReorderIntent";
      expect(path).toBe(body.p_command?.type === "dispatchBatch" ? "/rest/v1/rpc/portal_inventory_dispatch_batch_command_v1"
        : reorder ? "/rest/v1/rpc/portal_inventory_field_command_v1" : "/rest/v1/rpc/portal_inventory_command_v1");
      expect(body).toEqual({
        p_project_id: projectId,
        p_expected_actor_id: actorId,
        p_request_id: expect.stringMatching(uuid),
        p_command: expect.any(Object),
      });
      const command = clone(body.p_command) as InventoryCommand,
        requestId = body.p_request_id as string;
      attempts.push({ projectId, actorId, requestId, command });
      if (!state.permissions.write) return error(route);
      const key = `${actorId}|${projectId}|${requestId}`,
        payload = JSON.stringify(command),
        previous = acknowledgements.get(key);
      if (previous) {
        expect(payload).toBe(previous.payload);
        return ok(route, previous.receipt);
      }
      let entity: InventoryReceipt["entity"],
        id: string,
        revision = 1;
      if (command.type === "saveReorderIntent") {
        if (!state.reorderIntents) throw new Error("Reorder extension was not enabled for this fixture");
        const previous = state.reorderIntents.find(row => row.itemId === command.id);
        if ((previous?.revision ?? 0) !== command.expectedRevision) return error(route, "40001", 409);
        id = command.id;
        entity = "reorderIntent";
        revision = command.expectedRevision + 1;
        state.reorderIntents = [
          ...state.reorderIntents.filter(row => row.itemId !== id),
          { itemId: id, status: command.status, note: command.note, actorId, at, revision },
        ];
      } else if (command.type === "receive") {
        entity = "purchase";
        id = command.id;
        expect(state.transactions.some((row) => row.record.id === id)).toBe(
          false,
        );
        for (const line of command.lines) {
          const existing = state.operations.items.find(
            (row) => row.id === line.itemId,
          );
          expect(existing?.revision ?? 0).toBe(line.expectedItemRevision);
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
        }
        const record: OpsRecord<"purchase"> = {
          id,
          revision,
          updatedAt: at,
          updatedBy: actorId,
          data: {
            date: command.date,
            vendor: command.vendor,
            documentType: command.documentType,
            evidenceId: command.evidenceId,
            reference: command.reference,
            notes: command.notes,
            lines: command.lines.map((line) => ({
              itemId: line.itemId,
              quantity: line.quantity,
              unitPrice: line.unitPrice ?? 0,
            })),
          },
        };
        state.operations.purchases.push(record);
        state.transactions.push({
          entity,
          record: clone(record),
          voided: false,
          priceKnown: command.lines.map((line) => line.unitPrice !== null),
        });
      } else if (command.type === "saveItem") {
        const item = state.operations.items.find(row => row.id === command.id);
        if (!item || item.revision !== command.expectedRevision) return error(route, "40001", 409);
        entity = "item";
        id = item.id;
        revision = ++item.revision;
        item.data = clone(command.data);
        const metadata = state.itemMetadata.find(row => row.itemId === id)!;
        metadata.category = command.category;
      } else if (command.type === "dispatchBatch") {
        if (!state.dispatchBatch || !state.permissions.recipients) return error(route);
        const totals = new Map<string, number>();
        for (const line of command.lines) {
          const item = state.operations.items.find(row => row.id === line.itemId && row.data.active);
          if (item?.revision !== line.expectedItemRevision || !state.recipients.some(row => row.id === line.recipientId))
            return error(route, "40001", 409);
          const total = (totals.get(line.itemId) ?? 0) + line.quantity;
          if (total > stock(state, line.itemId)) return error(route, "23514", 400);
          totals.set(line.itemId, total);
        }
        id = command.id;
        entity = "dispatchBatch";
        for (const line of command.lines) {
          const record: OpsRecord<"movement"> = { id: line.id, revision: 1, updatedAt: at, updatedBy: actorId,
            data: { date: command.date, itemId: line.itemId, learnerId: line.recipientId, kind: "issue", quantity: line.quantity, reason: command.reason } };
          state.operations.movements.push(record);
          state.transactions.push({ entity: "movement", record: clone(record), voided: false });
        }
      } else if (command.type === "dispatch") {
        entity = "movement";
        id = command.id;
        const item = state.operations.items.find(
            (row) => row.id === command.itemId,
          ),
          recipient = state.recipients.find(row => "recipientId" in command
            ? row.id === command.recipientId
            : row.qrToken === command.recipientToken);
        expect(Object.hasOwn(command, "recipientId")).toBe(!Object.hasOwn(command, "recipientToken"));
        if (
          !item ||
          item.revision !== command.expectedItemRevision ||
          !state.permissions.recipients || !recipient ||
          !state.operations.learners.some(row => row.id === recipient.id && row.data.status === "active") ||
          command.quantity > stock(state, item.id)
        )
          return error(route, "22023", 400);
        const record: OpsRecord<"movement"> = {
          id,
          revision,
          updatedAt: at,
          updatedBy: actorId,
          data: {
            date: command.date,
            itemId: item.id,
            learnerId: recipient.id,
            kind: "issue",
            quantity: command.quantity,
            reason: command.reason,
          },
        };
        state.operations.movements.push(record);
        state.transactions.push({
          entity,
          record: clone(record),
          voided: false,
        });
      } else if (
        command.type === "cancel" ||
        command.type === "correctQuantity"
      ) {
        entity = command.entity;
        id = command.id;
        revision = command.expectedRevision + 1;
        const transaction = state.transactions.find(
          (row) => row.entity === entity && row.record.id === id,
        );
        if (
          !transaction ||
          transaction.voided ||
          transaction.record.revision !== command.expectedRevision
        )
          return error(route, "40001", 409);
        const record = transaction.record;
        record.revision = revision;
        if (command.type === "cancel") transaction.voided = true;
        else if (transaction.entity === "purchase")
          transaction.record.data.lines[command.lineIndex!].quantity =
            command.quantity;
        else transaction.record.data.quantity = command.quantity;
        state.operations.purchases = state.transactions
          .filter(
            (
              row,
            ): row is Extract<InventoryTransaction, { entity: "purchase" }> =>
              row.entity === "purchase" && !row.voided,
          )
          .map((row) => clone(row.record));
        state.operations.movements = state.transactions
          .filter(
            (
              row,
            ): row is Extract<InventoryTransaction, { entity: "movement" }> =>
              row.entity === "movement" && !row.voided,
          )
          .map((row) => clone(row.record));
        expect(stock(state)).toBeGreaterThanOrEqual(0);
      } else throw new Error(`Unexpected inventory command: ${command.type}`);
      state.revision++;
      // The inventory read RPC projects only core item, purchase, movement and recipient audit events.
      if (entity !== "reorderIntent" && entity !== "dispatchBatch") state.events.push({
        requestId,
        entity,
        id,
        revision,
        action: command.type,
        actorId,
        at,
        reason: "reason" in command ? command.reason : "",
      });
      const receipt: InventoryReceipt = {
        contractVersion,
        projectId,
        actorId,
        requestId,
        entity,
        id,
        revision,
        qrToken: null,
        ...(command.type === "dispatchBatch" ? { movementIds: command.lines.map(line => line.id) } : {}),
      };
      acknowledgements.set(key, { payload, receipt: clone(receipt) });
      if (holdResponse) {
        holdResponse = false;
        await new Promise<void>((resolve) => {
          heldResponse = resolve;
        });
      }
      if (loseResponse) {
        loseResponse = false;
        return route.abort("failed");
      }
      return ok(route, receipt);
    },
  );
  await page.routeWebSocket(
    `${educationOrigin.replace("https:", "wss:")}/realtime/v1/websocket*`,
    (socket) => {
      socket.onMessage((message) => {
        expect(typeof message).toBe("string");
        const [joinRef, ref, topic, event, payload] = JSON.parse(
          message as string,
        );
        const reply = (response: unknown = {}) =>
          socket.send(
            JSON.stringify([
              joinRef,
              ref,
              topic,
              "phx_reply",
              { status: "ok", response },
            ]),
          );
        if (event === "phx_join") {
          const match = /^realtime:inventory-revision:([^:]+):([^:]+)$/.exec(
            topic,
          );
          expect(match).not.toBeNull();
          expect(match![2]).toBe(actors.a);
          expect(reads.some((read) => read.projectId === match![1])).toBe(true);
          const filter = {
            event: "*",
            schema: "public",
            table: "portal_inventory_revisions",
            filter: `project_id=eq.${match![1]}`,
          };
          expect(payload.config.postgres_changes).toEqual([filter]);
          joins.push({ projectId: match![1], filter });
          activeTopics.set(topic, socket);
          return reply({ postgres_changes: [{ id: 1, ...filter }] });
        }
        if (event === "phx_leave") activeTopics.delete(topic);
        if (["phx_leave", "heartbeat"].includes(event)) reply();
      });
      socket.onClose(() => {
        for (const [topic, value] of activeTopics)
          if (value === socket) activeTopics.delete(topic);
      });
    },
  );
  return {
    documents,
    data,
    reads,
    attempts,
    resolves,
    joins,
    activeTopics,
    deny: (value = true) => {
      denied = value;
    },
    dispatchLookups,
    loseNextResponse: () => {
      loseResponse = true;
    },
    holdNextResponse: () => {
      holdResponse = true;
    },
    responseHeld: () => heldResponse !== null,
    releaseResponse: () => {
      heldResponse?.();
      heldResponse = null;
    },
    holdNextRead: () => {
      holdRead = true;
    },
    readHeld: () => heldRead !== null,
    releaseRead: () => {
      heldRead?.();
      heldRead = null;
    },
    invalidate: (projectId = projects.first) => {
      for (const [topic, socket] of activeTopics)
        if (topic.includes(`:${projectId}:`))
          socket.send(
            JSON.stringify([
              null,
              null,
              topic,
              "postgres_changes",
              {
                ids: [1],
                data: {
                  schema: "public",
                  table: "portal_inventory_revisions",
                  type: "UPDATE",
                  commit_timestamp: at,
                  columns: [],
                  record: {
                    project_id: projectId,
                    revision: data.get(projectId)!.revision,
                  },
                  old_record: {},
                  errors: null,
                },
              },
            ]),
          );
    },
  };
}

async function openInventoryHome(page: Page) {
  // Preserve the requested inventory route through login. The default director
  // dashboard legitimately reads other ledgers, which this fixture must reject.
  await page.goto("/?view=operations-inventory&inventory=home");
  await revealAccount(page);
  await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
  await page
    .getByLabel("비밀번호", { exact: true })
    .fill("synthetic-inventory-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.getByLabel("프로젝트 선택").selectOption(projects.first);
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  expect(new URL(page.url()).searchParams.get("view")).toBe("operations-inventory");
  await expect(page.getByRole("region", { name: "작업 바로가기", exact: true })).toBeInViewport();
}

async function openInventory(page: Page, withStock = true) {
  await openInventoryHome(page);
  if (withStock) {
    await page.getByRole("tab", { name: "물품 대장", exact: true }).click();
    await expect(page.getByRole("button", { name: "전체 목록", exact: true })).toHaveAttribute("aria-pressed", "true");
  }
  await page.locator("#si-tab-items").click();
  await expect(page.locator("#oi-search")).toBeVisible();
}

async function manualScan(
  page: Page,
  value: string,
  kind: "item" | "recipient",
) {
  const input = page.getByLabel(kind === "item" ? "물품 QR·바코드" : "수령인 카드 QR", { exact: true });
  if (!await input.isVisible()) await page.getByRole("button", { name: "스캐너·직접 입력", exact: true }).click();
  await input.fill(value);
  await input.press("Enter");
}

async function expectStock(page: Page, name: string, quantity: number) {
  await page.locator("#si-tab-items").click();
  const row = page
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: new RegExp(name) }) });
  await expect(row.locator(".si-item-stock strong")).toHaveText(
    `${quantity} 개`,
  );
}

function expectNoUnexpected(api: Awaited<ReturnType<typeof mockInventory>>) {
  expect(api.documents.unexpected).toEqual([]);
  expect(api.documents.portal.unexpected).toEqual([]);
  // This route must use the narrow inventory projection, never the full
  // education/learner/contact operations ledger.
  expect(api.documents.portal.operationsReads).toEqual([]);
}

async function expectNamesOnly(surface: Locator, recipients: InventoryRecipient[]) {
  await expect(surface).toBeVisible();
  const visibleLabels = await surface.evaluate(node => [
    node.textContent,
    ...Array.from(node.querySelectorAll("[aria-label], [aria-description], [placeholder], [title]")).flatMap(el =>
      ["aria-label", "aria-description", "placeholder", "title"].map(attr => el.getAttribute(attr))),
  ].join("\n"));
  expect(visibleLabels).not.toMatch(/기관번호|고유번호/);
  for (const recipient of recipients) {
    expect(visibleLabels).not.toContain(recipient.id);
    if (recipient.institutionNumber) expect(visibleLabels).not.toContain(recipient.institutionNumber);
  }
}

test("mobile Back unwinds roster review, recipient selection and quantity without issuing stock", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockInventory(page);
  await openInventory(page, false);
  await page.locator("#si-tab-scan").click();
  await manualScan(page, itemQr(), "item");
  const quantity = page.getByLabel("배부할 수량", { exact: true });
  await quantity.fill("2");
  await page.getByRole("button", { name: "명부에서 수령인 선택", exact: true }).click();
  const recipient = page.getByRole("radio", { name: "SYNTHETIC_PRIVATE_RECIPIENT", exact: true });
  await recipient.check();
  await page.getByRole("button", { name: "배부 내용 확인", exact: true }).click();
  await expect(recipient).toBeHidden();
  await page.goBack();
  await expect(recipient).toBeChecked();
  await page.goBack();
  await expect(quantity).toHaveValue("2");
  await page.goBack();
  await expect(quantity).toBeHidden();
  await expect(page.locator("#si-tab-scan")).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  expect(api.attempts).toEqual([]);
  expectNoUnexpected(api);
});

// Only the initial local file read fails. On retry the same File goes through the
// application's PDF extractor. The repository and the receipt archive are synthetic.
// Hold only the local reader, leaving the preview, file hash and storage untouched.
type LocalReadProbe = { choices: number; clipboard: number };
async function delayLocalReader(page: Page) {
  let reads = 0, resume: (() => void) | undefined;
  await page.exposeFunction("waitForSyntheticRead", async () => {
    const attempt = ++reads;
    if (attempt <= 2) await new Promise<void>(resolve => { resume = resolve; });
    return attempt === 1;
  });
  await page.route(/^http:\/\/127\.0\.0\.1:\d+\/src\/main\.ts(?:\?.*)?$/, async route => {
    const response = await route.fetch({ maxRedirects: 0 });
    const source = await response.text();
    const reader = /readEvidence:\s*createInventoryEvidenceReader\(inventoryReceiptOCR\)/;
    expect(source).toMatch(reader);
    await route.fulfill({ response, body: source.replace(reader,
      'readEvidence: async (...args) => { if (await window.waitForSyntheticRead()) throw new Error("합성 시험 · 문서를 읽지 못했습니다."); return createInventoryEvidenceReader(inventoryReceiptOCR)(...args); }') });
  });
  await page.addInitScript(() => {
    const state: LocalReadProbe = { choices: 0, clipboard: 0 };
    Object.assign(window, { localReadProbe: state });
    document.addEventListener("change", event => {
      if ((event.target as HTMLInputElement).type === "file") state.choices++;
    }, true);
    for (const kind of ["copy", "paste"]) document.addEventListener(kind, () => { state.clipboard++; }, true);
  });
  return {
    count: () => reads,
    async release() {
      await expect.poll(() => !!resume).toBe(true);
      const next = resume;
      resume = undefined;
      next?.();
    },
  };
}

async function expectUncovered(control: Locator) {
  await expect.poll(() => control.evaluate(el => {
    const box = el.getBoundingClientRect();
    const center = box.left + box.width / 2;
    return box.width > 0 && box.height > 0 && [box.top + 2, box.bottom - 2].every(y =>
      el.contains(document.elementFromPoint(center, y)));
  })).toBe(true);
}

test("내장 판독을 키보드로 취소하면 늦은 응답은 초안을 바꾸지 않고 같은 문서를 다시 읽는다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const api = await mockInventory(page);
  const reader = await delayLocalReader(page);
  await openInventoryHome(page);
  await page.locator("#si-tab-receive").click();
  const sources = page.locator(".si-evidence-source-action");
  await expect(sources).toHaveCount(3);
  for (const source of await sources.all()) await expectUncovered(source);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "문서 파일 선택", exact: true }).click();
  await (await chooser).setFiles({ name: "합성-판독취소.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) });
  const status = page.locator("#si-reader-status");
  const cancel = page.locator("#si-cancel-evidence");
  await expectUncovered(cancel);
  await expect.poll(reader.count).toBe(1);
  await cancel.focus();
  await page.keyboard.press("Enter");
  await expect(status).toContainText("판독 취소");
  const again = page.locator("#oi-run-ocr");
  await expect(again).toBeFocused();
  await expectUncovered(again);
  await reader.release();
  await again.click();
  await expect(status).toContainText("내장 판독 중");
  await reader.release();
  await expect(page.locator("#si-ready-title")).toBeFocused({ timeout: 18000 });
  await page.getByRole("button", { name: "검수표 수정", exact: true }).press("Enter");
  await expect(page.getByLabel("물품명", { exact: true })).toHaveValue("SYNTHETIC_PDF_ITEM", { timeout: 18000 });
  await expect(page.getByText("합성 시험 · 문서를 읽지 못했습니다.", { exact: true })).toHaveCount(0);
  await expect(page.locator("#si-receipt-heading")).toBeFocused();
  expect(reader.count()).toBe(2);
  expect(api.attempts).toHaveLength(0);
  expectNoUnexpected(api);
});

for (const [width, height] of [[1366, 768], [360, 640]]) {
  test("내장 판독 재시도부터 직접 입고와 같은 대장 행 복귀까지 " + width, async ({ page, context }, info) => {
    test.setTimeout(65_000);
    await page.setViewportSize({ width, height });
    const api = await mockInventory(page);
    const file = { name: "합성-내장명세.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
    const archive = await mockReceiptArchive(page, file, educationOrigin, projects.first, actors.a, at);
    const reader = await delayLocalReader(page);
    await openInventoryHome(page);
    await page.locator("#si-tab-receive").click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "문서 파일 선택", exact: true }).click();
    await (await chooser).setFiles(file);
    await expect(page.locator("#si-reader-status")).toContainText("내장 판독 중");
    await expectUncovered(page.locator("#si-cancel-evidence"));
    await reader.release();
    const retry = page.locator("#oi-run-ocr");
    await expect(retry).toBeFocused();
    await expectUncovered(retry);
    await expect(page.getByText("합성 시험 · 문서를 읽지 못했습니다.", { exact: true })).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("retry.png") });
    await retry.dblclick();
    await expect(page.locator("#si-reader-status")).toContainText("내장 판독 중");
    await reader.release();
    await expect(page.locator("#si-ready-title")).toBeFocused({ timeout: 18000 });
    await page.getByRole("button", { name: "검수표 수정", exact: true }).click();
    const first = page.locator(".si-receipt-line").first();
    await expect(first.getByLabel("물품명", { exact: true })).toHaveValue("SYNTHETIC_PDF_ITEM", { timeout: 18000 });
    await expect(page.locator("#si-receipt-heading")).toBeFocused();
    await expectUncovered(page.locator("#si-receipt-heading"));
    await expect(first).toContainText(/1쪽\s*\d+행/);
    const unit = first.getByLabel("단위", { exact: true });
    await expect(unit).toHaveValue("개");
    await expect(unit).toHaveAccessibleDescription("기본값 · 수정 가능");
    await expectUncovered(unit);
    await page.screenshot({ path: info.outputPath("review.png") });
    expect(context.pages()).toHaveLength(1);
    expect(await page.evaluate(() => (window as unknown as { localReadProbe: LocalReadProbe }).localReadProbe))
      .toEqual({ choices: 1, clipboard: 0 });
    expect(reader.count()).toBe(2);
    await goToReceiptConfirmation(page);
    const post = page.getByRole("button", { name: "라벨 없이 입고 확정", exact: true });
    await expect(post).toBeDisabled();
    await expect(page.getByLabel(/실수령 단위$/)).toHaveCount(0);
    await page.locator("#oi-purchase-confirm").check();
    expect(api.attempts).toHaveLength(0);
    expect(archive.steps).toEqual([]);
    await post.evaluate(el => el.scrollIntoView({ block: "center" }));
    await expectUncovered(post);
    api.holdNextResponse();
    try {
      await post.dblclick();
      await expect.poll(api.responseHeld).toBe(true);
      await expect(post).toBeDisabled();
      await expect(page.locator("#si-saved-ledger")).toHaveCount(0);
      expect(api.attempts).toHaveLength(1);
    } finally { api.releaseResponse(); }
    const jump = page.locator("#si-saved-ledger");
    await expect(page.locator("#si-receipt-saved")).toBeFocused();
    await expectUncovered(jump);
    expect(archive.steps).toEqual(["prepare", "upload", "commit"]);
    const command = api.attempts[0].command;
    expect(command).toMatchObject({ type: "receive", evidenceId: archive.itemId,
      lines: [{ item: { name: "SYNTHETIC_PDF_ITEM", unit: "개" }, quantity: 3 }] });
    if (command.type !== "receive") throw Error("No receipt");
    await page.screenshot({ path: info.outputPath("saved.png") });
    await jump.click();
    const ledger = page.locator("#si-panel-stock");
    const row = ledger.locator('tbody[data-item-id="' + command.lines[0].itemId + '"]');
    const name = row.locator(".si-stock-item > summary");
    await expect(name).toBeFocused();
    await expectUncovered(name);
    await expect(row.locator(".si-stock-item-qty")).toContainText(/3\s*개/);
    const preview = row.getByRole("button", { name: "라벨 확인", exact: true });
    const dispatch = row.getByRole("button", { name: "배부 입력", exact: true });
    for (const action of [preview, dispatch]) {
      await expectUncovered(action);
      expect(await action.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: info.outputPath("ledger.png") });
    const downloads: string[] = [];
    page.on("download", file => downloads.push(file.suggestedFilename()));
    // Use the same ledger-to-ledger click boundary as the saved synthetic baseline.
    const counter = await page.evaluateHandle(() => {
      const counts = { clicks: 0 };
      document.addEventListener("click", event => {
        if (event.target instanceof Element && event.target.closest("button,summary,label,[role=tab]")) counts.clicks++;
      }, true);
      return counts;
    });
    await preview.click();
    const review = page.getByRole("dialog", { name: "라벨 출력 대상 확인" });
    await expect(review.locator("tbody tr")).toHaveCount(1);
    await expect(review).toContainText("SYNTHETIC_PDF_ITEM");
    await expect(review).toContainText(/3\s*개/);
    await expect(review).toContainText(/이 물품만 1종/);
    await expect(review.locator(".si-product-copies")).toHaveValue("1");
    await page.screenshot({ path: info.outputPath("single-label.png") });
    await review.getByRole("button", { name: /확인 닫기$/ }).click();
    await expect(preview).toBeFocused();
    await expectUncovered(preview);
    await expectUncovered(dispatch);
    expect(downloads).toHaveLength(0);
    const labelClicks = await counter.evaluate(counts => counts.clicks);
    await dispatch.click();
    await expect(page.locator(".si-ledger-dispatch-lines")).toContainText("SYNTHETIC_PDF_ITEM");
    await page.getByRole("button", { name: "대장으로 돌아가기", exact: true }).click();
    const dispatchClicks = await counter.evaluate(counts => counts.clicks) - labelClicks;
    await counter.dispose();
    await info.attach("ledger-actions", { body: JSON.stringify({ width, height, labelClicks, dispatchClicks }), contentType: "application/json" });
    expect({ labelClicks, dispatchClicks }).toEqual({ labelClicks: 2, dispatchClicks: 2 });
    await expect(name).toBeFocused();
    await expectUncovered(name);
    await expect(row.getByRole("checkbox")).toBeChecked();
    expect(api.attempts).toHaveLength(1);
    expectNoUnexpected(api);
  });
}

test("reads once on inventory entry and once on a stale return without listening or polling while open", async ({ page }) => {
  const api = await mockInventory(page);
  await openInventory(page);
  await expect(page.locator(".si-checked-at")).toContainText("마지막 확인");
  expect(api.reads).toHaveLength(1);
  expect(api.activeTopics.size).toBe(0);
  await page.clock.install();
  await page.clock.fastForward(16 * 60_000);
  expect(api.reads).toHaveLength(1);
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => api.reads.length).toBe(2);
  await expect(page.locator("#oi-refresh")).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.locator("#oi-refresh").click();
  await expect.poll(() => api.reads.length).toBe(3);
  await expect(page.locator("#oi-refresh")).toBeEnabled();
  expect(api.activeTopics.size).toBe(0);
  expectNoUnexpected(api);
});

test("anonymous inventory entry never requests or displays private stock or recipients", async ({
  page,
}) => {
  const api = await mockInventory(page);
  await page.goto("/?view=operations-inventory");
  await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeVisible({ timeout: 15_000 });
  const home = new URL(page.url()).searchParams;
  expect(home.get("view")).toBe("account");
  expect(home.has("inventory")).toBe(false);
  await expect(page.locator("#operations-inventory")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE");
  await page.goto("/?view=operations-inventory&inventory=unknown");
  await expect(page.locator("#login-form")).toBeVisible();
  await expect(page.locator("#operations-inventory, #oi-receipt-file, #smart-inventory-camera")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("inventory")).toBe(false);
  for (const tab of ["home", "stock", "receive"]) {
    await page.goto("/?view=operations-inventory&inventory=" + tab);
    await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("inventory")).toBe(tab);
    await expect(page.locator("#operations-inventory")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE");
  }
  await page.goto("/?view=operations-inventory&inventory=scan");
  await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("로그인 후 물품 배부 화면을 엽니다.", { exact: true })).toBeVisible();
  expect((await cameraState(page)).attempts).toBe(0);
  expect(new URL(page.url()).searchParams.get("inventory")).toBe("scan");
  await expect(page.locator("#si-tab-scan")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE");
  await expect(page.locator("#oi-receipt-file")).toHaveCount(0);
  expect(api.reads).toEqual([]);
  expect(api.resolves).toEqual([]);
  expect(api.attempts).toEqual([]);
  expect(api.joins).toEqual([]);
  expectNoUnexpected(api);
});

test("a bookmarked history tab returns to the same workspace after login and project selection", async ({ page }) => {
  const api = await mockInventory(page);
  await page.goto("/?view=operations-inventory&inventory=history&release=62");
  await expect(page.getByText("계정과 프로젝트 확인 후 최근 입출고 화면을 엽니다.")).toBeVisible();
  await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
  await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-inventory-fixture-password");
  await page.getByRole("button", { name: "로그인", exact: true }).click();
  await page.getByLabel("프로젝트 선택").selectOption(projects.first);
  await expect(page.locator("#si-tab-history")).toHaveAttribute("aria-selected", "true");
  expect(new URL(page.url()).searchParams.get("inventory")).toBe("history");
  expect(api.attempts).toEqual([]);
  expectNoUnexpected(api);
});

test("eleven selected items download as ten plus one in both rack and product sheets", async ({ page }) => {
  const api = await mockInventory(page);
  const state = api.data.get(projects.first)!;
  const seed = state.operations.items[0];
  seed.data.name = "합성 물품 0";
  for (let index = 1; index < 11; index++) {
    const record = clone(seed);
    record.id = `81000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    record.data.name = `합성 물품 ${index}`;
    state.operations.items.push(record);
    state.itemMetadata.push({ itemId: record.id, category: "운영 > 사무 > 문구" });
  }
  await openInventory(page);
  const selected = page.getByRole("checkbox", { name: /라벨 선택$/ });
  await expect(selected).toHaveCount(11);
  for (const checkbox of await selected.all()) await checkbox.check();
  await page.getByRole("button", { name: /출력 대상 확인/ }).click();
  await page.locator("#si-selected-product-option").check();
  const file = page.waitForEvent("download");
  await page.locator("#oi-print").click();
  await expectInventorySheets(await downloadedBytes(await file), [
    { kind: "rack", items: 10 }, { kind: "rack", items: 1 },
    { kind: "product", items: 10 }, { kind: "product", items: 1 },
  ]);
  expect(api.attempts).toEqual([]);
  expectNoUnexpected(api);
});

function addPencilStock(state: InventorySnapshot) {
  const secondItem = clone(state.operations.items[0]);
  secondItem.id = "81000000-0000-4000-8000-000000000022";
  secondItem.data.name = "SYNTHETIC_연필";
  state.operations.items.push(secondItem);
  state.itemMetadata.push({ itemId: secondItem.id, category: "운영 > 사무 > 문구" });
  const purchase = clone(state.operations.purchases[0]);
  purchase.id = "84000000-0000-4000-8000-000000000022";
  purchase.data.date = "2026-11-11";
  purchase.data.lines = [{ itemId: secondItem.id, quantity: 9, unitPrice: 50 }];
  state.operations.purchases.push(purchase);
  state.transactions.push({ entity: "purchase", record: clone(purchase), voided: false, priceKnown: [true] });
  return secondItem;
}

for (const mobile of [false, true]) {
  const viewport = mobile ? "mobile" : "desktop";
  test(`stock hierarchy can be edited, folded, inspected and sorted without changing balances (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page);
    const state = api.data.get(projects.first)!;
    const secondItem = addPencilStock(state);

    await openInventory(page);
    const row = page.getByRole("row").filter({ hasText: "SYNTHETIC_PRIVATE_FIRST_ITEM" });
    await row.getByRole("button", { name: "수정", exact: true }).click();
    await page.locator("#oi-item-gwan").fill("운영");
    await page.locator("#oi-item-hang").fill("사무");
    await page.locator("#oi-item-mok").fill("문구");
    await page.getByRole("button", { name: "수정 저장", exact: true }).click();
    await expect.poll(() => api.attempts.length).toBe(1);
    expect(api.attempts[0].command).toMatchObject({
      type: "saveItem", id: itemId, expectedRevision: 1, category: "운영 > 사무 > 문구",
    });
    await page.locator("#si-items-columns").click();
    await expect(row.locator('[data-sheet-column="category"]')).toHaveText("운영 > 사무 > 문구");
    await page.locator("#si-tab-stock").click();
    await page.getByRole("button", { name: "지출분류별", exact: true }).click();
    const gwan = page.locator(".si-stock-gwan > summary").filter({ hasText: "운영" });
    const hang = page.locator(".si-stock-hang > summary").filter({ hasText: "사무" });
    const itemSummaries = page.locator(".si-stock-item > summary");
    if (!(await hang.isVisible())) await gwan.click();
    if (!(await itemSummaries.first().isVisible())) await hang.click();
    await expect(itemSummaries).toHaveCount(2);
    await hang.click();
    await expect(itemSummaries.first()).toBeHidden();
    await hang.click();
    await gwan.click();
    await expect(hang).toBeHidden();
    await gwan.click();
    await expect(hang).toBeVisible();
    await page.getByRole("button", { name: "전체 목록", exact: true }).click();
    for (const [order, firstItem] of [
      ["stock-asc", "SYNTHETIC_PRIVATE_FIRST_ITEM"], ["stock-desc", "SYNTHETIC_연필"],
      ["price-asc", "SYNTHETIC_연필"], ["price-desc", "SYNTHETIC_PRIVATE_FIRST_ITEM"],
      ["recent", "SYNTHETIC_PRIVATE_FIRST_ITEM"], ["oldest", "SYNTHETIC_연필"],
    ]) {
      await page.locator("#si-stock-order").selectOption(order);
      await expect(itemSummaries.first()).toContainText(firstItem);
    }
    await page.getByRole("button", { name: "지출분류별", exact: true }).click();
    await expect(gwan).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("stock-categories.png") });
    await page.locator("#si-stock-search").fill("연필");
    await expect(itemSummaries).toHaveCount(1);
    const pencil = itemSummaries.first();
    await pencil.focus();
    await page.keyboard.press("Enter");
    await expect(pencil.locator("..")).toHaveAttribute("open", "");
    const detail = page.locator(`tbody.si-stock-row[data-item-id="${secondItem.id}"] .si-stock-detail`);
    await expect(detail).toBeVisible();
    await expect(detail).toContainText("시험 선반");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(api.attempts).toHaveLength(1);
    expect(stock(state)).toBe(5);
    expect(stock(state, secondItem.id)).toBe(9);
    expectNoUnexpected(api);
  });

  test(`the rack and product PDF actions print only the two chosen items without changing stock (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page);
    const state = api.data.get(projects.first)!;
    const secondItem = addPencilStock(state);
    await openInventory(page, false);
    await page.getByRole("checkbox", { name: "SYNTHETIC_PRIVATE_FIRST_ITEM 라벨 선택", exact: true }).check();
    await page.getByRole("checkbox", { name: "SYNTHETIC_연필 라벨 선택", exact: true }).check();
    await page.getByRole("button", { name: /출력 대상 확인/ }).click();
    const copies = page.getByRole("spinbutton", { name: "SYNTHETIC_PRIVATE_FIRST_ITEM 부착용 매수" });
    await copies.fill("100");
    await expect(page.getByRole("alert")).toContainText("합계 100매");
    await expect(page.locator("#si-selected-product-pdf")).toBeDisabled();
    await expect(page.locator("#oi-print")).toBeEnabled();
    await page.locator("#si-selected-product-option").check();
    await expect(page.locator("#oi-print")).toBeDisabled();
    await page.locator("#si-selected-product-option").uncheck();
    await copies.fill("10");
    await expect(page.locator(".si-product-copy-total")).toHaveText("11매 · A4 2쪽");
    const selectedLabels = page.waitForEvent("download");
    await page.locator("#oi-print").click();
    await expectInventorySheets(await downloadedBytes(await selectedLabels), [{ kind: "rack", items: 2 }]);
    const productLabels = page.waitForEvent("download");
    await page.locator("#si-selected-product-pdf").click();
    await expectInventorySheets(await downloadedBytes(await productLabels), [
      { kind: "product", items: 10, distinctItems: 1 }, { kind: "product", items: 1 },
    ]);
    expect(api.attempts).toHaveLength(0);
    expect(stock(state)).toBe(5);
    expect(stock(state, secondItem.id)).toBe(9);
    expectNoUnexpected(api);
  });

  test(`blank A4 inventory forms download from an empty ledger without writing stock (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page);
    const state = api.data.get(projects.first)!;
    state.operations.items = [];
    state.operations.purchases = [];
    state.itemMetadata = [];
    state.transactions = [];
    await openInventory(page, false);
    await page.getByText("빈 양식 PDF", { exact: true }).click();
    for (const kind of ["rack", "product"] as const) {
      const download = page.waitForEvent("download");
      await page.locator(`#si-empty-${kind}-pdf`).click();
      await expectInventorySheets(await downloadedBytes(await download), [{ kind, items: 0 }]);
    }
    expect(api.attempts).toEqual([]);
    expect(state.operations.items).toEqual([]);
    expectNoUnexpected(api);
  });

  test(`an authorized QR shortcut and reload automatically open one camera and release it on exit (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page);
    let authorizedHome = false;
    const homeReads: string[] = [];
    const homeResponses = [
      { rpc: "portal_institution_calendar_read_v1", payload: {
        p_project_id: projects.first, p_expected_actor_id: actors.a,
        p_from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), p_to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }, response: { projectId: projects.first, actorId: actors.a, canManage: false, events: [] } },
      { rpc: "portal_leave_read_v4", payload: { p_project_id: projects.first, p_expected_actor_id: actors.a }, response: {
        contractVersion: "leave-2", directoryApplicant: null, directoryContact: null, projectId: projects.first, actorId: actors.a, initialized: true,
        canInitialize: false, canManage: false, canReview: false, approvers: [], managerIds: [], profiles: [], grants: [], requests: [], events: [],
      } },
      { rpc: "portal_attendance_today_count", payload: { p_project_id: projects.first, p_actor_id: actors.a }, response: 0 },
      { rpc: "portal_operations_read", payload: { p_project_id: projects.first, p_expected_actor_id: actors.a }, response: {
        contractVersion: "operations-ledger-1", projectId: projects.first, role: "operator",
        programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [],
      } },
    ];
    // These reads belong to the authorized director home, never QR inventory.
    for (const { rpc, payload, response } of homeResponses) {
      await page.route(`${educationOrigin}/rest/v1/rpc/${rpc}`, route => {
        expect(authorizedHome, `${rpc} is only allowed during the home visit`).toBe(true);
        expect(new URL(page.url()).searchParams.get("view")).toBe("home");
        const request = route.request(), token = request.headers().authorization?.replace(/^Bearer /i, "");
        expect(request.method()).toBe("POST");
        expect(token).toBeTruthy();
        expect(JSON.parse(Buffer.from(token!.split(".")[1], "base64url").toString()).sub).toBe(actors.a);
        expect(request.postDataJSON()).toEqual(payload);
        homeReads.push(rpc);
        return route.fulfill({ json: response });
      });
    }
    if (mobile) {
      // A staff member assigned to one institution can resume directly after each launch.
      await page.route(`${educationOrigin}/rest/v1/portal_memberships?**`, route =>
        route.fulfill({ json: [{ project_id: projects.first, role: "coordinator" }] }));
    }
    await page.goto("/?view=operations-inventory&inventory=scan");
    await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
    await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-inventory-fixture-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    if (!mobile) await page.getByLabel("프로젝트 선택").selectOption(projects.first);
    const scan = page.locator("#si-tab-scan");
    await expect(scan).toHaveAttribute("aria-selected", "true");
    const camera = page.locator("#smart-inventory-camera");
    await expect(camera).toBeVisible();
    await expect.poll(() => cameraState(page)).toEqual({ attempts: 1, started: 1, stopped: 0, active: 1 });
    await expect(page.locator("#si-dispatch-quantity")).toHaveCount(0);
    await page.reload();
    if (!mobile) {
      await expect(page.locator("#si-tab-scan")).toHaveCount(0);
      await page.getByLabel("프로젝트 선택").selectOption(projects.first);
    }
    await expect(scan).toHaveAttribute("aria-selected", "true");
    await expect(camera).toBeVisible();
    await expect.poll(() => cameraState(page)).toEqual({ attempts: 1, started: 1, stopped: 0, active: 1 });
    if (mobile) await expect(page.getByRole("button", { name: "스캐너·직접 입력" })).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath("direct-scan.png") });
    await page.getByRole("button", { name: "휴대폰 바로가기", exact: true }).click();
    const shortcut = page.getByRole("dialog", { name: "휴대폰 바로가기", exact: true });
    await expect(shortcut.getByRole("link")).toHaveAttribute("href", "?view=operations-inventory&inventory=scan");
    await expect.poll(async () => (await cameraState(page)).active).toBe(0);
    await shortcut.press("Escape");
    await expect(shortcut).toHaveCount(0);
    await expect.poll(() => cameraState(page)).toEqual({ attempts: 2, started: 2, stopped: 1, active: 1 });
    await page.getByRole("button", { name: "카메라 닫기", exact: true }).click();
    await page.getByRole("button", { name: "수령인 QR 발급·인쇄", exact: true }).click();
    const recipients = page.getByRole("dialog", { name: "수령인 QR 발급·인쇄", exact: true });
    const recipientSearch = recipients.getByLabel("수령인 찾기");
    await expect(recipientSearch).toBeVisible();
    await expect(recipients).toContainText("SYNTHETIC_PRIVATE_RECIPIENT");
    await expectNamesOnly(recipients, api.data.get(projects.first)!.recipients);
    await recipientSearch.fill("TEST-ONLY-11");
    await expect(recipients.locator("li")).toHaveCount(0);
    await recipientSearch.fill("SYNTHETIC_PRIVATE_RECIPIENT");
    await expect(recipients.locator("li")).toHaveCount(1);
    await recipients.press("Escape");
    await expect(recipients).toHaveCount(0);
    await page.locator("#si-tab-stock").click();
    await expect.poll(() => cameraState(page)).toEqual({ attempts: 2, started: 2, stopped: 2, active: 0 });
    await expect(page.locator("#si-tab-stock")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => new URL(page.url()).searchParams.get("inventory")).toBe("stock");
    expect(homeReads).toEqual([]);
    expectNoUnexpected(api);
    authorizedHome = true;
    await goTo(page, "안내");
    const homeShortcut = page.locator("[data-inventory-quick-scan]");
    await expect(homeShortcut).toHaveAttribute("href", "?view=operations-inventory&inventory=scan");
    await expect(page.locator("[data-director-leave-status]")).toBeEmpty();
    await expect(page.locator("[data-director-leave-status]")).toBeHidden();
    await expect(page.locator("[data-director-attendance]")).toHaveText("0명");
    expect(new Set(homeReads)).toEqual(new Set(homeResponses.map(row => row.rpc)));
    const finishedHomeReads = [...homeReads];
    await homeShortcut.click();
    await expect(scan).toHaveAttribute("aria-selected", "true");
    authorizedHome = false;
    expect(homeReads).toEqual(finishedHomeReads);
    await expect.poll(() => cameraState(page)).toEqual({ attempts: 3, started: 3, stopped: 2, active: 1 });
    expect(api.attempts).toEqual([]);
    expect(api.resolves).toEqual([]);
    expectNoUnexpected(api);
  });

  test(`actual inventory receipt review waits for confirmation and acknowledgement, then downloads A4 labels and preserves correction history (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page),
      downloads: string[] = [];
    page.on("download", (download) => {
      downloads.push(download.suggestedFilename());
    });
    await openInventory(page);
    await page.locator("#oi-new-purchase").click();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    await pasteInventoryEvidence(page,
      "분류,물품명,규격,수량,취득일,단위,단가\n사무용품,SYNTHETIC_RECEIPT_SOURCE,A5,3,2026-11-12,개,",
    );
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
    await expect(page.locator("#oi-purchase-confirm")).not.toBeVisible();
    await expect(page.getByLabel("물품명", { exact: true })).toHaveValue(
      "SYNTHETIC_RECEIPT_SOURCE",
    );
    await expect(page.getByLabel("단가(선택)", { exact: true })).toHaveValue(
      "",
    );
    await page
      .getByLabel("물품명", { exact: true })
      .fill("SYNTHETIC_REVIEWED_RECEIPT");
    await page.locator("#oi-purchase-vendor").fill("SYNTHETIC_REVIEW_VENDOR");
    await goToReceiptConfirmation(page);
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "confirm");
    await page.locator("#oi-purchase-confirm").check();
    await page.getByRole("button", { name: "검수표 수정", exact: true }).click();
    await page.getByLabel("수량", { exact: true }).fill("4");
    await goToReceiptConfirmation(page);
    await expect(page.locator("#oi-purchase-confirm")).not.toBeChecked();
    await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })).toBeDisabled();
    expect(api.attempts).toEqual([]);
    expect(downloads).toEqual([]);
    expect(api.documents.commands).toEqual([]);
    const productOption = page.locator("#si-receive-product-option");
    await expect(productOption).not.toBeChecked();
    if (mobile) await productOption.check();
    await page.locator("#oi-purchase-confirm").check();
    api.holdNextResponse();
    await page
      .getByRole("button", { name: "등록 · QR 라벨 받기", exact: true })
      .click();
    await expect.poll(api.responseHeld).toBe(true);
    expect(api.attempts).toHaveLength(1);
    expect(downloads).toEqual([]);
    const command = api.attempts[0].command;
    expect(command).toMatchObject({
      type: "receive",
      date: "2026-11-12",
      vendor: "SYNTHETIC_REVIEW_VENDOR",
      evidenceId: null,
      lines: [
        {
          category: "사무용품",
          quantity: 4,
          unitPrice: null,
          item: { name: "SYNTHETIC_REVIEWED_RECEIPT", spec: "A5" },
        },
      ],
    });
    expect(command.type).toBe("receive");
    const createdItemId = (
      command as Extract<InventoryCommand, { type: "receive" }>
    ).lines[0].itemId;
    expect(stock(api.data.get(projects.first)!, createdItemId)).toBe(4);
    const download = page.waitForEvent("download");
    api.releaseResponse();
    const rackSheet = { kind: "rack", items: 1 } as const;
    const productSheet = { kind: "product", items: 1 } as const;
    await expectInventorySheets(await downloadedBytes(await download), mobile ? [rackSheet, productSheet] : [rackSheet]);
    await expect(page.locator("#si-notice")).toContainText(
      "입고 저장과 A4 라벨 PDF",
    );
    await expectStock(page, "SYNTHETIC_REVIEWED_RECEIPT", 4);
    await page.locator("#si-receipt-product-option").check();
    const reprint = page.waitForEvent("download");
    await page.locator("#si-receipt-rack-pdf").click();
    await expectInventorySheets(await downloadedBytes(await reprint), [
      { kind: "rack", items: 1 }, { kind: "product", items: 1 },
    ]);
    await page.screenshot({
      path: test.info().outputPath(`smart-inventory-route-${viewport}.png`),
      fullPage: true,
    });
    expect(downloads).toHaveLength(2);
    expect(api.attempts).toHaveLength(1);
    await page.locator("#si-tab-history").click();
    const history = page.getByRole("row").filter({ hasText: "SYNTHETIC_REVIEW_VENDOR" });
    await page.getByLabel("입출고 전표 찾기").fill("SYNTHETIC_REVIEW_VENDOR");
    await history.getByRole("button", { name: "전표 보기" }).click();
    const detail = page.getByRole("dialog", { name: "입출고 전표 상세" });
    await expect(detail).toContainText("단가 미기재");
    await detail
      .getByRole("button", { name: "수량 수정", exact: true })
      .click();
    await page.getByLabel("수정 수량", { exact: true }).fill("6");
    await page
      .getByLabel("정정 사유", { exact: true })
      .fill("SYNTHETIC_COUNT_CORRECTION");
    await page
      .getByRole("button", { name: "수량 수정·보유 수량 재계산", exact: true })
      .click();
    await expect(history).toContainText("버전 2");
    expect(api.attempts[1].command).toMatchObject({
      type: "correctQuantity",
      entity: "purchase",
      expectedRevision: 1,
      lineIndex: 0,
      quantity: 6,
      reason: "SYNTHETIC_COUNT_CORRECTION",
    });
    await expectStock(page, "SYNTHETIC_REVIEWED_RECEIPT", 6);
    await page.locator("#si-tab-history").click();
    await history.getByRole("button", { name: "전표 보기" }).click();
    await detail.getByRole("button", { name: "입고 건 전체 취소·원복", exact: true }).click();
    const cancel = page.getByRole("dialog", { name: "전표 취소 확인" });
    await expect(cancel.getByRole("button", { name: "취소·원복 확정" })).toBeDisabled();
    expect(api.attempts).toHaveLength(2);
    await cancel.getByRole("textbox", { name: "취소 사유" }).fill("SYNTHETIC_REVERSE_RECEIPT");
    if (mobile) await page.emulateMedia({ reducedMotion: "reduce" });
    await cancel.getByRole("button", { name: "취소·원복 확정" }).click();
    const notice = page.locator("#si-notice[role=status]");
    await expect(notice).toContainText("취소와 수량 복원을 확인했습니다. 원래 기록과 처리 이력은 보존됩니다.");
    const shownAt = Date.now();
    await expect(detail).toContainText("취소됨");
    await expect(detail.getByRole("button", { name: "수량 수정", exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(history).toContainText("취소됨");
    await expect(history).toContainText("버전 3");
    await expect(notice).toBeVisible();
    await expect(notice).toHaveCSS("position", "fixed");
    await expect(notice).toBeInViewport({ ratio: 1 });
    expect(await notice.evaluate(el => el.getBoundingClientRect().bottom / innerHeight)).toBeGreaterThan(0.8);
    const panelTop = () => page.locator("#si-panel-history").evaluate(el => el.getBoundingClientRect().top + scrollY);
    const topWithNotice = await panelTop();
    await expect(notice).toBeHidden({ timeout: 5_000 });
    expect(Date.now() - shownAt).toBeGreaterThan(3_000);
    expect(await panelTop()).toBeCloseTo(topWithNotice, 0);
    expect(api.attempts[2].command).toMatchObject({
      type: "cancel",
      entity: "purchase",
      reason: "SYNTHETIC_REVERSE_RECEIPT",
      expectedRevision: 2,
    });
    await expectStock(page, "SYNTHETIC_REVIEWED_RECEIPT", 0);
    expect(
      api.data.get(projects.first)!.events.map((event) => event.action),
    ).toEqual(["receive", "correctQuantity", "cancel"]);
    expect(downloads).toHaveLength(2);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expectNoUnexpected(api);
  });

  test(`QR camera fallback, retry and real QR frames complete exactly one dispatch (${viewport})`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page, mobile ? "NotFoundError" : "NotAllowedError");
    await openInventory(page);
    await page.locator("#si-tab-scan").click();
    await expect(page.locator("#smart-inventory-camera")).toBeHidden();
    expect((await cameraState(page)).attempts).toBe(0);
    await page.getByRole("button", { name: "카메라 열기", exact: true }).click();
    const retry = page.getByRole("button", { name: "카메라 다시 시도", exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByLabel("물품 QR·바코드", { exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "스캐너·직접 입력" })).toHaveAttribute("aria-expanded", "false");
    api.holdNextRead();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(api.readHeld).toBe(true);
    api.releaseRead();
    await expect(retry).toBeEnabled();
    await manualScan(page, itemQr(projects.second), "item");
    await expect(page.locator("#si-notice")).toContainText("다른 프로젝트");
    expect(await cameraState(page)).toEqual({ attempts: 1, started: 0, stopped: 0, active: 0 });
    expect(api.attempts).toEqual([]);
    await page.evaluate(() => { (window as unknown as CameraWindow).inventoryCameraProbe.failure = null; });
    await retry.click();
    await expect.poll(async () => (await cameraState(page)).active).toBe(1);
    await showCameraCode(page, itemQr());
    const quantity = page.getByRole("dialog", { name: "불출 수량 확인", exact: true });
    await expect(quantity).toBeVisible();
    await expect.poll(async () => (await cameraState(page)).active).toBe(0);
    await expect(quantity.getByRole("button", { name: "수량 줄이기" })).toBeDisabled();
    await quantity.getByRole("button", { name: "수량 늘리기" }).click();
    await expect(quantity.getByLabel("배부할 수량")).toHaveValue("2");
    expect(api.attempts).toEqual([]);
    await quantity.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
    await expect.poll(async () => (await cameraState(page)).active).toBe(1);
    await showCameraCode(page, recipientQr());
    await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
    expect(await cameraState(page)).toEqual({ attempts: 3, started: 2, stopped: 2, active: 0 });
    expect(api.resolves.map(row => row.kind)).toEqual(["item", "recipient"]);
    expect(api.attempts.map(row => row.command.type)).toEqual(["dispatch"]);
    expect(stock(api.data.get(projects.first)!)).toBe(3);
    expectNoUnexpected(api);
  });

  test(`actual two-step QR dispatch rejects wrong scope and kind, retries one immutable uncertain request and cancels once (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page);
    await openInventory(page);
    await page.locator("#si-tab-scan").click();
    await manualScan(page, recipientQr(), "item");
    await expect(page.locator("#si-notice")).toContainText("먼저 물품 QR");
    await manualScan(page, itemQr(projects.second), "item");
    await expect(page.locator("#si-notice")).toContainText("다른 프로젝트");
    expect(api.resolves).toEqual([]);
    expect(api.attempts).toEqual([]);
    await manualScan(page, itemQr(), "item");
    await expect(page.locator(".si-live-stock strong")).toHaveText("5개");
    await page.getByRole("button", { name: "물품 다시 스캔", exact: true }).click();
    await manualScan(page, itemBarcode, "item");
    await expect(page.locator(".si-live-stock strong")).toHaveText("5개");
    expect(api.resolves.at(-1)).toEqual({ projectId: projects.first, kind: "item", value: itemBarcode });
    const quantityDialog = page.getByRole("dialog", { name: "불출 수량 확인" });
    await quantityDialog.getByLabel("배부할 수량").fill("6");
    await expect(quantityDialog.getByRole("button", { name: "수령인 스캔으로 배부 확정" })).toBeDisabled();
    await quantityDialog.getByLabel("배부할 수량").fill("2");
    await expect(quantityDialog).toContainText("배부 후 예상 수량 3 개");
    await page
      .getByRole("button", { name: "수령인 스캔으로 배부 확정", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "수령인 QR 스캔",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByLabel("수령인 카드 QR", { exact: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "스캐너·직접 입력", exact: true })).toHaveAttribute("aria-expanded", "true");
    await manualScan(page, itemQr(), "recipient");
    await expect(page.locator("#si-notice")).toContainText("수령인 QR을 스캔");
    await manualScan(page, recipientQr(projects.second), "recipient");
    await expect(page.locator("#si-notice")).toContainText("다른 프로젝트");
    expect(api.resolves).toHaveLength(2);
    expect(api.attempts).toEqual([]);
    api.loseNextResponse();
    await manualScan(page, recipientQr(), "recipient");
    await expect(
      page.getByRole("button", {
        name: "같은 요청 결과 다시 확인",
        exact: true,
      }),
    ).toBeEnabled();
    expect(api.attempts).toHaveLength(1);
    const first = clone(api.attempts[0]);
    expect(first.command).toMatchObject({
      type: "dispatch",
      itemId,
      expectedItemRevision: 1,
      recipientToken,
      quantity: 2,
    });
    expect(stock(api.data.get(projects.first)!)).toBe(3);
    await expect(page.locator("#si-dispatch-quantity")).toHaveCount(0);
    await page
      .getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "배부 완료", exact: true }),
    ).toBeVisible();
    expect(api.attempts).toHaveLength(2);
    expect(api.attempts[1]).toEqual(first);
    expect(api.data.get(projects.first)!.operations.movements).toHaveLength(1);
    await expect(
      page.getByRole("button", { name: "배부 확정", exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "방금 배부 취소·수량 복원", exact: true })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "배부 취소·수량 복원 완료",
        exact: true,
      }),
    ).toBeVisible();
    expect(api.attempts).toHaveLength(3);
    expect(api.attempts[2].command).toMatchObject({
      type: "cancel",
      entity: "movement",
      expectedRevision: 1,
    });
    await expect(
      page.getByRole("button", {
        name: "방금 배부 취소·수량 복원",
        exact: true,
      }),
    ).toHaveCount(0);
    expect(stock(api.data.get(projects.first)!)).toBe(5);
    await expectStock(page, "SYNTHETIC_PRIVATE_FIRST_ITEM", 5);
    await expect(page.locator(".si-checked-at")).toContainText("마지막 확인");
    expect(api.activeTopics.size).toBe(0);
    const beforeInvalidation = api.reads.length,
      state = api.data.get(projects.first)!;
    const changedPurchase = state.operations.purchases[0];
    changedPurchase.data.lines[0].quantity = 7;
    changedPurchase.revision++;
    const changedTransaction = state.transactions.find(
      (row) =>
        row.entity === "purchase" && row.record.id === changedPurchase.id,
    )!;
    changedTransaction.record = clone(changedPurchase);
    state.revision++;
    api.invalidate();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expectStock(page, "SYNTHETIC_PRIVATE_FIRST_ITEM", 5);
    expect(api.reads).toHaveLength(beforeInvalidation);
    await page.locator("#oi-refresh").click();
    await expect.poll(() => api.reads.length).toBeGreaterThan(beforeInvalidation);
    await expectStock(page, "SYNTHETIC_PRIVATE_FIRST_ITEM", 7);
    await page.locator("#si-tab-history").click();
    await page.getByRole("combobox", { name: "입출고 구분", exact: true }).selectOption("voided");
    await page.getByLabel("입출고 전표 찾기", { exact: true }).fill("물품 QR·수령인 QR 확인 배부");
    const canceled = page.locator(".si-journal-row");
    await expect(canceled).toContainText("취소됨");
    await expect(canceled).toContainText("버전 2");
    expectNoUnexpected(api);
  });

  test(`actual inventory permission denial stops camera and clears drafts; project switch and logout cannot restore prior scope (${viewport})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const api = await mockInventory(page);
    await openInventory(page);
    await page.locator("#oi-new-purchase").click();
    await page.locator("#oi-receipt-file").setInputFiles({
      name: "synthetic-private-draft.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("물품명,수량\n합성 테스트 물품,2\n"),
    });
    const privateName = page.getByLabel("물품명", { exact: true });
    await expect(privateName).toHaveValue("합성 테스트 물품");
    await privateName.fill("SYNTHETIC_PRIVATE_UNSAVED_RECEIPT");
    page.once("dialog", (dialog) => dialog.accept());
    await revealAccount(page);
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    const verifiedReads = api.reads.length;
    api.documents.portal.holdNextAuthUser();
    await page.locator("#reload-data").click();
    await expect.poll(api.documents.portal.hasHeldAuthUser).toBe(true);
    expect(api.reads).toHaveLength(verifiedReads);
    await expect(page.locator("body")).not.toContainText(
      "SYNTHETIC_PRIVATE_UNSAVED_RECEIPT",
    );
    api.documents.portal.releaseAuthUser();
    await expect(page.locator("#reload-data")).toBeEnabled();
    await expect(page.locator("#ae-refresh")).toBeEnabled();
    await goTo(page, "구매·물품");
    await expect(page.getByLabel("물품명", { exact: true })).toHaveValue(
      "SYNTHETIC_PRIVATE_UNSAVED_RECEIPT",
    );
    await expect(page.locator("#operations-inventory")).toContainText(
      "synthetic-private-draft.csv",
    );
    expect(api.attempts).toEqual([]);
    expect(api.documents.commands).toEqual([]);
    await page.locator("#si-tab-scan").click();
    await page.getByRole("button", { name: "카메라 열기", exact: true }).click();
    await expect.poll(async () => (await cameraState(page)).active).toBe(1);
    api.deny();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      page.getByRole("heading", {
        name: "물품 접근 권한을 확인해 주세요",
        exact: true,
      }),
    ).toBeVisible();
    await expect.poll(async () => (await cameraState(page)).active).toBe(0);
    expect((await cameraState(page)).stopped).toBeGreaterThan(0);
    await expect(page.locator("body")).not.toContainText("SYNTHETIC_PRIVATE");
    await expect(page.locator("body")).not.toContainText(
      "synthetic-private-draft",
    );
    await expect(page.locator("#oi-receipt-file")).toHaveCount(0);
    expect(api.attempts).toEqual([]);
    expect(api.documents.commands).toEqual([]);
    const retryAccess = page.getByRole("button", { name: "접근·기록 다시 확인", exact: true });
    await expect(retryAccess).toBeEnabled();
    api.deny(false);
    await retryAccess.click();
    await page.locator("#si-tab-items").click();
    await expect(page.locator("#oi-search")).toBeVisible();
    await page.locator("#oi-new-purchase").click();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    await expect(page.locator("#oi-purchase-form")).not.toBeVisible();
    await expect(page.locator("#oi-purchase-confirm")).not.toBeVisible();
    await page.locator("#si-tab-items").click();
    await page.locator("#oi-search").fill("SYNTHETIC_PRIVATE_FIRST_ITEM");
    await chooseProject(page, projects.second);
    await goTo(page, "구매·물품");
    await page.locator("#si-tab-items").click();
    await expect(page.locator("#oi-search")).toHaveValue("");
    await expect(page.locator("#operations-inventory")).toContainText(
      "SYNTHETIC_PRIVATE_SECOND_ITEM",
    );
    await expect(page.locator("#operations-inventory")).not.toContainText(
      "SYNTHETIC_PRIVATE_FIRST_ITEM",
    );
    await page.locator("#oi-new-purchase").click();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    await expect(page.locator("#oi-purchase-form")).not.toBeVisible();
    await revealAccount(page);
    await page.locator("#portal-logout").click();
    await expect(
      page.getByRole("button", { name: "로그인", exact: true }),
    ).toBeVisible();
    const readsBeforeReturning = api.reads.length;
    await page.goto("/?view=operations-inventory");
    await expect(page.getByRole("button", { name: "로그인", exact: true })).toBeVisible();
    await expect(page.locator("#smart-inventory-camera, #si-tab-scan, .si-receive")).toHaveCount(0);
    expect(api.reads).toHaveLength(readsBeforeReturning);
    await expect(page.locator("#operations-inventory")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(
      "SYNTHETIC_PRIVATE",
    );
    await expect(page.locator("#oi-receipt-file")).toHaveCount(0);
    expect(api.reads.some((read) => read.projectId === projects.first)).toBe(
      true,
    );
    expect(api.reads.some((read) => read.projectId === projects.second)).toBe(
      true,
    );
    expect(api.attempts).toEqual([]);
    expectNoUnexpected(api);
  });
}

for (const width of [1440, 390]) {
  test(`order through partial receipt and QR issue keeps stock, outstanding quantities and read-only access separate (${width}px)`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 950 });
    const api = await mockInventory(page);
    const state = api.data.get(projects.first)!;
    state.groups = [];
    state.quarterlyAudits = [];
    state.itemRegistrations = [{ itemId, registeredAt: at }];
    state.itemNumbers = [{ itemId, serial: 11, productCode: "26110011" }];
    state.reorderIntents = [];
    const item = state.operations.items[0];
    item.data.name = "A4 복사용지";
    const name = item.data.name;
    const vendor = "SYNTHETIC_ORDER_SUPPLIER";
    await openInventory(page, false);
    const orders = page.getByRole("tab", { name: "발주 관리", exact: true });
    await expect(page.getByRole("button", { name: "업무 흐름도", exact: true })).toHaveCount(0);
    await orders.click();
    await expect(orders).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "발주 등록", exact: true }).click();
    const form = page.getByRole("dialog", { name: "발주 등록", exact: true });
    await form.getByRole("checkbox", { name: "A4 용지 발주 선택", exact: true }).check();
    await form.getByLabel("A4 용지 구입처", { exact: true }).fill(vendor);
    await form.getByLabel("A4 용지 발주 수량", { exact: true }).fill("10");
    await form.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
    expect(api.attempts).toHaveLength(0);
    await form.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
    await expect(form).toHaveCount(0);
    const row = page.getByRole("region", { name: "발주 목록", exact: true }).getByRole("row").filter({ hasText: vendor });
    await expect(row).toContainText(name);
    expect(stock(state)).toBe(5);
    expect(api.attempts.map(write => write.command.type)).toEqual(["saveReorderIntent"]);

    await row.getByRole("button", { name: "입고 검수", exact: true }).click();
    const receipt = page.getByRole("dialog", { name: "발주 입고 검수", exact: true });
    await expect(page.locator("#si-tab-orders")).toHaveAttribute("aria-selected", "true");
    const delivered = receipt.getByLabel("실수령 수량", { exact: true });
    const receive = receipt.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true });
    const balance = receipt.locator(".si-order-quantities");
    await expect(balance.locator("dl")).toHaveText("발주 수량10 개누적 입고0 개이번 입고—입고 후 남을 수량—");
    await expect(delivered).toHaveValue("");
    await expect(receipt.locator("#oi-purchase-confirm")).toBeDisabled();
    await expect(receive).toBeDisabled();
    await receipt.getByRole("button", { name: "잔량 전부 입력", exact: true }).click();
    await expect(delivered).toHaveValue("10");
    await expect(balance.locator("dl")).toHaveText("발주 수량10 개누적 입고0 개이번 입고10 개입고 후 남을 수량0 개");
    expect(api.attempts).toHaveLength(1);
    await delivered.fill("11");
    await expect(receipt.getByRole("alert")).toContainText("발주 잔량을 초과");
    await expect(receive).toBeDisabled();
    await expect(balance.locator("dl")).toHaveText("발주 수량10 개누적 입고0 개이번 입고—입고 후 남을 수량—");
    await delivered.fill("6");
    await expect(balance.locator("dl")).toHaveText("발주 수량10 개누적 입고0 개이번 입고6 개입고 후 남을 수량4 개");
    await receipt.getByLabel("구매 단가", { exact: true }).fill("1200");
    await receipt.getByLabel("증빙번호", { exact: true }).fill("SYNTHETIC-DELIVERY");
    await receipt.locator("#oi-purchase-confirm").check();
    if (width === 390) {
      api.loseNextResponse();
      await receive.click();
      const retry = page.locator(".si-gate").getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true });
      await expect(retry).toBeVisible();
      expect(api.attempts).toHaveLength(2);
      expect(stock(state)).toBe(5);
      await retry.click();
      await expect(delivered).toHaveValue("6");
      await expect(retry).toHaveCount(0);
      expect(api.attempts[2]).toEqual(api.attempts[1]);
      expect(stock(state)).toBe(5);
      await expect(receipt.getByLabel("구매 단가", { exact: true })).toHaveValue("1200");
      await expect(receipt.getByLabel("증빙번호", { exact: true })).toHaveValue("SYNTHETIC-DELIVERY");
      await receipt.locator("#oi-purchase-confirm").check();
    }
    const labels = page.waitForEvent("download");
    await receive.click();
    await expectInventorySheets(await downloadedBytes(await labels), [{ kind: "rack", items: 1 }]);
    await expect(receipt).toHaveCount(0);
    await expect(orders).toHaveAttribute("aria-selected", "true");
    expect(stock(state)).toBe(11);
    const receipts = api.attempts.filter(write => write.command.type === "receive");
    expect(receipts).toHaveLength(1);
    expect(receipts[0].command).toMatchObject({
      type: "receive", vendor, reference: "SYNTHETIC-DELIVERY",
      lines: [{ itemId, item: null, quantity: 6, unitPrice: 1200 }],
    });
    const previousFile = "prior-review.csv";
    const newFile = "remaining-order.csv";
    const statement = (quantity: number) => ["분류,물품명,규격,단위,수량,단가,취득일,거래처",
      ["사무용품", name, "A4", "개", quantity, 1200, "2026-11-19", vendor].join(",")].join("\n");
    if (width === 1440) {
      await page.locator("#si-tab-receive").click();
      const previousReview = page.getByRole("tabpanel", { name: "물품 등록", exact: true });
      await previousReview.locator("#oi-receipt-file").setInputFiles({ name: previousFile, mimeType: "text/csv", buffer: Buffer.from(statement(2)) });
      await expect(previousReview.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("2");
      const evidenceTools = previousReview.locator(".si-evidence-manager");
      if (!await evidenceTools.evaluate(node => (node as HTMLDetailsElement).open)) await evidenceTools.locator("summary").click();
      await previousReview.getByRole("button", { name: "간편 물품 등록", exact: true }).click();
      await page.locator("#si-quick-add").click();
      await page.locator("[data-quick-name]").fill("합성 보존할 간단추가");
      await orders.click();
    }
    await row.getByRole("button", { name: "입고 검수", exact: true }).click();
    await expect(balance.locator("dl")).toHaveText("발주 수량10 개누적 입고6 개이번 입고—입고 후 남을 수량—");
    await expect(delivered).toHaveValue("");
    await expect(balance).toContainText("검수 시작 시 잔량 4 개");
    await receipt.getByRole("button", { name: "증빙 파일로 검수", exact: true }).click();
    const intake = page.getByRole("tabpanel", { name: "물품 등록", exact: true });
    const suggestion = intake.getByRole("region", { name: "발주 연결 안내", exact: true });
    const connect = suggestion.getByRole("button", { name: "이 발주 연결", exact: true });
    await expect(intake.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    await expect(intake.locator("#oi-purchase-form")).toHaveCount(0);
    await expect(suggestion).toContainText(vendor);
    await expect(suggestion).toContainText("발주 10 개 · 누적 입고 6 개 · 잔량 4 개");
    await expect(connect).toHaveCount(0);
    await expect(intake.getByRole("heading", { name: "간편 물품 등록", exact: true })).toHaveCount(0);
    await intake.locator("#oi-receipt-file").setInputFiles({ name: newFile, mimeType: "text/csv", buffer: Buffer.from(statement(4)) });
    await expect(intake.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
    const next = intake.getByRole("button", { name: "입고 확정 단계로", exact: true });
    await expect(next).toBeDisabled();
    const quantity = intake.getByRole("spinbutton", { name: "수량", exact: true });
    await expect(quantity).toHaveValue("4");
    await page.locator("#si-tab-stock").click();
    await expect(page.locator("#si-tab-stock")).toHaveAttribute("aria-selected", "true");
    await page.locator("#si-tab-receive").click();
    await expect(suggestion).toContainText("발주 10 개 · 누적 입고 6 개 · 잔량 4 개");
    await expect(quantity).toHaveValue("4");
    await expect(next).toBeDisabled();
    if (width === 1440) {
      await intake.getByRole("button", { name: previousFile + " 문서 선택", exact: true }).click();
      await expect(suggestion).toHaveCount(0);
      await expect(quantity).toHaveValue("2");
      await intake.getByRole("button", { name: newFile + " 문서 선택", exact: true }).click();
      await expect(suggestion).toBeVisible();
      await expect(quantity).toHaveValue("4");
      await quantity.fill("5");
      await connect.click();
      await expect(suggestion.getByRole("alert")).toContainText("발주 잔량을 초과");
      await expect(intake.getByRole("button", { name: "발주 연결 해제", exact: true })).toHaveCount(0);
      await quantity.fill("4");
      await connect.click();
      await expect(intake.getByRole("button", { name: "발주 연결 해제", exact: true })).toBeVisible();
      await expect(intake.locator(".si-order-quantities dl")).toHaveText("발주 수량10 개누적 입고6 개이번 입고4 개입고 후 남을 수량0 개");
      await expect(intake.locator(".si-order-linkbar > strong")).toBeFocused();
      await intake.getByRole("button", { name: "간편 물품 등록", exact: true }).click();
      await expect(page.locator("[data-quick-name]")).toHaveValue("합성 보존할 간단추가");
      await page.getByRole("button", { name: "증빙 입고로 돌아가기", exact: true }).click();
    } else {
      await suggestion.getByRole("button", { name: "일반 입고로 계속", exact: true }).click();
      await expect(intake.getByRole("button", { name: "발주 연결", exact: true })).toBeVisible();
      await expect(intake.getByRole("button", { name: "발주 연결 해제", exact: true })).toHaveCount(0);
    }
    await expect(suggestion).toHaveCount(0);
    await expect(quantity).toHaveValue("4");
    await expect(next).toBeEnabled();
    expect(api.attempts.filter(write => write.command.type === "receive")).toHaveLength(1);
    expect(stock(state)).toBe(11);
    await expect(receipt).toHaveCount(0);

    await page.locator("#si-tab-scan").click();
    await manualScan(page, itemQr(), "item");
    await expect(page.locator(".si-live-stock strong")).toHaveText("11개");
    await page.locator("#si-dispatch-quantity").fill("2");
    const quantityDialog = page.getByRole("dialog", { name: "불출 수량 확인", exact: true });
    await expect(quantityDialog).toContainText("배부 후 예상 수량 9 개");
    expect(api.attempts.filter(write => write.command.type === "dispatch")).toHaveLength(0);
    await quantityDialog.getByRole("button", { name: "수령인 스캔으로 배부 확정", exact: true }).click();
    await manualScan(page, recipientQr(), "recipient");
    await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
    expect(stock(state)).toBe(9);
    await page.locator("#si-tab-history").click();
    await expect(page.locator("#si-panel-history")).toContainText(vendor);
    await expect(page.locator("#si-panel-history")).toContainText(name);

    state.permissions = { read: true, write: false, recipients: false };
    state.recipients = [];
    for (const learner of state.operations.learners) {
      learner.data.name = "수령인";
      learner.data.institutionNumber = "";
    }
    await page.locator("#oi-refresh").click();
    await orders.click();
    await expect(row).toContainText(vendor);
    await expect(page.getByRole("button", { name: "발주 등록", exact: true })).toHaveCount(0);
    await expect(row.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
    await row.getByRole("button", { name: "상세", exact: true }).click();
    const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
    await expect(detail).toContainText(name);
    await expect(detail.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
    expect(api.attempts[1].command).toMatchObject({
      type: "saveReorderIntent", id: itemId, status: "ordered", expectedRevision: 1,
      note: expect.stringMatching(/^HEDU-PO!1 /),
    });
    const confirmed = [...new Map(api.attempts.map(write => [write.requestId, write.command])).values()];
    expect(confirmed.map(command => command.type)).toEqual(["saveReorderIntent", "saveReorderIntent", "receive", "dispatch"]);
    expect(api.attempts).toHaveLength(width === 390 ? 5 : 4);
    expectNoUnexpected(api);
  });
}

test("an acknowledged order with a lost network response resumes the remaining checklist without a duplicate", async ({ page }) => {
  const api = await mockInventory(page);
  const state = api.data.get(projects.first)!;
  const first = state.operations.items[0];
  first.data.name = "종이컵";
  const second = clone(first);
  second.id = "81000000-0000-4000-8000-000000000022";
  second.data.name = "비닐장갑";
  state.operations.items.push(second);
  state.itemMetadata.push({ itemId: second.id, category: "소모품" });
  state.reorderIntents = [];
  state.itemNumbers = [first, second].map((item, index) => ({ itemId: item.id, serial: index + 1, productCode: "2611000" + (index + 1) }));
  await openInventory(page, false);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  await page.getByRole("button", { name: "발주 등록", exact: true }).click();
  const form = page.getByRole("dialog", { name: "발주 등록", exact: true });
  await form.getByLabel("기본 구입처", { exact: true }).fill("합성 공급처");
  for (const name of [first.data.name, second.data.name]) {
    await form.getByRole("checkbox", { name: name + " 발주 선택", exact: true }).check();
    await form.getByLabel(name + " 발주 수량", { exact: true }).fill("2");
  }
  await form.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
  api.loseNextResponse();
  await form.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
  const retry = page.locator(".si-gate").getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true });
  await expect(retry).toBeVisible();
  expect(state.reorderIntents).toHaveLength(1);
  await retry.click();
  await page.getByRole("button", { name: "남은 발주 확인·저장", exact: true }).click();
  await expect.poll(() => state.reorderIntents?.length).toBe(2);
  await expect(page.getByRole("button", { name: "남은 발주 확인·저장", exact: true })).toHaveCount(0);
  expect(api.attempts).toHaveLength(3);
  expect(api.attempts[1]).toEqual(api.attempts[0]);
  expect(api.attempts[2].command).toMatchObject({ type: "saveReorderIntent", id: second.id, expectedRevision: 0 });
  expect(stock(state, first.id)).toBe(5);
  expect(stock(state, second.id)).toBe(0);
  expectNoUnexpected(api);
});

for (const width of [390, 1440]) {
  test(`dispatches by roster with duplicate names and no QR, then retries the same voucher (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const api = await mockInventory(page, "NotFoundError");
    const state = api.data.get(projects.first)!;
    const withoutCard = { ...state.recipients[0], id: "85000000-0000-4000-8000-000000000022", name: "합성 동명이인", institutionNumber: "SYN-22", qrToken: null, qrRevision: 0 };
    state.recipients[0].name = withoutCard.name;
    state.operations.learners[0].data.name = withoutCard.name;
    state.recipients.push(withoutCard);
    const learner = clone(state.operations.learners[0]);
    learner.id = withoutCard.id;
    learner.data.institutionNumber = withoutCard.institutionNumber;
    state.operations.learners.push(learner);
    // An inactive learner is deliberately absent from the authorized recipient projection.
    state.operations.learners.push({ ...clone(learner), id: "85000000-0000-4000-8000-000000000023", data: { ...learner.data, name: "합성 퇴소자", institutionNumber: "SYN-23", status: "inactive" } });
    await openInventory(page, false);
    await page.locator("#si-tab-scan").click();
    await manualScan(page, itemQr(), "item");
    const quantity = page.getByRole("dialog", { name: "불출 수량 확인", exact: true });
    await quantity.getByLabel("배부할 수량").fill("2");
    await quantity.getByRole("button", { name: "명부에서 수령인 선택", exact: true }).click();
    const search = page.getByLabel("이름 검색", { exact: true });
    await expect(search).toBeVisible();
    await search.fill("합성 퇴소자");
    await expect(page.getByRole("radio")).toHaveCount(0);
    await search.fill(withoutCard.institutionNumber);
    await expect(page.getByRole("radio")).toHaveCount(0);
    await search.fill(withoutCard.name);
    await expect(page.getByRole("radio")).toHaveCount(2);
    await expectNamesOnly(page.locator(".si-roster"), state.recipients);
    await expect(page.getByRole("radio", { name: "합성 동명이인 (동명이인 1)", exact: true })).toBeVisible();
    const target = page.getByRole("radio", { name: "합성 동명이인 (동명이인 2)", exact: true });
    await target.check();
    await page.getByRole("button", { name: "배부 내용 확인", exact: true }).click();
    const review = page.locator(".si-roster-review");
    await expect(review).toContainText("합성 동명이인 (동명이인 2)");
    await expectNamesOnly(review, state.recipients);
    expect(api.attempts).toEqual([]);
    api.loseNextResponse();
    await page.getByRole("button", { name: "배부 확정", exact: true }).click();
    await page.getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true }).click();
    await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
    expect(api.attempts).toHaveLength(2);
    expect(api.attempts[1]).toEqual(api.attempts[0]);
    expect(api.attempts[0].command).toMatchObject({ type: "dispatch", recipientId: withoutCard.id, itemId, quantity: 2 });
    expect(api.attempts[0].command).not.toHaveProperty("recipientToken");
    expect(api.resolves.filter(row => row.kind === "recipient")).toEqual([]);
    expect(state.operations.movements).toHaveLength(1);
    expect(state.operations.movements[0].data.learnerId).toBe(withoutCard.id);
    expect(stock(state)).toBe(3);
    expect(withoutCard.qrToken).toBeNull();
    expectNoUnexpected(api);
  });
}

test("changing projects clears the roster selection before final dispatch", async ({ page }) => {
  const api = await mockInventory(page, "NotFoundError");
  await openInventory(page, false);
  await page.locator("#si-tab-scan").click();
  await manualScan(page, itemQr(), "item");
  await page.getByRole("button", { name: "명부에서 수령인 선택", exact: true }).click();
  await page.getByRole("radio", { name: "SYNTHETIC_PRIVATE_RECIPIENT", exact: true }).check();
  await page.getByRole("button", { name: "배부 내용 확인", exact: true }).click();
  await expect(page.getByRole("button", { name: "배부 확정", exact: true })).toBeEnabled();
  page.once("dialog", dialog => dialog.accept());
  await chooseProject(page, projects.second);
  await expect(page.locator("#si-tab-scan")).toBeVisible();
  await page.locator("#si-tab-scan").click();
  await expect(page.getByRole("button", { name: "배부 확정", exact: true })).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await manualScan(page, itemQr(projects.second), "item");
  await expect(page.getByRole("dialog", { name: "불출 수량 확인", exact: true })).toContainText("SYNTHETIC_PRIVATE_SECOND_ITEM");
  expect(api.attempts).toEqual([]);
  expectNoUnexpected(api);
});

test("a slow mobile dispatch has one pending state and recovers one exact voucher after restart in the same account and project", async ({ page, browser, context }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockInventory(page, "NotFoundError");
  await openInventory(page);
  await page.locator("#si-tab-scan").click();
  await manualScan(page, itemQr(), "item");
  await page.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
  await expect(page.getByText(/수령인 QR을 읽으면 즉시 배부가 확정됩니다/)).toBeVisible();
  api.holdNextResponse(); api.loseNextResponse();
  await manualScan(page, recipientQr(), "recipient");
  await expect.poll(api.responseHeld).toBe(true);
  await expect(page.getByRole("heading", { name: "배부 결과를 확인하고 있습니다" })).toBeVisible();
  await expect(page.getByRole("button", { name: "같은 요청 결과 다시 확인" })).toHaveCount(0);
  const checkpoint = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("hwasun.dispatch.v1.")));
  expect(checkpoint).toEqual([[expect.stringMatching(/^hwasun\.dispatch\.v1\.[a-f0-9]{64}\.[0-9a-f-]{36}$/), "1"]]);
  expect(checkpoint[0][0].endsWith(api.attempts[0].requestId)).toBe(true);
  api.releaseResponse();
  await expect(page.getByRole("button", { name: "같은 요청 결과 다시 확인" })).toBeEnabled();
  expect(api.attempts).toHaveLength(1);
  const browserState = await context.storageState();
  await page.close();
  const restarted = await browser.newContext({ storageState: browserState, viewport: { width: 390, height: 844 } });
  try {
    const next = await restarted.newPage();
    const resumed = await mockInventory(next, "NotFoundError");
    resumed.data.set(projects.first, clone(api.data.get(projects.first)!));
    await next.goto("/?view=operations-inventory&inventory=scan");
    await next.getByLabel("프로젝트 선택").selectOption(projects.second);
    await expect(next.locator("#si-tab-scan")).toBeVisible();
    await expect(next.getByRole("region", { name: "이전 배부 확인" })).toHaveCount(0);
    expect(resumed.dispatchLookups).toEqual([]);
    await chooseProject(next, projects.first);
    await goTo(next, "구매·물품");
    const recovery = next.getByRole("region", { name: "이전 배부 확인" });
    await expect(recovery).toBeVisible();
    resumed.deny();
    await recovery.getByRole("button", { name: "원래 배부 조회" }).click();
    await expect(next.getByRole("heading", { name: "물품 접근 권한을 확인해 주세요" })).toBeVisible();
    await expect(recovery).toHaveCount(0);
    resumed.deny(false);
    await next.getByRole("button", { name: "접근·기록 다시 확인" }).click();
    await recovery.getByRole("button", { name: "원래 배부 조회" }).click();
    await recovery.getByRole("button", { name: "원래 출고 전표 열기" }).click();
    const voucher = next.getByRole("dialog", { name: "입출고 전표 상세" });
    await expect(voucher).toBeVisible();
    await expect(voucher).toContainText("SYNTHETIC_PRIVATE_FIRST_ITEM");
    const movement = api.data.get(projects.first)!.operations.movements[0];
    await expect(voucher).toContainText(movement.id);
    await expect(recovery).toHaveCount(0);
    expect(stock(resumed.data.get(projects.first)!)).toBe(4);
    expect(resumed.attempts).toHaveLength(0);
    expect(resumed.dispatchLookups).toEqual([api.attempts[0].requestId]);
  } finally { await restarted.close(); }
});

test("an interrupted dispatch without a matching voucher cannot be mistaken for a completed issue or resubmitted on lookup", async ({ page }) => {
  const api = await mockInventory(page, "NotFoundError");
  await openInventory(page);
  await page.locator("#si-tab-scan").click();
  await manualScan(page, itemQr(), "item");
  await page.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
  await page.route(educationOrigin + "/rest/v1/rpc/portal_inventory_command_v1", route => route.abort("internetdisconnected"), { times: 1 });
  await manualScan(page, recipientQr(), "recipient");
  await expect(page.getByRole("button", { name: "같은 요청 결과 다시 확인" })).toBeEnabled();
  expect(api.attempts).toHaveLength(0);
  page.once("dialog", dialog => dialog.accept());
  await page.reload();
  await page.getByLabel("프로젝트 선택").selectOption(projects.first);
  const recovery = page.getByRole("region", { name: "이전 배부 확인" });
  await recovery.getByRole("button", { name: "원래 배부 조회" }).click();
  await expect(recovery).toContainText("아직 일치하는 전표가 보이지 않습니다");
  await expect(page.getByRole("heading", { name: "배부 완료" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "스캐너·직접 입력" })).toBeDisabled();
  await recovery.getByRole("button", { name: "최근 입출고 대조" }).click();
  page.once("dialog", dialog => dialog.accept());
  await recovery.getByRole("button", { name: "전표 대조 완료" }).click();
  await expect(recovery).toHaveCount(0);
  await page.locator("#si-tab-scan").click();
  await expect(page.getByRole("button", { name: "스캐너·직접 입력" })).toBeEnabled();
  expect(api.attempts).toHaveLength(0);
  expect(stock(api.data.get(projects.first)!)).toBe(5);
});

test("배부 탭에서 카메라 없이 물품 대장으로 이동해 일괄 배부 미지원 원장에도 한 품목을 배부한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockInventory(page);
  const state = api.data.get(projects.first)!;
  expect(state.dispatchBatch).not.toBe(true);
  await openInventory(page, false);
  await page.getByRole("tab", { name: "물품 배부", exact: true }).click();
  await expect(page.locator("#smart-inventory-camera")).toBeHidden();
  await page.getByRole("button", { name: "물품 대장에서 선택", exact: true }).click();
  await expect(page.getByRole("tab", { name: "물품 대장", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#si-panel-stock").getByRole("button", { name: "배부 선택 취소", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("checkbox", { name: /SYNTHETIC_PRIVATE_FIRST_ITEM.*배부 선택$/ }).check();
  await page.getByRole("button", { name: "배부 내용 입력", exact: true }).click();
  await page.getByRole("button", { name: "수령인 추가", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "배부 수령인 선택", exact: true });
  await dialog.getByRole("radio", { name: state.recipients[0].name, exact: true }).check();
  await dialog.getByRole("button", { name: "선택 적용", exact: true }).click();
  await page.getByRole("button", { name: "배부 내용 확인", exact: true }).click();
  expect(api.attempts).toHaveLength(0);
  expect(stock(state)).toBe(5);
  await page.getByRole("button", { name: "배부 확정", exact: true }).click();
  await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
  expect(api.attempts).toHaveLength(1);
  expect(api.attempts[0].command).toMatchObject({ type: "dispatch", itemId, recipientId: learnerId, quantity: 1 });
  expect(stock(state)).toBe(4);
  expect(api.resolves).toEqual([]);
  expect((await cameraState(page)).attempts).toBe(0);
  expectNoUnexpected(api);
});

async function expectPhoneScanNotice(page: Page, words: string) {
  const notice = page.locator(".si-dispatch .si-scan-mini");
  await expect(notice).toContainText(words);
  await expect.poll(() => notice.evaluate(node => {
    const r = node.getBoundingClientRect();
    const visible = (y: number) => node.contains(document.elementFromPoint(r.left + r.width / 2, y));
    return r.left >= 0 && r.right <= innerWidth && visible(r.top + 3) && visible(r.bottom - 3);
  })).toBe(true);
}

test("모바일 빠른 QR은 물품과 수량, 즉시 확정 안내를 보여 주고 수령인 QR 한 번으로 배부한다", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const api = await mockInventory(page);
  const state = api.data.get(projects.first)!;
  Object.assign(state.operations.items[0].data, { name: "합성 복사용지", spec: "5,000매/BOX", unit: "BOX" });
  await openInventory(page, false);
  await page.locator("#si-tab-scan").click();
  await page.getByRole("button", { name: "카메라 열기", exact: true }).click();
  await expect.poll(async () => (await cameraState(page)).active).toBe(1);
  await showCameraCode(page, itemQr());
  const quantity = page.getByRole("dialog", { name: "불출 수량 확인" });
  await quantity.getByRole("button", { name: "수량 늘리기" }).click();
  await quantity.getByRole("button", { name: "수령인 스캔으로 배부 확정" }).click();
  await expect.poll(async () => (await cameraState(page)).active).toBe(1);
  const warning = "수령인 QR을 읽으면 즉시 배부가 확정됩니다.";
  await page.screenshot({ path: info.outputPath("quick-recipient.png") });
  await expectPhoneScanNotice(page, warning);
  const notice = page.locator(".si-dispatch .si-scan-mini");
  await expect(notice).toContainText("합성 복사용지");
  await expect(notice).toContainText("2 BOX");
  await expect(page.locator(".si-camera-guide")).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => scrollBy(0, 86));
  await expectPhoneScanNotice(page, warning);
  await page.screenshot({ path: info.outputPath("quick-scrolled.png") });
  expect(api.attempts).toHaveLength(0);
  await showCameraCode(page, recipientQr());
  await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
  expect(api.attempts.map(row => row.command.type)).toEqual(["dispatch"]);
  expect(stock(state)).toBe(3);
  expectNoUnexpected(api);
});

test("모바일 대장 배부의 QR은 수령인만 지정하고 내용 확인과 확정 전에는 저장하지 않는다", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const api = await mockInventory(page);
  const state = api.data.get(projects.first)!;
  state.dispatchBatch = true;
  await openInventory(page, false);
  await page.locator("#si-tab-stock").click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("배부 선택").click();
  await page.locator(`tbody[data-item-id="${itemId}"]`).getByRole("checkbox").check();
  await button("배부 내용 입력").click();
  await page.locator(".si-ledger-dispatch-lines input[type=number]").fill("2");
  await button("수령인 추가").click();
  await button("수령인 QR로 확인").click();
  await expect.poll(async () => (await cameraState(page)).active).toBe(1);
  await page.screenshot({ path: info.outputPath("ledger-recipient.png") });
  await expectPhoneScanNotice(page, "수령인이 지정됩니다.");
  await expect(page.getByText(/즉시 배부가 확정됩니다/u)).toHaveCount(0);
  await showCameraCode(page, recipientQr());
  await expect(button("배부 내용 확인")).toBeEnabled();
  await expect(page.locator(".si-ledger-dispatch-lines input[type=number]")).toHaveValue("2");
  await expectNamesOnly(page.locator(".si-ledger-dispatch"), state.recipients);
  await expect(button("배부 확정")).toHaveCount(0);
  expect(api.attempts).toHaveLength(0);
  await button("배부 내용 확인").click();
  await expect(button("배부 확정")).toBeEnabled();
  expect(api.attempts).toHaveLength(0);
  await button("배부 확정").click();
  await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
  expect(api.attempts.map(row => row.command.type)).toEqual(["dispatchBatch"]);
  expect(stock(state)).toBe(3);
  expectNoUnexpected(api);
});

for (const [width, height] of [[1366, 768], [360, 640], [320, 568]]) {
  test("대장 라벨 미리보기 닫기 후 검색·보기·매수·키보드 위치를 유지한다 " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const api = await mockInventory(page, "NotFoundError");
    const downloads: string[] = [];
    page.on("download", download => downloads.push(download.suggestedFilename()));
    await openInventory(page, false);
    await page.locator("#si-tab-stock").click();
    const ledger = page.locator("#si-panel-stock");
    const search = ledger.getByRole("searchbox");
    const location = ledger.getByRole("button", { name: "보관 위치별", exact: true });
    const row = ledger.locator('tbody[data-item-id="' + itemId + '"]');
    await search.fill("SYNTHETIC_PRIVATE_FIRST_ITEM");
    await location.click();
    const name = row.locator(".si-stock-item > summary");
    await name.click();
    await name.evaluate(el => el.scrollIntoView({ block: "center" }));
    await expectUncovered(row.getByRole("button", { name: "배부 입력", exact: true }));
    await expectUncovered(row.getByRole("button", { name: "라벨 확인", exact: true }));
    await ledger.getByRole("button", { name: "라벨 선택", exact: true }).click();
    await expect(row.locator(".si-stock-row-actions")).toHaveCount(0);
    await row.getByRole("checkbox").check();
    const open = ledger.getByRole("button", { name: "출력 대상 확인 · 1종" });
    await open.evaluate(el => el.scrollIntoView({ block: "center" }));
    await open.click();
    const dialog = page.getByRole("dialog", { name: "라벨 출력 대상 확인" });
    await expect(dialog.locator("tbody tr")).toHaveCount(1);
    await expect(dialog).toContainText("SYNTHETIC_PRIVATE_FIRST_ITEM");
    await expect(dialog).toContainText(/부착용 .* mm/);
    await dialog.locator(".si-product-copies").fill("2");
    const table = dialog.locator(".si-label-review");
    expect(await table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expectUncovered(dialog.locator(".si-product-copies"));
    await expectUncovered(dialog.getByRole("button", { name: /출력에서 제외$/ }));
    await expectUncovered(dialog.locator("#oi-print"));
    await expectUncovered(dialog.locator("#si-selected-product-pdf"));
    await page.screenshot({ path: info.outputPath("label-preview.png") });
    if (width < 600) await dialog.getByRole("button", { name: /확인 닫기$/ }).click();
    else await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("after-preview.png") });
    await expect(open).toBeFocused();
    await expectUncovered(open);
    await expect(search).toHaveValue("SYNTHETIC_PRIVATE_FIRST_ITEM");
    await expect(location).toHaveAttribute("aria-pressed", "true");
    await expect(row.getByRole("checkbox")).toBeChecked();
    await open.click();
    await expect(dialog.locator(".si-product-copies")).toHaveValue("2");
    await dialog.getByRole("button", { name: /출력에서 제외$/ }).click();
    await expect(dialog).toContainText("선택한 물품이 없습니다");
    await expect(dialog.locator("#oi-print")).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(ledger.getByRole("button", { name: "라벨 선택 마치기" })).toBeFocused();
    expect(downloads).toHaveLength(0);
    expect(api.attempts).toHaveLength(0);
    expectNoUnexpected(api);
  });
}

test("배부 입력에서 대장으로 복귀하면 검색·보기·선택·초점이 유지되고 취소는 전표를 만들지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const api = await mockInventory(page, "NotFoundError");
  await openInventory(page, false);
  await page.locator("#si-tab-stock").click();
  const ledger = page.locator("#si-panel-stock");
  const location = ledger.getByRole("button", { name: "보관 위치별", exact: true });
  const row = ledger.locator(`tbody[data-item-id="${itemId}"]`);
  const search = ledger.getByRole("searchbox");
  await search.fill("SYNTHETIC_PRIVATE_FIRST_ITEM");
  await location.click();
  await ledger.getByRole("button", { name: "배부 선택", exact: true }).click();
  await row.getByRole("checkbox").check();
  await ledger.getByRole("button", { name: "배부 내용 입력", exact: true }).click();
  const quantity = page.locator(".si-ledger-dispatch-lines input[type=number]");
  await quantity.fill("2");
  await page.getByRole("button", { name: "대장으로 돌아가기", exact: true }).click();
  await expect(search).toHaveValue("SYNTHETIC_PRIVATE_FIRST_ITEM");
  await expect(location).toHaveAttribute("aria-pressed", "true");
  await expect(row.getByRole("checkbox")).toBeChecked();
  await expect(row.getByRole("checkbox")).toBeDisabled();
  await expect(row.locator(".si-stock-item > summary")).toBeFocused();
  await ledger.getByRole("button", { name: "배부 입력 계속" }).click();
  await expect(quantity).toHaveValue("2");
  await page.getByRole("button", { name: "배부 입력 취소" }).click();
  await expect(page.locator(".si-ledger-dispatch-lines")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "물품 대장에서 선택" })).toBeVisible();
  expect(api.attempts).toHaveLength(0);
  expectNoUnexpected(api);
});

test("물품 대장에서 선택한 여러 물품을 QR 없이 배부하고 같은 품목을 수령인별로 나눈다", async ({ page }) => {
  const api = await mockInventory(page, "NotFoundError");
  const state = api.data.get(projects.first)!;
  state.dispatchBatch = true;
  const secondItem = clone(state.operations.items[0]);
  secondItem.id = "81000000-0000-4000-8000-000000000012";
  secondItem.data.name = "합성 추가 물품";
  secondItem.data.spec = "5,000매/BOX";
  secondItem.data.unit = "BOX";
  state.operations.items.push(secondItem);
  state.itemMetadata.push({ itemId: secondItem.id, category: state.itemMetadata[0].category });
  const purchase = state.operations.purchases[0];
  purchase.data.lines.push({ itemId: secondItem.id, quantity: 3, unitPrice: 100 });
  const transaction = state.transactions.find(row => row.entity === "purchase");
  if (!transaction || transaction.entity !== "purchase") throw new Error("Synthetic purchase missing");
  transaction.record = clone(purchase);
  transaction.priceKnown.push(true);
  const secondRecipient = { ...state.recipients[0], id: "85000000-0000-4000-8000-000000000022",
    name: "합성 두번째 수령인", institutionNumber: "SYN-22", qrToken: null, qrRevision: 0 };
  state.recipients.push(secondRecipient);
  const learner = clone(state.operations.learners[0]);
  learner.id = secondRecipient.id;
  learner.data.name = secondRecipient.name;
  learner.data.institutionNumber = secondRecipient.institutionNumber;
  state.operations.learners.push(learner);

  await openInventory(page, false);
  await page.getByRole("tab", { name: "물품 대장", exact: true }).click();
  await page.locator("#si-panel-stock").getByRole("button", { name: "배부 선택", exact: true }).click();
  await page.getByRole("checkbox", { name: /SYNTHETIC_PRIVATE_FIRST_ITEM.*배부 선택$/ }).check();
  await page.getByRole("checkbox", { name: /합성 추가 물품.*배부 선택$/ }).check();
  await page.getByRole("button", { name: "배부 내용 입력", exact: true }).click();
  const dispatch = page.locator(".si-ledger-dispatch");
  const people = dispatch.locator(".si-ledger-dispatch-common");
  const summary = dispatch.getByRole("table", { name: "수령인별 배부 내역", exact: true });
  const firstRecipient = state.recipients[0];
  const confirm = dispatch.getByRole("button", { name: "배부 내용 확인", exact: true });
  await expect(dispatch.getByRole("radio", { name: "한 사람에게 모두" })).toHaveCount(0);
  await expect(dispatch.getByRole("radio", { name: "수령인별로 배정", exact: true })).toBeChecked();
  await expect(dispatch.getByRole("radio", { name: "품목별로 배정", exact: true })).not.toBeChecked();
  await expect(confirm).toBeDisabled();
  await expect(summary.getByRole("row", { name: /미배정/ }).locator("td > div")).toHaveText([
    /SYNTHETIC_PRIVATE_FIRST_ITEM\s*1개/, /합성 추가 물품.*1BOX/,
  ]);
  await expect(page.getByRole("button", { name: "배부 확정", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "물품 배부", exact: true })).toHaveAttribute("aria-selected", "true");
  const choose = async (name: string | RegExp, result: InventoryRecipient) => {
    await page.getByRole("button", { name, exact: typeof name === "string" }).click();
    const dialog = page.getByRole("dialog", { name: "배부 수령인 선택", exact: true });
    await expectNamesOnly(dialog, state.recipients);
    await dialog.getByLabel("이름 검색", { exact: true }).fill(result.name);
    await dialog.getByRole("radio", { name: result.name, exact: true }).check();
    await dialog.getByRole("button", { name: "선택 적용", exact: true }).click();
  };
  await choose("수령인 추가", firstRecipient);
  const first = people.getByRole("button", { name: firstRecipient.name, exact: true });
  const second = people.getByRole("button", { name: secondRecipient.name, exact: true });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  const quantities = dispatch.locator(".si-ledger-dispatch-lines").getByRole("spinbutton");
  await expect(quantities).toHaveCount(2);
  await expect(quantities.first()).toHaveValue("1");
  await expect(quantities.last()).toHaveValue("1");
  await expect(quantities.last()).toHaveAccessibleDescription(/5,000매\/BOX · 보유 수량 3 BOX/);
  await expect(summary.getByRole("row", { name: /SYNTHETIC_PRIVATE_RECIPIENT/ })).toContainText("합성 추가 물품");
  await expect(confirm).toBeEnabled();
  await choose("수령인 추가", secondRecipient);
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(quantities.first()).toHaveValue("0");
  await expect(quantities.last()).toHaveValue("0");
  const empty = summary.getByRole("row", { name: /합성 두번째 수령인/ });
  await expect(empty).toContainText("미배정");
  await first.click();
  await expect(empty).toContainText("미배정");
  await expect(quantities.first()).toHaveValue("1");
  await expect(quantities.last()).toHaveValue("1");
  await expect(confirm).toBeDisabled();
  await expectNamesOnly(dispatch, state.recipients);
  await second.click();
  await dispatch.getByRole("button", { name: secondRecipient.name + " 수령인 제거", exact: true }).click();
  await expect(empty).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expectNamesOnly(dispatch, state.recipients);
  await expect(page.locator(".si-ledger-dispatch-lines li").nth(1)).toContainText("5,000매/BOX · 보유 수량 3 BOX");
  expect(api.attempts).toHaveLength(0);
  api.loseNextResponse();
  await page.getByRole("button", { name: "배부 확정", exact: true }).click();
  await page.getByRole("button", { name: "같은 요청 결과 다시 확인", exact: true }).click();
  await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
  expect(api.attempts).toHaveLength(2);
  expect(api.attempts[1]).toEqual(api.attempts[0]);
  expect(api.attempts[0].command).toMatchObject({
    type: "dispatchBatch", lines: [{ itemId, recipientId: learnerId, quantity: 1 }, { itemId: secondItem.id, recipientId: learnerId, quantity: 1 }],
  });
  expect(stock(state)).toBe(4);
  expect(stock(state, secondItem.id)).toBe(2);

  await page.getByRole("button", { name: "물품 대장으로", exact: true }).click();
  await page.locator("#si-panel-stock").getByRole("button", { name: "배부 선택", exact: true }).click();
  await page.getByRole("checkbox", { name: /SYNTHETIC_PRIVATE_FIRST_ITEM.*배부 선택$/ }).check();
  await page.getByRole("button", { name: "배부 내용 입력", exact: true }).click();
  await page.getByRole("radio", { name: "품목별로 배정", exact: true }).check();
  await page.getByRole("button", { name: "수령인 추가", exact: true }).click();
  await choose(/SYNTHETIC_PRIVATE_FIRST_ITEM.*수령인 1 선택$/, firstRecipient);
  await choose(/SYNTHETIC_PRIVATE_FIRST_ITEM.*수령인 2 선택$/, secondRecipient);
  await expectNamesOnly(dispatch, state.recipients);
  const secondQuantity = page.getByRole("spinbutton", { name: /SYNTHETIC_PRIVATE_FIRST_ITEM.*배부 수량 2$/ });
  await secondQuantity.fill("4");
  await expect(page.getByText("이 물품의 배부 수량 합계가 보유 수량보다 많습니다.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "배부 내용 확인", exact: true })).toBeDisabled();
  await secondQuantity.fill("2");
  await page.getByRole("button", { name: "배부 내용 확인", exact: true }).click();
  await expectNamesOnly(dispatch, state.recipients);
  await page.getByRole("button", { name: "배부 확정", exact: true }).click();
  await expect(page.getByRole("heading", { name: "배부 완료", exact: true })).toBeVisible();
  expect(api.attempts[2].command).toMatchObject({ type: "dispatchBatch", lines: [
    { itemId, recipientId: learnerId, quantity: 1 }, { itemId, recipientId: secondRecipient.id, quantity: 2 },
  ] });
  expect(stock(state)).toBe(1);
  expect(state.operations.movements).toHaveLength(4);
  expect(api.resolves).toEqual([]);
  expect((await cameraState(page)).attempts).toBe(0);
  expectNoUnexpected(api);
});

test("수령인별 배정은 겹치는 물품을 합산하고 휴대폰에서 3명에게 한 번에 배부한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockInventory(page);
  const state = api.data.get(projects.first)!;
  state.dispatchBatch = true;
  const items = state.operations.items, people = state.recipients;
  const purchase = state.operations.purchases[0];
  items[0].data.name = "물품 a";
  for (const letter of "bcdefghijklmnop") {
    const item = clone(items[0]);
    item.id = crypto.randomUUID();
    item.data.name = "물품 " + letter;
    item.data.unit = letter < "d" ? "개" : "권";
    items.push(item);
    state.itemMetadata.push({ itemId: item.id, category: letter < "d" ? "사무용품" : "교육 > 교재" });
    purchase.data.lines.push({ itemId: item.id, quantity: 5, unitPrice: 100 });
  }
  state.transactions[0] = { entity: "purchase", record: clone(purchase), voided: false, priceKnown: items.map(() => true) };
  for (const letter of "ABC") {
    const learner = clone(state.operations.learners[0]);
    const person = { ...people[0], id: crypto.randomUUID(), name: "합성 " + letter, institutionNumber: "SYN-" + letter,
      qrToken: null, qrRevision: 0 };
    learner.id = person.id;
    learner.data.name = person.name;
    learner.data.institutionNumber = person.institutionNumber;
    people.push(person);
    state.operations.learners.push(learner);
  }
  await openInventory(page, false);
  await page.getByRole("tab", { name: "물품 배부", exact: true }).click();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const dispatch = page.locator(".si-ledger-dispatch");
  const personButton = (person: string) => dispatch.locator(".si-ledger-dispatch-common")
    .getByRole("button", { name: "합성 " + person, exact: true });
  const quantity = (person: string, item: string) => dispatch.getByRole("spinbutton", {
    name: "물품 " + item + " 합성 " + person + " 배부 수량", exact: true,
  });
  const summary = page.getByRole("region", { name: "배부 요약" });
  const allocations = summary.getByRole("table", { name: "수령인별 배부 내역" });
  const personRow = (person: string) => allocations.getByRole("row", { name: new RegExp("합성 " + person) });
  const choose = async (person: string, products: string) => {
    await button(person === "A" ? "수령인 먼저 선택" : "수령인 추가").click();
    const picker = page.getByRole("dialog", { name: "배부 수령인 선택" });
    await expectNamesOnly(picker, people);
    await picker.getByRole("radio", { name: "합성 " + person, exact: true }).check();
    await picker.getByRole("button", { name: "선택 적용" }).click();
    await expect(personButton(person)).toHaveAttribute("aria-pressed", "true");
    await expect(personRow(person)).toContainText("미배정");
    await expect(button("배부 내용 확인")).toBeDisabled();
    if (person !== "A") {
      await expect(quantity(person, "a")).toHaveValue("0");
      await personButton("A").click();
      await expect(quantity("A", "a")).toHaveValue("2");
      await expect(personRow(person)).toContainText("미배정");
      await personButton(person).click();
      if (person === "B") {
        await button("물품 추가").click();
        await button("배부 입력 계속").click();
        await expect(personButton("B")).toHaveAttribute("aria-pressed", "true");
        await expect(personRow("B")).toContainText("미배정");
        await expect(personRow("A")).toContainText(/물품 a\s*2개/);
        await button("물품 a 합성 B 배부 수량 늘리기").click();
        await expect(quantity("B", "a")).toHaveValue("1");
        await button("물품 a 합성 B 배부 수량 줄이기").click();
        await expect(quantity("B", "a")).toHaveValue("0");
        await expect(button("물품 a 합성 B 배부 수량 줄이기")).toBeDisabled();
        await expect(personRow("B")).toContainText("미배정");
      }
      const assigned = page.getByRole("checkbox", { name: "합성 " + person + " 물품 " + products[0] + " 배정" });
      await assigned.check();
      await quantity(person, products[0]).fill("2");
      await expect(button("배부 내용 확인")).toBeEnabled();
    }
    await expect(button("물품 대장에서 더 선택")).toHaveCount(0);
    await button(person === "A" ? "물품 대장에서 선택" : "물품 추가").click();
    for (const letter of products) {
      const choice = page.getByRole("checkbox", { name: "물품 " + letter + " 배부 선택" });
      if (person !== "A" && letter === products[0]) {
        await expect(choice).toBeChecked();
        await expect(choice).toBeDisabled();
      } else await choice.check();
    }
    const action = button("배부 내용 입력");
    if (person === "A") {
      await page.getByRole("checkbox", { name: "물품 p 배부 선택" }).scrollIntoViewIfNeeded();
      await expect(action).toBeInViewport({ ratio: 1 });
      const nav = page.getByRole("navigation", { name: "빠른 업무 메뉴" });
      expect((await action.boundingBox())!.y + (await action.boundingBox())!.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
      await page.setViewportSize({ width: 844, height: 390 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(action).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await action.click();
    await expect(page.getByRole("radio", { name: "수령인별로 배정" })).toBeChecked();
    await expect(personButton(person)).toHaveAttribute("aria-pressed", "true");
    if (person !== "A") {
      await expect(quantity(person, products[0])).toHaveValue("2");
      await quantity(person, products[0]).fill("1");
      await expect(personRow("A")).toContainText(/물품 a\s*2개/);
    }
  };
  await choose("A", "abc");
  await page.getByRole("button", { name: /물품 a .*늘리기/ }).click();
  await choose("B", "bdf");
  await choose("C", "deg");
  const d = quantity("C", "d");
  await d.fill("5");
  await expect(button("배부 내용 확인")).toBeDisabled();
  await expect(page.getByRole("button", { name: /물품 d .*늘리기/ })).toBeDisabled();
  await d.fill("2");
  await page.getByRole("button", { name: /물품 d .*줄이기/ }).click();
  await expect(d).toHaveValue("1");
  await quantity("C", "a").fill("3");
  await expect(personRow("C")).toContainText(/물품 a\s*3개/);
  await quantity("C", "a").fill("0");
  await expect(personRow("C")).not.toContainText("물품 a");
  await personButton("B").click();
  await expect(quantity("B", "b")).toHaveValue("1");
  await expect(quantity("B", "d")).toHaveValue("1");
  await expect(quantity("B", "a")).toHaveValue("0");
  await personButton("A").click();
  await expect(quantity("A", "a")).toHaveValue("2");
  await expect(summary).toContainText("3명 · 7종 · 9건");
  await expect(summary.getByRole("row", { name: "사무용품 3종 5개" })).toBeVisible();
  await expect(summary.getByRole("row", { name: "교육 > 교재 4종 5권" })).toBeVisible();
  await expect(summary.getByRole("table", { name: "분류별 배부 합계" }).locator("tfoot")).toContainText("10");
  const expectAssignments = async () => {
    await expect(allocations.locator("tbody tr")).toHaveCount(3);
    await expect(personRow("A")).toContainText(/물품 a\s*2개\s*물품 b\s*1개\s*물품 c\s*1개/);
    await expect(personRow("B")).toContainText(/물품 b\s*1개\s*물품 d\s*1권\s*물품 f\s*1권/);
    await expect(personRow("C")).toContainText(/물품 d\s*1권\s*물품 e\s*1권\s*물품 g\s*1권/);
    await expectNamesOnly(dispatch, people);
  };
  await expectAssignments();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await button("배부 내용 확인").click();
  await expect(summary).toContainText("3명 · 7종 · 9건");
  await expectAssignments();
  expect(api.attempts).toHaveLength(0);
  await button("배부 확정").click();
  await expect(page.getByRole("heading", { name: "배부 완료" })).toBeVisible();
  expect(api.attempts).toHaveLength(1);
  expect(api.attempts[0].command).toMatchObject({ type: "dispatchBatch", lines:
    ["abc", "bdf", "deg"].flatMap((products, index) => [...products].map(letter => ({
      recipientId: people[index + 1].id, itemId: items["abcdefg".indexOf(letter)].id, quantity: letter === "a" ? 2 : 1,
    }))) });
  expect(items.slice(0, 7).map(item => stock(state, item.id))).toEqual([3, 3, 4, 3, 4, 4, 4]);
  expect((await cameraState(page)).attempts).toBe(0);
  expectNoUnexpected(api);
});

for (const [width, height] of [[320, 568], [360, 640], [390, 844], [1366, 768]]) {
  test("긴 검수표 하단에서 보류 칸과 실수령 정보로 이동하고 포장 수는 그대로 둔다 " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const api = await mockInventory(page);
    await openInventoryHome(page);
    await page.locator("#si-tab-receive").click();
    const csv = [
      "물품명,규격,단위,수량,단가,거래처,취득일,분류",
      ...Array.from("가나다라마바사아자차").map(letter =>
        "합성 문구 " + letter + ",파랑,개,2,500,합성 상점,2031-04-09,사무용품"),
      '합성 복사용지,"5,000매/BOX",,2,3000,합성 상점,2031-04-09,사무용품',
      "합성 노트,노랑,,2,500,합성 상점,2031-04-09,사무용품",
      '합성 인화지,"5,000매/BOX",매,2,3000,합성 상점,2031-04-09,사무용품',
    ].join("\n");
    const file = { name: "합성-수량단위.csv", mimeType: "text/csv", buffer: Buffer.from(csv) };
    const archive = width === 390 ? await mockReceiptArchive(page, file, educationOrigin, projects.first, actors.a, at) : null;
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "문서 파일 선택", exact: true }).click();
    await (await chooser).setFiles(file);
    const rows = page.locator(".si-receipt-line");
    await expect(rows).toHaveCount(13);
    const unit = rows.nth(12).getByLabel("단위", { exact: true });
    const missing = rows.nth(10).getByLabel("단위", { exact: true });
    await expect(unit).toHaveValue("매");
    await expect(missing).toHaveValue("");
    await expect(rows.nth(11).getByLabel("단위", { exact: true })).toHaveValue("개");
    const qty = rows.nth(2).getByLabel("수량", { exact: true });
    await qty.fill("");
    const footer = page.locator(".si-confirm-block");
    const next = footer.getByRole("button", { name: "입고 확정 단계로" });
    await expect(next).toBeDisabled();
    await next.evaluate(el => el.scrollIntoView({ block: "center" }));
    const jump = footer.getByRole("button", { name: "13행 확인 위치로", exact: true });
    await expect(footer).toContainText("포장 BOX / 원문 매");
    await expectUncovered(jump);
    await page.screenshot({ path: info.outputPath("review-shortcut.png") });
    if (width > 640) await jump.press("Enter");
    else await jump.click();
    await expect(unit).toBeFocused();
    await expectUncovered(unit);
    await expect(unit).toHaveValue("매");
    await expect(qty).toHaveValue("");
    const usePack = rows.last().getByRole("button", { name: "13행 규격의 BOX 선택" });
    await expect(rows.last().getByRole("button", { name: "13행 매 유지" })).toBeVisible();
    await expect(rows.nth(11).getByRole("button", { name: /규격의/ })).toHaveCount(0);
    await expectUncovered(usePack);
    await page.screenshot({ path: info.outputPath("unit-choice.png") });
    const keepPrinted = width === 390;
    if (keepPrinted) await rows.last().getByRole("button", { name: "13행 매 유지" }).click();
    else await usePack.click();
    await expect(unit).toHaveValue(keepPrinted ? "매" : "BOX");
    await expect(rows.last().getByLabel("수량", { exact: true })).toHaveValue("2");
    await expect(missing).toHaveValue("");
    await expect(jump).toHaveCount(0);
    await goToReceiptConfirmation(page);

    const reviewed = page.locator("#oi-purchase-confirm");
    const post = footer.getByRole("button", { name: "라벨 없이 입고 확정", exact: true });
    await expect(reviewed).toBeDisabled();
    await expect(post).toBeDisabled();
    await post.evaluate(el => el.scrollIntoView({ block: "center" }));
    const quantityJump = footer.getByRole("button", { name: "실수령 수량 입력칸으로" });
    await expect(footer.getByRole("status")).toContainText("3행");
    await expectUncovered(quantityJump);
    await page.screenshot({ path: info.outputPath("confirm-shortcut.png") });
    await quantityJump.click();
    const actual = page.getByLabel("3행 실수령 수량", { exact: true });
    await expect(actual).toBeFocused();
    await expectUncovered(actual);
    await page.getByRole("button", { name: "3행 실제 수량 1 늘리기", exact: true }).click();
    await expect(actual).toHaveValue("1");
    await expect(reviewed).toBeDisabled();

    const unitJump = footer.getByRole("button", { name: "실수령 단위 입력칸으로" });
    await expect(footer.getByRole("status")).toContainText("11행");
    await unitJump.click();
    const actualUnit = page.getByLabel("11행 실수령 단위", { exact: true });
    await expect(actualUnit).toBeFocused();
    await expectUncovered(actualUnit);
    await expect(actualUnit).toHaveValue("");
    const picks = page.getByRole("group", { name: "11행 실제 단위 선택" });
    const box = picks.getByRole("button", { name: "BOX", exact: true });
    await expect(box).toHaveAttribute("aria-pressed", "false");
    await page.screenshot({ path: info.outputPath("actual-unit.png") });
    await box.click();
    await expect(box).toHaveAttribute("aria-pressed", "true");
    await expect(actualUnit).toHaveValue("BOX");
    await expect(unitJump).toHaveCount(0);
    const summary = page.getByRole("region", { name: "실수령 물품 요약표" });
    for (const name of ["합성 복사용지", "합성 인화지"]) {
      const row = summary.getByRole("row").filter({ hasText: name });
      await expect(row.getByRole("cell", { name: "5,000매/BOX", exact: true })).toBeVisible();
      const received = keepPrinted && name === "합성 인화지" ? "2 매" : "2 BOX";
      await expect(row.getByRole("cell", { name: received, exact: true })).toBeVisible();
    }
    await expect(summary.getByRole("row").filter({ hasText: "합성 노트" })).toContainText("기본 단위");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(reviewed).toBeEnabled();
    await expect(reviewed).not.toBeChecked();
    await expect(post).toBeDisabled();
    expect(api.attempts).toHaveLength(0);
    if (archive) {
      expect(archive.steps).toEqual([]);
      await reviewed.check();
      await post.dblclick();
      const ledger = page.locator("#si-saved-ledger");
      await expect(ledger).toBeVisible();
      expect(archive.steps).toEqual(["prepare", "upload", "commit"]);
      expect(api.attempts).toHaveLength(1);
      const { command } = api.attempts[0];
      if (command.type !== "receive") throw Error("Expected one receipt");
      expect(command.evidenceId).toBe(archive.itemId);
      expect(command.lines).toHaveLength(13);
      expect(command.lines[2].quantity).toBe(1);
      expect(command.lines[10]).toMatchObject({ quantity: 2, item: { unit: "BOX", spec: "5,000매/BOX" } });
      expect(command.lines[11]).toMatchObject({ quantity: 2, item: { unit: "개" } });
      expect(command.lines[12]).toMatchObject({ quantity: 2, item: { unit: "매", spec: "5,000매/BOX" } });
      const single = command.lines[12].itemId;
      await page.getByLabel("대장에서 확인할 입고 물품").selectOption(single);
      await ledger.click();
      const row = page.locator('#si-panel-stock tbody[data-item-id="' + single + '"]');
      await expect(row.locator(".si-stock-item > summary")).toBeFocused();
      await expect(row.locator(".si-stock-item-qty")).toContainText(/2\s*매/);
      await page.screenshot({ path: info.outputPath("matched-ledger.png") });
      expect(api.attempts).toHaveLength(1);
    }
    expectNoUnexpected(api);
  });
}

// The action counter starts after selecting an original. The final click
// itself acknowledges actual delivery. No separate approval or typing.
function countReceiptActions(page: Page) {
  return page.evaluateHandle(() => {
    const result = { actions: 0, inputs: 0 };
    document.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest("button,input[type=checkbox],summary")) result.actions++;
    }, true);
    document.addEventListener("input", () => result.inputs++, true);
    return result;
  });
}

for (const [width, height] of [[360, 640], [1366, 768]]) {
  test("원문에 없는 선택 정보는 비워 두고 실수령 확인 한 번으로 직접 입고 " + width, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height });
    const api = await mockInventory(page);
    const omitPrice = width === 1366;
    const file = { name: "합성-일반.pdf", mimeType: "application/pdf",
      buffer: Buffer.from(await syntheticStatementPdf({ omitSpec: true, omitPrice })) };
    const archive = await mockReceiptArchive(page, file, educationOrigin, projects.first, actors.a, at);
    await openInventoryHome(page);
    await page.locator("#si-tab-receive").click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "문서 파일 선택", exact: true }).click();
    await (await chooser).setFiles(file);
    const card = page.getByRole("region", { name: "받은 물품을 확인하세요" });
    const post = card.getByRole("button", { name: "실수령 확인 · 입고 확정", exact: true });
    await expect(post).toBeEnabled({ timeout: 17000 });
    await expect(page.locator("#si-ready-title")).toBeFocused();
    await expectUncovered(page.locator("#si-ready-title"));
    await expectUncovered(card.getByRole("button", { name: "검수표 수정" }));
    await expect(page.locator(".si-receipt-line")).toHaveCount(0);
    await expect(card).toContainText("SYNTHETIC_PDF_ITEM");
    await expect(card).toContainText("3 개");
    await expect(card).toContainText("기본 단위");
    await expect(card).toContainText("규격 미기재");
    await expect(card).toContainText(omitPrice ? "단가 미기재" : "3,600원");
    await expect(page.locator(".si-row-warning")).toHaveCount(0);
    expect(context.pages()).toHaveLength(1);
    expect(api.attempts).toHaveLength(0);
    expect(archive.steps).toEqual([]);
    const layout = await card.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
    });
    expect(layout).toBe(true);
    await page.screenshot({ path: info.outputPath("ready.png") });
    await expectUncovered(post);
    const counts = await countReceiptActions(page);
    api.holdNextResponse();
    try {
      if (width === 360) await post.dblclick();
      else await post.press("Enter");
      await expect.poll(api.responseHeld).toBe(true);
      await expect(page.locator("#si-saved-ledger")).toHaveCount(0);
      expect(api.attempts).toHaveLength(1);
      await expect(page.locator("#si-post-reviewed")).toBeDisabled();
      expect(await counts.evaluate(value => value)).toEqual({ actions: 1, inputs: 0 });
    } finally { api.releaseResponse(); }
    await expect(page.locator("#si-receipt-saved")).toBeFocused();
    const jump = page.locator("#si-saved-ledger");
    await expectUncovered(jump);
    expect(archive.steps).toEqual(["prepare", "upload", "commit"]);
    expect(api.attempts[0].command).toMatchObject({ type: "receive", evidenceId: archive.itemId,
      lines: [{ item: { name: "SYNTHETIC_PDF_ITEM", unit: "개", spec: "" }, quantity: 3, unitPrice: omitPrice ? null : 1200 }] });
    await jump.click();
    const command = api.attempts[0].command;
    if (command.type !== "receive") throw Error("Expected a single delivery");
    const row = page.locator('#si-panel-stock tbody[data-item-id="' + command.lines[0].itemId + '"]');
    await expect(row.locator(".si-stock-item > summary")).toBeFocused();
    await expect(row.locator(".si-stock-item-qty")).toContainText(/3\s*개/);
    expect(api.attempts).toHaveLength(1);
    expectNoUnexpected(api);
  });
}

for (const [width, height] of [[320, 568], [390, 844]]) {
  test("실수령 한 칸만 직접 선택하고 다른 준비 행을 유지한다 " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const api = await mockInventory(page);
    const quantity = width === 320;
    const table = [
      "물품명,규격,단위,수량,거래처,취득일,분류",
      "문구류,소형,개,2,합성문구,2031-04-09,사무용품",
      quantity ? "색연필,파랑,팩,,합성문구,2031-04-09,미술용품" :
        '복사용지,"5,000매/BOX",매,2,합성문구,2031-04-09,사무용품',
    ].join("\n");
    const file = { name: "합성-수령표.csv", mimeType: "text/csv", buffer: Buffer.from(table) };
    const archive = await mockReceiptArchive(page, file, educationOrigin, projects.first, actors.a, at);
    await openInventoryHome(page);
    await page.locator("#si-tab-receive").click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "문서 파일 선택", exact: true }).click();
    await (await chooser).setFiles(file);
    const card = page.locator(".si-ready-review");
    const post = page.locator("#si-post-reviewed");
    await expect(card).toContainText("2행 중 1행 확인 필요");
    await expect(card.getByRole("listitem").first()).toContainText("2행");
    const counts = await countReceiptActions(page);
    await expect(post).toBeDisabled();
    await expect(card).toContainText("문구류");
    const pick = card.getByRole("button", { name: quantity ? "2 팩" : "2 BOX", exact: true });
    await expect(pick).toHaveAttribute("aria-pressed", "false");
    await expectUncovered(pick);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.screenshot({ path: info.outputPath("choose.png") });
    if (quantity) {
      await expect(card.getByRole("textbox")).toHaveValue("");
    } else {
      await expect(card.getByRole("button", { name: "2 매", exact: true })).toHaveAttribute("aria-pressed", "false");
      await expect(card).toContainText("5,000매/BOX");
    }
    const previousBottom = await pick.evaluate(el => el.getBoundingClientRect().bottom);
    await pick.click();
    await expect(pick).toHaveAttribute("aria-pressed", "true");
    await expect(post).toBeEnabled();
    expect(api.attempts).toHaveLength(0);
    expect(archive.steps).toEqual([]);
    await expectUncovered(post);
    await expectUncovered(pick);
    expect(await post.evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThan(previousBottom + 12);
    await page.screenshot({ path: info.outputPath("confirmed-unit.png") });
    await post.click();
    expect(await counts.evaluate(value => value)).toEqual({ actions: 2, inputs: 0 });
    await expect(page.locator("#si-receipt-saved")).toBeFocused();
    expect(archive.steps).toEqual(["prepare", "upload", "commit"]);
    expect(api.attempts).toHaveLength(1);
    expect(api.attempts[0].command).toMatchObject({ type: "receive", evidenceId: archive.itemId, lines: [
      { item: { name: "문구류", unit: "개" }, quantity: 2, unitPrice: null },
      { item: { unit: quantity ? "팩" : "BOX" }, quantity: 2, unitPrice: null },
    ] });
    expectNoUnexpected(api);
  });
}
