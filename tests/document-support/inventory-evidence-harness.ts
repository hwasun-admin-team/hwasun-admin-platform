import { SmartInventoryWorkspace, type SmartInventoryPort } from "../../src/smart-inventory-workspace";
import type { InventoryCommand, InventoryReceipt, InventorySnapshot } from "../../src/smart-inventory-types";
import type { InventoryReceiptPreview } from "../../src/inventory-receipt";
import type { InventoryLabelInput } from "../../src/inventory-label-pdf";
import type { OpsScope, OpsWorkspacePort, ReceiptOCRProgress } from "../../src/operations-types";
import { createInventoryEvidenceReader } from "../../src/inventory-evidence-reader";

export const project = "b1000000-0000-4000-8000-000000000001";
const actor = "b2000000-0000-4000-8000-000000000001";
export const evidence = "b3000000-0000-4000-8000-000000000001";
type EvidenceHarness = {
  workspace: SmartInventoryWorkspace; service: SmartInventoryPort;
  state: ReturnType<SmartInventoryPort["state"]>; snapshot: InventorySnapshot;
  scope: OpsScope | null; access: boolean;
  reads: string[]; previews: InventoryReceiptPreview[]; signals: AbortSignal[];
  calls: { command: InventoryCommand; requestId: string }[];
  uploads: { name: string; operationId: string; bytes: number[] }[];
  pdfs: InventoryLabelInput[][]; ocrCalls: string[];
  flags: { holdReader: boolean; uncertain: boolean; largePreview: boolean };
  releases: (() => void)[]; emit(): void;
};
export type EvidenceWindow = Window & { evidenceHarness: EvidenceHarness };

