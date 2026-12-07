import type { Page } from "@playwright/test";
import type { OpsSnapshot } from "../src/operations-types";
import type { InventorySnapshot } from "../src/smart-inventory-types";
import type { InventoryFieldSnapshot } from "../src/inventory-field-types";

/** Mirror the inventory RPC's minimal projection, using synthetic fixture rows
 * only. Full education records and contact/support data never enter this RPC. */
export function inventoryFixtureProjection(
  source: OpsSnapshot,
  actorId: string,
  permissions: { write: boolean; recipients: boolean },
  deleted: (id: string) => boolean = () => false,
): InventorySnapshot {
  const recipients = permissions.write && permissions.recipients;
  const operations = structuredClone(source);
  operations.programs = [];
  operations.enrollments = [];
  operations.learners = operations.learners.map(row => ({
    ...row,
    data: {
      ...row.data,
      name: recipients ? row.data.name : "수령인",
      institutionNumber: recipients ? row.data.institutionNumber : "",
      phone: "", guardianName: "", guardianPhone: "", notes: "",
    },
  }));
  return {
    contractVersion: "smart-inventory-1",
    projectId: source.projectId,
    actorId,
    revision: 0,
    permissions: { read: true, write: permissions.write, recipients },
    operations,
    itemMetadata: source.items.map(item => ({ itemId: item.id, category: "" })),
    recipients: recipients ? source.learners
      .filter(row => row.data.status === "active" && !deleted(row.id))
      .map(row => ({ id: row.id, name: row.data.name, institutionNumber: row.data.institutionNumber, qrToken: null, qrRevision: 0 })) : [],
    transactions: [
      ...source.purchases.map(record => ({ entity: "purchase" as const, record: structuredClone(record), voided: false, priceKnown: record.data.lines.map(() => true) })),
      ...source.movements.map(record => ({ entity: "movement" as const, record: structuredClone(record), voided: false })),
    ],
    events: [],
  };
}

/** The new field API adds only label bindings and physical-check dates. Keep
 * the original RPC projection unchanged for older clients. */
export function inventoryFieldFixtureProjection(
  ...args: Parameters<typeof inventoryFixtureProjection>
): InventoryFieldSnapshot {
  return { ...inventoryFixtureProjection(...args), labels: [], inspections: [] };
}

/** These integration suites exercise HTTP authorization, using polling rather
 * than opening a real Supabase socket. The smart route suite mocks live events. */
export async function blockInventoryFixtureRealtime(page: Pick<Page, "routeWebSocket">) {
  await page.routeWebSocket("wss://gbqmrsyjxdoyusfcjlna.supabase.co/realtime/v1/websocket*", socket => {
    socket.close({ code: 1000, reason: "Synthetic inventory polling fixture" });
  });
}