export function mountInventoryEvidenceHarness() {
  const record = <D,>(id: string, data: D) => ({ id, data, revision: 1, updatedAt: "2031-04-09T01:00:00Z", updatedBy: actor });
  const snapshot: InventorySnapshot = { contractVersion: "smart-inventory-1", projectId: project, actorId: actor, revision: 0, permissions: { read: true, write: true, recipients: false }, operations: { contractVersion: "operations-ledger-1", projectId: project, role: "operator", programs: [], learners: [], enrollments: [], items: [], purchases: [], movements: [] }, itemMetadata: [], itemNumbers: [], quarterlyAudits: [], recipients: [], transactions: [], events: [] };
  const state: EvidenceHarness["state"] = { phase: "ready", snapshot: structuredClone(snapshot), busy: false, resolving: false, message: "합성 보호 원장", mutationOutcome: "none", pendingRequestId: null, lastReceipt: null };
  const fixture = { scope: { userId: actor, projectId: project }, access: true, snapshot, state, reads: [], previews: [], signals: [], calls: [], uploads: [], pdfs: [], ocrCalls: [], flags: { holdReader: false, uncertain: false, largePreview: false }, releases: [] } as unknown as EvidenceHarness;
  const listeners = new Set<() => void>(), receipts = new Map<string, InventoryReceipt>();
  let frozen: { command: InventoryCommand; requestId: string } | null = null;
  const emit = fixture.emit = () => listeners.forEach(listener => listener());
  const service: SmartInventoryPort = {
    state: () => structuredClone(state), subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(scope) { fixture.scope = { ...scope }; snapshot.projectId = scope.projectId; snapshot.operations.projectId = scope.projectId; state.phase = "ready"; state.snapshot = structuredClone(snapshot); emit(); },
    suspend() { state.phase = "loading"; state.snapshot = null; emit(); },
    disconnect() { frozen = null; state.phase = "disconnected"; state.snapshot = null; state.pendingRequestId = null; state.mutationOutcome = "none"; emit(); },
    pause() {}, resume() {}, async refresh() { state.phase = "ready"; state.snapshot = structuredClone(snapshot); emit(); return true; },
    async resolve() { return null; },
    async command(command, requestId = crypto.randomUUID()) {
      fixture.calls.push({ command: structuredClone(command), requestId }); state.busy = true; emit();
      if (command.type !== "receive") throw new Error("Synthetic intake fixture accepts only receive");
      if (!receipts.has(requestId)) {
        for (const line of command.lines) {
          if (!line.item) continue;
          snapshot.operations.items.push(record(line.itemId, line.item));
          snapshot.itemMetadata.push({ itemId: line.itemId, category: line.category });
          const serial = snapshot.operations.items.length;
          snapshot.itemNumbers!.push({ itemId: line.itemId, serial, productCode: "3104" + String(serial).padStart(4, "0") });
        }
        const purchase = record(command.id, { date: command.date, vendor: command.vendor, documentType: command.documentType, evidenceId: command.evidenceId, reference: command.reference, notes: command.notes, lines: command.lines.map(line => ({ itemId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice ?? 0 })) });
        snapshot.operations.purchases.push(purchase); snapshot.transactions.push({ entity: "purchase", record: purchase, voided: false, priceKnown: command.lines.map(line => line.unitPrice !== null) }); snapshot.revision++;
        receipts.set(requestId, { contractVersion: "smart-inventory-1", projectId: snapshot.projectId, actorId: actor, requestId, entity: "purchase", id: command.id, revision: 1, qrToken: null });
      }
      state.busy = false;
      if (fixture.flags.uncertain) { fixture.flags.uncertain = false; frozen = { command: structuredClone(command), requestId }; state.phase = "unavailable"; state.snapshot = null; state.pendingRequestId = requestId; state.mutationOutcome = "uncertain"; state.message = "합성 저장 결과 미확인"; emit(); return false; }
      frozen = null; state.phase = "ready"; state.snapshot = structuredClone(snapshot); state.lastReceipt = receipts.get(requestId)!; state.pendingRequestId = null; state.mutationOutcome = "saved"; emit(); return true;
    },
    async retry() { return frozen ? service.command(frozen.command, frozen.requestId) : false; },
    get hasPendingWork() { return state.busy || !!state.pendingRequestId; },
  };
  const ocr = { async recognize(file: File) { fixture.ocrCalls.push(file.name); return { date: "2031-04-09", vendor: "SYNTHETIC_IMAGE_VENDOR", reference: "", rawText: "거래일: 2031-04-09\n상호: SYNTHETIC_IMAGE_VENDOR\n품명\t규격\t단위\t수량\t단가\nSYNTHETIC_IMAGE_ITEM\tA4\t개\t2\t1100", warnings: [], lines: [{ name: "SYNTHETIC_IMAGE_ITEM", spec: "A4", unit: "개", quantity: 2, unitPrice: 1100, raw: "합성 영상 판독 제안" }] }; } };
  const read = createInventoryEvidenceReader(ocr);
  const port: OpsWorkspacePort = { state: () => ({ phase: "disconnected", snapshot: null, busy: false, message: "Legacy path unused" }), subscribe: () => () => {}, execute: async () => false, refresh: async () => false };
  const root = document.createElement("section"); root.id = "operations-inventory"; root.className = "smart-inventory"; document.body.replaceChildren(root);
  const workspace = new SmartInventoryWorkspace(port, { smart: service, scope: () => fixture.scope, accessReady: () => fixture.access, ocr,
    readEvidence: async (file: File, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) => {
      fixture.reads.push(file.name); if (signal) fixture.signals.push(signal);
      let preview: InventoryReceiptPreview = await read(file, progress, signal);
      if (fixture.flags.largePreview) { fixture.flags.largePreview = false; preview = { ...preview, lines: Array.from({ length: 101 }, (_, i) => ({ ...preview.lines[0], name: `SYNTHETIC_LARGE_${i}` })) }; }
      fixture.previews.push(structuredClone(preview));
      if (fixture.flags.holdReader) { fixture.flags.holdReader = false; await new Promise<void>(resolve => fixture.releases.push(resolve)); }
      return preview;
    },
    canUploadEvidence: () => true,
    uploadEvidence: async (file: File, operationId: string) => { fixture.uploads.push({ name: file.name, operationId, bytes: [...new Uint8Array(await file.arrayBuffer())] }); return evidence; },
    downloadLabels: async labels => { fixture.pdfs.push(structuredClone([...labels])); },
    cameraFactory: () => ({ async start() {}, stop() {} }),
  });
  Object.assign(fixture, { workspace, service }); (window as unknown as EvidenceWindow).evidenceHarness = fixture; workspace.mount(root);
}
