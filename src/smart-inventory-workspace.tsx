import { receiptUnitResolver } from "./receipt-review-unit";
import { StatusToast } from "./status-toast-view";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { mobileBackStack, type MobileStep } from "./mobile-back-stack";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { InventoryOptions } from "./operations-inventory";
import type { OpsItem, OpsMovement, OpsRecord, OpsScope, OpsWorkspacePort, ReceiptOCRProgress } from "./operations-types";
import type { DispatchRecovery, InventoryCatalogCommand, InventoryCommand, InventoryReceipt, InventoryRecipient, InventoryResolve, InventorySnapshot, InventoryTransaction } from "./smart-inventory-types";
import { encodeInventoryItemQR, isQuickReceiveItemName, parseInventoryQR } from "./smart-inventory-model";
import type { InventoryCodeResolve, InventoryItemLabel, InventoryLabelKind } from "./inventory-field-types";
import { parseInventoryCode, parseInventoryScan, findInventoryDraftCode } from "./inventory-field-model";
import { inventoryPrintCodes, manualCodeError } from "./inventory-print-codes";
import { preparePrintFontEngine } from "./print-pdf-document";
import { InventoryFieldPanel, QuickInventoryPanel, ProductLabelOption, initialInventoryFieldUI, emptyInventoryLabel, inspectionDate, isReviewedQuickName, quickNameCorrection, type InventoryFieldUI, type QuickInventoryLine } from "./inventory-field-workspace";
import { InventoryCategoryEditor } from "./inventory-category-editor";
import { stockMatchesWords, stockSearchText, stockSearchWords } from "./inventory-stock-groups";
import { categoryForSave, compareItemRegistration, inventoryStockRows, parseInventoryCategory, type InventoryCategoryPath } from "./inventory-stock-model";
import { stockQuantity, itemLoanBalance, opsDate } from "./operations-model";
import { seoulToday, sortDirectoryRows, type DirectorySort } from "./directory-presentation";
import { InventoryQrCamera } from "./inventory-qr-camera";
import { InventoryNameDictation } from "./inventory-name-dictation";
import { purchaseCalendarHref, purchaseInventoryRoute, requestedInventoryTab, updateInventoryAddress } from "./inventory-navigation";
import { inventoryQuickScanHref, inventoryQuickScanRequested } from "./inventory-quick-scan";
import { adaptReceiptDraft, isReceiptShipping, receiptQuantity, receiptStockLines, validateInventoryReceiptPreview, type InventoryReceiptPreview, type InventoryReceiptIssue, type InventoryReceiptLine, type InventoryLineEvidence, type InventoryDocumentEvidence } from "./inventory-receipt";
import type { InventoryEvidenceTable } from "./inventory-evidence-parser";
import { applyKnownReceiptLayout } from "./receipt-layout-reuse";
import { isDistinctReceiptVendorCode, receiptVendorCandidate, receiptVendorCanRemember, rememberReceiptVendorItem, type ReceiptVendorLine } from "./receipt-vendor-item-memory";
import { ReceiptSourceGrid, type ReceiptSourceGridDraft } from "./receipt-source-review";
import { ReceiptRegionSourceSheet } from "./receipt-region-source-sheet";
import { ReceiptScanPdfButton } from "./receipt-scan-pdf-button";
import { ReceiptReviewPrintButton } from "./receipt-review-print";
import { splitReceiptSourceTables } from "./receipt-source-selection";
import { inventoryPackageConflict, inventoryPackageName } from "./inventory-package-name";
import { categoryProposal, prepareInventoryIntakePreview, receiptNameBeforeSpecEdit, receiptPackageDiffers, receiptSkuKey } from "./inventory-intake-proposals";
import { inventoryProductLabelLayout, downloadInventoryLabelsPDF, downloadRecipientQrPDF, validateInventoryLabelCode, inventoryRackItems, maxInventoryPrintItems, productLabelTotal, rackLabelsPerPage, productLabelsPerPage, type InventoryLabelLayout, type InventoryLabelInput } from "./inventory-label-pdf";
import { ReceiptGptNotices, ReceiptGptPanel } from "./receipt-gpt-panel";
import type { GptReview } from "./receipt-gpt-import";
import { GptAmounts } from "./receipt-gpt-amounts";
import { gptDifference, readGptTable, type GptSummary } from "./receipt-gpt-review";
import { parseInventoryPaste } from "./inventory-paste-intake";
import { clipboardFailure, evidenceFromPaste } from "./inventory-evidence-clipboard";
import { ReceiptRowSource, ReceiptSourcePreview } from "./receipt-row-source";
import { canSimplifyIntakeReview, matchesRecordedIntake } from "./inventory-intake-readiness";
import { needsHistoryReview, singleReceiptFacts, type ReceiptQuestion } from "./inventory-single-receipt";
import { ReceiptReadyReview } from "./inventory-ready-review";
import { ReceiptMetadataReview, type ReceiptMetadataReader } from "./receipt-metadata-review";
import { receiptMergePlan, mergeReceiptRows, tableReadings } from "./receipt-region-merge";
import { probeText, inspectReceipt, inspectionStamp, probeChoices, probeLabels, type InspectionLine, type ReceiptProbeReader } from "./receipt-inspection";
import { ReceiptInspectionPanel, type ReceiptDecision } from "./receipt-inspection-panel";
import { ReceiptCellScanEditor, receiptCandidateIsStale, type ReceiptCellReader, type ReceiptCellMark, type ReceiptCellTarget, type ReceiptCellField, type ReceiptPendingCell } from "./receipt-cell-scan";
import { containsReceiptRegion, sameReceiptRegion } from "./receipt-region-geometry";
import { receiptCellReview, receiptNameNeedsReview, reviewedReceiptSpelling, type ReceiptReviewField } from "./receipt-review-quality";
import { ReceiptExceptionQueue } from "./receipt-exception-queue";
import { InventoryReceiptTable, receiptValueUnread } from "./inventory-receipt-table";
import { ReceiptRegionEditor, ReceiptRegionExcerpt, type ReceiptRegion } from "./receipt-region-editor";
import type { InventoryEvidenceRegionReader } from "./inventory-evidence-reader";
import { inventoryScanReviewCaption, type InventoryFirstRead, type InventoryRegionRead } from "./inventory-review-progress";
import "./smart-inventory-workspace.css";
import "./inventory-label-workflow.css";
import { canCorrectJournalLine, draftJournalCorrection, inspectCorrection, JournalCorrectionDialog, type JournalCorrection } from "./inventory-journal-correction";
import { filterInventoryJournal, inventoryJournal, inventoryJournalSummaries, journalCsvRows, journalDates, journalKinds, type JournalPeriod } from "./inventory-journal";
import { JournalDirection, JournalSummaries } from "./inventory-issue-summary";
import { downloadInventoryCsv } from "./inventory-csv";
import "./inventory-issue-history.css";
import { DispatchRoster, filterDispatchRecipients } from "./inventory-dispatch-roster";
import { addLedgerItems, dispatchRecipientNames, inspectLedgerDispatch, ledgerDispatchLine, maxLedgerDispatchLines, selectLedgerRecipient, type LedgerDispatchDraft } from "./inventory-ledger-dispatch";
import { LedgerDispatchPanel } from "./inventory-ledger-dispatch-panel";
import "./inventory-dispatch.css";
import { InventoryDialog } from "./inventory-dialog";
import { EvidencePhotoCamera, usesNativePhotoCamera } from "./evidence-photo-camera";
import { InventoryActorLabel } from "./inventory-actor-label";
import { OutstandingLoans, outstandingLoans } from "./inventory-outstanding-loans";
import { WorkflowActionIcon } from "./workflow-action-button";
import { InventoryWorkbenchHome } from "./inventory-workbench-home";
import { inventoryTabNames, inventoryTabs, InventoryWorkspaceTabs, type InventoryTab as Tab } from "./inventory-workflow";
import { InventoryOrdersWorkspace } from "./inventory-orders-workspace";
import type { InventoryWorkflowFactory } from "./inventory-purchase-workflow";
import { composeOrderReceiptNote, lockOrderForReceipt, validateOrderReceipt, type PurchaseOrderDraftLine, type InventoryOrderReceiptTarget } from "./inventory-orders";
import { OrderDeliveryDialog, OrderLinkPicker, newOrderDeliveryFields, type OrderDelivery, type OrderDeliveryFields } from "./inventory-order-intake";
import type { StockItemChange } from "./inventory-stock-item-form";
import type { SaveStockPrice } from "./inventory-stock-price";
import { InventoryStockBrowser, type DispatchSourceView } from "./inventory-stock-browser";
import "./inventory-mobile.css";
import { InventoryShortageWorkspace } from "./inventory-shortage-workspace";
import { inventorySheetColumns, InventorySheetColumnToggle } from "./inventory-sheet-columns";
import { StockSheetCells, StockSheetHeadings } from "./inventory-stock-sheet";
import { InventoryQuarterlyWorkspace } from "./inventory-quarterly-workspace";
import { IntakeSteps, ReceiptExpiryDate, ReceiptPostingSummary, actualReceiptFieldId, receiptReviewTotal, unprintedUnitRows, type IntakeStage } from "./inventory-intake-flow";
import { InventoryArt } from "./inventory-art";
import type { ChangeAlert } from "./inventory-alert-trash";
import { InventoryTrashButton } from "./inventory-trash";
import "./inventory-fluent.css";
import "./inventory-fluent-receive.css";
import "./inventory-fluent-ledger.css";
import "./inventory-round-workflows.css";

type SmartState = {
  phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable";
  snapshot: InventorySnapshot | null;
  busy: boolean;
  resolving?: boolean;
  message: string;
  mutationOutcome?: string;
  pendingRequestId?: string | null;
  dispatchRecovery?: DispatchRecovery;
  recoveryStorageUnavailable?: boolean;
  lastReceipt?: InventoryReceipt | null;
  lastCheckedAt?: number | null;
};
export interface SmartInventoryPort {
  state(): SmartState;
  readViewState?(): Readonly<SmartState>;
  readonly selectedScope?: OpsScope | null;
  subscribe(listener: () => void): () => void;
  connect(scope: OpsScope, loadNow?: boolean): void;
  suspend(): void;
  disconnect(): void;
  refresh(): Promise<boolean>;
  command(command: InventoryCommand, requestId?: string): Promise<boolean>;
  resolve(value: string, expectedKind?: "item" | "recipient"): Promise<InventoryResolve | null>;
  lookupCode?(value: string, mode?: "stock"): Promise<InventoryCodeResolve | null>;
  retry(): Promise<boolean>;
  checkDispatch?(): Promise<void>;
  dismissDispatch?(requestId: string): void;
  pause(): void;
  resume(): void;
  readonly hasPendingWork: boolean;
}
export type SmartInventoryWorkspaceOptions = InventoryOptions & {
  workflowServices?: InventoryWorkflowFactory;
  workflowAvailable?: () => boolean;
  smart: SmartInventoryPort | null;
  scope: () => OpsScope | null;
  accessReady?: () => boolean;
  testRecipients?: () => boolean;
  cameraFactory?: () => Pick<InventoryQrCamera, "start" | "stop">;
  downloadLabels?: typeof downloadInventoryLabelsPDF;
  downloadRecipient?: typeof downloadRecipientQrPDF;
  readEvidenceRegion?: InventoryEvidenceRegionReader;
  readEvidenceMetadata?: ReceiptMetadataReader;
  compareEvidenceCells?: ReceiptProbeReader;
  readEvidenceCell?: ReceiptCellReader;
  readEvidence?: (file: File, onProgress: (progress: ReceiptOCRProgress) => void, signal?: AbortSignal) => Promise<InventoryReceiptPreview>;
};

type ReceiptLine = {
  cellSources?: InspectionLine["cellSources"];
  inspection?: InspectionLine["inspection"];
  headers?: InspectionLine["headers"];
  tableChoices?: InspectionLine["tableChoices"];
  key: string; itemId: string; newId: string; expectedRevision: number;
  name: string; spec: string; unit: string; unitSuggested?: boolean; inlineUnit?: boolean; unitConcern?: string; unitFromCatalog?: boolean; category: string; categorySource: string;
  kind: OpsItem["kind"]; location: string; quantity: string; unitPrice: string;
  acquisitionDate: string; expiresOn: string; raw: string; specNotPrinted?: boolean;
  nameBeforeSpecEdit?: string;
  blankSpecSource?: boolean; unpricedSource?: boolean; catalogAmbiguous?: boolean;
  fromGpt?: boolean;
  gptCalculated?: string;
  gptCaution?: boolean;
  vendorSource?: ReceiptVendorLine;
  rememberLink?: { vendor: string; itemId: string };
  reviewOriginal?: { name: string; spec: string; unit?: string; quantity?: string; unitPrice?: string; amount?: string };
  checkedCells?: Partial<Record<ReceiptReviewField, string>>;
  evidence?: InventoryLineEvidence;
};
export type ReceiveDraft = {
  // Local to this draft and its in-memory undo copy. Not part of receiptPreview or receive commands.
  gptReview?: GptReview;
  pendingGptSignature?: string;
  gptSummary?: GptSummary;
  linkedOrder?: InventoryOrderReceiptTarget;
  // An order launched for this source must be linked or dismissed before posting this draft.
  suggestedOrderId?: string;
  id: string; date: string; vendor: string; documentType: "receipt" | "statement" | "manual";
  reference: string; notes: string; evidenceId: string | null; evidenceOperationId: string;
  lines: ReceiptLine[]; confirmed: boolean; warnings: string[]; rawText: string;
  evidence?: InventoryDocumentEvidence;
};
// Use the same values for validation, posting and labels without filling gaps in the source document.
function receiptPostingValues(draft: ReceiveDraft): ReceiveDraft {
  return { ...draft, date: draft.date || seoulToday(), lines: receiptStockLines(draft.lines).map(line => ({
    ...line, quantity: receiptQuantity(line.quantity), unit: line.unit.trim() || "개", category: line.category.trim() || "기타",
  })) };
}
const gptReviewMessage = "붙여넣은 표의 주의 사항을 원본과 대조하세요.";
function reviewVersion(draft: ReceiveDraft) {
  return JSON.stringify(draft.lines.map(line => [line.key, line.itemId, line.name, line.spec, line.quantity, line.unit, line.unitPrice, line.evidence?.lineAmount]));
}
type EvidenceStatus = "attached" | "queued" | "reading" | "ready" | "error" | "saved";
const evidenceStatusLabels: Record<EvidenceStatus, string> = { attached: "원본 연결", queued: "읽기 대기", reading: "읽는 중", ready: "검수 초안", error: "확인 필요", saved: "입고 완료" };
// This proof belongs only to the exact full-file read. It is never an approval
// or part of a receive command, and cannot be reused by another draft.
type SingleRead = {
  baseline: string; project: string; actor: string; revision: number; writable: boolean; archive: boolean;
  question?: ReceiptQuestion;
};
type EvidenceDocument = {
  singleRead?: SingleRead;
  gptInput?: string;
  gptApplied?: string;
  tableAccepted?: boolean;
  reviewCopy?: Pick<EvidenceDocument, "draft" | "sheet" | "sourceGrid" | "tableRegions" | "cellMarks" |
    "pendingCells" | "originalMetadata" | "ocrReview" | "firstRead" | "regionRead" | "tableAccepted" | "baseline" | "gptApplied">;
  savedLabels?: InventoryLabelInput[];
  cellMarks?: ReceiptCellMark[];
  tableRegions?: Record<number, ReceiptRegion>;
  pendingCells?: ReceiptPendingCell[];
  ocrReview?: string[];
  sourceGrid?: {
    id: string;
    tables: InventoryEvidenceTable[];
    groups: { keys: Set<string>; baseline: string; pending?: boolean }[];
    unmatchedKeys: Set<string>;
    editorDraft?: ReceiptSourceGridDraft;
  };
  regionResult?: { preview: InventoryReceiptPreview; region: ReceiptRegion; sourceDraft?: ReceiptSourceGridDraft; sourcePending?: boolean };
  originalMetadata?: { date: string; vendor: string };
  resumeStatus?: EvidenceStatus;
  readingRegion?: boolean;
  firstRead?: Extract<InventoryFirstRead, "completed" | "failed">;
  regionRead?: InventoryRegionRead;
  id: string; file: File; status: EvidenceStatus; draft: ReceiveDraft; sheet: string; baseline: string; message: string };
export const inventoryEvidenceQueueLimits = { files: 10, bytes: 50 * 1024 * 1024, fileBytes: 20 * 1024 * 1024 } as const;
const supportsRegion = (file: File) => /\.(pdf|png|jpe?g|webp)$/i.test(file.name);
const evidenceExtensions = /\.(png|jpe?g|webp|pdf|xlsx|csv)$/i;
type ItemDraft = { id: string; revision: number; category: string; editedCategory?: InventoryCategoryPath; data: OpsItem };
type MovementDraft = { id: string; data: OpsMovement };
type ScanState = {
  stage: "item" | "quantity" | "recipient" | "roster" | "review" | "posting" | "done";
  item: Extract<InventoryResolve, { kind: "item" }> | null;
  recipient: InventoryRecipient | null; rosterSearch?: string; quantity: string; raw: string;
  camera: string; cameraActive: boolean; cameraFailed?: boolean; requestCamera?: boolean; done: InventoryReceipt | null; doneCanceled: boolean;
};
type UIState = {
  pendingOrderBatch?: PurchaseOrderDraftLine[];
  receivingOrder?: InventoryOrderReceiptTarget & { fields: OrderDeliveryFields }; pendingEvidenceOrderId?: string;
  stockOrderItemId?: string;
  stockDetailItemId?: string;
  dispatchSource?: DispatchSourceView;
  journalEntryKey?: string;
  journalItemId: string | null; journalPeriod: { from: string; to: string } | null;
  tab: Tab; stockEditing: boolean; search: string; category: string; order: DirectorySort | "registered"; showInactive: boolean;
  intakeStage: IntakeStage; receive: ReceiveDraft; file: File | null; sheet: string; localBusy: boolean; progress: string;
  documents: EvidenceDocument[]; activeDocumentId: string | null; readingDocumentId: string | null; dragActive: boolean;
  manualReceive: ReceiveDraft | null; manualSheet: string; unboundGptInput?: string;
  item: ItemDraft | null; movement: MovementDraft | null; correction: JournalCorrection | null;
  openLabelReview?: boolean | { itemId: string }; labels: Set<string>; productLabelCopies: Map<string, string>; includeProductLabels: boolean; recipientSearch: string; message: string; error: boolean;
  scan: ScanState; ledgerDispatch?: LedgerDispatchDraft; stockDispatchRequested?: boolean;
  savedLabels: InventoryLabelInput[]; field: InventoryFieldUI;
};
type ConfirmedVendorLinks = { vendor: string; codes: (string | undefined)[]; choices: { source: ReceiptVendorLine; itemId: string }[] };
type ActionContext = { kind: "receive" | "quickReceive" | "orderReceive"; labels: InventoryLabelInput[]; printAfterSave?: boolean; printProducts?: boolean; vendorLinks?: ConfirmedVendorLinks } | { kind: "inspection"; itemId: string; name: string; code: string } | { kind: "label"; labelId: string } | { kind: "revokeLabel"; itemId: string } | { kind: "dispatch" | "ledgerDispatch" } | { kind: "item" } | { kind: "movement" } | { kind: "correction" } | { kind: "catalog" } | { kind: "cancel"; scan?: boolean } | { kind: "recipient"; learnerId: string; print: boolean };
const emptyItem = (): OpsItem => ({ name: "", spec: "", unit: "개", kind: "consumable", location: "", minimumQuantity: 0, active: true, notes: "" });
function setReviewedUnit(line: Pick<ReceiptLine, "unit" | "unitSuggested" | "unitConcern" | "unitFromCatalog">, unit: string) {
  line.unit = unit;
  delete line.unitSuggested;
  delete line.unitConcern;
  delete line.unitFromCatalog;
}

const newLine = (): ReceiptLine => ({ key: crypto.randomUUID(), newId: crypto.randomUUID(), itemId: "", expectedRevision: 0, name: "", spec: "", unit: "개", category: "", categorySource: "missing", kind: "consumable", location: "", quantity: "", unitPrice: "", acquisitionDate: "", expiresOn: "", raw: "" });
const newReceive = (): ReceiveDraft => ({ id: crypto.randomUUID(), date: "", vendor: "", documentType: "manual", reference: "", notes: "", evidenceId: null, evidenceOperationId: crypto.randomUUID(), lines: [newLine()], confirmed: false, warnings: [], rawText: "" });
const cancelledRead = "문서 읽기를 취소했습니다. 기존 검수 초안은 유지했습니다.";
const savedWithoutPrinting = "입고를 확정했습니다. ‘물품 라벨 인쇄’에서 라벨을 받을 수 있습니다.";
const receiptSaved = "입고를 확정했습니다.";
const receivingTabs = ["receive"] as const;
const tabsWithoutReceiving = inventoryTabs.filter(tab => tab !== "receive");
const receiveHasInput = (draft: ReceiveDraft | null) => !!draft && (!!draft.date || !!draft.vendor || !!draft.reference || !!draft.notes || !!draft.rawText || draft.lines.some(line => !!line.name || !!line.spec || !!line.quantity || !!line.unitPrice || !!line.category || !!line.location || !!line.expiresOn));
const newScan = (): ScanState => ({ stage: "item", item: null, recipient: null, quantity: "1", raw: "", camera: "", cameraActive: false, done: null, doneCanceled: false });
const initial = (): UIState => ({ tab: requestedInventoryTab(globalThis.location?.search ?? "") ?? "home", stockEditing: false, journalItemId: null, journalPeriod: null, search: "", category: "", order: "registered", showInactive: false, intakeStage: "upload", receive: newReceive(), file: null, sheet: "", localBusy: false, progress: "", documents: [], activeDocumentId: null, readingDocumentId: null, dragActive: false, manualReceive: null, manualSheet: "", item: null, movement: null, correction: null, labels: new Set(), productLabelCopies: new Map(), includeProductLabels: false, recipientSearch: "", message: "", error: false, scan: newScan(), savedLabels: [], field: initialInventoryFieldUI() });
const fallbackState = (): SmartState => ({ phase: "disconnected", snapshot: null, busy: false, message: "로그인과 프로젝트의 물품 권한을 확인하면 공동 물품 대장을 불러옵니다." });
const whole = (value: string, minimum = 1) => {
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum || Number(value) > 1000000) throw new Error("수량을 허용 범위의 정수로 입력하세요.");
  return Number(value);
};
const money = (value: number) => value.toLocaleString("ko-KR") + "원";
const dateTime = (value: string) => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : "시각 확인 필요";
const scopeKey = (scope: OpsScope | null) => scope ? scope.userId + ":" + scope.projectId : "";


/** React island within the existing authenticated administration shell. */
export class SmartInventoryWorkspace {
  ui = initial();
  noticeStartedAt = 0;
  private host: HTMLElement | null = null;
  private react: Root | null = null;
  private listeners = new Set<() => void>();
  private removeSmart: (() => void) | null = null;
  private generation = 0;
  private key = "";
  private ocrAbort: AbortController | null = null;
  private pdfAbort: AbortController | null = null;
  private recipientPdfAbort: AbortController | null = null;
  private camera: Pick<InventoryQrCamera, "start" | "stop">;
  private pendingAction: { command: InventoryCommand; context: ActionContext } | null = null;
  private completed = new Set<string>();
  private evidenceReadScope = "";
  private autoReadRunning: number | null = null;
  private autoReadPaused = false;
  private receivingWasRevoked = false;
  private readonly nameDictation = new InventoryNameDictation();
  private quickVoiceGeneration = 0;
  private quickVoiceTurn: Promise<void> | null = null;
  private fieldCameraGeneration = 0;
  private fieldRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private focusScanOnOpen = false;
  private revealStockOnOpen = false;
  private visibility = () => { if (document.visibilityState === "hidden") this.stopCamera(); };
  private stopFieldCapture = () => this.stopCamera();
  private preventFileNavigation = (event: DragEvent) => {
    if (!this.mounted || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    if (event.type === "drop" && !(event.target instanceof Element && event.target.closest("#si-evidence-dropzone")) && this.ready())
      this.say("증빙 파일은 입고 검수의 파일 영역에 끌어 놓아 주세요.", true);
  };
  constructor(readonly port: OpsWorkspacePort, readonly options: SmartInventoryWorkspaceOptions) {
    this.camera = options.cameraFactory?.() ?? new InventoryQrCamera();
  }
  get mounted() { return !!this.host?.isConnected; }
  get needsFocusAccessCheck(): boolean {
    if (!this.mounted) return false;
    const { tab, movement } = this.ui;
    return tab === "scan" || tab === "history" || tab === "receive" || !!movement
      || !!this.host?.querySelector("video");
  }
  get hasPendingWork() {
    const d = this.ui;
    const label = d.field.label, saved = this.snapshot()?.labels?.find(row => row.id === label.id);
    const labelDirty = d.field.panel === "label" && (saved ? label.generate || label.kind !== saved.kind || label.value !== saved.value : !label.generate && !!label.value);
    const receiveDirty = !this.activeDocumentSaved() && (!!d.file || !!d.sheet || receiveHasInput(d.receive));
    const manualDirty = !!d.unboundGptInput?.trim() || !!d.activeDocumentId && (receiveHasInput(d.manualReceive) || !!d.manualSheet);
    return d.localBusy || !!d.receivingOrder || d.documents.some(row => row.status !== "saved") || d.field.quick.lines.length > 0 || labelDirty || !!this.options.smart?.hasPendingWork || !!d.item || !!d.movement || !!d.correction || !!d.scan.item && d.scan.stage !== "done" || !!d.ledgerDispatch && (d.ledgerDispatch.lines.length > 0 || d.ledgerDispatch.recipientIds.length > 0) && d.ledgerDispatch.step !== "done" || receiveDirty || manualDirty;
  }
  state() { return this.options.smart?.state() ?? fallbackState(); }
  viewState() { return this.options.smart?.readViewState?.() ?? this.state(); }
  snapshot() { return this.viewState().snapshot; }
  canReadInventory(s = this.viewState()) { return !!s.snapshot?.permissions.read && this.options.permissions?.()?.inventory.read !== false; }
  receivingRevoked(s = this.viewState()) { return s.snapshot?.permissions.receive === false; }
  canReceive(s = this.viewState()) {
    if (this.receivingRevoked(s)) return false;
    const permission = this.options.permissions?.()?.inventory;
    return !!s.snapshot?.permissions.write && permission?.write !== false ||
      !!s.snapshot?.permissions.receive && (permission === undefined || permission.receive === true);
  }
  receiptOnly(s = this.viewState()) { return this.canReceive(s) && !this.canReadInventory(s); }
  ready(s = this.viewState()) { return this.options.accessReady?.() !== false && s.phase === "ready" && (this.canReadInventory(s) || this.canReceive(s)); }
  draftLocked(s = this.viewState()) { return !this.ready(s) || s.busy || this.ui.localBusy || s.mutationOutcome === "uncertain" || !!s.pendingRequestId; }
  locked(s = this.viewState()) { return this.draftLocked(s) || !!s.resolving; }
  canWrite() { return !!this.snapshot()?.permissions.write && this.options.permissions?.()?.inventory.write !== false; }
  canRegisterItem(revision = 0) {
    if (revision > 0) return this.canWrite();
    return this.canReceive() && (this.canWrite() || this.ui.tab === "receive");
  }
  canReceiveWithWriteAccess() { return this.canWrite() && this.canReceive(); }
  canReadRecipients() {
    return !!this.snapshot()?.permissions.recipients &&
      (this.options.permissions?.()?.learners.read !== false || this.options.testRecipients?.() === true);
  }
  canDispatch() { return this.canWrite() && this.canReadRecipients(); }
  canLedgerDispatch() { return this.canReadInventory() && this.canDispatch(); }
  recoveringDispatch() { return !!this.viewState().dispatchRecovery && this.canDispatch(); }
  private clearRecipientAccess() {
    if (this.ui.tab === "scan" || !this.canWrite()) this.stopCamera(false);
    this.ui.scan = newScan();
    delete this.ui.ledgerDispatch;
    delete this.ui.dispatchSource;
    delete this.ui.stockDispatchRequested;
    this.ui.recipientSearch = "";
    if (this.ui.correction?.entity === "movement" && this.ui.correction.learnerId) this.ui.correction = null;
    this.recipientPdfAbort?.abort();
  }
  private abortPdfs() {
    this.pdfAbort?.abort();
    this.recipientPdfAbort?.abort();
  }
  evidenceBlockReason(allowReading = false): string {
    const s = this.viewState();
    if (this.receivingRevoked(s)) return "현재 계정의 물품 등록·입고 확정 권한을 확인해 주세요.";
    if (s.pendingRequestId || s.mutationOutcome === "uncertain" || this.pendingAction) return "이전 저장 결과를 확인하고 있습니다. 같은 요청 결과를 확인한 뒤 파일을 추가하세요.";
    if (this.ui.localBusy && !(allowReading && this.ui.readingDocumentId && this.ocrAbort))
      return "증빙을 읽고 있습니다. 완료를 기다리거나 읽기를 취소한 뒤 파일을 추가하세요.";
    if (s.resolving) return "스캔한 코드의 확인이 끝난 뒤 파일을 추가하세요.";
    if (this.key !== scopeKey(this.options.scope()) || !this.ready()) return s.phase === "denied" ? "현재 계정에 물품 열람 권한이 없습니다. 계정 및 권한에서 확인하세요." : s.phase === "unavailable" ? "공동 원장을 확인하지 못했습니다. 접근·기록 다시 확인 후 파일을 추가하세요." : "계정과 기관을 다시 확인하고 있습니다. 확인이 끝나면 파일 읽기를 시작합니다.";
    return "";
  }
  canPrepareEvidence() { return !this.evidenceBlockReason(); }
  activeInventoryScope(state = this.viewState()) {
    const scope = this.options.scope(), snapshot = state.snapshot;
    return scope && this.ready(state) && scopeKey(scope) === this.key &&
      snapshot?.actorId === scope.userId && snapshot.projectId === scope.projectId ? scope : null;
  }
  canExportSnapshot(snapshot: InventorySnapshot) {
    const state = this.viewState(), current = state.snapshot;
    return !!current && this.canReadInventory(state) && !!this.activeInventoryScope(state) && current.projectId === snapshot.projectId &&
      current.actorId === snapshot.actorId && current.revision === snapshot.revision &&
      current.permissions.recipients === snapshot.permissions.recipients;
  }
  private canQueueDuringRecheck() {
    const s = this.viewState();
    return !!this.key && this.evidenceReadScope === this.key && this.key === scopeKey(this.options.scope())
      && (s.phase === "loading" || s.phase === "ready" && this.options.accessReady?.() === false)
      && !this.ui.localBusy && !s.resolving && !s.pendingRequestId && s.mutationOutcome !== "uncertain" && !this.pendingAction;
  }

  notify() { for (const listener of this.listeners) listener(); }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  view() { return '<section id="operations-inventory" class="smart-inventory" aria-label="물품관리 공동 원장"></section>'; }
  mount(host: HTMLElement) {
    const newlyMounted = this.host !== host || !this.mounted;
    if (this.host !== host) { this.react?.unmount(); this.react = createRoot(host); this.host = host; }
    this.removeSmart?.();
    this.removeSmart = this.options.smart?.subscribe(() => this.onSmart()) ?? null;
    document.removeEventListener("visibilitychange", this.visibility);
    document.addEventListener("visibilitychange", this.visibility);
    window.removeEventListener("pagehide", this.stopFieldCapture);
    window.addEventListener("pagehide", this.stopFieldCapture);
    document.removeEventListener("dragover", this.preventFileNavigation);
    document.removeEventListener("drop", this.preventFileNavigation);
    document.addEventListener("dragover", this.preventFileNavigation);
    document.addEventListener("drop", this.preventFileNavigation);
    this.synchronize();
    if (newlyMounted && new URLSearchParams(window.location.search).get("view") === "operations-inventory") {
      this.focusScanOnOpen = inventoryQuickScanRequested();
      this.ui.tab = requestedInventoryTab(window.location.search) ?? this.ui.tab;
      this.revealStockOnOpen = this.ui.tab === "stock";
    }
    this.restrictReceiptNavigation();
    this.react?.render(<InventoryApp workspace={this} />);
  }
  revealStockEntry() {
    const host = this.host;
    if (!this.revealStockOnOpen || !host?.isConnected || this.ui.tab !== "stock") return;
    this.revealStockOnOpen = false;
    const firstRow = host.querySelector(".si-stock-item > summary, .si-empty");
    const active = document.activeElement;
    if (!firstRow || (active && active !== document.body && active.id !== "main")) return;
    if (firstRow.getBoundingClientRect().bottom > window.innerHeight && host.getBoundingClientRect().top > 0) {
      host.querySelector<HTMLElement>("#si-tab-stock")?.focus({ preventScroll: true });
      host.scrollIntoView({ block: "start" });
    }
  }
  focusScanEntry(element: HTMLElement | null) {
    if (!this.focusScanOnOpen || !element) return;
    this.focusScanOnOpen = false;
    if (!this.ui.ledgerDispatch && this.canDispatch()) this.ui.scan.requestCamera = true;
    element.focus({ preventScroll: true });
    (element.closest(".si-dispatch") ?? element).scrollIntoView({ block: "start" });
  }
  private synchronize() {
    const scope = this.options.scope(), nextKey = scopeKey(scope);
    if (this.key !== nextKey) {
      this.resetPrivate();
      this.receivingWasRevoked = false;
      this.key = nextKey;
      if (scope && scopeKey(this.options.smart?.selectedScope ?? null) !== nextKey) this.options.smart?.disconnect();
    }
    if (!scope) { this.options.smart?.disconnect(); return; }
    if (!this.mounted) return;
    if (this.options.accessReady?.() === false) {
      this.stopCamera(false); this.cancelRecognition(false); this.abortPdfs();
      if (this.viewState().phase === "ready") this.options.smart?.suspend();
      return;
    }
    this.options.smart?.connect(scope, true);
  }
  refreshPermissions() {
    this.synchronize();
    this.restrictReceiptNavigation();
    if (!this.canWrite()) {
      this.setQuickVoice(false);
      this.ui.stockEditing = false;
      if (this.ready()) delete this.ui.pendingOrderBatch;
    }
    if (!this.ready()) this.cancelRecognition(false);
    else {
      if (!this.canDispatch()) this.clearRecipientAccess();
      this.evidenceReadScope = this.key; void this.readQueuedDocuments();
    }
    this.notify();
  }
  private onSmart() {
    const s = this.viewState();
    if (s.phase === "ready" && !this.canWrite()) {
      this.setQuickVoice(false);
      this.ui.stockEditing = false;
      delete this.ui.receivingOrder;
      this.clearPendingEvidenceOrder();
      delete this.ui.pendingOrderBatch;
    }
    if (s.phase === "denied" || s.phase === "disconnected" || s.phase === "ready" && !(this.canReadInventory(s) || this.canReceive(s))) this.resetPrivate();
    this.restrictReceiptNavigation();
    if (s.phase !== "ready") { this.stopCamera(false); this.abortPdfs(); this.cancelRecognition(false); }
    else {
      if (!this.canDispatch()) this.clearRecipientAccess();
      if (this.ready()) { this.evidenceReadScope = this.key; void this.readQueuedDocuments(); }
      else this.cancelRecognition(false);
    }
    this.notify();
  }
  private resetPrivate() {
    if (this.mounted) mobileBackStack.clear();
    this.receiptPriceReference = undefined;
    this.generation++; this.stopCamera(false); this.nameDictation.dispose(); this.ocrAbort?.abort(); this.abortPdfs();
    this.ocrAbort = null; this.pdfAbort = null; this.recipientPdfAbort = null; this.pendingAction = null; this.completed.clear(); this.evidenceReadScope = ""; this.autoReadRunning = null; this.autoReadPaused = false; this.ui = initial();
  }
  private restrictReceiptNavigation() {
    const state = this.viewState();
    if (state.phase !== "ready") return;
    const revoked = this.receivingRevoked(state);
    if (revoked && !this.receivingWasRevoked) {
      const tab = this.ui.tab;
      this.resetPrivate();
      this.ui.tab = tab;
    }
    this.receivingWasRevoked = revoked;
    if (revoked && this.ui.tab === "receive") {
      this.tab("home");
      this.say("현재 계정의 물품 등록·입고 확정 권한을 확인해 주세요.");
      return;
    }
    if (!this.receiptOnly() || this.ui.tab === "receive") return;
    this.tab("receive");
  }
  clearPrivate() { this.resetPrivate(); this.key = ""; this.options.smart?.disconnect(); this.notify(); }
  leave(): boolean {
    this.stopCamera();
    const state = this.viewState();
    if (this.ui.localBusy || state.busy || state.resolving) { this.say("진행 중인 확인이 끝난 뒤 이동해 주세요.", true); return false; }
    const keepDraft = this.hasPendingWork;
    if (keepDraft && !window.confirm("작성 중인 물품 입력을 이 창에 보관하고 다른 화면으로 이동할까요?")) return false;
    mobileBackStack.clear();
    this.ui.stockEditing = false;
    if (!keepDraft) this.ui.tab = "home";
    delete this.ui.scan.requestCamera;
    this.options.smart?.pause(); this.removeSmart?.(); this.removeSmart = null;
    document.removeEventListener("visibilitychange", this.visibility);
    document.removeEventListener("dragover", this.preventFileNavigation);
    document.removeEventListener("drop", this.preventFileNavigation);
    window.removeEventListener("pagehide", this.stopFieldCapture);
    this.setQuickVoice(false);
    this.react?.unmount(); this.react = null; this.host = null;
    return true;
  }
  say(message: string, error = false) {
    this.noticeStartedAt = Date.now();
    this.ui.message = message;
    this.ui.error = error;
    this.notify();
  }
  change(work: (state: UIState) => void) { work(this.ui); this.ui.receive.confirmed = false; this.notify(); }
  tab(tab: Tab, itemId?: string, journal?: Pick<UIState, "journalItemId" | "journalPeriod" | "journalEntryKey">) {
    if (tab === "receive" ? this.receivingRevoked() : this.receiptOnly()) return;
    if (tab === "scan" && this.ui.tab === tab) return;
    const previous = this.ui.tab;
    if (previous !== tab && this.mounted && this.ready() && !this.receiptOnly() && !(previous === "receive" && this.receivingRevoked())) {
      const restore = (target: Tab) => {
        if (this.mounted && this.ready()) this.openWorkspaceTab(target);
      };
      mobileBackStack.tab(() => restore(previous), () => restore(tab));
    }
    delete this.ui.scan.requestCamera;
    delete this.ui.receivingOrder;
    if (tab !== "receive") this.clearPendingEvidenceOrder();
    this.ui.stockOrderItemId = tab === "orders" ? itemId : undefined;
    this.ui.stockDetailItemId = tab === "stock" ? itemId : undefined;
    if (tab !== "stock") delete this.ui.stockDispatchRequested;
    else if (this.ui.tab === "scan" && this.ui.dispatchSource && !itemId) this.ui.stockDispatchRequested = true;
    this.ui.stockEditing = false;
    if (journal || tab !== this.ui.tab) {
      this.ui.journalEntryKey = journal?.journalEntryKey;
      this.ui.journalItemId = journal?.journalItemId ?? null;
      this.ui.journalPeriod = journal?.journalPeriod ?? null;
    }
    this.stopCamera(false);
    this.focusScanOnOpen = false;
    this.revealStockOnOpen = false;
    updateInventoryAddress(tab);
    if (tab !== "receive") { this.setQuickVoice(false); this.cancelRecognition(false); }
    this.ui.tab = tab;
    this.ui.message = "";
    this.notify();
    if (tab === "receive") void this.readQueuedDocuments();
  }
  openWorkspaceTab(tab: Tab) {
    this.tab(tab);
    requestAnimationFrame(() => this.host?.querySelector<HTMLElement>("#si-panel-" + tab)?.focus());
  }
  get suggestedReceiptOrderId() {
    return this.ui.pendingEvidenceOrderId ?? this.ui.receive.suggestedOrderId;
  }
  private clearPendingEvidenceOrder() {
    if (!this.ui.pendingEvidenceOrderId) return;
    delete this.ui.pendingEvidenceOrderId;
    if (this.ui.intakeStage === "upload" && (this.ui.activeDocumentId || receiveHasInput(this.ui.receive)) &&
        !this.ui.documents.some(doc => doc.id === this.ui.activeDocumentId && doc.status === "attached")) {
      this.ui.intakeStage = this.activeDocumentSaved() ? "confirm" : "review";
    }
  }
  beginEvidenceForOrder() {
    const order = this.ui.receivingOrder;
    if (!order || this.locked() || !this.canReceiveWithWriteAccess()) return;
    if (this.ui.field.quick.open) this.closeQuickReceive();
    this.ui.pendingEvidenceOrderId = order.orderId;
    this.ui.intakeStage = "upload";
    this.openWorkspaceTab("receive");
  }
  dismissSuggestedReceiptOrder() {
    if (this.locked()) return;
    if (this.ui.pendingEvidenceOrderId) this.clearPendingEvidenceOrder();
    else delete this.ui.receive.suggestedOrderId;
    this.ui.receive.confirmed = false;
    this.notify();
    requestAnimationFrame(() => this.host?.querySelector<HTMLElement>("#si-intake-step-" + this.ui.intakeStage)?.focus());
  }
  selectLabel(itemId: string, selected: boolean) {
    if (!this.ready() || this.locked()) return false;
    const labels = this.ui.labels;
    if (selected && !labels.has(itemId) && labels.size >= maxInventoryPrintItems) {
      this.say("라벨 출력 목록이 가득 찼습니다. 기존 선택을 줄인 뒤 추가하세요.", true);
      return false;
    }
    if (selected) labels.add(itemId);
    else { labels.delete(itemId); this.ui.productLabelCopies.delete(itemId); }
    this.notify();
    return true;
  }
  openLabels(itemId?: string, review = false) {
    if (!this.ready() || this.locked()) return;
    // Reviewing one order must not add it to, or consume, the shared print list.
    if (review) {
      if (itemId && !this.snapshot()?.operations.items.some(item => item.id === itemId)) return;
      this.ui.openLabelReview = itemId ? { itemId } : true;
      this.tab("items");
      return;
    }
    if (itemId && !this.selectLabel(itemId, true)) return;
    this.openWorkspaceTab("items");
    if (itemId) this.say("선택한 물품을 라벨 출력 목록에 추가했습니다.");
  }
  openJournal(itemId: string | null, period: UIState["journalPeriod"]) {
    if (!this.ready()) return;
    this.tab("history", undefined, { journalItemId: itemId, journalPeriod: period });
    requestAnimationFrame(() => this.host?.querySelector<HTMLElement>("#si-panel-history")?.focus());
  }
  openJournalEntry(key: string) {
    if (!this.ready()) return;
    this.tab("history", undefined, { journalItemId: null, journalPeriod: null, journalEntryKey: key });
  }
  clearJournalItem() {
    this.ui.journalItemId = null;
    this.notify();
  }
  async refresh() { this.stopCamera(); await this.options.smart?.refresh(); }
  newItem(item?: OpsRecord<"item">, initialName = "") {
    if (this.locked() || !this.canRegisterItem(item?.revision)) return;
    this.ui.item = item ? { id: item.id, revision: item.revision, data: structuredClone(item.data), category: this.categoryOf(item.id) } : { id: crypto.randomUUID(), revision: 0, data: { ...emptyItem(), name: initialName }, category: "" };
    this.notify();
    requestAnimationFrame(() => this.host?.querySelector<HTMLInputElement>("#oi-item-name")?.focus());
    return this.ui.item.id;
  }
  categoryOf(id: string) { return this.snapshot()?.itemMetadata.find(m => m.itemId === id)?.category ?? ""; }
  private current(token: number) { return token === this.generation && this.key === scopeKey(this.options.scope()); }
  async saveItem() {
    const d = this.ui.item;
    if (!d) return;
    const category = d.editedCategory ? categoryForSave(d.editedCategory) : d.category;
    if (d.editedCategory && Object.values(d.editedCategory).some(name => /[>›]/u.test(name))) {
      this.say("관·항·목은 각각의 칸에 입력해 주세요. 분류명에서 구분 기호(>)를 빼 주세요.", true);
      return;
    }
    if (category.length > 80) { this.say("관·항·목 분류 경로를 구분 기호 포함 80자 이내로 입력해 주세요.", true); return; }
    await this.perform({ type: "saveItem", id: d.id, expectedRevision: d.revision, data: structuredClone(d.data), category }, { kind: "item" });
  }
  restockItem(id: string) {
    if (this.locked() || !this.canReceiveWithWriteAccess() || !this.canPrepareEvidence()) return;
    if (!this.snapshot()?.operations.items.some(item => item.id === id && item.data.active)) return;
    const manual = this.ui.activeDocumentId ? this.ui.manualReceive : this.ui.receive;
    const existing = manual?.lines.find(line => line.itemId === id);
    const spare = manual?.lines.find(line => !line.itemId && !line.name && !line.spec && !line.quantity && !line.unitPrice &&
      !line.category && !line.location && !line.expiresOn && !line.raw && !line.evidence && line.unit === "개" && line.kind === "consumable" &&
      (!line.acquisitionDate || line.acquisitionDate === manual.date));
    if (!existing && !spare && manual && manual.lines.length >= 100) {
      this.say("작성 중인 수기 입고가 100행입니다. 해당 입고를 먼저 마쳐 주세요.", true); return;
    }
    if (!existing && manual && receiveHasInput(manual)) {
      if (!window.confirm("작성 중인 수기 입고에 이 물품을 추가할까요?")) return;
    }
    this.setActiveDocument(null);
    const rows = this.ui.receive.lines;
    const line = existing ?? spare ?? (manual ? newLine() : rows[0]);
    if (!existing) {
      if (!rows.includes(line)) rows.push(line);
      this.selectReceiptItem(line.key, id);
    }
    this.ui.field.quick.open = false;
    this.ui.intakeStage = "review";
    this.tab("receive");
    const fieldId = "si-line-" + line.key + "-quantity";
    requestAnimationFrame(() => this.host?.querySelector<HTMLInputElement>("#" + fieldId)?.focus());
  }
  archivesReceiptOriginal() {
    return this.canWrite() && this.options.canUploadEvidence?.() !== false && !!this.options.uploadEvidence;
  }
  singleReadCurrent(document: EvidenceDocument, proof: SingleRead) {
    const snapshot = this.snapshot(), d = this.ui.receive;
    return this.mounted && this.ui.tab === "receive" && this.ui.intakeStage === "review" &&
      this.ui.documents.length === 1 && this.ui.documents[0] === document &&
      this.ui.activeDocumentId === document.id && this.ui.file === document.file &&
      document.singleRead === proof && document.status === "ready" && document.firstRead === "completed" &&
      document.draft === d && !document.gptApplied && !document.gptInput?.trim() && !d.gptSummary &&
      !d.linkedOrder && !this.suggestedReceiptOrderId && !this.ui.pendingEvidenceOrderId &&
      !document.regionRead && !document.regionResult && !document.pendingCells?.length && !document.cellMarks?.length &&
      !document.sourceGrid?.groups.some(group => group.pending) && !document.sourceGrid?.unmatchedKeys.size &&
      snapshot?.projectId === proof.project && snapshot.actorId === proof.actor && snapshot.revision === proof.revision &&
      !!this.activeInventoryScope() && this.canReadInventory() && this.canReceive() &&
      this.canWrite() === proof.writable && this.archivesReceiptOriginal() === proof.archive &&
      !needsHistoryReview(d, snapshot.transactions) && JSON.stringify(d) === proof.baseline;
  }
  answerReceiptQuestion(document: EvidenceDocument, proof: SingleRead, value: string) {
    const question = proof.question;
    if (!question || !this.canPrepareEvidence() || this.locked() || !this.singleReadCurrent(document, proof)) return;
    const draft = this.ui.receive, line = draft.lines[question.row];
    if (!line) return;
    if (question.field === "quantity") {
      if (value !== "" && !/^(?:[1-9]\d{0,5}|1000000)$/u.test(value)) return;
      line.quantity = value;
    } else {
      if (line.itemId || !question.options.includes(value)) return;
      setReviewedUnit(line, value);
    }
    // Preserve the original evidence. Invalidate the previous button's closure.
    draft.confirmed = false;
    document.singleRead = { ...proof, baseline: JSON.stringify(draft) };
    this.notify();
  }
  scannedReceiptChecks() {
    const result: { line: ReceiptLine; index: number; missingSpec: boolean; missingAmount: boolean; calculatedAmount: number | null }[] = [];
    if (!this.ui.receive.gptSummary && (!this.ui.file || !supportsRegion(this.ui.file))) return result;
    this.ui.receive.lines.forEach((line, index) => {
      const quantity = Number(receiptQuantity(line.quantity)), price = Number(line.unitPrice);
      const calculable = !!line.unitPrice.trim() && Number.isSafeInteger(price) && price >= 0 &&
        Number.isSafeInteger(quantity) && quantity > 0 && Number.isSafeInteger(quantity * price);
      // The original typed table had no such value. Do not ask the reviewer
      // to attest to an absence, or mark a blank price as a free purchase.
      const missingSpec = !line.spec.trim() && !(line.blankSpecSource && !line.fromGpt &&
        !line.reviewOriginal?.spec && !line.cellSources?.spec && !line.evidence?.unconfirmedFields?.includes("spec"));
      const needsOriginalAmount = line.evidence?.lineAmount == null &&
        !(line.unpricedSource && !line.fromGpt && !line.unitPrice && !line.evidence?.unconfirmedFields?.includes("unitPrice"));
      if (missingSpec || needsOriginalAmount) result.push({
        line, index, missingSpec, missingAmount: needsOriginalAmount && !calculable,
        calculatedAmount: needsOriginalAmount && calculable ? quantity * price : null,
      });
    });
    return result;
  }
  private receiptPriceReference?: { key: string; prices: Map<string, number> };
  receiptExceptions(snapshot = this.snapshot()) {
    const draft = this.ui.receive;
    let prices: Map<string, number> | undefined;
    if (snapshot && draft.lines.some(line => line.itemId && (line.evidence || line.reviewOriginal))) {
      const key = [this.generation, snapshot.projectId, snapshot.actorId, snapshot.revision].join("/");
      if (this.receiptPriceReference?.key !== key) {
        const current = new Map<string, number>();
        for (const { item, latestPricedPurchase } of inventoryStockRows(snapshot)) {
          if (latestPricedPurchase?.unitPrice != null) current.set(item.id, latestPricedPurchase.unitPrice);
        }
        this.receiptPriceReference = { key, prices: current };
      }
      prices = this.receiptPriceReference.prices;
    }
    return draft.lines.flatMap((line, row) => {
      const order = draft.linkedOrder;
      const remaining = order?.itemId === line.itemId ? order.remaining : undefined;
      return receiptCellReview(line, { remaining, recentUnitPrice: prices?.get(line.itemId) ?? undefined })
        .filter(issue => issue.field !== "quantity" || !!line.quantity.trim())
        .filter(issue => issue.requiresEntry || line.checkedCells?.[issue.field] !== issue.fingerprint)
        .map(issue => ({ line, row, issue }));
    });
  }
  acknowledgeReceiptCell(key: string, field: ReceiptReviewField, fingerprint: string) {
    if (!this.canPrepareEvidence() || this.activeDocumentSaved()) return;
    const entry = this.receiptExceptions().find(({ line, issue }) =>
      line.key === key && issue.field === field && issue.fingerprint === fingerprint && !issue.requiresEntry);
    if (entry) this.change(() => {
      entry.line.checkedCells ??= {};
      entry.line.checkedCells[field] = fingerprint;
      const line = entry.line, name = line.cellSources?.name;
      // A single "원본과 일치" covers this same weak title. Divergent readings
      // and an explicit hold still require a separate decision.
      if (field === "name" && line.evidence?.unconfirmedFields?.includes("name") &&
          line.name.trim() && name?.weak && !name.ambiguous && !name.otherReading && !name.pdfReads &&
          !line.tableChoices?.name && line.inspection?.name?.choice !== "hold" &&
          probeText("name", name.raw) === line.name) {
        line.inspection ??= {};
        line.inspection.name = { stamp: inspectionStamp(line, "name"), choice: "keep" };
      }
    });
  }
  receiptIssues(sourceChecks = this.scannedReceiptChecks(), snapshot = this.snapshot(), exceptions = this.receiptExceptions(snapshot)) {
    const draft = this.ui.receive, posting = receiptPostingValues(draft);
    const rows = new Map(draft.lines.map((line, index) => [line.key, index]));
    const issues = validateInventoryReceiptPreview(this.receiptPreview(posting));
    for (const issue of issues) if (issue.row != null) issue.row = rows.get(posting.lines[issue.row].key)!;
    if (draft.gptReview && draft.gptReview.checkedFor !== reviewVersion(draft)) issues.push({ row: null, field: "lines", message: gptReviewMessage });
    draft.lines.forEach((line, row) => {
      if (isReceiptShipping(line.name)) return;
      if (!line.quantity.trim() && (line.reviewOriginal || line.fromGpt || line.evidence))
        issues.push({ row, field: "quantity", message: "증빙의 실수령 수량을 확인하세요." });
      if (line.unitConcern && line.unit.trim()) issues.push({ row, field: "unit", message: line.unitConcern });
      if ((line.unitConcern || line.fromGpt && line.gptCaution) && !line.unit.trim()) issues.push({ row, field: "unit", message: line.unitConcern || "실수령 단위를 확인하세요." });
      if (line.expiresOn && !opsDate(line.expiresOn)) issues.push({ row, field: "expiresOn", message: "소비기한을 1900년부터 2200년 사이의 날짜로 입력하세요." });
    });
    if (this.ui.file && supportsRegion(this.ui.file)) {
      const result = inspectReceipt(draft.lines, exceptions);
      for (const target of result.targets) {
        if (target.held) issues.push({ row: target.row, field: "lines", message: "원문 확인을 보류한 칸이 있습니다. 증빙을 확인하고 보류를 해제하세요." });
        else if (target.field === "name" && target.badGlyph) {
          issues.push({ row: target.row, field: "lines", message: probeLabels[target.field] + " 원문 대조가 필요합니다." });
        }
      }
    }
    for (const { row, issue } of exceptions) {
      // A blurred optional cell or an uncertain OCR suggestion remains visible for review.
      // Retain safeguards for a missing title or a possible quantity/price swap.
      const line = draft.lines[row];
      if (isReceiptShipping(line.name) || issue.field === "spec" ||
          issue.field === "name" && !receiptNameNeedsReview(line.name, [], line.evidence?.productCode) ||
          issue.field === "quantity" && !issue.requiresEntry && !line.unitPrice.trim()) continue;
      if (!issues.some(existing => existing.row === row && existing.field === issue.field))
        issues.push({ row, field: issue.field, message: issue.reason });
    }
    draft.lines.forEach((line, row) => {
      if (isReceiptShipping(line.name)) return;
      if (inventoryPackageConflict(line.nameBeforeSpecEdit ?? line.name, line.spec)) {
        issues.push({ row, field: "spec", message: "물품명과 규격의 포장 수 또는 용량이 다릅니다. 원본을 확인해 두 값을 맞춰 주세요." });
      }
    });
    const order = this.ui.receive.linkedOrder;
    if (order && snapshot) {
      const message = validateOrderReceipt(snapshot, order, posting.lines.map(line => ({ itemId: line.itemId, quantity: Number(line.quantity) })));
      if (message) issues.push({ row: null, field: "lines", message });
    }
    return issues;
  }
  finishReceiptIdentity(key: string) {
    const line = this.ui.receive.lines.find(row => row.key === key);
    if (!line || line.itemId || this.activeDocumentSaved()) return;
    const name = line.fromGpt ? line.name : inventoryPackageName(line.nameBeforeSpecEdit ?? line.name, line.spec);
    delete line.nameBeforeSpecEdit;
    let changed = line.name !== name;
    if (changed) {
      if (line.checkedCells) delete line.checkedCells.name;
      line.name = name;
    }
    // A corrected name or spec can reveal a pack or a matching catalogue unit.
    // Clearing or explicitly confirming the field ends automatic suggestions.
    if (line.unitSuggested || line.unitFromCatalog || (line.unitConcern && !line.unit && !line.reviewOriginal?.unit)) {
      const inventory = this.snapshot()?.operations.items.filter(item => item.data.active) ?? [];
      const next = receiptUnitResolver(inventory.map(item => item.data))({ ...line, unit: line.reviewOriginal?.unit ?? "" });
      if (line.unit !== next.unit || line.unitSuggested !== next.suggested ||
          line.unitConcern !== next.concern || line.unitFromCatalog !== next.catalog) {
        Object.assign(line, { unit: next.unit, unitSuggested: next.suggested, unitConcern: next.concern, unitFromCatalog: next.catalog });
        changed = true;
      }
    }
    if (changed) {
      this.ui.receive.confirmed = false;
      this.notify();
    }
  }
  editReceiptCell(key: string, field: Exclude<ReceiptCellField, "amount">, value: string) {
    const line = this.ui.receive.lines.find(row => row.key === key);
    if (!line || !this.canPrepareEvidence() || this.activeDocumentSaved()) return false;
    if (line.itemId && ["name", "spec", "location"].includes(field)) return false;
    if (field === "spec" && !line.fromGpt) {
      // A "5,000매/BOX" spec can append just "5,000매". Discard only a generated suffix,
      // never the original title or a name the reviewer changed independently.
      const sourceName = line.reviewOriginal?.name;
      line.nameBeforeSpecEdit ??= sourceName && sourceName !== line.name && inventoryPackageName(sourceName, line.spec) === line.name
        ? sourceName : receiptNameBeforeSpecEdit(line.name, line.spec);
    }
    if (field === "name") delete line.nameBeforeSpecEdit;
    if (line[field] !== value && line.checkedCells) {
      if (field === "name" || field === "spec") delete line.checkedCells[field];
      else if (field === "quantity" || field === "unitPrice") delete line.checkedCells.quantity;
    }
    line[field] = value;
    if (field === "unitPrice") delete line.gptCalculated;
    if (field === "spec") delete line.specNotPrinted;
    if (field === "category") line.categorySource = "explicit";
    if (field === "name" && line.categorySource !== "explicit") {
      const proposal = categoryProposal(value, "");
      line.category = value.trim() ? proposal.value : "";
      line.categorySource = value.trim() ? proposal.source : "missing";
    }
    this.ui.receive.confirmed = false;
    this.notify();
    return true;
  }
  private evidenceSnapshot(doc: EvidenceDocument) {
    const { draft, sheet, sourceGrid, tableRegions, cellMarks, pendingCells, originalMetadata, ocrReview,
      firstRead, regionRead, tableAccepted, baseline, gptApplied } = doc;
    return structuredClone({ draft, sheet, sourceGrid, tableRegions, cellMarks, pendingCells, originalMetadata,
      ocrReview, firstRead, regionRead, tableAccepted, baseline, gptApplied });
  }
  saveReviewCopy(id: string) {
    const doc = this.selectedEvidence(id);
    if (!doc || doc.draft !== this.ui.receive || doc.regionResult || !doc.draft.lines.some(l => l.name.trim())) return;
    doc.sheet = this.ui.sheet;
    doc.reviewCopy = this.evidenceSnapshot(doc);
    this.say("이 창에 검수 초안을 보관했습니다. 새로고침하거나 창을 닫으면 사라집니다.");
  }
  restoreReviewCopy(id: string) {
    const doc = this.selectedEvidence(id);
    if (!doc?.reviewCopy || doc.draft !== this.ui.receive || doc.regionResult || doc.draft.evidenceId ||
        doc.draft.linkedOrder || doc.reviewCopy.draft.linkedOrder || doc.draft.suggestedOrderId !== doc.reviewCopy.draft.suggestedOrderId) return;
    if (!window.confirm("보관한 검수표로 돌아갈까요? 지금 검수표도 이 창에 남겨 다시 복원할 수 있습니다.")) return;
    const current = this.evidenceSnapshot(doc);
    Object.assign(doc, doc.reviewCopy);
    doc.reviewCopy = current;
    doc.draft.confirmed = false;
    doc.status = "ready";
    if (doc.sourceGrid) doc.sourceGrid.id = crypto.randomUUID();
    this.ui.receive = doc.draft;
    this.ui.sheet = doc.sheet;
    this.ui.intakeStage = "review";
    doc.message = "보관한 초안을 복원했습니다. 실수령 수량과 단위를 다시 확인하세요.";
    this.say(doc.message);
  }

  decideReceiptCells(id: string, draftId: string, decisions: readonly ReceiptDecision[]) {
    const doc = this.selectedEvidence(id), draft = this.ui.receive;
    if (!doc || doc.draft !== draft || draft.id !== draftId || doc.regionResult || !decisions.length ||
        new Set(decisions.map(d => d.target.id)).size !== decisions.length) return;
    const exceptions = this.receiptExceptions();
    const report = inspectReceipt(draft.lines, exceptions, doc.ocrReview);
    const pending = decisions.map(d => {
      const t = report.targets.find(item => item.id === d.target.id && item.stamp === d.target.stamp);
      if (!t || t.held !== (d.action === "resume") || doc.pendingCells?.some(c => c.lineKey === t.key && c.field === t.field)) return;
      const line = draft.lines[t.row];
      const choices = probeChoices(t, d.reading);
      if (decisions.length > 1 && (d.action !== "choose" || !choices.unanimous)) return;
      if (d.action === "choose" && (!d.value || !choices.candidates.some(c => c.value === d.value) || t.fixed)) return;
      if (d.action === "keep" && (!t.value || t.badGlyph)) return;
      return { line, t, d };
    });
    if (pending.some(item => !item)) {
      this.say("검수표나 대기 중인 판독값이 달라졌습니다. 현재 원본을 다시 대조하세요.", true);
      return;
    }
    for (const job of pending) {
      if (!job) continue;
      const { line, t, d } = job;
      const field = t.field;
      if (t.heading) {
        for (const row of t.heading.rows) {
          const l = draft.lines[row];
          l.headers ??= {};
          if (d.action === "resume") delete l.headers[field];
          else l.headers[field] = { signature: t.heading.signature, held: d.action === "hold" };
        }
        continue;
      }
      line.inspection ??= {};
      if (d.action === "resume") { delete line.inspection[field]; continue; }
      if (d.action === "choose" && d.value && field !== "ordinal") {
        if (field === "unit") setReviewedUnit(line, d.value);
        else if (field === "amount") {
          if (!line.evidence) return;
          line.evidence.lineAmount = Number(d.value);
          if (line.checkedCells) delete line.checkedCells.quantity;
        } else if (!this.editReceiptCell(line.key, field, d.value)) return;
        if (field === "unitPrice" && line.evidence) line.evidence.unitPriceSource = "explicit";
        if (field === "name" || field === "spec") this.finishReceiptIdentity(line.key);
      }
      if (d.action !== "hold" && (field === "name" || field === "spec" || field === "quantity")) {
        const unchanged = d.action === "keep" || (d.value === t.value && d.value === line[field]);
        const acknowledged = unchanged && decisions.length === 1
          ? exceptions.find(e => e.line === line && e.issue.field === field && !e.issue.requiresEntry)?.issue.fingerprint
          : undefined;
        const fingerprint = acknowledged ?? (field !== "quantity" && reviewedReceiptSpelling(line, field));
        if (fingerprint) { line.checkedCells ??= {}; line.checkedCells[field] = fingerprint; }
      }
      line.inspection[field] = { stamp: inspectionStamp(line, field), choice: d.action === "hold" ? "hold" : "keep" };
    }
    draft.confirmed = false;
    this.say(decisions[0].action === "hold" ? "판독을 보류했습니다. 원본이나 다른 증빙을 확인하기 전에는 입고할 수 없습니다." :
      decisions[0].action === "resume" ? "보류를 해제했습니다. 원문을 다시 확인하세요." :
      decisions[0].target.heading ? "열 제목을 확인했습니다. 개별 수치와 실수령을 따로 확인하세요." :
      decisions.length + "칸을 검수표에 반영했습니다. 실수령 확인과 입고는 별도입니다.");
  }
  setReceiptTableRegion(id: string, draftId: string, region: ReceiptRegion): boolean {
    const doc = this.selectedEvidence(id);
    if (!doc || this.ui.receive.id !== draftId || !Number.isSafeInteger(region.page) || region.page < 1 ||
        !containsReceiptRegion({ page: region.page, x: 0, y: 0, width: 1, height: 1 }, region)) return false;
    const prior = doc.tableRegions?.[region.page];
    if (prior && sameReceiptRegion(prior, region)) return true;
    const outside = (mark: ReceiptCellMark) => mark.region.page === region.page && !containsReceiptRegion(region, mark.region);
    const pendingOutside = doc.pendingCells?.some(outside);
    const replacing = doc.regionResult?.region.page === region.page;
    if ((pendingOutside || replacing) && !window.confirm("표 범위를 바꾸면 이전 범위의 미반영 판독값이 사라집니다. 새 범위를 사용할까요?")) return false;
    doc.tableRegions = { ...doc.tableRegions, [region.page]: { ...region } };
    for (const mark of doc.cellMarks?.filter(outside) ?? []) {
      const line = doc.draft.lines.find(row => row.key === mark.lineKey);
      const field = mark.field === "amount" || mark.field === "unitPrice" ? "quantity" : mark.field;
      if (line?.checkedCells && (field === "name" || field === "spec" || field === "quantity")) {
        delete line.checkedCells[field];
      }
    }
    doc.cellMarks = doc.cellMarks?.filter(mark => !outside(mark));
    doc.pendingCells = doc.pendingCells?.filter(cell => !outside(cell));
    if (replacing) delete doc.regionResult;
    this.ui.receive.confirmed = false;
    this.notify();
    return true;
  }
  setPendingReceiptCell(id: string, draftId: string, cell: ReceiptPendingCell): boolean {
    const doc = this.selectedEvidence(id), draft = this.ui.receive;
    const mark = doc?.cellMarks?.find(box => box.lineKey === cell.lineKey && box.field === cell.field);
    const bound = doc?.tableRegions?.[cell.region.page];
    if (!doc || draft.id !== draftId || !bound || !containsReceiptRegion(bound, cell.region) || !mark ||
        !sameReceiptRegion(mark.region, cell.region) || !draft.lines.some(line => line.key === cell.lineKey)) return false;
    const cells = (doc.pendingCells ?? []).slice();
    const index = cells.findIndex(other => other.lineKey === cell.lineKey && other.field === cell.field);
    cells[index < 0 ? cells.length : index] = cell;
    doc.pendingCells = cells;
    this.notify();
    return true;
  }
  async readReceiptCell(id: string, draftId: string, region: ReceiptRegion, progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal) {
    const document = this.selectedEvidence(id), read = this.options.readEvidenceCell;
    const bound = document?.tableRegions?.[region.page];
    if (!document || document.draft.id !== draftId || !read || !bound || !containsReceiptRegion(bound, region))
      throw new Error("지정한 품목표 안에서 읽을 글자를 선택하세요.");
    const token = this.generation;
    const report = (state: InventoryRegionRead) => {
      if (!this.current(token) || !this.ui.documents.includes(document) || document.draft.id !== draftId) return;
      document.regionRead = state;
      queueMicrotask(() => this.notify());
    };
    const cancel = () => report("cancelled");
    if (signal?.aborted) return "";
    signal?.addEventListener("abort", cancel, { once: true });
    report("reading");
    try {
      const result = await read(document.file, region, progress, signal);
      if (!signal?.aborted) report(result.trim() ? "completed" : "empty");
      return result;
    } catch (error) {
      if (!signal?.aborted) report("failed");
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }
  removePendingReceiptCell(id: string, draftId: string, target: ReceiptCellTarget) {
    const doc = this.selectedEvidence(id);
    if (!doc?.pendingCells?.length || this.ui.receive.id !== draftId) return;
    doc.pendingCells = doc.pendingCells.filter(cell => cell.lineKey !== target.lineKey || cell.field !== target.field);
    this.notify();
  }
  setReceiptCellRegion(id: string, draftId: string, mark: ReceiptCellMark): boolean {
    const document = this.selectedEvidence(id);
    const draft = this.ui.receive;
    const line = draft.lines.find(row => row.key === mark.lineKey);
    const bound = document?.tableRegions?.[mark.region.page];
    if (!document || draft.id !== draftId || !line || !bound || !containsReceiptRegion(bound, mark.region)) return false;
    if (line.itemId && (mark.field === "spec" || mark.field === "location")) return false;
    const previous = document.cellMarks ?? [];
    const index = previous.findIndex(old => old.lineKey === mark.lineKey && old.field === mark.field);
    if (index >= 0 && sameReceiptRegion(previous[index].region, mark.region)) {
      if (previous[index].suggested && !mark.suggested) {
        document.cellMarks = previous.map((old, at) => at === index ? mark : old);
        this.notify();
      }
      return true;
    }
    const field = mark.field === "amount" || mark.field === "unitPrice" ? "quantity" : mark.field;
    if ((field === "name" || field === "spec" || field === "quantity") && line.checkedCells?.[field]) {
      delete line.checkedCells[field];
      draft.confirmed = false;
    }
    const next = previous.slice();
    next[index < 0 ? next.length : index] = mark;
    document.cellMarks = next;
    document.pendingCells = document.pendingCells?.filter(cell => cell.lineKey !== mark.lineKey || cell.field !== mark.field);
    this.notify();
    return true;
  }
  applyReceiptCell(id: string, draftId: string, mark: ReceiptPendingCell, value: string, unlinkName = false) {
    const document = this.selectedEvidence(id);
    const draft = this.ui.receive;
    const index = draft.lines.findIndex(line => line.key === mark.lineKey);
    const bound = document?.tableRegions?.[mark.region.page];
    if (!document || draft.id !== draftId || index < 0 || !value.trim() || !bound || !containsReceiptRegion(bound, mark.region)) return false;
    const currentMark = document.cellMarks?.find(box => box.lineKey === mark.lineKey && box.field === mark.field);
    if (!currentMark || !sameReceiptRegion(currentMark.region, mark.region)) return false;
    const line = draft.lines[index];
    if (!document.pendingCells?.includes(mark) || receiptCandidateIsStale(mark, line)) return false;
    if (mark.field === "amount") {
      const amount = Number(value);
      if (!Number.isSafeInteger(amount) || amount < 0) return false;
      line.evidence ??= {
        source: { filename: document.file.name, page: mark.region.page, row: index + 1 },
        lineAmount: null, supplyAmount: null, taxAmount: null, amountBasis: "unspecified",
        unitPriceSource: line.unitPrice === "" ? "missing" : "explicit", warnings: [],
      };
      if (line.evidence.lineAmount !== amount && line.checkedCells) delete line.checkedCells.quantity;
      line.evidence.lineAmount = amount;
      const quantity = Number(line.quantity);
      // Only propose a unit price when the receipt's total divides exactly.
      if (line.unitPrice === "" && Number.isSafeInteger(quantity) && quantity > 0 &&
          amount % quantity === 0 && amount / quantity <= 10_000_000_000) {
        line.unitPrice = String(amount / quantity);
        line.evidence.unitPriceSource = "derived";
      }
    } else if (line.itemId && mark.field === "name") {
      if (value !== line.name) {
        if (!unlinkName) return false;
        // The correction belongs to this receipt. Its original inventory record keeps its name.
        if (line.checkedCells) delete line.checkedCells.name;
        line.itemId = "";
        line.expectedRevision = 0;
        line.name = value;
      }
    } else if (!this.editReceiptCell(mark.lineKey, mark.field, value)) return false;
    if (mark.field === "name" || mark.field === "spec") {
      this.finishReceiptIdentity(mark.lineKey);
      const checked = reviewedReceiptSpelling(line, mark.field);
      if (checked) {
        line.checkedCells ??= {};
        line.checkedCells[mark.field] = checked;
      }
    }
    if (mark.field === "unitPrice" && line.evidence) line.evidence.unitPriceSource = "explicit";
    document.draft = draft;
    document.status = "ready";
    document.pendingCells = document.pendingCells?.filter(cell => cell.lineKey !== mark.lineKey || cell.field !== mark.field);
    document.message = `${index + 1}행에 원본에서 확인한 값을 반영했습니다.`;
    draft.confirmed = false;
    this.say(document.message);
    return true;
  }
  selectReceiptItem(key: string, id: string) {
    const line = this.ui.receive.lines.find(row => row.key === key), item = this.snapshot()?.operations.items.find(row => row.id === id);
    if (!line) return;
    if (item && (line.unitConcern || receiptPackageDiffers(line, item.data))) {
      const source = inventoryPackageName(line.name, line.spec), target = inventoryPackageName(item.data.name, item.data.spec);
      if (!window.confirm(`증빙의 물품은 ‘${source}’(단위 ${line.unit})입니다. ‘${target}’(단위 ${item.data.unit})의 보유 수량에 더할까요?`)) return;
    }
    if (line.checkedCells) { delete line.checkedCells.name; delete line.checkedCells.spec; }
    delete line.specNotPrinted;
    delete line.nameBeforeSpecEdit;
    delete line.rememberLink;
    if (item) { delete line.unitSuggested; delete line.unitConcern; }
    delete line.unitFromCatalog;
    if (item) Object.assign(line, { itemId: item.id, expectedRevision: item.revision, name: inventoryPackageName(item.data.name, item.data.spec), spec: item.data.spec, unit: item.data.unit, kind: item.data.kind, location: item.data.location, category: this.categoryOf(item.id), categorySource: "explicit" });
    else { line.itemId = ""; line.expectedRevision = 0; }
    this.ui.receive.confirmed = false; this.notify();
  }
  chooseFile(file: File | undefined) {
    if (file) this.chooseFiles([file]);
  }
  async choosePhotoFiles(files: readonly File[]) {
    const token = this.generation;
    const selectingPhotos = () => this.current(token) && this.host?.isConnected && this.ui.tab === "receive";
    const photos: File[] = [], issues: string[] = [];
    for (const file of files) {
      if (!/\.hei[cf]$/iu.test(file.name) && !/^image\/hei[cf](?:-sequence)?$/iu.test(file.type)) {
        photos.push(file);
        continue;
      }
      if (!file.size || file.size > inventoryEvidenceQueueLimits.fileBytes) {
        issues.push(file.name + ": 파일당 20MB 이내로 추가하세요.");
        continue;
      }
      // Some native pickers export JPEG bytes under the original HEIC filename.
      // Keep those exact bytes for both OCR and the protected evidence attachment.
      try {
        const header = new Uint8Array(await file.slice(0, 3).arrayBuffer());
        if (!selectingPhotos()) return;
        if (header[0] === 255 && header[1] === 216 && header[2] === 255) {
          const name = file.name.replace(/\.[^./]+$/u, "") || "영수증";
          photos.push(new File([file], name + ".jpg", { type: "image/jpeg", lastModified: file.lastModified }));
          continue;
        }
      } catch { /* Return actionable feedback for an unreadable selection. */ }
      issues.push(file.name + ": HEIC·HEIF 사진은 앨범에서 JPG로 내보낸 뒤 선택하거나 ‘사진 찍기’를 이용하세요.");
    }
    if (selectingPhotos()) this.chooseFiles(photos, issues);
  }
  chooseFiles(files: readonly File[], issues: string[] = [], attachOnly = false) {
    const reason = this.evidenceBlockReason(), rechecking = this.canQueueDuringRecheck();
    if (reason && !rechecking) { this.say(reason, true); return; }
    if (!files.length) {
      if (issues.length) this.say(issues.join(" / "), true);
      return;
    }
    const linking = attachOnly && !this.ui.activeDocumentId && !!this.ui.receive.pendingGptSignature;
    if (linking && (files.length !== 1 || this.ui.pendingEvidenceOrderId || this.ui.unboundGptInput?.trim())) {
      this.say("미반영 입력을 확인한 뒤 검수표와 일치하는 원본 한 건만 선택하세요.", true); return;
    }
    const accepted: File[] = [];
    const identity = (file: File) => file.name + "\u0000" + file.size + "\u0000" + file.lastModified;
    const known = new Set(this.ui.documents.map(row => identity(row.file)));
    for (const supplied of files) {
      const suffix = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[supplied.type];
      const file = suffix && !/\.[a-z0-9]+$/iu.test(supplied.name)
        ? new File([supplied], (supplied.name || "영수증") + "." + suffix, { type: supplied.type, lastModified: supplied.lastModified }) : supplied;
      if (!file.name.trim() || file.name.length > 200 || /[\u0000-\u001f\u007f]/u.test(file.name)) { issues.push("파일 이름을 200자 이내로 정리해 다시 추가하세요."); continue; }
      if (/\.(xls|xlsm)$/i.test(file.name)) { issues.push(file.name + ": Excel에서 .xlsx로 다시 저장해 추가하세요. 매크로·구형 Excel은 읽지 않습니다."); continue; }
      if (/\.tsv$/i.test(file.name)) { issues.push(file.name + ": TSV 파일은 내용을 표 붙여 넣기로 가져오거나 CSV로 저장해 추가하세요."); continue; }
      if (attachOnly && !supportsRegion(file)) { issues.push("GPT 검수용 원본은 PDF 또는 사진을 선택하세요. Excel·CSV는 문서 파일 선택에서 불러오세요."); continue; }
      if (!evidenceExtensions.test(file.name)) { issues.push(file.name + ": PDF·XLSX·CSV·JPG·PNG·WebP 파일을 추가하세요."); continue; }
      if (!file.size || file.size > inventoryEvidenceQueueLimits.fileBytes) { issues.push(file.name + ": 파일당 20MB 이내로 추가하세요."); continue; }
      const key = identity(file);
      if (known.has(key)) { issues.push(file.name + ": 같은 파일이 이미 목록에 있습니다. 기존 문서를 선택해 확인하세요."); continue; }
      known.add(key); accepted.push(file);
    }
    const totalBytes = this.ui.documents.reduce((sum, row) => sum + row.file.size, 0) + accepted.reduce((sum, file) => sum + file.size, 0);
    if (this.ui.documents.length + accepted.length > inventoryEvidenceQueueLimits.files || totalBytes > inventoryEvidenceQueueLimits.bytes) {
      this.say("한 번에 파일 10개·합계 50MB까지 보관할 수 있습니다. 확인이 끝난 파일을 목록에서 제거한 뒤 추가하세요.", true); return;
    }
    if (linking && accepted.length === 1) {
      // Move the existing draft into the evidence queue exactly once, retaining
      // the reviewed quantities, edits, row IDs and original parsed signature.
      const draft = this.ui.receive, file = accepted[0], gptApplied = draft.pendingGptSignature;
      delete draft.pendingGptSignature;
      if (draft.documentType === "manual") draft.documentType = /\.pdf$/i.test(file.name) ? "statement" : "receipt";
      draft.confirmed = false;
      const id = crypto.randomUUID();
      this.ui.documents.push({ id, file, draft, gptApplied, tableAccepted: true, sheet: this.ui.sheet, status: "ready",
        baseline: JSON.stringify(draft), message: "검수표에 원본을 연결했습니다. 수량과 금액을 확인하세요." });
      this.ui.receive = newReceive();
      this.ui.sheet = "";
      this.setActiveDocument(id);
      return;
    }
    const pendingOrder = this.ui.pendingEvidenceOrderId;
    const activateNew = attachOnly || !!pendingOrder || !this.ui.activeDocumentId || this.activeDocumentSaved();
    const firstAdded = this.ui.documents.length;
    for (const file of accepted) {
      const draft = newReceive(); draft.documentType = /\.(pdf|xlsx|csv)$/i.test(file.name) ? "statement" : "receipt";
      if (pendingOrder && this.ui.documents.length === firstAdded) draft.suggestedOrderId = pendingOrder;
      this.ui.documents.push({ id: crypto.randomUUID(), file, draft, sheet: "", status: attachOnly ? "attached" : "queued",
        baseline: JSON.stringify(draft), message: attachOnly ? "원본을 연결했습니다. 내장 판독을 이용하거나 이미 받은 표를 붙여넣으세요." : "자동 판독 대기 중입니다." });
    }
    this.ui.dragActive = false;
    if (accepted.length && !attachOnly && !this.ui.documents.some(row => row.id === this.ui.activeDocumentId && row.status === "attached")) {
      this.ui.intakeStage = "review";
    }
    if (attachOnly && accepted.length && activateNew && !this.ui.activeDocumentId && this.ui.unboundGptInput) {
      this.ui.documents[firstAdded].gptInput = this.ui.unboundGptInput;
      delete this.ui.unboundGptInput;
    }
    if (activateNew && accepted.length) {
      const id = this.ui.documents[firstAdded].id;
      delete this.ui.pendingEvidenceOrderId;
      this.setActiveDocument(id);
    }
    if (attachOnly) {
      if (issues.length) this.say(issues.join(" / "), true);
      return;
    }
    this.say([accepted.length ? `파일 ${accepted.length}개를 추가했습니다. 자동으로 읽어 분류·등록 초안을 준비합니다.` : "", rechecking ? "같은 계정·기관의 접근을 다시 확인한 뒤 자동으로 읽습니다. 파일을 다시 선택하지 않아도 됩니다." : "", ...issues].filter(Boolean).join(" / "), issues.length > 0);
    this.autoReadPaused = false;
    if (!rechecking) void this.readQueuedDocuments();
  }

  private stashReceive() {
    const active = this.ui.documents.find(row => row.id === this.ui.activeDocumentId);
    if (active) { active.draft = this.ui.receive; active.sheet = this.ui.sheet; }
    else { this.ui.manualReceive = this.ui.receive; this.ui.manualSheet = this.ui.sheet; }
  }
  activeDocumentSaved() { return this.ui.documents.find(row => row.id === this.ui.activeDocumentId)?.status === "saved"; }
  activateDocument(id: string | null) {
    if (!this.canPrepareEvidence()) return;
    if (id && !this.ui.documents.some(row => row.id === id)) return;
    this.clearPendingEvidenceOrder();
    this.setActiveDocument(id);
  }
  private setActiveDocument(id: string | null) {
    const row = id ? this.ui.documents.find(entry => entry.id === id) : null;
    if (id && !row) return;
    this.stashReceive(); this.ui.activeDocumentId = row?.id ?? null;
    this.ui.file = row?.file ?? null; this.ui.receive = row?.draft ?? this.ui.manualReceive ?? newReceive(); this.ui.sheet = row?.sheet ?? this.ui.manualSheet;
    this.ui.intakeStage = row?.status === "saved" ? "confirm" : row?.status === "attached" ? "upload" : "review";
    this.ui.progress = "";
    this.say(row?.status === "saved" ? "이미 입고가 확인된 문서입니다. 같은 문서에서 다시 입고하지 않습니다. 수정은 최근 입출고에서 진행하세요." : row ? row.message : "보관한 수기 입력 초안입니다. 파일별 검수 초안은 목록에 그대로 유지됩니다.");
  }
  canRemoveDocument(id: string) {
    return !this.evidenceBlockReason(id === this.ui.readingDocumentId);
  }
  removeDocument(id: string) {
    if (!this.canRemoveDocument(id)) return false;
    const row = this.ui.documents.find(entry => entry.id === id);
    if (!row) return false;
    this.stashReceive();
    if (row.status !== "saved" && (row.gptInput?.trim() || receiveHasInput(row.draft) || row.cellMarks?.length || row.pendingCells?.length ||
      row.regionResult || row.sourceGrid?.groups.some(group => group.pending)) &&
      !window.confirm("이 파일과 미저장 검수 초안을 파일 목록에서 제거할까요? 저장된 다른 입고 기록은 유지됩니다.")) return false;
    const active = this.ui.activeDocumentId === id;
    if (id === this.ui.readingDocumentId) this.cancelRecognition(false);
    this.ui.documents = this.ui.documents.filter(entry => entry.id !== id);
    if (active) { this.ui.activeDocumentId = null; this.ui.file = null; this.ui.receive = this.ui.manualReceive ?? newReceive(); this.ui.sheet = this.ui.manualSheet;
      if (this.ui.documents.length && !receiveHasInput(this.ui.receive)) this.setActiveDocument(this.ui.documents[0].id);
      else this.ui.intakeStage = receiveHasInput(this.ui.receive) ? "review" : "upload";
    }
    this.say(row.status === "saved" ? "파일을 목록에서 제거했습니다. 이미 저장된 입고 기록과 보호 보관 원본은 유지됩니다." : "파일과 해당 미저장 초안을 목록에서 제거했습니다.");
    return true;
  }
  cancelRecognition(notify = true) {
    if (notify) this.autoReadPaused = true;
    const abort = this.ocrAbort; if (!abort) return;
    abort.abort(); this.ocrAbort = null;
    const row = this.ui.documents.find(entry => entry.id === this.ui.readingDocumentId);
    if (row) {
      row.status = row.resumeStatus ?? (row.draft.lines.some(line => !!line.name) ? "ready" : "queued");
      if (row.readingRegion) row.regionRead = "cancelled";
      delete row.resumeStatus;
      delete row.readingRegion;
      row.message = cancelledRead;
    }
    this.ui.readingDocumentId = null; this.ui.localBusy = false; this.ui.progress = "";
    if (notify) this.say("문서 읽기를 취소했습니다. 기존 검수 초안과 다른 파일은 유지했습니다.");
  }
  private draftFromPreview(input: InventoryReceiptPreview, original: ReceiveDraft, file: File | null): ReceiveDraft {
    const { sourceTables, ...suggestion } = input;
    // Resolve the original and catalogue unit before offering a default.
    const preview = prepareInventoryIntakePreview(suggestion, true);
    if (preview.lines.length > 100) throw new Error("한 입고 건은 최대 100품목입니다. 100품목을 넘는 문서는 나누어 등록하세요. 일부 행만 가져오지 않았습니다.");
    if (!preview.lines.length && !sourceTables?.some(table => table.rows.length)) throw new Error("입고할 품목을 확인하지 못했습니다. 품목표 영역을 다시 읽거나 다른 증빙을 확인하세요.");
    const catalog = new Map<string, OpsRecord<"item">[]>();
    const inventory = this.snapshot()?.operations.items.filter(item => item.data.active) ?? [];
    const resolveUnit = receiptUnitResolver(inventory.map(item => item.data));
    for (const item of inventory) {
      const key = receiptSkuKey(item.data), group = catalog.get(key);
      if (group) group.push(item);
      else catalog.set(key, [item]);
    }
    const codes = preview.lines.map(line => line.evidence?.productCode);
    return { ...newReceive(), ...(original.suggestedOrderId ? { suggestedOrderId: original.suggestedOrderId } : {}),
      date: preview.date, vendor: preview.vendor, reference: preview.reference, documentType: file ? original.documentType : "manual", rawText: preview.rawText, warnings: preview.warnings,
      evidence: preview.evidence ? structuredClone(preview.evidence) : undefined,
      lines: preview.lines.map((line, index) => {
        const location = line.location?.trim();
        const resolved = resolveUnit(line);
        const candidates = resolved.concern || resolved.suggested || inventoryPackageConflict(line.name, line.spec)
          ? [] : catalog.get(receiptSkuKey({ ...line, unit: resolved.unit })) ?? [];
        const matches = location ? candidates.filter(item => item.data.location.trim() === location) : candidates;
        const item = matches.length === 1 ? matches[0] : null;
        if (!item && candidates.length) preview.warnings.push(
          `${index + 1}행에 이름과 규격이 같은 등록 물품이 있습니다. 보관 위치를 확인하고 행 상세에서 기존 물품 연결 여부를 정하세요.`
        );
        const productCode = line.evidence?.productCode;
        const vendorSource = isDistinctReceiptVendorCode(productCode, codes)
          ? { name: line.name, spec: line.spec, unit: line.unit, productCode } : undefined;
        return { ...newLine(), catalogAmbiguous: !item && !!candidates.length, cellSources: line.cellSources, vendorSource, itemId: item?.id ?? "", expectedRevision: item?.revision ?? 0, name: line.name, spec: item?.data.spec ?? line.spec, unit: item?.data.unit ?? resolved.unit,
          unitSuggested: resolved.suggested, unitConcern: resolved.concern, unitFromCatalog: resolved.catalog,
          inlineUnit: !!(resolved.suggested || resolved.concern || resolved.catalog), kind: item?.data.kind ?? "consumable", location: item?.data.location ?? line.location ?? "", category: (item ? this.categoryOf(item.id) : "") || line.category, categorySource: item && this.categoryOf(item.id) ? "explicit" : line.categorySource, quantity: String(line.quantity ?? line.invalidQuantity ?? ""), unitPrice: line.unitPrice == null ? "" : String(line.unitPrice), acquisitionDate: line.acquisitionDate, raw: line.raw, reviewOriginal: { name: line.name, spec: line.spec, unit: line.unit, quantity: String(line.quantity ?? ""), unitPrice: String(line.unitPrice ?? ""), amount: String(line.evidence?.lineAmount ?? "") }, evidence: line.evidence ? structuredClone(line.evidence) : undefined };
      }) };
  }
  private sourceGrid(tables: InventoryEvidenceTable[] | undefined, lines: ReceiptLine[]): EvidenceDocument["sourceGrid"] {
    if (!tables?.some(table => table.rows.length)) return undefined;
    tables = splitReceiptSourceTables(tables);
    const groupLines = tables.map((): ReceiptLine[] => []);
    const unmatchedKeys = new Set<string>();
    for (const line of lines) {
      const source = line.evidence?.source;
      let index = tables.length === 1 ? 0 : -1;
      if (index < 0 && source) {
        let candidates = tables.map((table, i) => ({ table, i }));
        if (source.page != null) candidates = candidates.filter(({ table }) => table.rows.some(row => row.page === source.page));
        if (source.sheet) {
          const sheets = candidates.filter(({ table }) => table.sheet === source.sheet);
          if (sheets.length || source.page == null) candidates = sheets;
        }
        if (candidates.length > 1) candidates = candidates.filter(({ table }) =>
          table.rows.some(row => row.row === source.row && (source.page == null || row.page === source.page)));
        if (candidates.length === 1) index = candidates[0].i;
      }
      if (index < 0) unmatchedKeys.add(line.key);
      else groupLines[index].push(line);
    }
    return { id: crypto.randomUUID(), tables, unmatchedKeys, groups: groupLines.map(rows => ({ keys: new Set(rows.map(row => row.key)), baseline: JSON.stringify(rows) })) };
  }

  applySourceRows(id: string, table: InventoryEvidenceTable, lines: InventoryReceiptLine[]): boolean {
    const document = this.selectedEvidence(id), grid = document?.sourceGrid;
    if (!document || !grid || document.regionResult || !lines.length) return false;
    const group = grid.groups[grid.tables.indexOf(table)];
    if (!group) return false;
    const draft = this.ui.receive;
    const owned = (line: ReceiptLine) => group.keys.has(line.key);
    const existing = draft.lines.filter(owned);
    if (draft.lines.length - existing.length + lines.length > 100) {
      this.say("이 표를 반영하면 100행을 넘습니다. 입고할 행을 나누어 선택하세요.", true);
      return false;
    }
    const edited = JSON.stringify(existing) !== group.baseline || document.pendingCells?.some(cell => group.keys.has(cell.lineKey));
    if (edited && !window.confirm("이 표에서 가져온 품목의 수정 내용과 미반영 판독값을 선택한 행으로 바꿀까요? 다른 표의 품목과 직접 추가한 행은 유지됩니다.")) return false;
    try {
      const prepared = this.draftFromPreview({ ...this.receiptPreview(), lines }, draft, document.file);
      document.cellMarks = document.cellMarks?.filter(mark => !group.keys.has(mark.lineKey));
      document.pendingCells = document.pendingCells?.filter(cell => !group.keys.has(cell.lineKey));
      const first = draft.lines.findIndex(owned);
      const insertion = first < 0 ? draft.lines.length : first;
      draft.lines = [...draft.lines.slice(0, insertion), ...prepared.lines, ...draft.lines.slice(insertion).filter(row => !owned(row))];
      for (const row of prepared.lines) row.acquisitionDate ||= draft.date;
      group.keys = new Set(prepared.lines.map(row => row.key));
      group.baseline = JSON.stringify(prepared.lines);
      group.pending = false;
      draft.confirmed = false;
      if (draft.evidence) draft.evidence = { ...draft.evidence, reconciliation: "unavailable" };
      draft.warnings = [...new Set([...prepared.warnings, "원문 표에서 반영한 품목과 증빙 합계를 확인하세요."])];
      if (draft.lines.some(row => grid.unmatchedKeys.has(row.key))) {
        const warning = "쪽·시트를 판별할 수 없는 기존 행도 검수표에 남아 있습니다. 중복 품목을 확인하세요.";
        if (!draft.warnings.includes(warning)) draft.warnings.push(warning);
      }
      document.draft = draft;
      document.status = "ready";
      delete document.ocrReview;
      document.message = `원문 표에서 선택한 ${lines.length}행을 입고 초안에 반영했습니다.`;
      this.say(document.message);
      return true;
    } catch (error) { this.say((error as Error).message, true); return false; }
  }
  applyPreview(preview: InventoryReceiptPreview) {
    this.ui.receive = this.draftFromPreview(preview, this.ui.receive, this.ui.file);
    this.stashReceive();
    const document = this.ui.documents.find(row => row.id === this.ui.activeDocumentId);
    if (document) {
      delete document.regionResult;
      delete document.cellMarks;
      delete document.pendingCells;
      if (document.sourceGrid) {
        document.sourceGrid.groups.forEach(group => { group.keys.clear(); group.baseline = "[]"; });
        document.sourceGrid.unmatchedKeys = new Set(this.ui.receive.lines.map(row => row.key));
      }
      document.ocrReview = preview.ocrReview;
      document.status = "ready";
      document.message = "분류 초안 준비 완료 · 수정 후 등록하세요.";
      document.baseline = JSON.stringify(this.ui.receive);
    }
    this.say("자동 분류와 등록 초안을 준비했습니다. 필요한 값만 수정한 뒤 등록하면 기본 QR을 생성합니다.");
  }
  applyGptTable(id: string | null, text: string) {
    const doc = id ? this.selectedEvidence(id) : undefined, current = this.ui.receive;
    const unbound = !id && this.ui.tab === "receive" && this.canPrepareEvidence() &&
      !this.ui.activeDocumentId && !this.ui.file && !this.ui.pendingEvidenceOrderId;
    if ((!unbound && (!doc || doc.file !== this.ui.file || doc.draft !== current || !supportsRegion(doc.file))) ||
        this.ui.intakeStage === "confirm" || current.evidenceId) {
      throw new Error("현재 검수할 원본 PDF 또는 사진을 선택한 뒤 다시 적용하세요.");
    }
    if (current.linkedOrder) throw new Error("발주 연결을 해제한 뒤 품목표를 바꿀 수 있습니다.");
    if (doc?.regionResult || doc?.pendingCells?.length || doc?.sourceGrid?.groups.some(group => group.pending)) {
      throw new Error("원문 표나 영역의 미반영 값을 먼저 적용하거나 취소하세요.");
    }
    const { preview: { gptNotices, ...preview }, summary } = readGptTable(text);
    const signature = JSON.stringify(preview.lines.map(line => [line.name, line.spec, line.quantity, line.unit, line.unitPrice, line.evidence?.lineAmount]));
    if ((doc?.gptApplied ?? current.pendingGptSignature) === signature && current.lines.some(line => line.fromGpt) &&
        JSON.stringify(current.gptReview?.notices) === JSON.stringify(gptNotices)) {
      if (Object.keys(summary).length > 1) current.gptSummary = summary;
      current.confirmed = false;
      if (doc) delete doc.gptInput;
      else delete this.ui.unboundGptInput;
      this.ui.intakeStage = "review";
      this.say("이미 적용한 GPT 표입니다. 검수표의 수정 내용을 유지했습니다.");
      return true;
    }
    const prepared = this.draftFromPreview(preview, current, doc?.file ?? null);
    if (gptNotices) prepared.gptReview = { notices: gptNotices };
    const replacing = current.lines.some(line => !!(line.name || line.spec || line.quantity || line.raw ||
      line.category || line.location || line.unitPrice || line.expiresOn || line.itemId || line.unit !== "개")) ||
      !!doc?.cellMarks?.length || !!doc?.tableRegions || !!doc?.sourceGrid || !!doc?.gptApplied || !!this.ui.sheet.trim();
    if (replacing && !window.confirm((doc?.file.name ?? "현재 검수표") + "의 기존 품목과 영역 표시를 GPT 표 " + prepared.lines.length +
        "행으로 바꿀까요? " + (current.gptReview || gptNotices ? "주의 사항도 새 표 기준으로 바뀝니다. " : "") +
        "입고일과 거래처, 증빙번호, 메모는 유지합니다.")) return false;
    // Preserve the document and its upload identity. Only the reviewed rows
    // change. Pasted rows never inherit OCR boxes, confidence or cell decisions.
    if (replacing && doc && !doc.reviewCopy) doc.reviewCopy = this.evidenceSnapshot(doc);
    prepared.date = current.date || prepared.date;
    prepared.vendor = current.vendor || prepared.vendor;
    prepared.reference = current.reference || prepared.reference;
    prepared.notes = current.notes;
    prepared.evidenceOperationId = current.evidenceOperationId;
    prepared.gptSummary = summary;
    // These messages are a snapshot of missing cells at import. Render live
    // checks below instead, keeping warnings about possible catalogue matches.
    prepared.warnings = prepared.warnings.filter(note => !preview.evidence?.warnings.includes(note));
    prepared.lines.forEach((line, index) => {
      line.acquisitionDate ||= prepared.date;
      line.fromGpt = true;
      if (gptNotices?.some(note => note.row === null || note.row === index + 1)) line.gptCaution = true;
      if (line.evidence?.unitPriceSource === "derived" && line.unitPrice) {
        line.gptCalculated = line.unitPrice;
        if (line.reviewOriginal) line.reviewOriginal.unitPrice = "";
      }
      // Keep the two editable columns separate. SKU matching and the label
      // printer still account for pack sizes using the specification.
      if (!line.itemId) {
        line.name = preview.lines[index].name;
        if (line.reviewOriginal) line.reviewOriginal.name = line.name;
      }
    });
    const recorded = matchesRecordedIntake({ ...preview, reference: prepared.reference, vendor: prepared.vendor,
      date: prepared.date }, prepared.lines, this.snapshot()?.transactions ?? []);
    if (!doc) {
      prepared.pendingGptSignature = signature;
      this.ui.receive = prepared;
      this.ui.sheet = "";
      this.ui.intakeStage = "review";
      delete this.ui.unboundGptInput;
      this.say(recorded ? "같은 품목이 이미 등록됐습니다. 최근 입출고를 확인하세요." :
        "GPT 품목 " + prepared.lines.length + "행을 가져왔습니다. 입고 확정 전에 원본을 연결하세요.", !!recorded);
      return true;
    }
    doc.draft = this.ui.receive = prepared;
    doc.sheet = this.ui.sheet = "";
    doc.status = "ready";
    doc.gptApplied = signature;
    delete doc.gptInput;
    delete doc.firstRead;
    delete doc.regionRead;
    delete doc.sourceGrid;
    delete doc.tableRegions;
    delete doc.pendingCells;
    delete doc.cellMarks;
    delete doc.ocrReview;
    doc.tableAccepted = true;
    doc.baseline = JSON.stringify(prepared);
    this.ui.intakeStage = "review";
    doc.message = recorded ? "이미 등록된 입고와 증빙번호 또는 품목·수량·단가가 같습니다. 최근 입출고를 확인하세요." :
      "원본에 GPT 품목 " + prepared.lines.length + "행을 연결했습니다. 수량과 금액을 확인하세요.";
    this.say(doc.message, !!recorded);
    return true;
  }

  applySheet() {
    if (!this.canPrepareEvidence() || this.activeDocumentSaved()) return;
    try {
      const preview = parseInventoryPaste(this.ui.sheet);
      const document = this.ui.documents.find(row => row.id === this.ui.activeDocumentId);
      if ((receiveHasInput(this.ui.receive) || document?.cellMarks?.length || document?.sourceGrid?.groups.some(group => group.pending)) &&
          !window.confirm("현재 검수 초안과 선택한 박스를 지우고 붙여 넣은 표로 바꿀까요?")) return;
      this.applyPreview(preview);
    } catch (error) { this.say((error as Error).message, true); }
  }
  pasteEvidence(files: readonly File[], text: string) {
    if (!this.canPrepareEvidence()) { this.say(this.evidenceBlockReason(), true); return; }
    if (files.length) {
      this.chooseFiles(files);
      return;
    }
    if (!text.trim()) { this.say("클립보드에서 증빙을 찾지 못했습니다. Ctrl+V(Mac은 ⌘V)로 붙여 넣거나 원본 파일을 선택하세요.", true); return; }
    if (/^(?:https?:\/\/|file:\/\/|[A-Z]:\\|\/)[^\r\n]+$/iu.test(text.trim())) { this.say("파일 주소만 복사됐습니다. 원본 파일을 선택하거나 이미지를 복사해 주세요.", true); return; }
    if (text.length > 524288) { this.say("붙여넣기 자료가 너무 큽니다. 나누어 입력해 주세요.", true); return; }
    try {
      const preview = parseInventoryPaste(text), draft = this.draftFromPreview(preview, newReceive(), null);
      if (preview.evidence?.format) draft.documentType = preview.evidence.format === "receipt" ? "receipt" : "statement";
      const previous = this.ui.activeDocumentId ? this.ui.manualReceive : this.ui.receive;
      const pendingOrder = this.ui.pendingEvidenceOrderId;
      if (pendingOrder && previous?.suggestedOrderId && pendingOrder !== previous.suggestedOrderId) {
        this.say("다른 발주의 수기 검수 초안이 있습니다. 새 발주의 증빙은 문서 파일로 추가하세요.", true);
        return;
      }
      if (previous?.rawText === text && receiveHasInput(previous)) { this.say("같은 자료의 검수 초안이 있습니다. 기존 수정 내용을 유지했습니다."); return; }
      const previousSheet = this.ui.activeDocumentId ? this.ui.manualSheet : this.ui.sheet;
      if ((receiveHasInput(previous) || previousSheet.trim() && previousSheet !== text) && !window.confirm("수기 입력 초안을 새로 붙여넣은 자료로 바꿀까요?")) return;
      this.stashReceive(); this.ui.activeDocumentId = null; this.ui.file = null;
      draft.suggestedOrderId = pendingOrder ?? previous?.suggestedOrderId;
      delete this.ui.pendingEvidenceOrderId;
      this.ui.intakeStage = "review"; this.ui.receive = draft; this.ui.sheet = text; this.stashReceive();
      this.say("붙여넣은 자료를 검수표로 정리했습니다. 품목·수량·날짜를 한 번 확인한 뒤 등록하세요. 아직 보유 수량은 바뀌지 않았습니다.");
    } catch (error) {
      if (!this.activeDocumentSaved()) this.ui.receive.confirmed = false;
      if (!this.ui.sheet && !this.ui.activeDocumentId) this.ui.sheet = text;
      this.say((error as Error).message, true);
    }
  }
  private async readQueuedDocuments() {
    if (this.autoReadRunning !== null || this.autoReadPaused || !this.canPrepareEvidence() || this.ui.tab !== "receive") return;
    const token = this.generation;
    this.autoReadRunning = token;
    try {
      while (this.current(token) && !this.autoReadPaused && this.canPrepareEvidence() && this.ui.tab === "receive") {
        const next = this.ui.documents.find(row => row.status === "queued");
        if (!next) break;
        await this.readDocument(next);
      }
    } finally {
      if (this.autoReadRunning === token) this.autoReadRunning = null;
      if (this.current(token)) {
        this.notify();
        if (!this.autoReadPaused && this.canPrepareEvidence() && this.ui.documents.some(row => row.status === "queued")) queueMicrotask(() => void this.readQueuedDocuments());
      }
    }
  }
  async recognize() {
    if (!this.ui.file || !this.canPrepareEvidence() || this.activeDocumentSaved()) return;
    const document = this.ui.documents.find(row => row.id === this.ui.activeDocumentId);
    const edited = document && (document.gptApplied || document.sourceGrid?.groups.some(group => group.pending) || receiveHasInput(this.ui.receive) && (document.status !== "ready" || JSON.stringify(this.ui.receive) !== document.baseline));
    if ((edited || document?.cellMarks?.length || document?.regionResult || Object.keys(document?.tableRegions ?? {}).length) && !window.confirm("검수 초안, 원문 표의 선택 및 영역 박스를 지우고 원본을 다시 읽을까요?")) return;
    if (document?.status === "attached") this.ui.intakeStage = "review";
    if (document?.gptApplied && !document.reviewCopy) document.reviewCopy = this.evidenceSnapshot(document);
    this.autoReadPaused = false;
    await this.readDocument(document ?? null);
    void this.readQueuedDocuments();
  }
  private selectedEvidence(id: string) {
    if (this.ui.tab !== "receive" || this.ui.activeDocumentId !== id || !this.canPrepareEvidence()) return;
    return this.ui.documents.find(row => row.id === id && row.status !== "saved");
  }

  async recognizeDocumentRegion(id: string, region: ReceiptRegion) {
    const document = this.selectedEvidence(id);
    if (!document || !this.options.readEvidenceRegion || !supportsRegion(document.file)) return;
    const previous = document.regionResult;
    if (previous && (previous.region.page !== region.page || sameReceiptRegion(previous.region, region)) &&
        !window.confirm("현재 영역의 임시표를 새로 판독한 결과로 바꿀까요?")) return;
    if (!this.setReceiptTableRegion(id, document.draft.id, region)) return;
    await this.readDocument(document, region);
  }

  finishRegion(id: string, action: "replace" | "append" | "merge" | "discard", selected?: InventoryReceiptLine[]) {
    const document = this.selectedEvidence(id);
    const pending = document?.regionResult;
    if (!document || !pending || document.draft !== this.ui.receive) return;
    const candidate = selected ? { ...pending, sourcePending: false,
      preview: { ...pending.preview, lines: selected, rawText: selected.map(line => line.raw).filter(Boolean).join("\n") } } : pending;
    if (action !== "discard" && (candidate.sourcePending || !candidate.preview.lines.length)) {
      this.say("임시표에서 입고할 품목 행과 열을 확인해 반영하세요.", true);
      return;
    }
    if (action === "discard") {
      delete document.regionResult;
      this.say("영역 판독 결과를 닫았습니다. 기존 검수 초안을 계속 편집할 수 있습니다.");
      return;
    }
    try {
      const draft = this.ui.receive;
      if (draft.linkedOrder || document.sourceGrid?.groups.some(group => group.pending)) {
        this.say("발주 연결과 원문 표 편집 상태를 먼저 확인하세요.", true);
        return;
      }
      const plan = receiptMergePlan(draft.lines, candidate.preview.lines);
      if (action === "append" && plan.overlaps.length || action === "replace" && plan.overlaps.some(row => row.repeated)) {
        this.say("겹칠 수 있는 행이 있습니다. 원본과 비교한 뒤 새 위치만 합치세요.", true);
        return;
      }
      const preserve = action === "merge" || action === "append";
      const choices = action === "merge" ? tableReadings(draft.lines, candidate.preview.lines, plan) : [];
      // A corrected source cell is not a new physical row. Keep the editor open when
      // the proposed correction would otherwise disappear in an overlap.
      if (action === "merge" && selected && pending.sourcePending) {
        const sheet = pending.sourceDraft?.sheets[pending.sourceDraft.tableIndex];
        const edited = !!sheet?.mapping || !!Object.keys(sheet?.changes ?? {}).length;
        const conflicts = plan.overlaps.filter(match => match.previous.length &&
          match.changed.some(field => String(selected[match.next][field] ?? "").trim() &&
            !choices.some(choice => choice.row === match.previous[0] && choice.field === field)));
        if (edited && conflicts.length) {
          const rows = [...new Set(conflicts.flatMap(match => match.previous.map(i => i + 1)))];
          this.say("수정한 값이 기존 검수표 " + rows.join(", ") + "행과 겹칩니다. 해당 행을 직접 수정하거나 전체를 바꾸려면 ‘품목 행 교체’를 선택하세요.", true);
          return;
        }
      }
      const attachChoices = () => {
        for (const { row, field, reading } of choices) {
          const line = draft.lines[row];
          if (document.pendingCells?.some(cell => cell.lineKey === line.key && cell.field === field)) continue;
          line.tableChoices ??= {};
          line.tableChoices[field] = reading;
        }
      };
      if (action === "merge" && !plan.additions.length) {
        if (!plan.overlaps.some(match => match.previous.length)) {
          this.say("겹치는 행을 확인한 다음 입고할 행을 선택하세요.", true);
          return;
        }
        attachChoices();
        document.tableAccepted = true;
        delete document.regionResult;
        draft.confirmed = false;
        this.say(choices.length ? "기존 값은 그대로 두었습니다. 새 표의 후보를 원문과 대조하세요." : "기존 초안과 확인 내역을 유지했습니다. 보유 수량은 바뀌지 않았습니다.");
        return;
      }
      const toAdd = action === "merge" ? plan.additions.map(index => candidate.preview.lines[index]) : candidate.preview.lines;
      if (action === "replace" && draft.lines.some(row => row.name.trim() || row.raw || row.quantity || row.unitPrice || row.spec || row.category || row.location) &&
          (document.reviewCopy || JSON.stringify(draft) !== document.baseline || document.cellMarks?.length) &&
          !window.confirm("검수 중인 모든 행이 새 표로 바뀝니다. 기존 초안을 유지하려면 취소하고 새 위치만 합치세요.")) return;
      if (toAdd.some(line => line.quantity != null && (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 1000000)
        || line.unitPrice != null && (!Number.isSafeInteger(line.unitPrice) || line.unitPrice < 0 || line.unitPrice > 10000000000)))
        throw new Error("수량은 1~1,000,000, 단가는 0~10,000,000,000 사이의 정수로 입력하세요.");
      const proposal = action === "merge" ? { ...candidate.preview, lines: toAdd,
        rawText: toAdd.map(line => line.raw).filter(Boolean).join("\n") } : candidate.preview;
      const prepared = this.draftFromPreview(proposal, draft, document.file);
      const first = draft.lines[0];
      const hasOnlyPlaceholder = draft.lines.length === 1 && !first.name && !first.spec && !first.quantity &&
        !first.unitPrice && !first.category && !first.location && !first.itemId && !first.raw &&
        (!first.acquisitionDate || first.acquisitionDate === draft.date) && first.unit === "개" && first.kind === "consumable";
      const currentRows = preserve && !hasOnlyPlaceholder ? draft.lines : [];
      if (currentRows.length + prepared.lines.length > 100) throw new Error("추가하면 100행을 넘습니다. 이번 입고에 포함할 행을 먼저 정리하세요.");
      if (document.pendingCells?.some(cell => !currentRows.some(line => line.key === cell.lineKey)) &&
          !window.confirm("교체할 행에 미반영 판독값이 있습니다. 기존 행과 대기값을 선택 영역의 품목으로 바꿀까요?")) return;
      if (!preserve && draft.lines.some(line => line.name.trim() || line.raw || line.quantity || line.spec || line.unitPrice) && !document.reviewCopy) {
        document.reviewCopy = this.evidenceSnapshot(document);
      }
      if (!receiveHasInput(draft)) {
        draft.date = prepared.date;
        draft.vendor = prepared.vendor;
        draft.reference = prepared.reference;
      }
      for (const line of prepared.lines) line.acquisitionDate ||= draft.date;
      attachChoices();
      draft.lines = action === "merge" ? mergeReceiptRows(currentRows, prepared.lines) : [...currentRows, ...prepared.lines];
      const croppedGrid = this.sourceGrid(candidate.preview.sourceTables, prepared.lines);
      if (action === "merge" && plan.overlaps.length) {
        for (const line of prepared.lines) document.sourceGrid?.unmatchedKeys.add(line.key);
      } else if (!currentRows.length) document.sourceGrid = croppedGrid;
      else if (croppedGrid) {
        const old = document.sourceGrid;
        document.sourceGrid = old ? {
          id: croppedGrid.id, tables: [...old.tables, ...croppedGrid.tables], groups: [...old.groups, ...croppedGrid.groups],
          unmatchedKeys: new Set([...old.unmatchedKeys, ...croppedGrid.unmatchedKeys]), editorDraft: old.editorDraft,
        } : croppedGrid;
      } else if (document.sourceGrid) {
        const grid = document.sourceGrid;
        const owners = this.sourceGrid(grid.tables, prepared.lines);
        owners?.groups.forEach((group, index) => group.keys.forEach(key => grid.groups[index].keys.add(key)));
        owners?.unmatchedKeys.forEach(key => grid.unmatchedKeys.add(key));
      }
      document.cellMarks = document.cellMarks?.filter(mark => currentRows.some(line => line.key === mark.lineKey));
      draft.confirmed = false;
      document.pendingCells = document.pendingCells?.filter(cell => currentRows.some(line => line.key === cell.lineKey));
      draft.rawText = currentRows.length ? [draft.rawText, prepared.rawText].filter(Boolean).join("\n") : prepared.rawText;
      // Replacing the entire table also replaces its source amounts and warnings.
      // Appended rows may span separate crops, with no common printed total.
      if (!currentRows.length) {
        draft.evidence = prepared.evidence;
        delete draft.gptSummary;
        delete draft.gptReview;
        delete document.gptApplied;
      }
      if (draft.evidence) {
        draft.evidence = { ...draft.evidence, reconciliation: "unavailable", warnings: [...new Set([...draft.evidence.warnings, "영역에서 반영한 품목과 원본 합계를 다시 대조하세요."])] };
      }
      draft.warnings = [...new Set([...(currentRows.length ? draft.warnings : []), ...prepared.warnings, ...(candidate.preview.ocrReview ?? []), "영역에서 읽은 품명·수량·단가를 원본과 대조하세요."])];
      document.draft = draft;
      document.status = "ready";
      document.tableAccepted = true;
      document.message = `물품 검수표에 ${prepared.lines.length}행을 ${currentRows.length ? "추가" : "반영"}했습니다.` +
        (action === "merge" && plan.overlaps.length ? ` 겹치는 ${plan.overlaps.length}행은 중복 추가하지 않았습니다.` : "");
      document.ocrReview = candidate.preview.ocrReview;
      delete document.regionResult;
      this.say(document.message);
    } catch (error) { this.say((error as Error).message, true); }
  }

  private async readDocument(document: EvidenceDocument | null, region?: ReceiptRegion) {
    const token = this.generation, file = document?.file ?? this.ui.file;
    if (!file || !this.canPrepareEvidence()) return;
    const abort = this.ocrAbort = new AbortController();
    this.ui.localBusy = true; this.ui.readingDocumentId = document?.id ?? null; this.ui.progress = file.name + " · 자동 판독 중";
    if (document) {
      document.resumeStatus = document.status;
      document.readingRegion = !!region;
      if (region) document.regionRead = "reading";
      document.status = "reading";
      delete document.regionResult;
    }
    this.notify();
    try {
      const progress = (value: ReceiptOCRProgress) => { if (this.current(token) && !abort.signal.aborted && this.ocrAbort === abort) { this.ui.progress = file.name + " · " + value.status + " · " + Math.round(value.progress * 100) + "%"; this.notify(); } };
      let preview: InventoryReceiptPreview;
      if (region && this.options.readEvidenceRegion) preview = await this.options.readEvidenceRegion(file, region, progress, abort.signal);
      else if (this.options.readEvidence) preview = await this.options.readEvidence(file, progress, abort.signal);
      else preview = adaptReceiptDraft(await this.options.ocr.recognize(file, progress, abort.signal));
      if (!this.current(token) || abort.signal.aborted || this.ocrAbort !== abort || !this.ready()) return;
      if (document && region) {
        document.status = document.resumeStatus ?? "ready";
        const bound = document.tableRegions?.[region.page];
        if (this.ui.activeDocumentId !== document.id || !bound || !sameReceiptRegion(bound, region)) {
          document.regionRead = "cancelled";
          return;
        }
        if (!preview.lines.length && !preview.sourceTables?.some(table => table.rows.some(row => row.cells.some(cell => cell.trim())))) {
          document.regionRead = "empty";
          document.message = "선택한 범위에서 글자를 찾지 못했습니다. 표 테두리를 조정하세요.";
          this.say(document.message, true);
          return;
        }
        document.regionResult = { preview, region };
        document.regionRead = "completed";
        this.say("영역 판독을 마쳤습니다. 품목을 대조한 뒤 초안에 반영하세요.");
      } else if (document) {
        preview = applyKnownReceiptLayout(preview, this.activeInventoryScope(), file.name);
        document.draft = this.draftFromPreview(preview, document.draft, file); document.status = "ready";
        delete document.gptApplied;
        document.firstRead = "completed";
        delete document.regionRead;
        document.ocrReview = preview.ocrReview;
        document.originalMetadata = { date: preview.date, vendor: preview.vendor };
        document.sourceGrid = this.sourceGrid(preview.sourceTables, document.draft.lines);
        delete document.cellMarks;
        delete document.pendingCells;
        delete document.tableRegions;
        delete document.tableAccepted;
        delete document.singleRead;
        const ledger = this.snapshot();
        const alreadyRecorded = ledger ? matchesRecordedIntake(preview, document.draft.lines, ledger.transactions) : undefined;
        const facts = document.resumeStatus === "attached" || document.draft.evidenceId ? undefined : singleReceiptFacts(file, preview, document.draft.lines);
        if (facts) {
          for (const line of document.draft.lines) {
            if (!line.spec) line.blankSpecSource = true;
            if (facts.noPrices) line.unpricedSource = true;
          }
        }
        document.baseline = JSON.stringify(document.draft);
        const potentialMatch = facts && ledger && new Set(ledger.operations.items.filter(row => row.data.active)
          .map(row => receiptSkuKey({ ...row.data, unit: "" })));
        if (facts && ledger && !alreadyRecorded && !needsHistoryReview(document.draft, ledger.transactions) &&
            !document.draft.lines.some(line => !line.itemId && potentialMatch?.has(receiptSkuKey({ ...line, unit: "" }))) &&
            this.ui.documents.length === 1 && !document.draft.lines.some(line => line.catalogAmbiguous) &&
            !this.suggestedReceiptOrderId && !document.draft.linkedOrder &&
            !inspectReceipt(document.draft.lines, [], preview.ocrReview).notices.length) {
          document.singleRead = { ...facts, baseline: document.baseline, project: ledger.projectId,
            actor: ledger.actorId, revision: ledger.revision, writable: this.canWrite(), archive: this.archivesReceiptOriginal() };
        }
        document.message = alreadyRecorded ? "같은 증빙번호 또는 품목·수량·단가로 등록된 입고 이력이 있습니다. 최근 입출고에서 거래와 취소 여부를 확인하세요." : !preview.lines.length
          ? "문서는 읽었지만 품목 후보가 없습니다. 주문 상세나 거래명세서를 확인하거나 원문 표에서 품목 행과 열을 지정하세요."
          : preview.ocrReview?.length
          ? "품목을 읽었지만 원본 대조가 필요합니다. 확인할 내용을 보거나 품목 영역을 선택해 다시 읽으세요."
          : "자동 분류 완료 · 필요한 값만 수정한 뒤 등록하세요.";
        if (this.ui.activeDocumentId === document.id) {
          this.ui.receive = document.draft;
          if (document.resumeStatus === "queued" && this.ui.intakeStage === "review" && !this.suggestedReceiptOrderId && !document.draft.linkedOrder &&
              canSimplifyIntakeReview({ fileName: file.name, fileType: file.type, documentCount: this.ui.documents.length,
                preview, alreadyRecorded, rows: document.draft.lines, issues: this.receiptIssues() })) {
            document.message = "원문과 물품 대장이 일치합니다. 물품명과 실수령 수량을 검수한 뒤 입고를 확정하세요.";
          }
          if (document.singleRead?.question) {
            document.message = "한 칸만 확인해 주세요. 나머지 물품은 준비됐습니다.";
          } else if (document.singleRead && !this.receiptIssues().length) {
            document.message = "판독 완료 · 실제로 받은 물품과 수량을 확인한 뒤 입고를 확정하세요.";
          }
          this.say(document.message);
        }
      } else this.applyPreview(preview);
    } catch (error) {
      if (this.current(token) && !abort.signal.aborted && this.ocrAbort === abort) {
        if (document) {
          document.status = region ? document.resumeStatus ?? "error" : "error";
          if (region) document.regionRead = "failed";
          else document.firstRead = "failed";
          document.message = (error as Error).message;
        }
        this.say((error as Error).message, true);
      }
    } finally {
      if (this.current(token) && this.ocrAbort === abort) { if (document) { delete document.resumeStatus; delete document.readingRegion; } this.ocrAbort = null; this.ui.readingDocumentId = null; this.ui.localBusy = false; this.ui.progress = ""; this.notify(); }
    }
  }
  private receiptPreview(d = this.ui.receive): InventoryReceiptPreview {
    return { date: d.date, vendor: d.vendor, reference: d.reference, rawText: d.rawText, warnings: d.warnings, evidence: d.evidence, lines: d.lines.map(line => ({ location: line.location, category: line.category, categorySource: "explicit", categoryReason: "", name: line.name, spec: line.spec, unit: line.unit, unitSuggested: line.unitSuggested, quantity: /^\d+$/u.test(line.quantity) ? Number(line.quantity) : null, unitPrice: line.unitPrice === "" ? null : Number(line.unitPrice), acquisitionDate: line.acquisitionDate || d.date, raw: line.raw, evidence: line.evidence })) };
  }
  linkReviewedOrder(target: InventoryOrderReceiptTarget): string {
    const d = this.ui.receive, snapshot = this.snapshot();
    if (!snapshot || this.locked() || !this.canReceiveWithWriteAccess() || this.activeDocumentSaved()) return "현재 검수표를 수정할 수 없습니다.";
    const item = snapshot.operations.items.find(row => row.id === target.itemId && row.data.active);
    if (!item) return "발주 물품의 사용 상태를 확인하세요.";
    const blank = !this.suggestedReceiptOrderId && !this.ui.file && d.lines.length === 1 && !d.lines[0].itemId && !d.lines[0].name &&
      !d.lines[0].quantity && !d.lines[0].unitPrice && !d.lines[0].spec && !d.lines[0].raw;
    const rows = blank ? [{ itemId: target.itemId, quantity: target.remaining }] :
      receiptPostingValues(d).lines.map(line => ({ itemId: line.itemId, quantity: Number(line.quantity) }));
    const problem = validateOrderReceipt(snapshot, target, rows);
    if (problem) return problem + " 검수표의 기존 물품 연결과 수량을 먼저 확인하세요.";
    if (blank) {
      this.selectReceiptItem(d.lines[0].key, item.id);
      d.lines[0].quantity = String(target.remaining);
    }
    if (!d.vendor) d.vendor = target.vendor;
    if (!d.date && !this.ui.file) d.date = seoulToday();
    d.linkedOrder = target;
    delete d.suggestedOrderId;
    d.confirmed = false;
    this.notify();
    return "";
  }
  async receiveOrder(target: InventoryOrderReceiptTarget, delivery: OrderDelivery) {
    const snapshot = this.snapshot();
    if (!snapshot || this.ui.receivingOrder !== target || this.locked() || !this.canReceiveWithWriteAccess()) return;
    const item = snapshot.operations.items.find(row => row.id === target.itemId);
    if (!item) return;
    const draft = newReceive();
    Object.assign(draft, { date: delivery.date, vendor: target.vendor, reference: delivery.reference, linkedOrder: target });
    Object.assign(draft.lines[0], { itemId: item.id, expectedRevision: item.revision, name: inventoryPackageName(item.data.name, item.data.spec),
      spec: item.data.spec, unit: item.data.unit, kind: item.data.kind, location: item.data.location, category: delivery.category,
      expiresOn: delivery.expiresOn || "", quantity: String(delivery.quantity), unitPrice: delivery.unitPrice === null ? "" : String(delivery.unitPrice) });
    try {
      const issues = validateInventoryReceiptPreview(this.receiptPreview(draft));
      if (issues.length) throw Error(issues[0].message);
      await this.postReviewedReceipt(draft, "orderReceive");
    } catch (error) { this.say((error as Error).message, true); }
  }
  async receive(printAfterSave = true, singleRead?: SingleRead) {
    if (this.locked() || !this.canReceive()) return;
    if (!this.canWrite() && this.ui.receive.linkedOrder) return;
    if (this.suggestedReceiptOrderId && this.suggestedReceiptOrderId !== this.ui.receive.linkedOrder?.orderId) {
      this.say("검수표에 발주를 연결하거나 일반 입고로 진행하도록 선택하세요.", true); return;
    }
    const document = this.ui.documents.find(row => row.id === this.ui.activeDocumentId);
    if (this.ui.receive.gptSummary && (!document?.gptApplied || document.draft !== this.ui.receive || document.file !== this.ui.file)) {
      this.say("GPT 검수표와 일치하는 원본을 먼저 연결하세요.", true); return;
    }
    if (document?.gptInput?.trim() || !document && this.ui.unboundGptInput?.trim() || document?.status === "attached") {
      this.say("GPT 결과를 검수표에 적용하거나 입력만 지운 뒤 진행하세요.", true); return;
    }
    if (document?.sourceGrid?.groups.some(group => group.pending)) {
      this.say("원문 표의 변경을 검수표에 적용하거나 현재 검수표 사용을 선택하세요.", true); return;
    }
    if (document?.pendingCells?.length) {
      this.say("영역 임시표의 판독값을 검수표에 반영하거나 제외한 뒤 입고하세요.", true); return;
    }
    if (document?.regionResult) {
      this.say("영역에서 읽은 품목을 반영하거나 결과를 닫은 뒤 등록하세요.", true); return;
    }
    if (this.activeDocumentSaved()) { this.say("이 문서는 이미 입고를 확인했습니다. 최근 입출고에서 기존 기록을 확인하세요.", true); return; }
    const d = this.ui.receive, token = this.generation;
    try {
      for (const line of d.lines) if (line.nameBeforeSpecEdit !== undefined) this.finishReceiptIdentity(line.key);
      // A click on the labelled, visible receipt is the explicit confirmation.
      // Never pre-check a form, persist consent or infer it from a file read.
      if (singleRead) {
        if (printAfterSave || !document || !this.canPrepareEvidence() || !this.singleReadCurrent(document, singleRead))
          throw new Error("확인한 증빙이나 원장이 바뀌었습니다. 현재 검수표를 다시 확인하세요.");
      } else if (!d.confirmed) throw new Error("실제로 받은 물품명과 수량을 확인한 뒤 검수 확인을 선택하세요.");
      const issues = this.receiptIssues();
      if (issues.length) throw new Error(issues.map(issue => (issue.row == null ? "" : String(issue.row + 1) + "행 · ") + issue.message).join(" / "));
      if (this.ui.file && !d.evidenceId && this.canWrite() && this.options.canUploadEvidence?.() !== false && this.options.uploadEvidence) {
        this.ui.localBusy = true; this.ui.progress = "원본을 보호 보관함에 연결합니다."; this.notify();
        const evidenceId = await this.options.uploadEvidence(this.ui.file, d.evidenceOperationId);
        if (!this.current(token)) return;
        if (singleRead && (!document || !this.singleReadCurrent(document, singleRead) || this.receiptIssues().length))
          throw new Error("원본 보관 중 확인한 내용이 바뀌었습니다. 입고하지 않았습니다. 검수표를 다시 확인하세요.");
        d.evidenceId = evidenceId;
        // Bind only the original we just archived. A retry must use the same evidence.
        if (singleRead && document) document.singleRead = { ...singleRead, baseline: JSON.stringify(d) };
      }
      this.ui.localBusy = false; this.ui.progress = "";
      await this.postReviewedReceipt(d, "receive", printAfterSave);
    } catch (error) { if (this.current(token)) this.say((error as Error).message, true); }
    finally { if (this.current(token)) { this.ui.localBusy = false; this.ui.progress = ""; this.notify(); } }
  }
  private async postReviewedReceipt(original: ReceiveDraft, kind: "receive" | "orderReceive", printAfterSave = true) {
    const d = kind === "receive" ? receiptPostingValues(original) : original;
    let snapshot = this.snapshot();
    if (!snapshot || this.locked() || !this.canReceive() || d.linkedOrder && !this.canWrite()) return;
    const target = d.linkedOrder;
    const notes = target ? composeOrderReceiptNote(target, d.notes) : d.notes;
    if (target) {
      const quantities = d.lines.map(line => ({ itemId: line.itemId, quantity: Number(line.quantity) }));
      const issue = validateOrderReceipt(snapshot, target, quantities);
      if (issue) throw Error(issue);
      const seal = lockOrderForReceipt(snapshot, target);
      if (seal) {
        const token = this.generation;
        if (!await this.saveCatalogChange(seal, snapshot)) return;
        if (!this.current(token) || this.locked() || !this.canReceiveWithWriteAccess()) return;
        if (kind === "orderReceive" ? this.ui.receivingOrder !== target : this.ui.receive !== original || !original.confirmed || original.linkedOrder !== target) return;
        snapshot = this.snapshot();
        if (!snapshot) return;
        const latestIssue = validateOrderReceipt(snapshot, target, quantities);
        if (latestIssue) throw Error(latestIssue);
      }
    }
    const command: Extract<InventoryCommand, { type: "receive" }> = {
      type: "receive", id: target?.purchaseId ?? d.id, date: d.date, vendor: d.vendor,
      documentType: d.documentType, evidenceId: d.evidenceId, reference: d.reference, notes,
      lines: d.lines.map(line => ({
        itemId: line.itemId || line.newId, expectedItemRevision: line.expectedRevision,
        item: line.itemId ? null : { name: line.name, spec: line.spec, unit: line.unit, kind: line.kind,
          location: line.location, minimumQuantity: 0, active: true, notes: "" },
        category: line.category, quantity: whole(line.quantity), unitPrice: line.unitPrice === "" ? null : Number(line.unitPrice),
        ...(line.expiresOn ? { expiresOn: line.expiresOn } : {}),
      })),
    };
    const projectId = snapshot.projectId;
    const labels = this.canWrite() ? d.lines.map(line => ({
      projectId, itemId: line.itemId || line.newId, category: line.category, name: line.name, spec: line.spec,
      quantity: whole(line.quantity), unit: line.unit, acquiredOn: d.date, location: line.location,
      label: { kind: "qr" as const, value: encodeInventoryItemQR(projectId, line.itemId || line.newId) },
    })) : [];
    const choices = d.lines.flatMap(line =>
      line.vendorSource && line.itemId && line.rememberLink?.itemId === line.itemId && line.rememberLink.vendor === d.vendor
        ? [{ source: line.vendorSource, itemId: line.itemId }] : []);
    const vendorLinks = choices.length ? { vendor: d.vendor, codes: d.lines.map(line => line.evidence?.productCode), choices } : undefined;
    await this.perform(command, { kind, labels, vendorLinks, printAfterSave: this.canWrite() && printAfterSave });
  }
  private stockSourceCurrent(source: InventorySnapshot, revision = source.revision, tab: "stock" | "quarterly" = "stock") {
    const snapshot = this.snapshot();
    return this.ui.tab === tab && !!this.activeInventoryScope() && !this.locked() && this.canWrite() &&
      snapshot?.actorId === source.actorId && snapshot.projectId === source.projectId && snapshot.revision === revision;
  }
  saveStockPrice: SaveStockPrice = async (command, source) => {
    if (!source.lineCorrections || !this.stockSourceCurrent(source)) return false;
    const tx = source.transactions.find(entry => entry.entity === "purchase" && entry.record.id === command.id);
    if (!tx || tx.entity !== "purchase" || tx.voided || tx.record.revision !== command.expectedRevision) return false;
    const line = tx.record.data.lines[command.lineIndex];
    if (!line || line.itemId !== command.itemId || line.quantity !== command.quantity) return false;
    return this.perform(command, { kind: "correction" });
  };
  async saveStockItem({ itemId, item, purposeId, newPurposeName }: StockItemChange, source: InventorySnapshot, tab: "stock" | "quarterly" = "stock") {
    if (!this.stockSourceCurrent(source, source.revision, tab)) return false;
    const current = source.operations.items.find(record => record.id === itemId);
    if (!current?.data.active || item && item.data.active !== current.data.active) return false;
    if (newPurposeName !== undefined && (purposeId !== undefined || !source.purposeGroups || !source.itemPurposes ||
      !newPurposeName || newPurposeName !== newPurposeName.trim() || newPurposeName.length > 80 || /\p{Cc}/u.test(newPurposeName) ||
      newPurposeName.replaceAll(" ", "") === "기타(용도지정없음)" || source.purposeGroups.some(group => group.name === newPurposeName))) return false;
    if (purposeId !== undefined && (!source.itemPurposes || !source.purposeGroups ||
        purposeId !== null && !source.purposeGroups.some(group => group.id === purposeId))) return false;

    // The ledger stores item fields and purpose assignments in separate, versioned operations.
    const token = this.generation;
    if (item && !await this.perform({
      type: "saveItem", id: itemId, expectedRevision: current.revision, data: item.data, category: item.category,
    }, { kind: "catalog" })) return false;
    if (purposeId === undefined && !newPurposeName) return !!item;
    if (!this.current(token)) return false;
    // One save can bump the ledger more than once. Bind the next write to the
    // refreshed record and reject an intervening purpose change.
    const latest = this.snapshot(), receipt = this.viewState().lastReceipt;
    const beforePurpose = source.itemPurposes?.find(row => row.itemId === itemId)?.purposeId ?? null;
    const itemConfirmed = !item || latest && latest.revision > source.revision && receipt?.entity === "item" &&
      receipt.id === itemId && latest.operations.items.find(row => row.id === itemId)?.revision === receipt.revision;
    const purposeUnchanged = latest?.itemPurposes &&
      (latest.itemPurposes.find(row => row.itemId === itemId)?.purposeId ?? null) === beforePurpose;
    if (!latest || !itemConfirmed || !purposeUnchanged || !this.stockSourceCurrent(source, latest.revision, tab) || !latest.purposeGroups) {
      if (item && this.current(token)) this.say("물품 정보는 저장했습니다. 용도분류는 최신 내용을 확인하세요.", true);
      return false;
    }
    let revision = latest.revision;
    if (newPurposeName) {
      const id = crypto.randomUUID();
      const created = await this.perform({
        type: "createPurposeGroup", id, name: newPurposeName, expectedInventoryRevision: revision,
      }, { kind: "catalog" });
      if (!this.current(token)) return false;
      // Only chain the assignment when the new group is the sole change to this ledger.
      if (!created || !this.stockSourceCurrent(source, revision + 1, tab) ||
          !this.snapshot()?.purposeGroups?.some(group => group.id === id && group.name === newPurposeName)) {
        if (item || created) this.say((item ? "물품 정보는 저장했습니다. " : "") + "새 용도분류와 물품 연결 상태를 확인하세요.", true);
        return false;
      }
      revision++; purposeId = id;
    } else if (purposeId !== null && !latest.purposeGroups.some(group => group.id === purposeId)) return false;
    if (purposeId === undefined) return false;
    const saved = await this.perform({
      type: "assignItemPurpose", id: crypto.randomUUID(), itemIds: [itemId], purposeId, expectedInventoryRevision: revision,
    }, { kind: "catalog" });
    if (!saved && this.current(token) && (item || newPurposeName)) {
      this.say((item ? "물품 정보는 저장했습니다. " : "") + (newPurposeName ? "새 용도를 추가했습니다. " : "") + "물품의 용도 지정 결과를 확인하세요.", true);
    }
    return saved;
  }
  async saveCatalogChange(command: InventoryCatalogCommand | Extract<InventoryCommand, { type: "saveReorderIntent" | "saveStockExpiry" | "setShortageAlert" }>, source: InventorySnapshot) {
    const editingStock = this.ui.tab === "stock" && this.ui.stockEditing;
    if (command.type === "restoreItems" && !editingStock && this.ui.tab !== "home") return false;
    if (["trashItems", "createGroup", "moveItems", "renameGroup", "moveCategoryGroup", "saveStockExpiry", "createPurposeGroup", "assignItemPurpose", "formalizeQuickItem"].includes(command.type) && !editingStock) return false;
    const scope = this.options.scope(), snapshot = this.snapshot();
    if (scope?.userId !== source.actorId || scope.projectId !== source.projectId ||
        snapshot?.actorId !== source.actorId || snapshot.projectId !== source.projectId) return false;
    if (command.type === "createPurposeGroup" || command.type === "assignItemPurpose" || command.type === "formalizeQuickItem") {
      if (!snapshot.purposeGroups || !snapshot.itemPurposes || command.expectedInventoryRevision !== snapshot.revision) return false;
    } else if (command.type === "trashItems" || command.type === "restoreItems") {
      if (!snapshot.canTrashItems || !snapshot.itemTrash || command.expectedInventoryRevision !== snapshot.revision) {
        this.say("삭제 권한과 물품 상태를 다시 확인하세요.", true);
        return false;
      }
    } else if (command.type === "setShortageAlert") {
      const canManageAlert = this.ui.tab === "home" || (editingStock && !command.excluded);
      if (!canManageAlert || !snapshot.shortageAlertExclusions || command.expectedInventoryRevision !== snapshot.revision) {
        this.say("공동 원장을 새로고침한 뒤 부족 알림 설정을 확인하세요.");
        return false;
      }
    } else if (command.type === "saveStockExpiry") {
      if (!snapshot.stockExpiries) return false;
    } else if (command.type === "saveReorderIntent") {
      if (!snapshot.reorderIntents) return false;
    } else if (!snapshot.groups || !snapshot.quarterlyAudits) return false;
    return this.perform(command, { kind: "catalog" });
  }
  async perform(command: InventoryCommand, context: ActionContext): Promise<boolean> {
    const service = this.options.smart;
    const allowed = command.type === "receive" ? this.canReceive() : command.type === "quickReceive" ? this.canReceiveWithWriteAccess() :
      command.type === "saveItem" ? this.canRegisterItem(command.expectedRevision) : this.canWrite();
    if (!service || this.locked() || !allowed) return false;
    const token = this.generation;
    this.pendingAction = { command: structuredClone(command), context: structuredClone(context) };
    this.ui.message = ""; this.ui.error = false;
    try {
      const success = await service.command(command);
      if (!this.current(token)) return false;
      if (success) await this.confirmed(token);
      else if (!this.viewState().pendingRequestId) this.pendingAction = null;
      return success;
    } catch (error) {
      if (this.current(token)) {
        if (!this.viewState().pendingRequestId) this.pendingAction = null;
        this.say((error as Error).message, true);
      }
      return false;
    } finally { if (this.current(token)) this.notify(); }
  }
  async retry() {
    const service = this.options.smart;
    if (!service || this.ui.localBusy) return;
    const token = this.generation, pending = this.pendingAction;
    const success = await service.retry();
    if (!this.current(token)) return;
    if (success) await this.confirmed(token);
    else if (pending && this.pendingAction === pending) {
      const state = this.viewState();
      if (!state.pendingRequestId && (state.mutationOutcome === "invalid" || state.mutationOutcome === "conflict")) {
        if (pending.command.type === "dispatch" && this.ui.scan.stage === "posting") {
          this.ui.scan.stage = pending.command.recipientId ? "review" : "recipient";
          this.pendingAction = null;
        } else if (pending.context.kind === "ledgerDispatch" && this.ui.ledgerDispatch?.step === "posting") {
          this.ui.ledgerDispatch.step = "review";
          this.pendingAction = null;
        }
      }
    }
    this.notify();
  }
  private async confirmed(token: number) {
    const receipt = this.viewState().lastReceipt, pending = this.pendingAction;
    if (!receipt || !pending || this.completed.has(receipt.requestId) || !this.current(token)) return;
    this.completed.add(receipt.requestId); this.pendingAction = null;
    const context = pending.context;
    this.noticeStartedAt = Date.now();
    this.ui.error = false; this.ui.message = "서버에서 저장을 확인했습니다.";
    if (context.kind === "receive" || context.kind === "quickReceive" || context.kind === "orderReceive") {
      const learned = context.vendorLinks;
      if (learned) {
        const scope = this.activeInventoryScope(), items = this.snapshot()?.operations.items ?? [];
        for (const { source, itemId } of learned.choices) {
          const item = items.find(row => row.id === itemId);
          if (item) rememberReceiptVendorItem(scope, learned.vendor, source, learned.codes, item);
        }
      }
      if (context.kind === "orderReceive") delete this.ui.receivingOrder;
      else if (context.kind === "quickReceive") { this.nameDictation.dispose(); this.ui.field.quick = initialInventoryFieldUI().quick; }
      else {
        const document = this.ui.documents.find(row => row.id === this.ui.activeDocumentId);
        if (document) { document.draft = receiptPostingValues(this.ui.receive); document.status = "saved"; delete document.reviewCopy; delete document.gptApplied; delete document.gptInput; delete document.draft.gptReview; document.savedLabels = context.labels; document.message = "서버에서 입고 저장을 확인했습니다."; document.baseline = JSON.stringify(document.draft); }
        else { this.ui.manualReceive = null; this.ui.manualSheet = ""; }
        this.ui.activeDocumentId = null; this.ui.receive = this.ui.manualReceive ?? newReceive(); this.ui.file = null; this.ui.sheet = this.ui.manualSheet;
        this.ui.intakeStage = receiveHasInput(this.ui.receive) ? "review" : "upload";
        const next = this.ui.documents.find(row => row.status !== "saved");
        if (next && this.ui.intakeStage === "upload") this.setActiveDocument(next.id);
      }
      this.ui.labels = new Set(context.labels.map(label => label.itemId));
      this.ui.savedLabels = context.labels;
      if (context.printAfterSave === false) {
        this.ui.tab = "receive";
        this.ui.message = this.canWrite() ? savedWithoutPrinting : receiptSaved;
      } else {
        this.ui.tab = context.kind === "orderReceive" ? "orders" : "items";
        this.notify();
        await this.printLabels(context.labels, {
          afterReceive: true,
          ...(context.kind === "quickReceive" ? { layout: context.printProducts ? "rack-product" : "rack", openPrintDialog: context.printProducts } : {}),
        });
      }
    } else if (context.kind === "inspection") {
      const checkedAt = this.snapshot()?.inspections?.find(row => row.itemId === context.itemId)?.lastCheckedAt;
      this.ui.field.seenCodes.add(context.code);
      if (checkedAt && !this.ui.field.checked.some(row => row.itemId === context.itemId)) this.ui.field.checked.push({ itemId: context.itemId, name: context.name, checkedAt });
      this.ui.message = checkedAt ? context.name + " · 검수일 " + inspectionDate(checkedAt) + " 확인" : "실물 검수를 저장했습니다. 최신 원장을 다시 확인하면 검수일이 표시됩니다.";
      this.restartInspectionCamera();
    } else if (context.kind === "label") {
      const label = this.snapshot()?.labels?.find(row => row.id === context.labelId && row.active);
      if (label) { this.selectSavedLabel(label.id); await this.printFieldLabel(label.id); }
      else this.say("라벨을 저장했습니다. 최신 원장 확인 후 라벨을 다시 내려받으세요.");
    } else if (context.kind === "revokeLabel") {
      this.ui.field.label = emptyInventoryLabel(context.itemId); this.ui.message = "라벨을 사용 중지했습니다. 이전 코드와 변경 이력은 보존됩니다.";
    } else if (context.kind === "catalog") {
      const command = pending.command;
      if (command.type === "saveReorderIntent") {
        if (this.ui.receivingOrder || this.ui.tab === "receive" && this.ui.receive.linkedOrder) {
          this.ui.message = "발주 수량을 확인했습니다. 실수령 수량을 확인하고 입고를 마치세요.";
        } else this.ui.message = this.ui.tab === "orders" ? "공동 원장에 발주를 저장했습니다." : "추가 주문 의견을 저장했습니다.";
      }
      if (command.type === "saveItem") this.ui.message = "물품 정보를 저장했습니다.";
      if (command.type === "setShortageAlert") this.ui.message = command.excluded
        ? "휴지통으로 옮겼습니다."
        : "교육원 공통 수량 부족 알림을 복원했습니다.";
      if (command.type === "trashItems") {
        for (const id of command.itemIds) {
          this.ui.labels.delete(id);
          this.ui.productLabelCopies.delete(id);
        }
        this.ui.message = "물품 " + command.itemIds.length + "종을 휴지통으로 옮겼습니다. 3일 동안 복원할 수 있습니다.";
      }
      if (command.type === "restoreItems") this.ui.message = "물품 " + command.itemIds.length + "종을 복원했습니다.";
      if (command.type === "saveStockExpiry") this.ui.message = command.expiresOn ? "소비기한을 저장했습니다." : "소비기한을 해제했습니다.";
      if (command.type === "quarterAudit") this.ui.message = "물품 검수 결과를 저장했습니다.";
      if (command.type === "moveItems") this.ui.message = command.items.length + "종의 물품을 이동했습니다.";
      if (command.type === "createPurposeGroup") this.ui.message = "용도분류를 추가했습니다.";
      if (command.type === "assignItemPurpose") this.ui.message = command.itemIds.length + "종의 용도분류를 저장했습니다.";
      if (command.type === "formalizeQuickItem") this.ui.message = "물품을 정식 등록했습니다.";
      if (command.type === "moveCategoryGroup") this.ui.message = "상위 분류 변경을 저장했습니다.";
      if (command.type === "createGroup") this.ui.message = command.kind === "location" ? "보관 위치를 추가했습니다." : "분류를 추가했습니다.";
      if (command.type === "renameGroup") this.ui.message = command.kind === "location" ? "보관 위치 이름을 변경했습니다." : "분류 이름을 변경했습니다.";
    } else if (context.kind === "item") this.ui.item = null;
    else if (context.kind === "movement") this.ui.movement = null;
    else if (context.kind === "correction") this.ui.correction = null;
    else if (context.kind === "cancel") { this.ui.correction = null; if (context.scan) this.ui.scan.doneCanceled = true; this.ui.message = "취소와 수량 복원을 확인했습니다. 원래 기록과 처리 이력은 보존됩니다."; }
    else if (context.kind === "dispatch") { this.ui.scan.stage = "done"; this.ui.scan.done = receipt; this.ui.message = "배부와 수량 차감을 확인했습니다."; }
    else if (context.kind === "ledgerDispatch" && this.ui.ledgerDispatch) {
      this.ui.ledgerDispatch.step = "done";
      delete this.ui.dispatchSource;
      this.ui.ledgerDispatch.confirmedMovementIds = receipt.movementIds ?? [receipt.id];
      this.ui.message = "선택한 배부 전표와 수량 차감을 확인했습니다.";
    }
    else if (context.kind === "recipient" && context.print && receipt.qrToken) {
      const recipient = this.snapshot()?.recipients.find(row => row.id === context.learnerId);
      if (recipient) await this.printRecipient({ ...recipient, qrToken: receipt.qrToken });
    }
    this.notify();
  }
  async printLabels(labels: InventoryLabelInput[], {
    layout = this.ui.includeProductLabels ? "rack-product" : "rack", afterReceive = false, blankTemplate = false, productCopies, openPrintDialog = false,
  }: { layout?: InventoryLabelLayout; afterReceive?: boolean; openPrintDialog?: boolean; blankTemplate?: boolean; productCopies?: ReadonlyMap<string, number> } = {}) {
    if ((!labels.length && !blankTemplate) || !this.ready() || !this.canReadInventory() || this.ui.localBusy) {
      if (afterReceive) this.say("입고는 저장됐습니다. 보유 수량을 확인한 후 물품요약표 PDF 받기를 선택하세요.");
      return;
    }
    const token = this.generation, abort = this.pdfAbort = new AbortController();
    this.ui.localBusy = true; this.ui.progress = "A4 라벨 PDF를 만듭니다."; this.notify();
    try {
      const snapshot = this.snapshot(), scope = this.options.scope();
      if (!snapshot || !scope || scope.userId !== snapshot.actorId || scope.projectId !== snapshot.projectId ||
        labels.some(label => label.projectId !== snapshot.projectId)) throw new Error("현재 계정과 기관의 물품을 다시 확인하세요.");
      const numbers = new Map(snapshot.itemNumbers?.map(entry => [entry.itemId, entry]));
      const codes = inventoryPrintCodes(snapshot.labels);
      const printRows = labels.map(label => {
        // Look up newly allocated numbers after the receipt commits, including quick receipt and retries.
        const number = numbers.get(label.itemId);
        const qrCode = codes.forPrint(label.itemId, label.label, layout);
        const binding = qrCode ? { kind: "qr" as const, value: qrCode } : label.label;
        return { ...label, label: binding, qrCode, name: inventoryPackageName(label.name, label.spec), serial: number?.serial, productCode: number?.productCode };
      });
      await (this.options.downloadLabels ?? downloadInventoryLabelsPDF)(printRows, { layout, blankTemplate, productCopies, openPrintDialog, signal: abort.signal });
      if (this.current(token) && !abort.signal.aborted) this.say(afterReceive ? "입고 저장과 A4 라벨 PDF 생성을 확인했습니다." : "A4 라벨 PDF를 내려받았습니다.");
    } catch (error) { if (this.current(token) && !abort.signal.aborted) this.say((afterReceive ? "입고는 저장됐지만 PDF를 받지 못했습니다. 물품요약표 PDF 받기를 선택하세요. " : "") + (error as Error).message, true); }
    finally { if (this.current(token)) { this.ui.localBusy = false; this.ui.progress = ""; this.notify(); } }
  }
  manualLabels(layout: InventoryLabelLayout | undefined, productCopies: ReadonlyMap<string, number>, singleId?: string) {
    const s = this.snapshot(); if (!s || this.locked() || !this.canReadInventory()) return;
    const deleted = new Set(s.itemTrash?.map(entry => entry.itemId));
    const rows = s.operations.items.filter(item => !deleted.has(item.id) && (singleId ? item.id === singleId : this.ui.labels.has(item.id)));
    if (!rows.length || rows.length !== productCopies.size || rows.some(row => !productCopies.has(row.id))) {
      this.say("출력 목록이 바뀌었습니다. 물품과 매수를 다시 확인하세요.", true);
      return;
    }
    const labels: InventoryLabelInput[] = rows.map(item => ({ projectId: s.projectId, itemId: item.id, category: this.categoryOf(item.id) || "미분류", name: item.data.name, spec: item.data.spec, quantity: stockQuantity(s.operations, item.id), unit: item.data.unit, acquiredOn: s.operations.purchases.filter(p => p.data.lines.some(line => line.itemId === item.id)).map(p => p.data.date).sort().at(-1) ?? null, location: item.data.location, quantityType: "stock" }));
    void this.printLabels(labels, { layout, productCopies });
  }
  recipientPrintPending() { return !!this.recipientPdfAbort; }
  cancelRecipientPrint() {
    if (!this.recipientPdfAbort) return;
    this.recipientPdfAbort.abort(); this.recipientPdfAbort = null;
    this.ui.localBusy = false; this.notify();
  }
  async printRecipient(recipient: InventoryRecipient) {
    if (!this.ready() || this.ui.localBusy || !recipient.qrToken || !this.canDispatch()) return;
    const token = this.generation, abort = this.recipientPdfAbort = new AbortController(); this.ui.localBusy = true; this.notify();
    try { await (this.options.downloadRecipient ?? downloadRecipientQrPDF)({ projectId: this.snapshot()!.projectId, token: recipient.qrToken, name: recipient.name, institutionNumber: recipient.institutionNumber }, { signal: abort.signal }); }
    catch (error) { if (this.current(token) && !abort.signal.aborted) this.say((error as Error).message, true); }
    finally {
      if (this.recipientPdfAbort === abort) {
        this.recipientPdfAbort = null;
        if (this.current(token)) { this.ui.localBusy = false; this.notify(); }
      }
    }
  }
  issueRecipient(recipient: InventoryRecipient, revoke = false) {
    if (!this.canDispatch() || this.locked()) return;
    if (recipient.qrToken && !window.confirm(revoke ? "이 수령인의 기존 QR을 사용할 수 없게 할까요?" : "기존 QR을 무효화하고 새 QR을 발급할까요?")) return;
    void this.perform({ type: revoke ? "revokeRecipientQr" : "issueRecipientQr", learnerId: recipient.id, expectedRevision: recipient.qrRevision }, { kind: "recipient", learnerId: recipient.id, print: !revoke });
  }
  stopCamera(notify = true) {
    this.fieldCameraGeneration++;
    this.cancelQuickVoiceForRow(this.ui.field.quick.voiceRow);
    this.ui.field.quick.pendingCode = "";
    this.ui.field.quick.cameraFlow = false;
    if (this.fieldRestartTimer !== null) clearTimeout(this.fieldRestartTimer);
    this.fieldRestartTimer = null;
    this.camera.stop();
    if (this.ui.scan.cameraActive) this.ui.scan.camera = "";
    this.ui.scan.cameraActive = false;
    this.ui.field.camera = ""; this.ui.field.cameraActive = false; this.ui.field.continuous = false; this.ui.field.capture = null;
    if (notify) this.notify();
  }
  async startCamera() {
    if (this.ui.tab !== "scan" || this.ui.scan.cameraActive || this.locked() || this.recoveringDispatch() || !this.canDispatch() || !["item", "recipient"].includes(this.ui.scan.stage) || (this.ui.ledgerDispatch && !this.ui.ledgerDispatch.scanTarget)) return;
    const video = this.host?.querySelector<HTMLVideoElement>("#smart-inventory-camera");
    if (!video?.isConnected || document.visibilityState === "hidden") return;
    const token = this.generation, cameraToken = this.fieldCameraGeneration, stage = this.ui.scan.stage;
    const active = () => this.current(token) && cameraToken === this.fieldCameraGeneration && this.ui.tab === "scan" &&
      this.ui.scan.stage === stage && this.canDispatch() && video.isConnected;
    this.ui.scan.cameraActive = true; this.ui.scan.cameraFailed = false; this.ui.scan.camera = ""; this.notify();
    try {
      await this.camera.start(video, value => {
        if (active()) void this.acceptScan(value);
      }, status => {
        if (!active()) return;
        this.ui.scan.camera = status.message;
        this.ui.scan.cameraFailed = status.phase === "error";
        this.ui.scan.cameraActive = status.phase === "scanning" || status.phase === "starting";
        this.notify();
      });
    } catch (error) {
      if (active()) { this.ui.scan.cameraActive = false; this.ui.scan.cameraFailed = true; this.ui.scan.camera = (error as Error).message; this.notify(); }
    }
  }
  resetScan(requestCamera = false) {
    if (this.locked()) return;
    this.stopCamera(false); this.ui.scan = { ...newScan(), requestCamera }; this.ui.message = ""; this.notify();
  }
  chooseLedgerItems() {
    if (this.ui.tab !== "scan" || this.locked() || this.recoveringDispatch() || !this.canLedgerDispatch()) return;
    this.ui.stockDispatchRequested = true;
    if (this.ui.dispatchSource) this.tab("stock");
    else this.openWorkspaceTab("stock");
  }
  beginRecipientDispatch() {
    if (this.ui.tab !== "scan" || this.ui.scan.stage !== "item" || this.ui.ledgerDispatch ||
        !this.snapshot()?.dispatchBatch || this.locked() || this.recoveringDispatch() ||
        !this.activeInventoryScope() || !this.canLedgerDispatch()) return;
    this.stopCamera(false);
    this.ui.scan = newScan();
    this.ui.ledgerDispatch = { step: "entry", assignment: "recipients", recipientIds: [], lines: [] };
    this.notify();
  }
  beginLedgerDispatch(itemIds: string[], source: DispatchSourceView) {
    const snapshot = this.snapshot();
    if (!snapshot || this.ui.tab !== "stock" || this.locked() || this.recoveringDispatch() ||
        !this.activeInventoryScope() || !this.canLedgerDispatch()) return;
    if (this.ui.scan.item && this.ui.scan.stage !== "done") {
      this.say("물품 배부 탭에서 진행 중인 물품을 먼저 확인하세요.", true); return;
    }
    const draft: LedgerDispatchDraft = this.ui.ledgerDispatch && this.ui.ledgerDispatch.step !== "done" ? this.ui.ledgerDispatch
      : { step: "entry", assignment: "recipients", recipientIds: [], lines: [] };
    const items = new Map(snapshot.operations.items.map(item => [item.id, item]));
    const available = [...new Set(itemIds)].filter(id => items.get(id)?.data.active && stockQuantity(snapshot.operations, id) > 0);
    if (!available.length || available.length !== itemIds.length) { this.say("선택한 물품의 보유 수량을 다시 확인하세요.", true); return; }
    const lines = addLedgerItems(draft, available);
    if (!snapshot.dispatchBatch && lines.length > 1) {
      this.say("현재 한 번에 한 품목씩 배부할 수 있습니다. 물품 배부 탭에서 먼저 선택한 물품을 확인하세요.", true); return;
    }
    if (lines.length > maxLedgerDispatchLines) {
      this.say("한 번에 배부할 수 있는 항목은 최대 " + maxLedgerDispatchLines + "건입니다.", true); return;
    }
    this.stopCamera(false);
    this.ui.scan = newScan();
    delete draft.scanTarget;
    draft.step = "entry";
    draft.lines = lines;
    this.ui.ledgerDispatch = draft;
    this.ui.dispatchSource = source;
    this.openWorkspaceTab("scan");
  }
  addLedgerDispatchLine(itemId: string) {
    const draft = this.ui.ledgerDispatch, snapshot = this.snapshot();
    if (!draft || !snapshot?.dispatchBatch || this.ui.tab !== "scan" || draft.step !== "entry" ||
        draft.assignment !== "separate" || this.locked() || this.recoveringDispatch() || !this.canLedgerDispatch() ||
        draft.lines.length >= maxLedgerDispatchLines || !draft.lines.some(line => line.itemId === itemId) ||
        !snapshot.operations.items.some(item => item.id === itemId && item.data.active)) return;
    const after = draft.lines.map(line => line.itemId).lastIndexOf(itemId);
    draft.lines.splice(after + 1, 0, ledgerDispatchLine(itemId));
    this.notify();
  }
  startLedgerRecipientScan(target: string) {
    const draft = this.ui.ledgerDispatch;
    if (!draft || this.ui.tab !== "scan" || draft.step !== "entry" || this.locked() || this.recoveringDispatch() ||
        !this.canLedgerDispatch() || !(draft.assignment === "recipients" ? target === "person" : draft.lines.some(line => line.id === target))) return false;
    this.stopCamera(false);
    draft.scanTarget = target;
    this.ui.scan = { ...newScan(), stage: "recipient", requestCamera: true };
    this.ui.message = ""; this.ui.error = false;
    this.notify();
    return true;
  }
  cancelLedgerRecipientScan() {
    const draft = this.ui.ledgerDispatch;
    if (!draft?.scanTarget || this.locked()) return;
    this.stopCamera(false);
    delete draft.scanTarget;
    this.ui.scan = newScan();
    this.notify();
  }
  setLedgerRecipient(target: string, recipientId: string) {
    const draft = this.ui.ledgerDispatch, recipient = this.snapshot()?.recipients.find(row => row.id === recipientId);
    if (!draft || !recipient || this.ui.tab !== "scan" || draft.step !== "entry" ||
        this.locked() || this.recoveringDispatch() || !this.canLedgerDispatch()) return false;
    if (draft.assignment === "recipients" && target === "person") selectLedgerRecipient(draft, recipient.id);
    else if (draft.assignment === "separate") {
      const line = draft.lines.find(row => row.id === target);
      if (!line) return false;
      line.recipientId = recipient.id;
    } else return false;
    this.cancelLedgerRecipientScan();
    this.ui.message = ""; this.ui.error = false;
    this.notify();
    return true;
  }
  async confirmLedgerDispatch() {
    const draft = this.ui.ledgerDispatch, snapshot = this.snapshot();
    if (!draft || !snapshot || this.ui.tab !== "scan" || draft.step !== "review" || this.locked() ||
        this.recoveringDispatch() || !this.activeInventoryScope() || !this.canLedgerDispatch()) return;
    const { movements: rows, ready, reviewKey } = inspectLedgerDispatch(snapshot, draft);
    if (draft.reviewKey !== reviewKey) {
      draft.step = "entry";
      this.say("물품이나 수령인 정보가 변경됐습니다. 배부 내용을 다시 확인하세요.", true); return;
    }
    if (!ready) { this.say("보유 수량·수령인과 맞지 않는 배부 행을 수정하세요.", true); return; }
    const lines = rows.flatMap(row => row.item && row.recipient ? [{
      id: row.id, itemId: row.item.id, expectedItemRevision: row.item.revision, recipientId: row.recipient.id, quantity: row.quantity,
    }] : []);
    if (lines.length !== rows.length || !lines.length) return;
    if (!snapshot.dispatchBatch && lines.length !== 1) {
      this.say("현재 한 번에 한 품목씩 배부할 수 있습니다. 배부 내용을 수정하세요.", true); return;
    }
    draft.step = "posting";
    this.notify();
    try {
      const date = seoulToday(), reason = "물품 대장 선택 배부";
      // Older servers already support a single roster recipient. Never split a batch across requests.
      await this.perform(snapshot.dispatchBatch
        ? { type: "dispatchBatch", id: crypto.randomUUID(), date, reason, lines }
        : { type: "dispatch", ...lines[0], date, reason }, { kind: "ledgerDispatch" });
    } finally {
      if (this.ui.ledgerDispatch === draft && draft.step === "posting" && !this.viewState().pendingRequestId) {
        draft.step = "review";
        this.notify();
      }
    }
  }
  finishLedgerDispatch(tab: "scan" | "stock" | "history") {
    if (!this.ui.ledgerDispatch || this.locked() || this.recoveringDispatch()) return;
    delete this.ui.ledgerDispatch;
    delete this.ui.dispatchSource;
    this.resetScan();
    if (tab !== "scan") this.openWorkspaceTab(tab);
  }
  nextRecipient(stage: "recipient" | "roster" = "recipient") {
    const d = this.ui.scan;
    if (this.ui.tab !== "scan" || !["quantity", "recipient", "roster", "review"].includes(d.stage) || this.locked() || this.recoveringDispatch() || !this.canDispatch()) return;
    try {
      if (!d.item || whole(d.quantity) > d.item.stock) throw new Error("보유 수량 이내로 배부 수량을 입력하세요.");
      this.stopCamera(false);
      if (d.stage !== "review" || stage !== "roster") {
        d.recipient = null;
        d.rosterSearch = "";
      }
      d.stage = stage;
      d.requestCamera = stage === "recipient";
      d.raw = ""; d.camera = ""; d.cameraFailed = false; this.ui.message = ""; this.notify();
    } catch (error) { this.say((error as Error).message, true); }
  }
  reviewRosterRecipient() {
    const d = this.ui.scan;
    if (this.ui.tab !== "scan" || d.stage !== "roster" || this.locked() || this.recoveringDispatch() || !this.canDispatch()) return;
    const recipient = this.snapshot()?.recipients.find(row => row.id === d.recipient?.id);
    if (!recipient) { this.say("현재 명부에서 수령인을 다시 선택하세요.", true); return; }
    d.recipient = recipient; d.stage = "review"; this.ui.message = ""; this.notify();
  }
  async confirmRosterDispatch() {
    const d = this.ui.scan;
    if (this.ui.tab !== "scan" || d.stage !== "review" || this.locked() || this.recoveringDispatch() || !this.canDispatch()) return;
    const recipient = this.snapshot()?.recipients.find(row => row.id === d.recipient?.id);
    if (!recipient || recipient.name !== d.recipient?.name || recipient.institutionNumber !== d.recipient.institutionNumber) {
      this.nextRecipient("roster"); d.recipient = null;
      this.say("수령인 명부가 변경되었습니다. 받을 사람을 다시 확인하세요.", true); return;
    }
    await this.postDispatch(recipient, "roster");
  }
  private async postDispatch(recipient: InventoryRecipient, method: "qr" | "roster") {
    const d = this.ui.scan, token = this.generation;
    if (!d.item || this.locked() || this.recoveringDispatch() || !this.canDispatch()) return;
    try {
      const quantity = whole(d.quantity);
      if (quantity > d.item.stock) throw new Error("보유 수량 이내로 배부 수량을 입력하세요.");
      if (method === "qr" && !recipient.qrToken) throw new Error("현재 사용할 수 있는 수령인 QR을 확인하세요.");
      d.recipient = recipient; d.stage = "posting"; d.raw = ""; this.notify();
      await this.perform({
        type: "dispatch", id: crypto.randomUUID(), date: seoulToday(), itemId: d.item.item.id,
        expectedItemRevision: d.item.item.revision, quantity,
        ...(method === "roster"
          ? { recipientId: recipient.id, reason: "물품 코드·수령인 명부 확인 배부" }
          : { recipientToken: recipient.qrToken!, reason: "물품 QR·수령인 QR 확인 배부" }),
      }, { kind: "dispatch" });
    } catch (error) { if (this.current(token)) this.say((error as Error).message, true); }
    finally {
      if (this.current(token) && this.ui.scan === d && d.stage === "posting" && !this.viewState().pendingRequestId) {
        d.stage = method === "roster" ? "review" : "recipient"; this.notify();
      }
    }
  }
  async acceptScan(value: string) {
    const service = this.options.smart, s = this.snapshot(), stage = this.ui.scan.stage;
    if (this.ui.tab !== "scan" || !service || !s || this.recoveringDispatch() || !this.canDispatch() ||
        !["item", "recipient"].includes(stage) || (this.ui.ledgerDispatch && !this.ui.ledgerDispatch.scanTarget)) return;
    if (this.locked()) {
      if (this.ready() && this.viewState().busy && !this.pendingAction) this.say("원장 조회 중입니다. 조회가 끝나면 같은 QR을 다시 스캔해 주세요.");
      return;
    }
    this.stopCamera(false); const token = this.generation, cameraToken = this.fieldCameraGeneration;
    try {
      if (stage === "item") parseInventoryScan(value, s.projectId, "item");
      else parseInventoryQR(value, s.projectId, "recipient");
      const result = await service.resolve(value, stage === "item" ? "item" : "recipient");
      if (!this.current(token) || cameraToken !== this.fieldCameraGeneration || this.ui.tab !== "scan" || this.ui.scan.stage !== stage || !this.ready() || !this.canDispatch() || !result) return;
      if (this.locked()) {
        this.say("원장이 갱신되고 있습니다. 조회가 끝나면 같은 QR을 다시 스캔해 주세요.");
        return;
      }
      if (stage === "item" && result.kind === "item") {
        this.ui.scan.camera = ""; this.ui.scan.item = result; this.ui.scan.stage = "quantity"; this.ui.scan.quantity = "1"; this.ui.scan.raw = ""; this.ui.message = ""; this.notify();
        requestAnimationFrame(() => this.host?.querySelector<HTMLInputElement>("#si-dispatch-quantity")?.focus());
      } else if (stage === "recipient" && result.kind === "recipient") {
        const target = this.ui.ledgerDispatch?.scanTarget;
        if (target) this.setLedgerRecipient(target, result.recipient.id);
        else if (this.ui.scan.item) await this.postDispatch(result.recipient, "qr");
      }
    } catch (error) { if (this.current(token) && cameraToken === this.fieldCameraGeneration) this.say((error as Error).message, true); }
    finally { if (this.current(token)) this.notify(); }
  }
  newMovement(loan?: { itemId: string; learnerId: string }) {
    if (this.locked() || !this.canWrite()) return;
    if (loan && !this.canReadRecipients()) return;
    this.ui.movement = { id: crypto.randomUUID(), data: { date: seoulToday(), itemId: loan?.itemId ?? "", learnerId: loan?.learnerId ?? null, kind: "return", quantity: 1, reason: "" } };
    this.notify();
  }
  saveMovement() { const d = this.ui.movement; if (d) void this.perform({ type: "saveMovement", id: d.id, expectedRevision: 0, data: structuredClone(d.data) }, { kind: "movement" }); }
  correct(transaction: InventoryTransaction, lineIndex: number | null) {
    const snapshot = this.snapshot();
    if (!snapshot || this.locked() || !this.canWrite() || !canCorrectJournalLine(transaction, this.canReadRecipients())) return;
    this.ui.correction = draftJournalCorrection(transaction, lineIndex, !!snapshot.lineCorrections);
    this.notify();
  }
  saveCorrection() {
    const draft = this.ui.correction, snapshot = this.snapshot();
    if (!draft || !snapshot || this.locked() || !this.canWrite()) return;
    const tx = snapshot.transactions.find(row => row.entity === draft.entity && row.record.id === draft.id);
    if (!tx) return;
    const { command, problem } = inspectCorrection(snapshot, tx, draft, this.canReadRecipients());
    if (command) void this.perform(command, { kind: "correction" });
    else this.say(problem || "변경할 내용과 정정 사유를 입력하세요.", true);
  }
  cancel(transaction: InventoryTransaction, reason = "현장 취소·재고 원복") { void this.perform({ type: "cancel", entity: transaction.entity, id: transaction.record.id, expectedRevision: transaction.record.revision, reason }, { kind: "cancel" }); }
  cancelLastDispatch() { const r = this.ui.scan.done; if (r) void this.perform({ type: "cancel", entity: "movement", id: r.id, expectedRevision: r.revision, reason: "방금 배부 취소·재고 원복" }, { kind: "cancel", scan: true }); }
  openFieldPanel(panel: "inspect" | "label") {
    if (this.locked() || !this.canWrite()) return;
    this.stopCamera(false); this.ui.tab = "items"; this.ui.field.panel = panel;
    this.ui.field.raw = ""; this.ui.field.camera = ""; this.ui.message = "";
    if (panel === "inspect") { this.ui.field.checked = []; this.ui.field.seenCodes.clear(); }
    else if (!this.ui.field.label.itemId && this.ui.labels.size === 1) this.ui.field.label = emptyInventoryLabel([...this.ui.labels][0]);
    this.notify();
    requestAnimationFrame(() => this.host?.querySelector<HTMLElement>(panel === "inspect" ? "#si-field-code-input" : "#si-label-item")?.focus());
  }
  closeFieldPanel() { if (this.locked()) return; this.stopCamera(false); this.ui.field.panel = null; this.notify(); }
  selectLabelItem(itemId: string) { this.stopCamera(false); this.ui.field.label = emptyInventoryLabel(itemId); this.ui.field.raw = ""; this.notify(); }
  selectSavedLabel(id: string) {
    this.stopCamera(false);
    const label = this.snapshot()?.labels?.find(row => row.id === id && row.itemId === this.ui.field.label.itemId);
    this.ui.field.label = label ? { itemId: label.itemId, id: label.id, expectedRevision: label.revision, kind: label.kind, value: label.value, generate: false } : emptyInventoryLabel(this.ui.field.label.itemId);
    this.ui.field.raw = ""; this.notify();
  }
  async saveFieldLabel(kind?: InventoryLabelKind) {
    const d = this.ui.field.label, item = this.snapshot()?.operations.items.find(row => row.id === d.itemId && row.data.active);
    if (!item || this.locked() || !this.canWrite()) return;
    this.stopCamera(false);
    if (kind) d.kind = kind;
    try {
      const value = d.generate ? null : parseInventoryCode(d.value, d.kind);
      if (value !== null) validateInventoryLabelCode({ kind: d.kind, value });
      await this.perform({ type: "saveLabel", id: d.id, itemId: item.id, expectedRevision: d.expectedRevision, expectedItemRevision: item.revision, kind: d.kind, value }, { kind: "label", labelId: d.id });
    } catch (error) { this.say((error as Error).message, true); }
  }
  async revokeFieldLabel() {
    const d = this.ui.field.label;
    if (this.locked() || !this.canWrite() || !d.expectedRevision) return;
    this.stopCamera(false);
    await this.perform({ type: "revokeLabel", id: d.id, expectedRevision: d.expectedRevision }, { kind: "revokeLabel", itemId: d.itemId });
  }
  async printFieldLabel(id: string) {
    const s = this.snapshot(), label = s?.labels?.find(row => row.id === id && row.active);
    const item = s?.operations.items.find(row => row.id === label?.itemId);
    if (!s || !label || !item || this.locked()) return;
    await this.printLabels([{ projectId: s.projectId, itemId: item.id, category: this.categoryOf(item.id) || "미분류", name: item.data.name, spec: item.data.spec, quantity: stockQuantity(s.operations, item.id), unit: item.data.unit, acquiredOn: s.operations.purchases.filter(p => p.data.lines.some(line => line.itemId === item.id)).map(p => p.data.date).sort().at(-1) ?? null, location: item.data.location, quantityType: "stock", label: { kind: label.kind, value: label.value } }], { layout: "detail" });
  }
  openQuickReceive() {
    if (this.locked() || !this.canReceiveWithWriteAccess() || this.suggestedReceiptOrderId) return;
    this.stopCamera(false); this.ui.tab = "receive"; this.ui.field.panel = null;
    const q = this.ui.field.quick;
    q.open = true;
    if (!q.date) q.date = seoulToday();
    this.notify();
    if (q.keyboardScan && !window.matchMedia("(pointer: coarse)").matches) this.focusQuickInput();
  }
  changeManualCode(line: QuickInventoryLine, input: string) {
    if (!line.manual || this.locked()) return;
    line.manual.input = input;
    line.code = input.replace(/^ +| +$/g, "") || line.manual.automatic;
    for (const row of this.ui.field.quick.lines) if (row.manual) delete row.manual.error;
    this.ui.message = "";
    this.ui.error = false;
    this.notify();
  }
  private codeOnlyRow(line: QuickInventoryLine, input: string) {
    return this.ui.field.quick.lines.includes(line) && line.manual?.input === input && input.trim() !== ""
      && !line.name.trim() && !line.spec && !line.location && line.quantity === "1" && line.unit === "개"
      && line.category === "기타" && !line.unitPrice && !line.expiresOn;
  }
  submitManualCode(line: QuickInventoryLine) {
    const q = this.ui.field.quick;
    if (this.locked() || !line.manual || !q.lines.includes(line)) return;
    // A keyboard scanner supplies only a code and Enter. Never discard a partially filled draft.
    if (this.codeOnlyRow(line, line.manual.input)) {
      void this.acceptFieldCode(line.manual.input, "quick", false, undefined, line);
      return;
    }
    if (!this.checkQuickItemName(line)) return;
    const next = q.lines[q.lines.indexOf(line) + 1];
    this.host?.querySelector<HTMLElement>(next ? "#si-quick-name-" + next.key : "#si-quick-save")?.focus();
  }
  addQuickLine() {
    const q = this.ui.field.quick;
    if (!q.open || this.locked() || !this.canWrite() || q.pendingCode || q.voiceRow || q.waitingKey || q.lines.length >= 100) return;
    // Keep one stable, non-reserved code for lookup and for retries of the same receipt.
    const automatic = "MANUAL-" + crypto.randomUUID();
    const row: QuickInventoryLine = {
      key: crypto.randomUUID(), newId: crypto.randomUUID(), itemId: "", expectedRevision: 0,
      manual: { automatic, input: "" }, code: automatic, labelKind: "qr",
      name: "", spec: "", unit: "개", category: "기타", kind: "consumable",
      location: "", quantity: "1", unitPrice: "", expiresOn: "",
    };
    q.lines.push(row);
    if (!q.raw) q.keyboardScan = false;
    q.voiceStatus = "";
    this.ui.message = "";
    this.ui.error = false;
    const previousFocus = this.host?.ownerDocument.activeElement;
    this.notify();
    requestAnimationFrame(() => {
      const active = this.host?.ownerDocument.activeElement;
      if (active !== previousFocus && active?.matches("input, textarea, select")) return;
      this.host?.querySelector<HTMLInputElement>("#si-quick-name-" + row.key)?.focus();
    });
  }
  nextQuickName(line: QuickInventoryLine) {
    const q = this.ui.field.quick;
    if (this.locked() || !q.lines.includes(line) || !this.checkQuickItemName(line)) return;
    const next = q.lines[q.lines.indexOf(line) + 1];
    if (next) this.host?.querySelector<HTMLInputElement>("#si-quick-name-" + next.key)?.focus();
    else if (q.waitingKey) this.completeQuickCategory();
    else if (line.manual && q.lines.length < 100) this.addQuickLine();
    else this.host?.querySelector<HTMLButtonElement>("#si-quick-save")?.focus();
  }
  closeQuickReceive() { if (this.locked()) return; this.setQuickVoice(false); this.stopCamera(false); this.ui.field.quick.open = false; this.notify(); }
  async startFieldCamera(mode: "inspect" | "label" | "quick", continuous?: boolean) {
    const f = this.ui.field;
    const visible = mode === "quick"
      ? this.ui.tab === "receive" && f.quick.open && !f.quick.waitingKey && !f.quick.voiceRow
      : this.ui.tab === "items" && f.panel === mode;
    if (!visible || this.locked() || !this.canWrite() || document.visibilityState === "hidden") return;
    const video = this.host?.querySelector<HTMLVideoElement>("#si-field-camera"); if (!video?.isConnected) return;
    this.stopCamera(false);
    const token = this.generation, cameraToken = this.fieldCameraGeneration;
    if (mode === "quick" && f.quick.voiceEnabled) this.nameDictation.armCue();
    f.capture = mode; f.continuous = continuous ?? (mode === "inspect" || mode === "quick" && !f.quick.eachCategory); f.cameraActive = true;
    this.notify();
    try {
      const active = () => this.current(token) && cameraToken === this.fieldCameraGeneration;
      await this.camera.start(video, async (value, kind) => {
        if (active()) await this.acceptFieldCode(value, mode, true, kind);
      }, status => {
        if (!active()) return;
        f.camera = status.phase === "idle" ? "" : status.message;
        f.cameraActive = status.phase === "starting" || status.phase === "scanning";
        this.notify();
      }, { continuous: mode === "quick" && f.continuous, productCodes: mode === "quick" });
    } catch (error) { if (this.current(token) && cameraToken === this.fieldCameraGeneration) { f.cameraActive = false; f.continuous = false; this.say((error as Error).message, true); } }
  }
  private restartInspectionCamera() {
    const f = this.ui.field, token = this.generation, cameraToken = this.fieldCameraGeneration;
    if (!f.continuous || f.capture !== "inspect") return;
    if (this.fieldRestartTimer !== null) clearTimeout(this.fieldRestartTimer);
    this.fieldRestartTimer = setTimeout(() => {
      this.fieldRestartTimer = null;
      if (!this.current(token) || cameraToken !== this.fieldCameraGeneration || this.locked() || document.visibilityState === "hidden" || this.ui.tab !== "items" || f.panel !== "inspect") return;
      void this.startFieldCamera("inspect", true);
    }, 700);
  }
  async acceptFieldCode(input: string, mode: "inspect" | "label" | "quick", fromCamera = false, detectedKind?: InventoryLabelKind, manualRow?: QuickInventoryLine) {
    const service = this.options.smart, s = this.snapshot(), f = this.ui.field;
    if (!service || !s || this.locked() || !this.canWrite() || mode === "quick" && (f.quick.waitingKey || f.quick.pendingCode)) return;
    const token = this.generation, voiceGeneration = this.quickVoiceGeneration;
    const voiceAtScan = mode === "quick" && f.quick.voiceEnabled;
    let cameraToken = this.fieldCameraGeneration, lookupCode = "";
    if (mode !== "quick" || fromCamera && !f.continuous) { this.camera.stop(); f.cameraActive = false; }
    this.ui.message = ""; this.ui.error = false; this.notify();
    try {
      const code = parseInventoryCode(input);
      parseInventoryScan(code, s.projectId, "item");
      if (mode === "label") { f.label.value = code; f.label.generate = false; f.raw = ""; this.say("코드 내용을 읽었습니다. 상품과 라벨 종류를 확인하고 저장하세요."); return; }
      if (mode === "inspect" && f.seenCodes.has(code)) { this.say("이번 검수에서 이미 확인한 코드입니다. 수량은 바꾸지 않았습니다."); this.restartInspectionCamera(); return; }
      const clearScannerInput = () => {
        if (!fromCamera && !manualRow && f.quick.raw === input) f.quick.raw = "";
      };
      const discardScannerRow = () => {
        clearScannerInput();
        if (!manualRow) return;
        f.quick.lines = f.quick.lines.filter(row => row !== manualRow);
        f.quick.keyboardScan = true;
      };
      if (mode === "quick" && findInventoryDraftCode(f.quick.lines.filter(row => row !== manualRow), code) >= 0) {
        discardScannerRow();
        this.say("이미 추가된 코드입니다. 입고 수량을 늘리지 않았습니다.");
        if (!fromCamera) this.focusQuickInput();
        return;
      }
      if (mode === "quick" && !fromCamera) {
        // A keyboard scanner can submit another barcode while the previous name is being spoken.
        if (this.quickVoiceTurn && f.quick.voiceRow) {
          await this.quickVoiceTurn;
          if (!this.current(token) || cameraToken !== this.fieldCameraGeneration || this.ui.tab !== "receive" || !f.quick.open ||
              document.hidden || this.locked() || !this.canWrite() || f.quick.pendingCode || f.quick.waitingKey ||
              (manualRow ? !this.codeOnlyRow(manualRow, input) : f.quick.raw !== input)) return;
        }
        this.stopCamera(false);
        cameraToken = this.fieldCameraGeneration;
      }
      if (!service.lookupCode) throw new Error("상품 코드 기능을 사용할 수 없습니다. 최신 앱과 원장 연결을 확인하세요.");
      if (mode === "quick") {
        lookupCode = code;
        f.quick.pendingCode = code;
        f.quick.voiceStatus = "";
        this.notify();
      }
      const result = await service.lookupCode(code);
      if (!this.current(token) || (fromCamera || mode === "quick") && cameraToken !== this.fieldCameraGeneration || !this.canWrite() || this.ui.tab !== (mode === "inspect" ? "items" : "receive") || mode === "inspect" && f.panel !== "inspect" || mode === "quick" && !f.quick.open) return;
      if (!result) { this.say(this.viewState().message || "코드를 확인하지 못했습니다. 현재 원장과 코드 사용 상태를 다시 확인하세요.", true); return; }
      if (mode === "inspect") {
        if (result.kind !== "item") { this.say("등록되지 않은 코드입니다. 물품 등록에서 코드와 물품명을 확인하세요.", true); return; }
        if (f.checked.some(row => row.itemId === result.item.id)) { f.seenCodes.add(code); this.say("이번에 이미 확인한 품목입니다. 다른 라벨을 읽어도 수량은 바꾸지 않습니다."); this.restartInspectionCamera(); return; }
        await this.perform({ type: "inspect", id: crypto.randomUUID(), itemId: result.item.id, expectedItemRevision: result.item.revision }, { kind: "inspection", itemId: result.item.id, name: result.item.data.name, code });
        f.raw = "";
      } else {
        const q = f.quick;
        if (manualRow && !this.codeOnlyRow(manualRow, input)) return;
        if (!manualRow && q.lines.length >= 100) throw new Error("한 번에 100품목까지 검수할 수 있습니다. 현재 목록을 확정한 뒤 이어서 등록하세요.");
        if (result.kind === "item" && q.lines.some(row => row.itemId === result.item.id)) {
          discardScannerRow();
          this.say("이미 목록에 있는 상품의 다른 라벨입니다. 입고 수량을 늘리지 않았습니다.");
          if (!fromCamera) this.focusQuickInput();
          return;
        }
        const item = result.kind === "item" ? result.item : null;
        const row: QuickInventoryLine = { key: crypto.randomUUID(), newId: crypto.randomUUID(), itemId: item?.id ?? "", expectedRevision: item?.revision ?? 0, code,
          labelKind: /[^\x20-\x7e]/.test(code) || code.length > 80 || /^(?:https?:|hwasun:)/i.test(code) ? "qr" : "barcode",
          name: item?.data.name ?? "", originalName: item?.data.name, spec: item?.data.spec ?? "", unit: item?.data.unit ?? "개", category: result.kind === "item" ? result.category || "기타" : "기타", kind: item?.data.kind ?? "consumable", location: item?.data.location ?? "", quantity: "1", unitPrice: "", expiresOn: "" };
        // The decoder knows the actual symbology. Keyboard scanners supply text only.
        const sourceKind = detectedKind ?? (item ? s.labels?.find(label => label.active && label.value === code)?.kind : undefined) ?? row.labelKind;
        // Keep scanner dictation tied to the input device, even when issuing a new QR sticker.
        if (sourceKind === "qr" || (!item && !fromCamera && code.length <= 40)) row.labelKind = "qr";
        if (manualRow) {
          q.lines[q.lines.indexOf(manualRow)] = row;
          q.keyboardScan = true;
        } else q.lines.push(row);
        clearScannerInput(); q.cameraFlow = fromCamera;
        q.pendingCode = "";
        q.waitingKey = q.eachCategory ? row.key : null;
        this.say(result.kind === "item" ? "등록된 상품을 검수 목록에 연결했습니다." : "신규 코드를 추가했습니다. 입고 확정 전에 물품명을 입력하세요.");
        if (sourceKind === "barcode" && voiceAtScan && q.voiceEnabled && voiceGeneration === this.quickVoiceGeneration) {
          if (!fromCamera && !q.waitingKey) this.focusQuickInput(true);
          const turn = this.dictateQuickName(row);
          this.quickVoiceTurn = turn;
          try { await turn; }
          finally { if (this.quickVoiceTurn === turn) this.quickVoiceTurn = null; }
          if (!fromCamera && !q.waitingKey && this.current(token) && cameraToken === this.fieldCameraGeneration &&
              this.ui.tab === "receive" && q.open && !document.hidden) this.focusQuickInput(true);
        } else if (q.waitingKey) requestAnimationFrame(() => {
          this.host?.querySelector<HTMLInputElement>("#si-quick-name-" + row.key)?.focus();
        });
        else if (!fromCamera) this.focusQuickInput();
      }
    } catch (error) {
      if (this.current(token) && cameraToken === this.fieldCameraGeneration) this.say((error as Error).message, true);
    } finally {
      if (this.current(token) && cameraToken === this.fieldCameraGeneration) {
        if (lookupCode && f.quick.pendingCode === lookupCode) f.quick.pendingCode = "";
        this.notify();
      }
    }
  }
  get quickVoiceSupported() { return this.nameDictation.supported; }
  setQuickVoice(enabled: boolean) {
    const q = this.ui.field.quick;
    if (enabled && (!q.open || !this.ready() || !this.canWrite() || !this.quickVoiceSupported)) return;
    if (q.voiceEnabled === enabled && !q.voiceStatus) return;
    if (q.voiceEnabled !== enabled) this.quickVoiceGeneration++;
    q.voiceEnabled = enabled;
    q.voiceRow = null;
    q.voiceStatus = "";
    if (enabled) this.nameDictation.armCue();
    else this.nameDictation.dispose();
    this.notify();
  }
  cancelQuickVoiceForRow(key: string | null) {
    const q = this.ui.field.quick;
    if (!key || q.voiceRow !== key) return;
    q.voiceRow = null;
    q.voiceStatus = "";
    this.nameDictation.cancel();
  }
  private async dictateQuickName(row: QuickInventoryLine) {
    const q = this.ui.field.quick;
    if (!this.mounted || document.visibilityState === "hidden") return;
    const token = this.generation;
    const current = () => this.current(token) && this.mounted && this.ui.tab === "receive" && q.open &&
      q.voiceEnabled && q.voiceRow === row.key && q.lines.includes(row) && this.canWrite() && this.ready() &&
      document.visibilityState !== "hidden";
    const rowLabel = (q.lines.indexOf(row) + 1) + "행";
    q.voiceRow = row.key;
    q.voiceStatus = rowLabel + " 음성 입력을 준비하고 있습니다.";
    this.notify();
    const result = await this.nameDictation.listen(() => {
      if (current()) {
        q.voiceStatus = rowLabel + " 물품명을 말씀하세요.";
        this.notify();
      }
    });
    if (!current()) return;
    q.voiceRow = null;
    if (result.status === "recognized" && isQuickReceiveItemName(result.text, row.code)) {
      row.name = result.text.trim();
      row.nameReviewed = true;
      q.voiceStatus = rowLabel + " 물품명 입력 완료 · " + row.name;
    } else if (result.status === "denied" || result.status === "unavailable") {
      this.setQuickVoice(false);
      q.voiceStatus = result.status === "denied" ? "마이크 사용이 허용되지 않았습니다. 물품명을 직접 입력하세요." : "음성 인식을 사용할 수 없습니다. 물품명을 직접 입력하세요.";
    } else if (result.status === "cancelled") {
      q.voiceStatus = "";
    } else {
      q.voiceStatus = rowLabel + " 물품명을 인식하지 못했습니다. 직접 입력하세요.";
    }
    this.notify();
  }
  private focusQuickInput(onlyIfNeutral = false) {
    requestAnimationFrame(() => {
      const active = this.host?.ownerDocument.activeElement;
      if (onlyIfNeutral && active && active !== this.host?.ownerDocument.body && !active.matches("#si-quick-code, #si-quick-code-confirm")) return;
      // The scan can finish a frame after the user has already selected a
      // quantity or another control. Do not intercept their next key press.
      if (active?.closest(".si-quick-line, .si-receive-meta")) return;
      this.host?.querySelector<HTMLInputElement>("#si-quick-code")?.focus();
    });
  }
  private checkQuickItemName(line: QuickInventoryLine) {
    if (isReviewedQuickName(line)) return true;
    line.nameReviewed = true;
    this.host?.querySelector<HTMLInputElement>("#si-quick-name-" + line.key)?.focus();
    this.say("입고할 물품의 이름을 입력하세요.", true);
    return false;
  }
  completeQuickCategory() {
    const q = this.ui.field.quick, row = q.lines.find(line => line.key === q.waitingKey);
    if (this.locked() || q.voiceRow || !row || !this.checkQuickItemName(row)) return;
    if (!row.category.trim() || row.category.length > 80) { row.expanded = true; this.say("구분을 80자 이내로 입력하세요.", true); return; }
    q.waitingKey = null; this.notify();
    if (q.cameraFlow) {
      const session = this.fieldCameraGeneration;
      requestAnimationFrame(() => {
        if (session === this.fieldCameraGeneration) void this.startFieldCamera("quick", false);
      });
    } else this.focusQuickInput();
  }
  focusQuickQuantity(line: QuickInventoryLine) {
    const q = this.ui.field.quick;
    if (this.locked() || !q.open || !q.lines.includes(line)) return;
    if (!line.expanded) {
      line.expanded = true;
      // Reveal the input in the same gesture so touch browsers can open their keyboard.
      flushSync(() => this.notify());
    }
    this.host?.querySelector<HTMLInputElement>("#si-quick-name-" + line.key + "-quantity")?.focus();
  }
  async saveQuickReceive() {
    const q = this.ui.field.quick, snapshot = this.snapshot();
    if (!snapshot || this.locked() || !this.canReceiveWithWriteAccess() || q.pendingCode || q.voiceRow) return;
    try {
      if (!q.lines.length || q.lines.length > 100) throw new Error("입고할 물품을 1~100행 추가하세요.");
      if (q.keyboardScan && q.raw.trim()) {
        this.focusQuickInput();
        throw new Error("입력 중인 다음 코드를 목록에 추가하거나 지운 뒤 확정하세요.");
      }
      if (!/^\d{4}-\d\d-\d\d$/.test(q.date) || new Date(q.date + "T00:00:00Z").toISOString().slice(0, 10) !== q.date) throw new Error("유효한 입고일을 확인하세요.");
      for (const line of q.lines) {
        if (!this.checkQuickItemName(line)) return;
        if (line.manual) {
          const problem = manualCodeError(line.code, q.lines, snapshot.labels);
          line.manual.error = problem;
          if (problem) {
            this.say(`${q.lines.indexOf(line) + 1}행 · ${problem}`, true);
            requestAnimationFrame(() => this.host?.querySelector<HTMLInputElement>("#si-quick-name-" + line.key + "-code")?.focus());
            return;
          }
        }
        try { whole(line.quantity); }
        catch (error) {
          line.quantityInvalid = true;
          this.focusQuickQuantity(line);
          this.say(`${q.lines.indexOf(line) + 1}행 · ${(error as Error).message}`, true);
          return;
        }
        try {
          if (!line.category.trim() || line.category.length > 80 || !line.unit.trim()) throw new Error("구분과 단위를 확인하세요.");
          if (line.unitPrice !== "" && (!Number.isSafeInteger(Number(line.unitPrice)) || Number(line.unitPrice) < 0 || Number(line.unitPrice) > 10000000000)) throw new Error("단가를 확인하세요. 미기재이면 비워 두세요.");
          if (line.expiresOn && !opsDate(line.expiresOn)) throw new Error("소비기한을 1900년부터 2200년 사이의 날짜로 입력하세요.");
          parseInventoryCode(line.code, line.labelKind);
          validateInventoryLabelCode({ kind: line.labelKind, value: line.code });
        } catch (error) {
          line.expanded = true;
          requestAnimationFrame(() => this.host?.querySelector("#si-quick-name-" + line.key + "-details")?.scrollIntoView({ block: "nearest" }));
          throw new Error(`${q.lines.indexOf(line) + 1}행 · ${(error as Error).message}`);
        }
      }
      this.stopCamera(false);
      const labels: InventoryLabelInput[] = q.lines.map(line => ({ projectId: snapshot.projectId, itemId: line.itemId || line.newId, category: line.category, name: line.name.trim(), spec: line.spec, quantity: whole(line.quantity), unit: line.unit, acquiredOn: q.date, location: line.location, label: { kind: line.labelKind, value: line.code } }));
      const lines = q.lines.map(line => {
        const correctedName = quickNameCorrection(line);
        return {
          itemId: line.itemId || line.newId, expectedItemRevision: line.expectedRevision,
          item: line.itemId ? null : {
            name: line.name.trim(), spec: line.spec, unit: line.unit, kind: line.kind,
            location: line.location, minimumQuantity: 0, active: true, notes: "",
          },
          ...(correctedName !== undefined ? { correctedName } : {}),
          category: line.category, quantity: whole(line.quantity), unitPrice: line.unitPrice === "" ? null : Number(line.unitPrice),
          ...(line.expiresOn ? { expiresOn: line.expiresOn } : {}), code: line.code, kind: line.labelKind,
        };
      });
      await this.perform({ type: "quickReceive", id: q.id, date: q.date, notes: q.notes, lines }, { kind: "quickReceive", labels, printProducts: q.printProducts });
    } catch (error) { this.say((error as Error).message, true); }
  }
  exportCSV() {
    const s = this.snapshot();
    if (!s || !this.canExportSnapshot(s)) return;
    const items = new Map(s.operations.items.map(item => [item.id, item.data]));
    const categories = new Map(s.itemMetadata.map(row => [row.itemId, row.category]));
    const rows: (string | number)[][] = [["상태", "취득일", "구분", "물품명", "규격", "수량", "단위", "단가", "원장번호"]];
    for (const transaction of s.transactions) {
      if (transaction.entity !== "purchase") continue;
      transaction.record.data.lines.forEach((line, index) => {
        const item = items.get(line.itemId);
        rows.push([transaction.voided ? "취소" : "입고", transaction.record.data.date, categories.get(line.itemId) ?? "",
          item?.name ?? "", item?.spec ?? "", line.quantity, item?.unit ?? "", transaction.priceKnown[index] ? line.unitPrice : "미기재", transaction.record.id]);
      });
    }
    downloadInventoryCsv("물품_입고내역.csv", rows);
  }
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) { return <label className="si-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
const checkedTime = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
// Derive the back path from the active draft, including steps entered by OCR,
// paste or a stock shortcut. Only the existing controls can advance the form.
function mobileInventorySteps(w: SmartInventoryWorkspace) {
  const { tab, intakeStage, field, scan, ledgerDispatch: ledger } = w.ui;
  const steps: MobileStep[] = [];
  if (tab === "receive") {
    const draftId = w.ui.receive.id;
    const stage = (name: IntakeStage) => () => {
      if (w.ui.tab === "receive" && w.ui.receive.id === draftId && w.ready()) {
        document.getElementById("si-intake-step-" + name)?.click();
      }
    };
    if (intakeStage !== "upload") steps.push({ back: stage("upload"), forward: stage("review") });
    if (intakeStage === "confirm" && !w.activeDocumentSaved()) steps.push({ back: stage("review"), forward: stage("confirm") });
    if (field.quick.open) steps.push({ back: () => w.closeQuickReceive() });
  }
  if (tab === "scan" && w.canDispatch()) {
    if (ledger) {
      if (ledger.assignment === "recipients" && ledger.step === "entry" && !ledger.lines.length && !ledger.recipientIds.length) {
        steps.push({ back: () => w.finishLedgerDispatch("scan") });
      }
      if (ledger.scanTarget) steps.push({ back: () => w.cancelLedgerRecipientScan() });
      if (ledger.step === "review" || ledger.step === "posting") steps.push({ back: () => {
        if (!w.locked() && ledger.step === "review") { ledger.step = "entry"; w.notify(); }
      } });
    } else if (scan.item && ["recipient", "roster", "review", "posting"].includes(scan.stage)) {
      // Quantity itself is a native dialog, which owns the first entry.
      steps.push({ back: () => w.resetScan() }, { back: () => {
        if (w.locked() || scan.stage === "posting") return;
        w.stopCamera(false);
        scan.stage = "quantity"; scan.recipient = null; scan.rosterSearch = ""; scan.requestCamera = false;
        w.notify();
      } });
      if (scan.stage === "review") steps.push({ back: () => w.nextRecipient("roster") });
    }
  }
  return steps;
}

function InventoryApp({ workspace: w }: { workspace: SmartInventoryWorkspace }) {
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  useEffect(() => w.subscribe(redraw), [w]);
  const d = w.ui, s = w.viewState(), snapshot = s.snapshot, ready = w.ready(s), locked = w.locked(s);
  useLayoutEffect(() => {
    if (ready && w.mounted) mobileBackStack.workflow(mobileInventorySteps(w), () => updateInventoryAddress(w.ui.tab));
  });
  const scope = w.activeInventoryScope(s);
  const projectId = scope?.projectId, userId = scope?.userId;
  const workflowAvailable = w.canReadInventory(s) && w.options.workflowAvailable?.() !== false;
  const purchaseContext = useMemo(() => {
    if (!workflowAvailable || !userId || !projectId || !w.options.workflowServices) return null;
    const active = () => {
      const current = w.activeInventoryScope();
      return current?.userId === userId && current.projectId === projectId && w.options.workflowAvailable?.() !== false;
    };
    const services = w.options.workflowServices({ userId, projectId }, active);
    return services ? { services, active } : null;
  }, [w, projectId, userId, workflowAvailable]);
  const launch = purchaseInventoryRoute(window.location.search);
  useEffect(() => {
    if (ready && d.tab === "stock") w.revealStockEntry();
  }, [w, ready, d.tab]);
  const status = ready && s.lastCheckedAt != null ? <time dateTime={new Date(s.lastCheckedAt).toISOString()}>
    마지막 확인 {checkedTime.format(s.lastCheckedAt)}</time> : s.phase === "loading" ? "원장 확인 중" : "";
  const notice = d.message || s.message;
  const localRead = primaryReadState(d);
  const saved = d.tab === "receive" && !d.error && (d.message === savedWithoutPrinting || d.message === receiptSaved);
  const canDispatchFromLedger = w.canLedgerDispatch() && !w.recoveringDispatch();
  const draft = d.ledgerDispatch;
  const person = draft?.assignment === "recipients" ? draft.activeRecipientId : undefined;
  const resume = canDispatchFromLedger && d.tab === "stock" && d.stockDispatchRequested && draft &&
    (draft.step === "entry" || draft.step === "review") ? {
      source: d.dispatchSource, lines: draft.lines.length,
      ids: new Set(draft.lines.filter(line => !person || line.recipientId === person).map(line => line.itemId)),
      onContinue: () => w.openWorkspaceTab("scan"),
    } : undefined;
  const readySummary = d.tab === "receive" && d.intakeStage === "review" && !d.error &&
    d.documents.some(row => row.id === d.activeDocumentId && row.singleRead && row.message === notice);
  const showNotice = notice && !readySummary && !(d.tab === "scan" && ["posting", "done"].includes(d.scan.stage)) &&
    (d.tab !== "receive" || d.error || notice === savedWithoutPrinting || notice === receiptSaved || d.intakeStage !== "upload" && d.message);
  const needsAttention = d.error || (!d.message && ["invalid", "conflict", "rejected", "uncertain"].includes(s.mutationOutcome ?? ""));
  const changeAlert: ChangeAlert | undefined = ready && snapshot?.shortageAlertExclusions && w.canWrite()
    ? command => w.saveCatalogChange(command, snapshot) : undefined;
  const workflow = <div className="si-workflow-bar"><button id="oi-new-purchase" className="si-primary" disabled={locked || !w.canReceive()} onClick={() => w.tab("receive")}>＋ 증빙·표로 입고 등록</button><button id="oi-new-item" disabled={locked || !w.canRegisterItem()} onClick={() => w.newItem()}>물품 등록</button><button id="oi-new-movement" disabled={locked || !w.canWrite()} onClick={() => w.newMovement()}>반납·수량 정정</button><button id="oi-export" disabled={locked} onClick={() => w.exportCSV()}>입고 내역 Excel CSV</button></div>;
  return <div className="si-app">
    <header className="si-header">
      <div className="si-brand"><InventoryArt kind="parcel" /><h1>물품관리</h1></div>
      <div className="si-header-actions">
        {status && <span className="si-checked-at">{status}</span>}
        {d.tab === "home" && ready && snapshot && w.canWrite() && <InventoryTrashButton key={snapshot.actorId + ":" + snapshot.projectId}
          snapshot={snapshot} currentSnapshot={() => w.snapshot()} disabled={locked} onAlertChange={changeAlert}
          onSave={command => w.saveCatalogChange(command, snapshot)} />}
        <button type="button" id="oi-refresh" aria-label="공동 원장 새로고침" title="공동 원장 새로고침" onClick={() => void w.refresh()} disabled={s.busy || d.localBusy}>
          <WorkflowActionIcon icon="refresh" /><span>공동 원장 새로고침</span>
        </button>
      </div>
    </header>
    {workflowAvailable && launch.caseId && <div className="si-workflow-origin"><a href={purchaseCalendarHref(launch.caseId)}>캘린더로 돌아가기</a>
      {ready && !w.canWrite() && <span>구입신청서·검수 입고 저장은 물품관리 쓰기 권한을 가진 직원이 진행합니다.</span>}</div>}
    {!ready ? <section className="si-gate" aria-busy={s.busy}>
      <span className="si-gate-icon" aria-hidden="true">↻</span>
      <h2>{s.phase === "unavailable" && s.pendingRequestId ? (s.busy ? "원래 저장 요청을 확인하고 있습니다" : "저장 결과를 확인해 주세요") :
        s.phase === "denied" ? "물품 접근 권한을 확인해 주세요" : s.phase === "loading" ? "공동 물품 대장을 확인하고 있습니다" :
        s.phase === "unavailable" ? "공동 물품 대장을 불러오지 못했습니다" : "로그인 후 공동 물품 대장을 확인합니다"}</h2>
      <p role="status">{s.busy && s.pendingRequestId ? "원장의 처리 결과를 기다리고 있습니다." : s.message}</p>
      {s.pendingRequestId && s.recoveryStorageUnavailable && <p>기기에서 요청 번호 저장을 차단했습니다. 이 창을 열어 둔 채 결과를 확인하세요.</p>}
      {s.phase === "unavailable" && !s.pendingRequestId && <p>네트워크 연결을 확인한 뒤 원장을 다시 불러오세요.</p>}
      {s.pendingRequestId ? s.phase === "unavailable" && !s.busy && <button className="si-primary" onClick={() => void w.retry()}>같은 요청 결과 다시 확인</button>
        : <button onClick={() => void w.refresh()} disabled={s.busy}>{s.phase === "unavailable" ? "연결 후 원장 다시 불러오기" : "접근·기록 다시 확인"}</button>}
    </section> : snapshot && <div className="si-desk-layout">
      <InventoryWorkspaceTabs active={d.tab} onSelect={tab => w.tab(tab)} tabs={w.receiptOnly(s) ? receivingTabs : w.receivingRevoked(s) ? tabsWithoutReceiving : undefined} />
      <div className="si-work-area">
        {localRead && <ReceiptReadStatus w={w} state={localRead} />}
        {saved ? <div className="si-receipt-feedback" id="si-receipt-saved" tabIndex={-1}>
          <div role="status" id="si-notice">{notice}</div>
          <ReceivedStockLink w={w} labels={d.savedLabels} />
        </div> : showNotice && (!localRead || d.error && notice !== localRead.row.message) && (needsAttention
          ? <p id="si-notice" role="status" className="si-notice si-error">{notice}</p>
          : <StatusToast id="si-notice" className="si-toast" message={notice} startedAt={d.message ? w.noticeStartedAt : undefined} />)}
        {d.localBusy && !localRead && <p className="si-progress" role="status">{d.progress || "처리 결과를 확인합니다."}</p>}
        {s.mutationOutcome === "uncertain" && !s.busy && s.pendingRequestId && <section className="si-pending"><h2>저장 결과를 다시 확인해야 합니다</h2><p>입력을 바꾸거나 새 요청을 보내지 않고 원래 요청으로 확인합니다.</p><button className="si-primary" disabled={s.busy} onClick={() => void w.retry()}>같은 요청 결과 다시 확인</button></section>}
        {s.dispatchRecovery && w.canDispatch() && <DispatchRecoveryNotice w={w} recovery={s.dispatchRecovery} />}
        <section id={"si-panel-" + d.tab} role="tabpanel" tabIndex={-1} aria-labelledby={"si-tab-" + d.tab}>
          {d.tab === "home" && <InventoryWorkbenchHome key={snapshot.actorId + ":" + snapshot.projectId} snapshot={snapshot} busy={locked} showReceiving={!w.receivingRevoked(s)}
            onAlertChange={changeAlert}
            pending={d.documents.filter(doc => doc.status !== "saved").map(doc => ({
              id: doc.id, name: doc.file.name, status: evidenceStatusLabels[doc.status],
            }))}
            onResume={id => {
              if (!w.canPrepareEvidence() || !d.documents.some(doc => doc.id === id && doc.status !== "saved")) return;
              w.openWorkspaceTab("receive");
              w.activateDocument(id);
            }}
            readRecipients={w.canReadRecipients()} onNavigate={tab => w.openWorkspaceTab(tab)} onVoucher={key => w.openJournalEntry(key)}
            onStockItem={itemId => w.tab("stock", itemId)} />}
          {d.tab === "stock" && <InventoryStockBrowser key={snapshot.actorId + ":" + snapshot.projectId + ":" + w.canWrite()} snapshot={snapshot} currentSnapshot={() => w.snapshot()}
            lookupCode={w.options.smart?.lookupCode ? code => w.options.smart!.lookupCode!(code, "stock") : undefined}
            saveStockItem={w.canWrite() ? (change, source) => w.saveStockItem(change, source) : undefined}
            saveStockPrice={w.canWrite() ? w.saveStockPrice : undefined}
            onDispatch={canDispatchFromLedger ? (ids, source) => w.beginLedgerDispatch(ids, source) : undefined} resume={resume}
            initialDispatch={d.stockDispatchRequested}
            initialItemId={d.stockDetailItemId} onLabels={locked ? undefined : itemId => w.openLabels(itemId)}
            labelIds={d.labels} onSelectLabel={(id, selected) => w.selectLabel(id, selected)}
            renderLabelReview={(rows, onClose, singleId) => <LabelReviewDialog w={w} s={snapshot} rows={rows} singleId={singleId} onClose={onClose} />}
            canExport={() => w.canExportSnapshot(snapshot)}
            onAlertChange={changeAlert} editing={d.stockEditing && w.canWrite()} onEditingChange={editing => {
              if (locked || (editing && !w.canWrite())) return;
              d.stockEditing = editing; w.notify();
            }} canEdit={!locked && w.canWrite()} onOrganize={command => w.saveCatalogChange(command, snapshot)}
            onHistory={itemId => w.openJournal(itemId, null)} onViewHistory={(from, to) => w.openJournal(null, { from, to })}
            onOrder={locked ? undefined : itemId => { if (!w.locked()) w.tab("orders", itemId); }}
            onEdit={item => w.newItem(item)} onRestock={w.canReceiveWithWriteAccess() ? id => w.restockItem(id) : undefined}
            onReceive={w.canReceiveWithWriteAccess() ? () => w.tab("receive") : undefined} />}
          {d.tab === "orders" && <InventoryOrdersWorkspace key={snapshot.actorId + ":" + snapshot.projectId + ":" + w.canWrite()} snapshot={snapshot}
            workflow={purchaseContext} initialCaseId={purchaseContext ? launch.caseId : null} initialOrderId={launch.orderId}
            onOpenLedger={id => w.openJournal(id, null)} onPrintLabel={id => w.openLabels(id, true)}
            onOpenStorage={id => w.tab("stock", id)}
            pendingBatch={d.pendingOrderBatch} onPendingBatchChange={lines => { d.pendingOrderBatch = lines; }}
            getCurrentSnapshot={() => w.snapshot()} onRetryPending={() => w.retry()}
            stockItemId={d.stockOrderItemId} onStockItemOpened={() => { delete d.stockOrderItemId; }}
            getSaveState={() => ({ message: w.viewState().message, pending: !!w.viewState().pendingRequestId })}
            itemEditorOpen={!!d.item} onCreateItem={w.canRegisterItem() ? initialName => w.newItem(undefined, initialName) : undefined} canWrite={w.canWrite()} busy={locked}
            onConfirm={cmd => w.saveCatalogChange(cmd, snapshot)} onReceive={w.canReceiveWithWriteAccess() ? target => {
              if (!w.canReceiveWithWriteAccess() || w.locked()) return;
              d.receivingOrder = { ...target, fields: newOrderDeliveryFields(w.categoryOf(target.itemId)) }; d.message = ""; d.error = false; w.notify();
            } : undefined} />}
          {d.tab === "orders" && d.receivingOrder && w.canReceiveWithWriteAccess() && <OrderDeliveryDialog key={d.receivingOrder.purchaseId}
            snapshot={snapshot} target={d.receivingOrder} fields={d.receivingOrder.fields}
            onChange={patch => { if (d.receivingOrder && !w.locked()) { Object.assign(d.receivingOrder.fields, patch); w.notify(); } }}
            category={w.categoryOf(d.receivingOrder.itemId)} busy={locked} pending={!!s.pendingRequestId}
            status={d.message || s.message} onRetry={() => void w.retry()}
            onClose={() => { delete d.receivingOrder; w.notify(); }}
            onEvidence={() => w.beginEvidenceForOrder()}
            onSubmit={delivery => { if (d.receivingOrder) void w.receiveOrder(d.receivingOrder, delivery); }} />}
          {d.tab === "orders" && <ShortageOrders key={snapshot.actorId + ":" + snapshot.projectId} w={w} snapshot={snapshot} />}
          {d.tab === "orders" && <SavedRackLabels w={w} labels={d.savedLabels} caption="방금 입고한 물품" />}
          {d.tab === "items" && <ItemsPanel w={w} s={snapshot} />}
          {d.tab === "receive" && !w.receivingRevoked(s) && <ReceivePanel key={snapshot.actorId + ":" + snapshot.projectId} w={w} s={snapshot}
            orderPicker={w.canWrite() && (!w.activeDocumentSaved() || w.suggestedReceiptOrderId) && !d.field.quick.open && <OrderLinkPicker key={d.receive.id}
              snapshot={snapshot} disabled={locked} suggestedId={w.suggestedReceiptOrderId}
              linked={d.intakeStage === "upload" ? undefined : d.receive.linkedOrder} receiptLines={receiptPostingValues(d.receive).lines}
              allowLink={!w.activeDocumentSaved() && d.intakeStage !== "upload"} onDismissSuggestion={() => w.dismissSuggestedReceiptOrder()}
              onLink={target => w.linkReviewedOrder(target)} onUnlink={() => { if (!w.locked()) w.change(state => { delete state.receive.linkedOrder; }); }} />} />}
          {d.tab === "scan" && <ScanPanel w={w} s={snapshot} />}
          {d.tab === "history" && <HistoryPanel w={w} s={snapshot} />}
          {d.item && w.canRegisterItem(d.item.revision) && !s.pendingRequestId && <InventoryItemDialog w={w} />}
          {d.movement && w.canWrite() && !s.pendingRequestId && <InventoryDialog title="반납·수량 정정" closeDisabled={locked}
            onClose={() => w.change(state => { state.movement = null; })}>
            <MovementEditor w={w} s={snapshot} />
            {(d.error || ["invalid", "conflict", "rejected"].includes(s.mutationOutcome ?? "")) && <p role="alert">{d.message || s.message}</p>}
          </InventoryDialog>}
          {d.tab === "quarterly" && <InventoryQuarterlyWorkspace key={[snapshot.actorId, snapshot.projectId, w.canWrite(), snapshot.auditPolicy?.manualApproval].join(":")}
            savePlacement={w.canWrite() ? (change, source) => w.saveStockItem(change, source, "quarterly") : undefined}
            snapshot={snapshot} canExport={() => w.canExportSnapshot(snapshot)} canWrite={w.canWrite()} busy={locked} onRefresh={() => w.refresh()}
            onConfirm={command => w.saveCatalogChange(command, snapshot)} />}
          {(d.tab === "items" || d.tab === "history") && workflow}
        </section>
      </div>
    </div>}
  </div>;
}
function ShortageOrders({ w, snapshot }: { w: SmartInventoryWorkspace; snapshot: InventorySnapshot }) {
  const [open, setOpen] = useState(false);
  return <details className="si-shortage-orders" open={open}
    onToggle={event => { if (event.target === event.currentTarget) setOpen(event.currentTarget.open); }}>
    <summary>수량 부족과 추가 주문</summary>
    {open && <InventoryShortageWorkspace snapshot={snapshot}
      onOrder={id => { if (w.canWrite() && !w.locked()) w.tab("orders", id); }}
      canWrite={w.canWrite()} busy={w.locked()}
      onConfirm={command => w.saveCatalogChange(command, snapshot)} onRestock={w.canReceiveWithWriteAccess() ? id => w.restockItem(id) : undefined} />}
  </details>;
}
function LabelDownloads({ w, count, caption, source, productTotal, print, single }: {
  single?: boolean;
  w: SmartInventoryWorkspace; count: number; caption: string; source: "selected" | "receipt"; productTotal?: number | null;
  print: (layout?: InventoryLabelLayout) => void;
}) {
  const [singleProducts, setSingleProducts] = useState(false);
  const includeProducts = single ? singleProducts : w.ui.includeProductLabels;
  const disabled = w.locked() || count === 0;
  return <section className="si-label-downloads" aria-label={caption + " QR 라벨"}>
    <header><strong>{caption} {count}종</strong><span>부착용 QR 포함 · A4 최대 {rackLabelsPerPage}행</span></header>
    {productTotal === null ? <p id="si-product-copy-error" role="alert">
      부착용 매수는 품목마다 1매 이상, 합계 {maxInventoryPrintItems}매 이내로 입력하세요.
    </p> : null}
    {source === "selected" && count > 0 && <p className="si-guide">
      부착용 {inventoryProductLabelLayout.labelWidthMm} × {inventoryProductLabelLayout.labelHeightMm} mm · 인쇄 전 PDF에서 배치를 확인하세요.
    </p>}
    <div className="si-actions">
      <button type="button" className="si-primary" id={source === "selected" ? "oi-print" : "si-receipt-rack-pdf"}
        disabled={disabled || (includeProducts && productTotal === null)}
        onClick={() => print(single ? includeProducts ? "rack-product" : "rack" : undefined)}>물품요약표 PDF 받기</button>
      <button type="button" id={"si-" + source + "-product-pdf"} disabled={disabled || productTotal === null}
        onClick={() => print("product")}>부착용만 받기</button>
    </div>
    <div className="si-label-extra">
      <ProductLabelOption w={w} id={"si-" + source + "-product-option"}
        local={single ? { checked: singleProducts, onChange: setSingleProducts } : undefined} />
      {productTotal != null && <span className="si-product-copy-total" role="status">
        {productTotal}매 · A4 {Math.ceil(productTotal / productLabelsPerPage)}쪽
      </span>}
    </div>
  </section>;
}

function SavedRackLabels({ w, labels, caption }: { w: SmartInventoryWorkspace; labels?: InventoryLabelInput[]; caption: string }) {
  if (!labels?.length) return null;
  return <>
    <LabelDownloads w={w} count={inventoryRackItems(labels).length} caption={caption} source="receipt"
      print={layout => void w.printLabels(labels, { layout })} />
    {w.ui.tab === "items" && <ReceivedStockLink w={w} labels={labels} />}
  </>;
}
// Keep the caller mounted. The ledger and the label directory share one print list and the same validation.
function LabelReviewDialog({ w, s, rows, singleId, onClose }: {
  w: SmartInventoryWorkspace; s: InventorySnapshot; rows: ReturnType<typeof inventoryStockRows>; singleId?: string; onClose: () => void;
}) {
  const d = w.ui, state = w.viewState(), locked = w.locked(state);
  const [singleCopies, setSingleCopies] = useState("1");
  const singleCaption = d.tab === "stock" ? "이 물품만" : "이 발주 물품만";
  const printCodes = useMemo(() => inventoryPrintCodes(s.labels), [s.labels]);
  if (!w.canReadInventory(state) || state.pendingRequestId || state.mutationOutcome === "uncertain" || d.item || d.field.panel) return null;
  const reviewItems = rows.filter(row => singleId ? row.item.id === singleId : d.labels.has(row.item.id));
  const copyCount = (id: string) => singleId ? singleCopies : d.productLabelCopies.get(id) ?? "1";
  const copies = new Map(reviewItems.map(({ item }) => [item.id, Number(copyCount(item.id))]));
  const productTotal = productLabelTotal(copies.values());
  const downloads = <LabelDownloads productTotal={reviewItems.length ? productTotal : undefined} w={w} count={reviewItems.length}
    caption={singleId ? singleCaption : "선택한 물품"} source="selected" single={!!singleId}
    print={layout => w.manualLabels(layout, copies, singleId)} />;
  const feedback = d.progress || d.message;
  return <InventoryDialog title="라벨 출력 대상 확인" wide closeDisabled={locked} onClose={onClose}>
    {singleId && <p className="si-help">기존 목록과 매수는 유지됩니다.</p>}
    {reviewItems.length > 0 ? <div className="si-table-wrap si-label-review" role="region" aria-label="선택한 물품 목록" tabIndex={0}>
      <table><caption>출력 목록 {reviewItems.length}종</caption><thead><tr>
        <th scope="col">연번</th><th scope="col">물품명·규격</th><th scope="col" className="si-label-review-stock">보유 수량</th><th scope="col" className="si-label-review-location">보관 위치</th><th scope="col">부착용 매수</th>{!singleId && <th scope="col">선택</th>}
      </tr></thead><tbody>{reviewItems.map(({ item, displayName, stock, serial }) => <tr key={item.id}>
        <td>{serial ?? "미확인"}</td><th scope="row">{displayName}{item.data.spec && <small>{item.data.spec}</small>}
          {printCodes.latest.has(item.id) && <small>QR · {printCodes.latest.get(item.id)}</small>}
          <small className="si-label-review-mobile">{stock.toLocaleString("ko-KR")} {item.data.unit} · {item.data.location || "기타 위치"}</small></th>
        <td className="si-label-review-stock">{stock.toLocaleString("ko-KR")} {item.data.unit}</td><td className="si-label-review-location">{item.data.location || "기타 위치"}</td>
        <td><input type="number" className="si-product-copies" inputMode="numeric" min={1} max={maxInventoryPrintItems} step={1}
          aria-label={displayName + " 부착용 매수"} aria-describedby={productTotal === null ? "si-product-copy-error" : undefined}
          value={copyCount(item.id)} disabled={locked}
          onChange={event => {
            if (singleId) setSingleCopies(event.target.value);
            else { d.productLabelCopies.set(item.id, event.target.value); w.notify(); }
          }} /></td>
        {!singleId && <td><button type="button" disabled={locked} aria-label={displayName + " 출력에서 제외"} onClick={() => w.selectLabel(item.id, false)}>제외</button></td>}
      </tr>)}</tbody></table>
    </div> : <p>{singleId ? "이 물품을 찾을 수 없습니다. 창을 닫고 물품을 다시 확인하세요." : "선택한 물품이 없습니다. 창을 닫고 출력할 물품을 선택하세요."}</p>}
    {downloads}
    {feedback && <p role="status" className={"si-notice" + (d.error ? " si-error" : "")}>{feedback}</p>}
  </InventoryDialog>;
}

function ItemsPanel({ w, s }: { w: SmartInventoryWorkspace; s: InventorySnapshot }) {
  const d = w.ui;
  const [showDetails, setShowDetails] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reviewLabels, setReviewLabels] = useState(d.openLabelReview ?? false);
  const singleId = typeof reviewLabels === "object" ? reviewLabels.itemId : undefined;
  useEffect(() => { delete d.openLabelReview; }, [d]);
  const columns = inventorySheetColumns(showDetails);
  const rows = useMemo(() => inventoryStockRows(s), [s]);
  const categoryByItem = new Map(s.itemMetadata.map(row => [row.itemId, row.category]));
  const categories = [...new Set(rows.map(row => categoryByItem.get(row.item.id) || "미분류"))].sort((a, b) => a.localeCompare(b, "ko"));
  const query = d.search.trim().toLocaleLowerCase("ko-KR");
  const searching = !!query;
  const searchIndex = useMemo(() => searching ? rows.map(stockSearchText) : null, [rows, searching]);
  const words = stockSearchWords(query);
  const visible = rows.filter((row, index) => {
    const { id, data } = row.item, category = categoryByItem.get(id) || "미분류";
    return (d.showInactive || data.active) && (!d.category || d.category === category) &&
      (!searchIndex || stockMatchesWords(searchIndex[index], words));
  });
  const items = sortDirectoryRows(visible.map(row => ({
    id: row.item.id, updatedAt: row.item.updatedAt, row,
    data: { name: row.displayName, status: row.item.data.active ? "active" : "inactive" },
  })), d.order === "registered" ? "name-asc" : d.order).map(display => display.row);
  if (d.order === "registered") items.sort(compareItemRegistration);
  const selected = rows.filter(row => d.labels.has(row.item.id));
  const additional = items.filter(row => !d.labels.has(row.item.id)).length;
  const allVisibleSelected = items.length > 0 && additional === 0;
  const tooMany = selected.length + additional > maxInventoryPrintItems;
  const locked = w.locked();
  const writable = w.canWrite();
  const mutating = w.viewState();
  const showDialog = !mutating.pendingRequestId && mutating.mutationOutcome !== "uncertain";
  const feedback = d.progress || d.message;
  function selectItem(id: string, checked: boolean) {
    w.selectLabel(id, checked);
  }
  function selectVisible() {
    if (locked || !allVisibleSelected && tooMany) return;
    for (const { item } of items) {
      if (allVisibleSelected) { d.labels.delete(item.id); d.productLabelCopies.delete(item.id); } else d.labels.add(item.id);
    }
    w.notify();
  }
  return <>
    <div className="si-panel-heading"><div><h2>{inventoryTabNames.items}</h2>
      <p className="si-guide">목록에서 물품을 선택해 PDF를 받으세요. {writable
        ? "QR·바코드는 ‘라벨 추가/수정’에서 연결하세요." : "실물 확인과 코드 변경에는 물품 쓰기 권한이 필요합니다."}</p>
    </div><div className="si-actions">
      <button type="button" id="si-inspect-open" disabled={locked || !writable} onClick={() => w.openFieldPanel("inspect")}>간편 실물 확인</button>
      <button type="button" id="si-label-open" disabled={locked || !writable} onClick={() => w.openFieldPanel("label")}>라벨 추가/수정</button>
    </div></div>
    {showDialog && !d.item && d.field.panel && <InventoryDialog title={d.field.panel === "inspect" ? "간편 실물 확인" : "라벨 추가/수정"} wide
      closeDisabled={locked} onClose={() => w.closeFieldPanel()}>
      <InventoryFieldPanel workspace={w} />
      {feedback && <p role="status" className={"si-notice" + (d.error ? " si-error" : "")}>{feedback}</p>}
    </InventoryDialog>}
    {reviewLabels && <LabelReviewDialog w={w} s={s} rows={rows} singleId={singleId} onClose={() => {
      setReviewLabels(false);
      requestAnimationFrame(() => document.getElementById(selected.length ? "si-label-review-open" : "oi-search")?.focus());
    }} />}
    <SavedRackLabels w={w} labels={d.savedLabels} caption="방금 입고한 물품" />
    <div className="si-label-search">
      <Field label="물품 찾기"><input id="oi-search" type="search" placeholder="물품명·고유번호·규격·보관 위치"
        value={d.search} onChange={e => w.change(state => { state.search = e.target.value; })} /></Field>
      <button type="button" aria-expanded={filtersOpen} aria-controls="si-label-filter-options" onClick={() => setFiltersOpen(!filtersOpen)}>
        필터·정렬{(d.category || d.showInactive || d.order !== "registered") && " · 적용 중"}
      </button>
    </div>
    <div id="si-label-filter-options" className="si-label-filters" hidden={!filtersOpen}>
      <Field label="분류"><select value={d.category} onChange={e => w.change(state => { state.category = e.target.value; })}>
        <option value="">전체 분류</option>{categories.map(category => <option key={category}>{category}</option>)}
      </select></Field>
      <Field label="정렬"><select value={d.order} onChange={e => w.change(state => { state.order = e.target.value as UIState["order"]; })}>
        <option value="registered">등록순</option><option value="name-asc">가나다순</option><option value="name-desc">가나다 역순</option>
        <option value="updated-new">수정일 최신순</option><option value="updated-old">수정일 오래된순</option><option value="status">상태순</option>
      </select></Field>
      <label className="si-check"><input type="checkbox" checked={d.showInactive}
        onChange={e => w.change(state => { state.showInactive = e.target.checked; })} />보관 이력 포함</label>
    </div>
    <div className="si-label-selection">
      <div className="si-label-selection-tools">
        <button type="button" disabled={locked || !items.length || !allVisibleSelected && tooMany}
          onClick={selectVisible}>{allVisibleSelected ? "검색 결과 선택 해제" : "검색 결과 모두 선택"}</button>
        <InventorySheetColumnToggle expanded={showDetails} onChange={setShowDetails} id="si-items-columns" />
      </div>
      <button type="button" className="si-primary si-label-review-action" id="si-label-review-open" aria-haspopup="dialog"
        disabled={!selected.length || locked} onClick={() => {
          setReviewLabels(true);
          // Fetch without executing the PDF code until a print is confirmed.
          preparePrintFontEngine();
        }}>
        출력 대상 확인 <span>{selected.length}종</span>
      </button>
    </div>
    {tooMany && <p role="status" className="si-help">한 번에 {maxInventoryPrintItems}종까지 출력합니다. 검색 범위를 좁혀 주세요.</p>}
    <div className="si-table-wrap si-label-catalog" data-expanded={showDetails} role="region" aria-label={inventoryTabNames.items + " 표"} tabIndex={0}>
      <table className="si-stock-sheet"><caption>검색 결과 {items.length}종</caption><thead><tr>
        <th scope="col" className="si-label-choice">선택</th><StockSheetHeadings columns={columns} />
        <th scope="col" className="si-label-inspection">마지막 검수일</th><th scope="col" className="si-label-record">상태·수정</th>
      </tr></thead><tbody>{items.map(row => {
        const { item, stock } = row, { data } = item;
        const low = data.active && stock < data.minimumQuantity;
        const checked = d.labels.has(item.id);
        const disabled = locked || !checked && selected.length >= maxInventoryPrintItems;
        const checkboxId = "si-print-item-" + item.id;
        return <tr key={item.id} data-selected={checked}>
          <td className="si-label-choice"><label><input id={checkboxId} type="checkbox" aria-label={row.displayName + " 라벨 선택"}
            checked={checked} disabled={disabled} onChange={e => selectItem(item.id, e.target.checked)} /></label></td>
          <StockSheetCells row={row} columns={columns} nameContent={<label htmlFor={checkboxId} className="si-label-item-name">{row.displayName}
              <small>{data.kind === "loan" ? "대여품" : "소모품"}{data.spec && <span className="si-label-mobile-spec"> · {data.spec}</span>}</small>
            </label>}
            quantity={<div className="si-item-stock"><strong className={low ? "si-stock-low" : ""}>{stock.toLocaleString("ko-KR")} {data.unit}</strong>
              <small>최소 {data.minimumQuantity}{data.kind === "loan" ? " · 미반납 " + itemLoanBalance(s.operations, item.id) : ""}</small></div>} />
          <td className="si-inspection-date si-label-inspection">{inspectionDate(row.lastCheckedAt)}</td>
          <td className="si-label-record"><span className={"si-badge " + (!data.active ? "si-muted" : low ? "si-warning" : "")}>{!data.active ? "보관 이력" : low ? "수량 부족" : "사용"}</span>
            <button disabled={w.locked() || !writable} onClick={() => w.newItem(item)}>수정</button></td>
        </tr>;
      })}{!items.length && <tr><td colSpan={columns.length + 3}><div className="si-empty"><strong>조건에 맞는 물품이 없습니다.</strong>
        {query || d.category ? <button type="button" onClick={() => w.change(state => { state.search = ""; state.category = ""; })}>검색 조건 지우기</button>
          : <button type="button" disabled={w.locked() || !writable} onClick={() => w.tab("receive")}>물품 등록 열기</button>}
      </div></td></tr>}</tbody></table>
    </div>
    <details className="si-label-templates">
      <summary>빈 양식 PDF</summary>
      <div className="si-actions">
        <button type="button" id="si-empty-rack-pdf" disabled={w.locked()}
          onClick={() => void w.printLabels([], { layout: "rack", blankTemplate: true })}>스피드랙 요약표 빈 양식</button>
        <button type="button" id="si-empty-product-pdf" disabled={w.locked()}
          onClick={() => void w.printLabels([], { layout: "product", blankTemplate: true })}>제품 부착용 빈 양식 ({productLabelsPerPage}칸)</button>
      </div>
    </details>
  </>;
}
function InventoryItemDialog({ w }: { w: SmartInventoryWorkspace }) {
  return <InventoryDialog title={w.ui.item?.revision ? "물품 정보 수정" : "새 물품 등록"} wide closeDisabled={w.locked()}
    onClose={() => w.change(state => { state.item = null; })}>
    <ItemEditor w={w} />
    {(w.ui.error || ["invalid", "conflict", "rejected"].includes(w.viewState().mutationOutcome ?? "")) && <p role="alert" className="si-notice si-error">{w.ui.message || w.viewState().message}</p>}
  </InventoryDialog>;
}
function ItemEditor({ w }: { w: SmartInventoryWorkspace }) {
  const d = w.ui.item!;
  const text = (key: "name" | "spec" | "unit" | "location" | "notes", label: string, required = false) => <Field label={label}><input id={"oi-item-" + key} required={required} value={d.data[key]} maxLength={key === "notes" ? 1000 : 200} onChange={e => w.change(x => { x.item!.data[key] = e.target.value; })} /></Field>;
  return <section className="si-editor" aria-label="물품 수정"><form id="oi-item-form" onSubmit={e => { e.preventDefault(); void w.saveItem(); }}><fieldset disabled={w.locked() || !w.canRegisterItem(d.revision)}><div className="si-form-grid">{text("name", "물품명", true)}{text("spec", "규격")}<InventoryCategoryEditor parts={d.editedCategory ?? parseInventoryCategory(d.category)} metadata={w.snapshot()?.itemMetadata ?? []} onChange={parts => w.change(x => { x.item!.editedCategory = parts; })} />{text("unit", "단위", true)}<Field label="물품 구분"><select id="oi-item-kind" value={d.data.kind} onChange={e => w.change(x => { x.item!.data.kind = e.target.value as OpsItem["kind"]; })}><option value="consumable">소모품</option><option value="loan">대여품</option></select></Field>{text("location", "보관 위치")}<Field label="최소 수량"><input id="oi-item-minimumQuantity" type="number" min={0} max={1000000} required value={d.data.minimumQuantity} onChange={e => w.change(x => { x.item!.data.minimumQuantity = Number(e.target.value); })} /></Field><Field label="사용 상태"><select id="oi-item-active" value={String(d.data.active)} onChange={e => w.change(x => { x.item!.data.active = e.target.value === "true"; })}><option value="true">사용</option><option value="false">보관 이력만 유지</option></select></Field>{text("notes", "메모")}</div><p className="si-help">보유 수량은 입고·배부·반납 기록에서 계산합니다. 기존 기록을 지우지 않습니다.</p><div className="si-actions"><button className="si-primary" type="submit">{d.revision ? "수정 저장" : "물품 등록"}</button><button type="button" onClick={() => w.change(x => { x.item = null; })}>작성 닫기</button></div></fieldset></form></section>;
}
function EvidenceImportPanel({ w, stage }: { w: SmartInventoryWorkspace; stage: IntakeStage }) {
  const originalInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null), depth = useRef(0), fileList = useRef<HTMLUListElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null), albumInput = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const d = w.ui, blocked = !w.canPrepareEvidence();
  function selectFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (files.length) {
      if (event.currentTarget.accept.startsWith("image/")) void w.choosePhotoFiles(files);
      else w.chooseFiles(files);
    }
  }
  const active = d.documents.find(row => row.id === d.activeDocumentId);
  const original = active && active.status !== "saved" && supportsRegion(active.file) && !d.pendingEvidenceOrderId ? active : undefined;
  const preparing = stage === "upload";
  const localRead = primaryReadState(d);
  const provisional = !active && !!d.receive.pendingGptSignature;
  const attachOriginal = (files: readonly File[]) => {
    if (files.length) w.chooseFiles(files, [], true);
  };
  useEffect(() => {
    if (blocked) { setCameraOpen(false); return; }
    const paste = (event: ClipboardEvent) => {
      if (!event.clipboardData || event.defaultPrevented || !w.canPrepareEvidence()) return;
      const target = event.target instanceof Element ? event.target : document.activeElement;
      const sourceBox = target?.id === "oi-sheet-text";
      const openDialog = target?.closest("dialog,[role=dialog]");
      if (openDialog && !openDialog.contains(input.current)) return;
      if (!sourceBox && target?.closest("input:not([type=file]),textarea,select,[contenteditable],[role=textbox]")) return;
      const editor = input.current?.closest(".si-app");
      if (!editor?.isConnected || (target && target !== document.body && target !== document.documentElement && !editor.contains(target))) return;
      try {
        const { files, text } = evidenceFromPaste(event.clipboardData);
        if (!files.length && !text.trim()) return;
        // A text fragment inside an existing source editor is a normal text edit.
        if (sourceBox && d.sheet && !files.length && !/[\n\r\t]/u.test(text)) return;
        event.preventDefault();
        const selected = d.documents.find(row => row.id === d.activeDocumentId);
        if (!sourceBox && !files.length && !selected && !d.pendingEvidenceOrderId && d.intakeStage !== "confirm" &&
            /^\s*#대조\s/mu.test(text)) {
          if (d.unboundGptInput?.trim() && d.unboundGptInput.trim() !== text.trim()) {
            w.say("작성 중인 GPT 결과를 먼저 확인하세요.", true); return;
          }
          try { w.applyGptTable(null, text); }
          catch (error) { w.say((error as Error).message, true); }
          return;
        }
        if (!sourceBox && !files.length && selected && selected.status !== "saved" && supportsRegion(selected.file) &&
            d.intakeStage !== "confirm" && !d.pendingEvidenceOrderId && (selected.status === "attached" || selected.gptApplied ||
              /(?:물품명|품명|제품명|상품명)[^\r\n]*(?:\t|,|\|)\s*수량/u.test(text))) {
          if (selected.gptInput?.trim() && selected.gptInput.trim() !== text.trim()) {
            w.say("입력 중인 GPT 표를 먼저 확인하세요.", true);
            return;
          }
          try { w.applyGptTable(selected.id, text); }
          catch (error) { w.say((error as Error).message, true); }
          return;
        }
        w.pasteEvidence(files, text);
      } catch (error) {
        event.preventDefault();
        w.say(clipboardFailure(error), true);
      }
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [w, d, blocked]);

  const upload = (
    <div id="si-evidence-dropzone" role="group" aria-label="증빙 파일 끌어 놓기" aria-describedby="si-evidence-help" tabIndex={blocked ? -1 : 0} className="si-upload" data-upload-disabled={blocked} data-drag-active={d.dragActive}
      onKeyDown={event => {
        if (event.target !== event.currentTarget || !["Enter", " "].includes(event.key) || blocked) return;
        event.preventDefault();
        input.current?.click();
      }}
      onDragEnter={event => { event.preventDefault(); if (event.dataTransfer.types.includes("Files") && !blocked) { depth.current++; d.dragActive = true; w.notify(); } }}
      onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = blocked ? "none" : "copy"; }}
      onDragLeave={event => { event.preventDefault(); depth.current = Math.max(0, depth.current - 1); if (!depth.current) { d.dragActive = false; w.notify(); } }}
      onDrop={event => { event.preventDefault(); event.stopPropagation(); depth.current = 0; d.dragActive = false; const files = Array.from(event.dataTransfer.files); if (!files.length) w.say("웹 주소 대신 실제 파일을 끌어 놓아 주세요.", true); else w.chooseFiles(files); }}>

      <strong id="si-evidence-heading">{preparing ? "이 기기에서 검수표 자동 작성" : "증빙 파일 추가"}</strong>
      <div className="si-evidence-sources" role="group" aria-label="증빙 가져오기" aria-describedby="si-evidence-heading si-evidence-help">
        <button className={"si-evidence-source-action" + (preparing ? " si-primary" : "")} type="button" disabled={blocked} onClick={() => input.current?.click()}>
          <WorkflowActionIcon icon="folder" /> 문서 파일 선택
        </button>
        <button className="si-evidence-source-action" type="button" disabled={blocked}
          onClick={() => { if (usesNativePhotoCamera()) cameraInput.current?.click(); else setCameraOpen(true); }}>
          <WorkflowActionIcon icon="camera" /> 사진 찍기
        </button>
        <button className="si-evidence-source-action" type="button" disabled={blocked} onClick={() => albumInput.current?.click()}>
          <WorkflowActionIcon icon="gallery" /> 앨범에서 가져오기
        </button>
      </div>
      <span id="si-evidence-help">
        {preparing && <span className="si-evidence-local">직접 입고를 확정해야 재고가 바뀝니다.</span>}
        여기로 파일을 끌어 놓을 수 있습니다. PDF, JPG, PNG, WebP, Excel, CSV
      </span>
      <input ref={cameraInput} id="si-evidence-camera-file" hidden type="file" aria-label="촬영한 사진 파일"
        accept="image/*" capture="environment" disabled={blocked} onChange={selectFiles} />
      <input ref={albumInput} id="si-evidence-album-file" hidden type="file" multiple aria-label="앨범 사진 파일"
        accept="image/jpeg,image/png,image/webp" disabled={blocked} onChange={selectFiles} />
      <input ref={input} id="oi-receipt-file" hidden type="file" multiple aria-label="영수증·거래명세서 파일" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.webp"
        disabled={blocked} onChange={selectFiles} />
      {cameraOpen && !blocked && <EvidencePhotoCamera onClose={() => setCameraOpen(false)}
        onAlbum={() => { setCameraOpen(false); albumInput.current?.click(); }}
        onPhoto={photo => { setCameraOpen(false); void w.choosePhotoFiles([photo]); }} />}
    </div>
  );
  const gptPanel = stage !== "confirm" && (preparing || original || provisional || !active && !!d.unboundGptInput) && !active?.regionResult &&
    <ReceiptGptPanel key={original?.id ?? "no-file"} filename={original?.file.name} compact={!preparing}
      disabled={!!w.evidenceBlockReason(true) || !!original?.draft.evidenceId}
      canApply={!blocked && (!!original || !active && !d.pendingEvidenceOrderId) && !d.receive.linkedOrder && !d.receive.evidenceId}
      value={(original ? original.gptInput : d.unboundGptInput) ?? ""}
      onChange={value => {
        if (w.ui !== d || w.evidenceBlockReason(true) || original && d.activeDocumentId !== original.id) return;
        if (original) { original.gptInput = value; original.draft.confirmed = false; }
        else { d.unboundGptInput = value; d.receive.confirmed = false; }
        w.notify();
      }}
      onApply={text => w.ui === d && w.applyGptTable(original?.id ?? null, text)} />;
  const chooser = <div className="si-original-drop"
    onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = blocked ? "none" : "copy"; }}
    onDrop={event => { event.preventDefault(); if (!blocked) attachOriginal(Array.from(event.dataTransfer.files)); }}>
    <input type="file" id="si-gpt-file" aria-label="GPT 검수용 원본 PDF 또는 사진" ref={originalInput} hidden multiple={!provisional}
      accept=".pdf,.jpg,.jpeg,.png,.webp" disabled={blocked}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        attachOriginal(files);
      }} />
    <button type="button" className={provisional ? "si-primary" : ""} id="si-gpt-choose" disabled={blocked} onClick={() => originalInput.current?.click()}>
      <WorkflowActionIcon icon="folder" />{provisional ? "검수표에 원본 연결" : original ? "원본 추가" : "원본 미리 연결"}</button>
    <span>{original ? <>연결한 원본 · <strong>{original.file.name}</strong></> : provisional ? "같은 PDF나 사진을 선택하면 수정한 표가 유지됩니다." : "원본은 검수표를 만든 뒤에 연결해도 됩니다."}</span>
  </div>;
  const sourceTools = original && <div className="si-gpt-source-tools">
    <details key={original.id} onToggle={event => setShowOriginal(event.currentTarget.open)}>
      <summary>원본 보기</summary>
      {showOriginal && <ReceiptSourcePreview file={original.file} />}
    </details>
    {original.status === "attached" && <button type="button" id="si-gpt-ocr" disabled={blocked}
      onClick={() => void w.recognize()}>이 원본을 사이트 OCR로 읽기</button>}
  </div>;
  return <>
    {preparing && !original && upload}
    {preparing && <section className="si-gpt-start" aria-label="기존 품목표 가져오기">
      <strong>이미 작성한 품목표가 있나요?</strong>
      {gptPanel}
      {chooser}
    </section>}
    {d.documents.length > 0 && <section className="si-evidence-queue" aria-label="문서별 입고 검수 초안">
      <ul ref={fileList} aria-label="증빙 파일 목록">{d.documents.map(row => <li key={row.id} data-active={row.id === d.activeDocumentId}>
        <button type="button" className="si-evidence-select" aria-label={row.file.name + " 문서 선택"} aria-pressed={row.id === d.activeDocumentId} disabled={blocked} onClick={() => w.activateDocument(row.id)}><strong>{row.file.name}</strong><span>{evidenceStatusLabels[row.status]} · {Math.max(1, Math.ceil(row.file.size / 1024)).toLocaleString("ko-KR")}KB{row.status === "ready" || row.status === "saved" ? " · " + row.draft.lines.length + "품목" : ""}</span></button>
        <button type="button" className="si-evidence-remove" aria-label={row.file.name + " 파일 목록에서 제거"}
          title={row.file.name + " 파일 목록에서 제거"} disabled={!w.canRemoveDocument(row.id)} onClick={() => {
            if (!w.removeDocument(row.id)) return;
            requestAnimationFrame(() => {
              const next = fileList.current?.querySelector<HTMLButtonElement>("button.si-evidence-select[aria-pressed=true]:not(:disabled)") ??
                fileList.current?.querySelector<HTMLButtonElement>("button.si-evidence-select:not(:disabled)") ??
                document.getElementById("si-intake-step-" + w.ui.intakeStage);
              next?.focus({ preventScroll: true });
            });
          }}><span aria-hidden="true">×</span></button>
        {row.status === "error" && row !== localRead?.row && <p className="si-evidence-error">{row.message}</p>}
      </li>)}</ul>
    </section>}
    {preparing && sourceTools}
    {(!preparing || d.documents.length > 0) && <details className="si-evidence-manager" open={d.documents.length > 1 || !localRead && (!!d.readingDocumentId || active?.status === "error") || undefined}>
      <summary>증빙 파일 관리</summary>
      {(!preparing || !!original) && upload}
      <div className="si-actions">
        {!preparing && w.canReceiveWithWriteAccess() && <button type="button" id="si-quick-open" disabled={blocked || !!w.suggestedReceiptOrderId} onClick={() => w.openQuickReceive()}>간편 물품 등록</button>}
        <button type="button" disabled={blocked} aria-pressed={!d.activeDocumentId} onClick={() => w.activateDocument(null)}>수기 입력 초안</button>
        {!localRead && active && active.status !== "attached" && active.status !== "saved" && <button id="oi-run-ocr" type="button" disabled={blocked} onClick={() => void w.recognize()}>문서 다시 읽기</button>}
        {!localRead && d.readingDocumentId && <button id="si-cancel-evidence" type="button" onClick={() => w.cancelRecognition()}>문서 읽기 취소</button>}
      </div>
    </details>}
    {!preparing && provisional && chooser}
    {!preparing && gptPanel && <div className="si-gpt-review">{gptPanel}{original?.gptApplied && sourceTools}</div>}
  </>;
}
function EvidenceAmounts({ draft }: { draft: ReceiveDraft }) {
  const evidence = draft.evidence; if (!evidence) return null;
  const amount = (value: number | null) => value === null ? "미확인" : money(value);
  const { total: proposed, unpriced: unknown, count } = receiptReviewTotal(draft.lines);
  const format = { coupang: "쿠팡 명세서", barozon: "바로존 명세서", table: "표 자료", receipt: "영수증" };
  return <section className="si-evidence-amounts" id="si-evidence-amounts" aria-label="증빙 금액 대조">
    <div className="si-row-heading"><h3>{format[evidence.format]} · 원문 금액 대조</h3><span className={"si-badge " + (evidence.reconciliation === "matched" ? "" : "si-warning")}>{evidence.reconciliation === "matched" ? "최초 판독 · 원문 합계 일치" : evidence.reconciliation === "mismatch" ? "원문 합계 차이 · 확인 필요" : "원문 합계 대조 보류"}</span></div>
    <dl><div><dt>문서 합계</dt><dd>{amount(evidence.documentAmount)}</dd></div><div><dt>원문 상품 금액 합계</dt><dd>{amount(evidence.itemAmount)}</dd></div>{evidence.orderAmount != null && <div><dt>원문 주문합계</dt><dd>{amount(evidence.orderAmount)}</dd></div>}
      {evidence.supplyAmount != null && <div><dt>원문 공급가</dt><dd>{amount(evidence.supplyAmount)}</dd></div>}
      {evidence.exemptAmount != null && <div><dt>원문 면세금액</dt><dd>{amount(evidence.exemptAmount)}</dd></div>}
      <div><dt>원문 세액</dt><dd>{amount(evidence.taxAmount)}</dd></div><div><dt>배송비</dt><dd>{amount(evidence.shippingAmount)}</dd></div><div><dt>할인</dt><dd>{amount(evidence.discountAmount)}</dd></div><div><dt>현재 검수 금액 합계</dt><dd>{unknown === count ? "미확인" : money(proposed)}{unknown > 0 && <small>금액 미확인 {unknown}행 제외</small>}</dd></div></dl>
    {unknown === 0 && evidence.itemAmount !== null && proposed !== evidence.itemAmount &&
      <p className="si-warning" role="status">현재 검수 금액과 원문 상품 금액의 차이는 {money(Math.abs(proposed - evidence.itemAmount))}입니다. 할인·세금과 수정한 수량·단가를 확인하세요.</p>}
    <p>배송비·할인·세액은 원문 대조 정보이며 입고 품목으로 추가하지 않습니다. 원문 금액과 아래에서 수정한 수량·단가를 함께 확인하세요.</p>
    {evidence.warnings.length > 0 && <ul>{evidence.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
  </section>;
}
function VendorItemLink({ w, line }: { w: SmartInventoryWorkspace; line: ReceiptLine }) {
  const draft = w.ui.receive, source = line.vendorSource, scope = w.activeInventoryScope();
  if (!source || !scope || !draft.vendor.trim() || draft.linkedOrder) return null;
  const items = w.snapshot()?.operations.items ?? [];
  const codes = draft.lines.map(row => row.evidence?.productCode);
  const candidateId = receiptVendorCandidate(scope, draft.vendor, source, codes, items);
  const candidate = candidateId && items.find(item => item.id === candidateId);
  const selected = line.itemId && items.find(item => item.id === line.itemId);
  return <>
    {candidate && candidate.id !== line.itemId && <div className="si-review-next">
      <span>이 거래처의 코드 {source.productCode}에 지난번 연결한 물품 · {inventoryPackageName(candidate.data.name, candidate.data.spec)}{candidate.data.location && " · " + candidate.data.location}</span>
      <button type="button" onClick={() => w.selectReceiptItem(line.key, candidate.id)}>이 물품 연결</button>
    </div>}
    {selected && selected.id !== candidateId && receiptVendorCanRemember(scope, draft.vendor, source, codes, selected) &&
      <label className="si-check"><input type="checkbox"
        checked={line.rememberLink?.itemId === selected.id && line.rememberLink.vendor === draft.vendor}
        onChange={event => {
          if (event.target.checked) line.rememberLink = { vendor: draft.vendor, itemId: selected.id };
          else delete line.rememberLink;
          w.notify();
        }} />입고 확정 후 이 기기에서 거래처 코드 {source.productCode}로 이 물품을 다시 찾기</label>}
  </>;
}

function EvidenceLineFacts({ evidence }: { evidence?: InventoryLineEvidence }) {
  if (!evidence) return null;
  const source = evidence.source;
  return <aside className="si-evidence-line" aria-label="이 품목의 원문 근거"><p><strong>원문 위치</strong> {source.sheet ? source.sheet + " · " : ""}{source.page ? source.page + "쪽 · " : ""}{source.row}행{source.printedNumber && <> · 원문 연번 {source.printedNumber}</>}{evidence.productCode && <> · 원본 코드 <code>{evidence.productCode}</code></>}</p>
    <p><span>원문 행 금액: {evidence.lineAmount === null ? "미확인" : money(evidence.lineAmount)}</span><span>{evidence.amountBasis === "tax-included" ? "부가세 포함" : evidence.amountBasis === "tax-excluded" ? "부가세 별도" : "세금 포함 여부 미확인"}</span><span>{evidence.unitPriceSource === "derived" ? "추출 단가: 원문 행 금액 ÷ 원문 수량으로 계산한 제안" : evidence.unitPriceSource === "explicit" ? "추출 단가: 원문 표기" : "단가 미확인"}</span></p>
    {(evidence.supplyAmount !== null || evidence.taxAmount !== null) && <p>원문 공급가액 {evidence.supplyAmount === null ? "미확인" : money(evidence.supplyAmount)} · 원문 세액 {evidence.taxAmount === null ? "미확인" : money(evidence.taxAmount)}</p>}
    {evidence.warnings.length > 0 && <ul>{evidence.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
  </aside>;
}
function CandidateNumber({ value, field, index, disabled, unread, onChange }: {
  value: number | null; field: "단가" | "수량"; index: number; disabled: boolean; unread: boolean;
  onChange: (value: number | null) => void;
}) {
  const unreadId = "si-region-" + index + "-" + (field === "수량" ? "quantity" : "price") + "-unread";
  return <><input type="number" inputMode="numeric" step={1} min={field === "수량" ? 1 : 0}
    max={field === "수량" ? 1000000 : 10000000000} disabled={disabled} value={value ?? ""}
    aria-label={String(index + 1) + "행 " + field} placeholder="미확인"
    aria-invalid={unread || undefined} aria-describedby={unread ? unreadId : undefined}
    onFocus={event => event.currentTarget.select()} onChange={event => {
      const amount = event.currentTarget.valueAsNumber;
      onChange(Number.isFinite(amount) ? amount : null);
    }} />
    {unread && <small id={unreadId} className="si-receipt-unread">원문에서 읽지 못함</small>}</>;
}

function EvidenceRegionReview({ w, document, open, setOpen }: {
  w: SmartInventoryWorkspace; document: EvidenceDocument; open: boolean; setOpen: (value: boolean) => void;
}) {
  const [editingName, setEditingName] = useState<number | null>(null);
  if (!w.options.readEvidenceRegion || document.status === "saved" || !supportsRegion(document.file)) return null;
  const candidate = document.regionResult;
  const blocked = !w.canPrepareEvidence();
  const current = () => w.mounted && w.ui.tab === "receive" && w.ui.activeDocumentId === document.id &&
    w.ui.documents.includes(document) && document.regionResult === candidate && w.canPrepareEvidence();
  const hasGrid = candidate?.preview.sourceTables?.some(table => table.rows.length);
  const canApply = !blocked && !document.draft.linkedOrder && !document.sourceGrid?.groups.some(group => group.pending);
  const finish = (action: "replace" | "append" | "merge" | "discard", selected?: InventoryReceiptLine[]) => {
    if (!current()) return false;
    const keys = new Set(document.draft.lines.map(line => line.key));
    w.finishRegion(document.id, action, selected);
    if (!document.regionResult) {
      setEditingName(null);
      setOpen(false);
      requestAnimationFrame(() => {
        if (w.ui.receive !== document.draft || w.ui.activeDocumentId !== document.id) return;
        const added = document.draft.lines.find(line => !keys.has(line.key));
        const dom = window.document;
        const focus = added && (dom.getElementById("si-line-" + added.key + "-name") ??
          dom.getElementById("si-line-" + added.key + "-details"));
        (focus || dom.getElementById(action === "discard" ? "si-read-table" : "si-receipt-heading"))?.focus();
      });
      return true;
    }
    if (selected && w.ui.error) throw new Error(w.ui.message);
    return false;
  };
  const plan = candidate && receiptMergePlan(document.draft.lines, candidate.preview.lines);
  const choices = candidate && plan && tableReadings(document.draft.lines, candidate.preview.lines, plan);
  if (candidate) return <section className="si-region-result" id="si-region-result" aria-label="영역 판독 결과" tabIndex={-1}>
    <div className="si-row-heading">
      <h3>{candidate.region.page}쪽 {candidate.preview.lines.length ? "영역에서 읽은 품목 " + candidate.preview.lines.length + "행" : "선택 영역 · 품명 열 확인"}</h3>
      <button type="button" id="si-region-discard" disabled={blocked} onClick={() => finish("discard")}>결과 닫기</button>
    </div>
    <ReceiptRegionExcerpt file={document.file} region={candidate.region} />
    {plan && plan.overlaps.length > 0 && <div className="si-receipt-plan" aria-label="기존 초안과 비교">
      <strong>겹침 가능 {plan.overlaps.length}행 · 새 위치 {plan.additions.length}행</strong>
      <p>기존 값과 확인 내역은 그대로 두고, 겹치지 않는 행만 합칩니다.</p>
      {!!choices?.length && <p>기존 초안의 {choices.length}칸은 새 표의 후보를 따로 제시합니다. 확인 전에는 값을 바꾸지 않습니다.</p>}
      {plan.overlaps.some(match => match.changed.length || match.repeated || match.previous.length > 1) &&
        <details><summary>다르게 읽힌 값과 중복 후보</summary><ul>
          {plan.overlaps.map(({ next, previous, changed, repeated }) => {
            if (!changed.length && !repeated && previous.length === 1) return null;
            const proposal = candidate.preview.lines[next];
            return <li key={next}><strong>새 표 {next + 1}행 · {proposal.name || "물품명 미확인"}</strong>
              {repeated && <p>선택한 표 안에서도 위치가 겹칩니다.</p>}
              {previous.map(i => <div key={i}>기존 {i + 1}행 · {document.draft.lines[i].name || "물품명 미확인"}
                {changed.map(field => <p key={field}>{probeLabels[field]} · 기존 {document.draft.lines[i][field] || "미확인"} / 새 표 {proposal[field] ?? "미확인"}</p>)}
              </div>)}</li>;
          })}
        </ul></details>}
      <button type="button" id="si-region-merge"
        disabled={!canApply || !!candidate.sourcePending} onClick={() => finish("merge")}>
        {plan.additions.length ? "새 위치 " + plan.additions.length + "행만 합치기" : choices?.length ? "초안 유지 · 새 후보 확인" : "대조 완료 · 기존 초안 유지"}
      </button>
    </div>}
    <ReceiptRegionSourceSheet candidate={candidate} page={candidate.region.page} filename={document.file.name}
      date={candidate.preview.date || document.draft.date} disabled={!canApply} current={current} notify={() => w.notify()}
      allowReplace={document.draft.lines.some(line => !!line.name || !!line.raw)}
      onApply={(selected, replace) => finish(replace ? "replace" : "merge", selected)} />
    {!hasGrid && candidate.preview.lines.length > 0 && <div className="si-table-wrap si-region-grid"><table><caption>임시 품목표</caption>
      <thead><tr><th scope="col">행</th><th scope="col">품명·규격</th><th scope="col">단가</th><th scope="col">수량·단위</th><th scope="col">계산 금액</th></tr></thead>
      <tbody>{candidate.preview.lines.map((line, index) => <tr key={index}><th scope="row">{index + 1}</th><td>{editingName === index
        ? <input autoFocus aria-label={String(index + 1) + "행 품명 수정"} maxLength={200} disabled={blocked || !!candidate.sourcePending} value={line.name}
            onFocus={event => event.currentTarget.select()}
            onChange={event => { line.name = event.target.value; w.notify(); }}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur(); }}
            onBlur={() => setEditingName(null)} />
        : <button type="button" className="si-region-name" disabled={blocked || !!candidate.sourcePending} aria-label={String(index + 1) + "행 품명 수정 · " + line.name}
            onClick={() => setEditingName(index)}>{line.name || "품명 입력"}</button>}
          <input type="text" aria-label={String(index + 1) + "행 규격 수정"} placeholder="규격" maxLength={200}
            disabled={blocked || !!candidate.sourcePending} value={line.spec} onChange={event => {
              const name = receiptNameBeforeSpecEdit(line.name, line.spec);
              line.spec = event.target.value;
              line.name = inventoryPackageName(name, line.spec);
              w.notify();
            }} />
          {receiptValueUnread(line.evidence, "name", line.name) && <small className="si-receipt-unread">물품명을 읽지 못함</small>}
          {receiptValueUnread(line.evidence, "spec", line.spec) && <small className="si-receipt-unread">규격을 읽지 못함</small>}
          {line.evidence && <small>{line.evidence.source.sheet || (line.evidence.source.page ? line.evidence.source.page + "쪽" : "")} 원문 {line.evidence.source.row}행{line.evidence.source.printedNumber && " · 원문 연번 " + line.evidence.source.printedNumber}{line.evidence.productCode && " · 코드 " + line.evidence.productCode}</small>}</td>
        <td><CandidateNumber field="단가" index={index} disabled={blocked || !!candidate.sourcePending} value={line.unitPrice} unread={receiptValueUnread(line.evidence, "unitPrice", line.unitPrice)}
          onChange={value => { line.unitPrice = value; w.notify(); }} /></td>
        <td><CandidateNumber field="수량" index={index} disabled={blocked || !!candidate.sourcePending} value={line.quantity} unread={receiptValueUnread(line.evidence, "quantity", line.quantity)}
          onChange={value => { line.quantity = value; w.notify(); }} />{line.unit && <small> {line.unit}</small>}</td>
        <td>{line.quantity != null && line.unitPrice != null && Number.isSafeInteger(line.quantity * line.unitPrice) ? money(line.quantity * line.unitPrice) : "미확인"}
          {line.evidence?.lineAmount != null ? <small>원본 {money(line.evidence.lineAmount)}</small>
            : receiptValueUnread(line.evidence, "lineAmount", null) && <small className="si-receipt-unread">원문 금액을 읽지 못함</small>}</td></tr>)}</tbody></table></div>}
    {candidate.preview.evidence && (candidate.preview.evidence.documentAmount != null || candidate.preview.evidence.discountAmount != null) &&
      <p aria-label="선택 영역 원문 금액"><strong>선택 영역에서 읽은 금액</strong>
        {candidate.preview.evidence.discountAmount != null && <> · 할인 {money(candidate.preview.evidence.discountAmount)}</>}
        {candidate.preview.evidence.documentAmount != null && <> · 결제 합계 {money(candidate.preview.evidence.documentAmount)}</>}
      </p>}
    {!hasGrid && <div className="si-actions">
      <button type="button" id="si-region-replace" disabled={!canApply || !!plan?.overlaps.some(match => match.repeated)} onClick={() => finish("replace")}>품목 행 교체</button>
      <button type="button" className="si-primary" id="si-region-append" disabled={!canApply || !!plan?.overlaps.length} onClick={() => finish("append")}>품목 행 추가</button>
    </div>}
  </section>;
  if (open) return <ReceiptRegionEditor file={document.file} disabled={blocked} requireSelection
    regionForPage={page => document.tableRegions?.[page]} onRead={region => void w.recognizeDocumentRegion(document.id, region)} onClose={() => {
    if (document.readingRegion && w.ui.readingDocumentId === document.id) w.cancelRecognition();
    setOpen(false);
  }} />;
  return null;
}

// Keep document controls next to the active status. Region rescans keep their own controls.
function primaryReadState(d: UIState) {
  if (d.tab !== "receive" || d.intakeStage === "confirm") return;
  const row = d.documents.find(entry => entry.id === (d.readingDocumentId ?? d.activeDocumentId));
  if (!row || row.readingRegion) return;
  if (row.status === "reading" && d.readingDocumentId === row.id) return { row, reading: true };
  if (!d.localBusy && (row.status === "error" || row.status === "queued")) return { row, reading: false };
}

function ReceiptReadStatus({ w, state }: { w: SmartInventoryWorkspace; state: NonNullable<ReturnType<typeof primaryReadState>> }) {
  const { row, reading } = state;
  const cancelled = !reading && row.message === cancelledRead;
  const failed = !cancelled && row.status === "error";
  const retry = useRef<{ id: string; time: number; x: number; y: number } | undefined>(undefined);
  return <div className="si-receipt-feedback" id="si-reader-status" tabIndex={-1} data-error={failed || undefined}>
    <div role="status" aria-atomic="true" id={failed && w.ui.message === row.message ? "si-notice" : undefined}>
      <strong>{reading ? "내장 판독 중" : failed ? "판독 실패" : cancelled ? "판독 취소" : "판독 대기"}</strong>
      {!reading && w.ui.documents.length > 1 && <p>{row.file.name}</p>}
      <p className={failed ? "si-evidence-error" : undefined}>{reading ? w.ui.progress || row.file.name : row.message}</p>
    </div>
    {reading ? <button key="cancel" id="si-cancel-evidence" type="button" onClick={event => {
        // The retry button just occupied this spot. A second tap must not cancel its own request.
        const last = retry.current;
        if (event.detail && last?.id === row.id && event.timeStamp - last.time < 450 &&
            Math.hypot(event.clientX - last.x, event.clientY - last.y) < 24) return;
        if (w.ui.readingDocumentId === row.id) w.cancelRecognition();
      }}>문서 읽기 취소</button>
      : <button key="retry" id="oi-run-ocr" type="button" className="si-primary" disabled={!w.canPrepareEvidence()}
        onClick={event => {
          if (row.id !== w.ui.activeDocumentId || !w.canPrepareEvidence()) return;
          retry.current = { id: row.id, time: event.timeStamp, x: event.clientX, y: event.clientY };
          void w.recognize();
        }}>문서 다시 읽기</button>}
  </div>;
}

// Resolve acknowledged IDs against the current readable ledger. Never replace a pending dispatch selection.
function ReceivedStockLink({ w, labels }: { w: SmartInventoryWorkspace; labels: InventoryLabelInput[] }) {
  const [selected, setSelected] = useState("");
  const snapshot = w.snapshot();
  if (!snapshot || !w.canReadInventory() || !labels.length) return null;
  const ids = new Set(labels.filter(label => label.projectId === snapshot.projectId).map(label => label.itemId));
  const available = snapshot.operations.items.filter(item => item.data.active && ids.has(item.id));
  if (!available.length) return null;
  const target = available.find(item => item.id === selected) ?? available[0];
  return <div className="si-received-stock">
    {available.length > 1 && <select aria-label="대장에서 확인할 입고 물품" disabled={w.locked()} value={target.id}
      onChange={event => setSelected(event.target.value)}>
      {available.map(item => <option key={item.id} value={item.id}>
        {[item.data.name, item.data.spec, item.data.unit, item.data.location].filter(Boolean).join(" · ")}
      </option>)}
    </select>}
    <button type="button" id="si-saved-ledger" className="si-primary" disabled={w.locked()} onClick={() => {
      const current = w.snapshot();
      if (w.locked() || !w.canReadInventory() || current?.projectId !== snapshot.projectId ||
          current.actorId !== snapshot.actorId || !current.operations.items.some(item => item.id === target.id && item.data.active)) return;
      w.tab("stock", target.id);
    }}>입고 물품 대장에서 확인</button>
  </div>;
}

function focusReceiptField(field: HTMLElement | null) {
  if (!field || field.matches(":disabled")) return;
  field.closest("details")?.setAttribute("open", "");
  field.focus({ preventScroll: true });
  field.scrollIntoView({ block: "center", inline: "nearest" });
}

function ReceivePanel({ w, s, orderPicker }: { w: SmartInventoryWorkspace; s: InventorySnapshot; orderPicker: ReactNode }) {
  const current = w.ui.intakeStage;
  const active = w.ui.documents.find(row => row.id === w.ui.activeDocumentId);
  const status = active?.status;
  const reading = status === "reading" && !active?.readingRegion;
  const posted = w.ui.message === savedWithoutPrinting || w.ui.message === receiptSaved;
  // A successful read replaces the keyed draft, including its stage buttons.
  // Track a deliberate move during the read, before those controls unmount.
  const readingStep = useRef<string | null>(null);
  useEffect(() => {
    if (!reading) return;
    readingStep.current = null;
    const remember = (event: Event) => {
      const el = event.target instanceof Element ? event.target.closest(".si-intake-stages button") : null;
      readingStep.current = el?.id ?? null;
    };
    document.addEventListener("focusin", remember);
    document.addEventListener("pointerdown", remember);
    return () => {
      document.removeEventListener("focusin", remember);
      document.removeEventListener("pointerdown", remember);
    };
  }, [reading, active?.id]);
  const previous = useRef({ current, id: active?.id, reading, posted });
  useEffect(() => {
    const before = previous.current;
    previous.current = { current, id: active?.id, reading, posted };
    const sameFile = !!active && active.id === before.id;
    const justRead = !reading && sameFile && before.reading;
    const saved = posted && !before.posted;
    const started = reading && !before.reading;
    if (!saved && !justRead && !started && current === before.current) return;
    const stage = document.getElementById("si-intake-step-" + current);
    const readingResult = justRead && current === "review" && status === "ready" && active?.draft.lines.some(line => line.name.trim());
    const feedback = document.getElementById("si-reader-status");
    if (justRead && readingStep.current && document.activeElement === document.body) {
      const prior = document.getElementById(readingStep.current);
      if (prior) { prior.focus({ preventScroll: true }); return; }
    }
    // If someone moved to another control while a slow read was in progress, leave their focus there.
    if (justRead && document.activeElement !== document.body && document.activeElement !== stage &&
        !feedback?.contains(document.activeElement) && document.activeElement?.id !== "si-reader-status") return;
    const comparison = readingResult ? document.querySelector<HTMLElement>('#si-receipt-probes :is([data-pdf-title-review="true"], [data-entry-title="true"])') : null;
    const target = saved ? document.getElementById("si-receipt-saved")
      : readingResult ? document.getElementById("si-ready-title") ?? comparison ?? document.getElementById("si-receipt-heading")
      : justRead && (status === "error" || status === "queued") ? document.getElementById("oi-run-ocr")
      : started || justRead ? feedback : null;
    const landmark = target ?? stage;
    landmark?.focus({ preventScroll: true });
    const visible = landmark?.closest<HTMLElement>(".si-ready-review") ?? landmark;
    visible?.scrollIntoView({ block: readingResult && !comparison ? "start" : target ? "center" : "nearest" });
  }, [current, active?.id, reading, status, posted]);
  return <ReceiptDraftPanel key={w.ui.receive.id} w={w} s={s} stage={current}
    setStage={stage => { if (stage !== "confirm" && !w.activeDocumentSaved()) w.ui.receive.confirmed = false; w.ui.intakeStage = stage; w.notify(); }} orderPicker={orderPicker} />;
}

function ReceiptDraftPanel({ w, s, stage, setStage, orderPicker }: {
  w: SmartInventoryWorkspace; s: InventorySnapshot; stage: IntakeStage; setStage: (stage: IntakeStage) => void; orderPicker: ReactNode;
}) {
  const d = w.ui, r = d.receive, locked = !w.canPrepareEvidence() || w.activeDocumentSaved();
  const [editing, setEditing] = useState(false);
  const activeDocument = d.documents.find(row => row.id === d.activeDocumentId);
  const metadataCurrent = () => w.mounted && w.ui.tab === "receive" && w.ui.activeDocumentId === (activeDocument?.id ?? null)
    && w.ui.receive === r && w.canPrepareEvidence() && !w.activeDocumentSaved();
  const updateReceiptDate = (date: string) => {
    if (w.ui.receive !== r || !w.canPrepareEvidence() || w.activeDocumentSaved()) return;
    w.change(x => {
      const previous = x.receive.date;
      x.receive.date = date;
      for (const line of x.receive.lines) if (!line.acquisitionDate || line.acquisitionDate === previous) line.acquisitionDate = date;
      x.receive.confirmed = false;
    });
  };
  const metadataReview = activeDocument && supportsRegion(activeDocument.file) && activeDocument.status !== "saved" && w.options.readEvidenceMetadata
    ? <ReceiptMetadataReview key={`metadata:${activeDocument.id}:${r.id}`} file={activeDocument.file} read={w.options.readEvidenceMetadata}
        current={{ date: r.date, vendor: r.vendor }} original={activeDocument.originalMetadata} blocked={locked} isCurrent={metadataCurrent}
        apply={patch => {
          if (!metadataCurrent()) return false;
          w.change(state => Object.assign(state.receive, patch));
          return true;
        }} />
    : null;
  const grid = activeDocument?.sourceGrid;
  const sourceReview = activeDocument && grid && <ReceiptSourceGrid key={`source-grid:${grid.id}`}
    tables={grid.tables} filename={activeDocument.file.name} date={r.date} vendor={r.vendor}
    scope={w.activeInventoryScope()} disabled={locked || !!activeDocument.regionResult || !!r.linkedOrder}
    initiallyOpen={!r.lines.length} initialDraft={grid.editorDraft}
    onDraft={value => { if (metadataCurrent() && activeDocument.sourceGrid === grid) grid.editorDraft = value; }}
    onEditTable={table => {
      if (!metadataCurrent() || activeDocument.sourceGrid !== grid) return;
      const group = grid.groups[grid.tables.indexOf(table)];
      if (group) w.change(() => { group.pending = true; });
    }}
    onApply={(lines, table) => metadataCurrent() && w.applySourceRows(activeDocument.id, table, lines)} />;
  const [tableOpen, setTableOpen] = useState(false);
  const [probeRequest, setProbeRequest] = useState<{ id: string }>();
  const [removed, setRemoved] = useState<{
    line: ReceiptLine; index: number; draft: ReceiveDraft; remaining: ReceiptLine[];
    marks?: ReceiptCellMark[]; cells?: ReceiptPendingCell[];
    originalEvidence?: InventoryDocumentEvidence;
  }>();
  useEffect(() => {
    if (activeDocument?.regionResult && stage === "review") {
      const result = document.getElementById("si-region-result");
      result?.focus({ preventScroll: true });
      result?.scrollIntoView({ block: "start" });
    }
  }, [activeDocument?.regionResult, stage]);
  const [scanTarget, setScanTarget] = useState<ReceiptCellTarget | null>(null);
  const scanDisabledReason = !activeDocument ? "PDF 또는 영수증 사진을 먼저 선택하세요." :
    !supportsRegion(activeDocument.file) ? "사진과 PDF에서 원본 영역을 선택할 수 있습니다." :
    !w.options.readEvidenceCell ? "원본 영역 읽기를 사용할 수 없습니다." :
    activeDocument.status === "saved" ? "이미 등록한 문서입니다." : undefined;
  const scanRef = useRef<HTMLDivElement>(null);
  const itemNumbers = useMemo(() => new Map(s.itemNumbers?.map(number => [number.itemId, number])), [s.itemNumbers]);
  const scanTrigger = useRef<HTMLElement | null>(null);
  const scanning = !!scanTarget && !scanDisabledReason && r.lines.some(line => line.key === scanTarget.lineKey);
  function openScan(target: ReceiptCellTarget) {
    if (locked || scanDisabledReason) return;
    scanTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setScanTarget(target);
    requestAnimationFrame(() => {
      scanRef.current?.focus({ preventScroll: true });
      scanRef.current?.scrollIntoView({ block: "start" });
    });
  }
  function closeScan() {
    setScanTarget(null);
    requestAnimationFrame(() => {
      const trigger = scanTrigger.current;
      (trigger?.isConnected ? trigger : document.getElementById("si-open-cell-regions"))?.focus();
    });
  }
  function openRegionWorkspace() {
    let line = r.lines[0];
    if (!line) {
      if (locked || scanDisabledReason || r.linkedOrder) return;
      line = newLine();
      w.change(() => r.lines.push(line));
    }
    const pending = activeDocument?.pendingCells?.[0];
    openScan(pending ? { lineKey: pending.lineKey, field: pending.field } : { lineKey: line.key, field: "name" });
  }
  function focusRow(line?: ReceiptLine) {
    requestAnimationFrame(() => {
      if (w.ui.receive !== r || w.ui.tab !== "receive") return;
      const prefix = "si-line-" + line?.key + "-";
      (document.getElementById(prefix + "name") ?? document.getElementById(prefix + "details") ??
        document.getElementById("oi-purchase-lines"))?.focus();
    });
  }
  function removeLine(line: ReceiptLine, index: number) {
    if (!metadataCurrent() || r.linkedOrder || r.lines[index] !== line || stage !== "review") return;
    const remaining = r.lines.filter(entry => entry !== line);
    const marks = activeDocument?.cellMarks?.filter(mark => mark.lineKey === line.key);
    const cells = activeDocument?.pendingCells?.filter(cell => cell.lineKey === line.key);
    if (scanTarget?.lineKey === line.key) setScanTarget(null);
    setRemoved({ line, index, draft: r, remaining, marks, cells, originalEvidence: r.evidence });
    w.change(() => {
      r.lines = remaining;
      if (r.evidence) r.evidence = { ...r.evidence, reconciliation: "unavailable" };
      if (activeDocument) {
        activeDocument.cellMarks = activeDocument.cellMarks?.filter(mark => mark.lineKey !== line.key);
        activeDocument.pendingCells = activeDocument.pendingCells?.filter(cell => cell.lineKey !== line.key);
      }
    });
    focusRow(remaining[index] ?? remaining.at(-1));
  }
  function undoRemoval() {
    if (!removed || !metadataCurrent() || r.linkedOrder || removed.draft !== r ||
        r.lines !== removed.remaining || r.lines.length >= 100 || stage !== "review") return;
    w.change(() => {
      r.lines.splice(removed.index, 0, removed.line);
      r.evidence = removed.originalEvidence;
      if (activeDocument) {
        const stillInside = (mark: ReceiptCellMark) => {
          const bound = activeDocument.tableRegions?.[mark.region.page];
          return !!bound && containsReceiptRegion(bound, mark.region);
        };
        activeDocument.cellMarks = [...activeDocument.cellMarks ?? [], ...removed.marks?.filter(stillInside) ?? []];
        activeDocument.pendingCells = [...activeDocument.pendingCells ?? [], ...removed.cells?.filter(stillInside) ?? []];
      }
    });
    setRemoved(undefined);
    focusRow(removed.line);
  }
  if (d.field.quick.open) return <QuickInventoryPanel workspace={w} />;
  const pendingSource = grid?.groups.some(group => group.pending);
  const sourceChecks = w.scannedReceiptChecks();
  const missingSpecs = sourceChecks.filter(check => check.missingSpec);
  const confirmedSpecs = missingSpecs.filter(check => check.line.specNotPrinted).length;
  const commonSpecs = missingSpecs.length > 1 && missingSpecs.every(({ line }) =>
    !line.reviewOriginal?.spec && !line.cellSources?.spec?.raw && !line.evidence?.unconfirmedFields?.includes("spec"));
  const exceptions = w.receiptExceptions(s);
  const issues = w.receiptIssues(sourceChecks, s, exceptions);
  // Only empty stock fields on unlinked receipts can wait. Invalid values and order limits still block review.
  const reviewIssues = r.linkedOrder ? issues : issues.filter(({ field, row }) => {
    if (row == null) return true;
    const line = r.lines[row];
    if (field === "quantity" && !line.quantity.trim()) return false;
    if (field === "unit" && !line.itemId && !line.unit.trim()) return false;
    return true;
  });
  const blockingIssue = !w.activeDocumentSaved() && (receiveHasInput(r) || activeDocument)
    ? reviewIssues.find(issue => issue.field === "name") ?? reviewIssues[0] : undefined;
  // A missing quantity or unit may wait until confirmation. Keep its destination
  // available there, even when there are no issues blocking the review step.
  const firstIssue = blockingIssue ?? (stage !== "upload" && !w.activeDocumentSaved() ? issues[0] : undefined);
  const actualField = stage === "confirm" && firstIssue?.row != null &&
    (firstIssue.field === "quantity" || firstIssue.field === "unit" && !r.lines[firstIssue.row].itemId)
    ? { id: actualReceiptFieldId(r.lines[firstIssue.row].key, firstIssue.field),
        label: firstIssue.field === "quantity" ? "실수령 수량" : "실수령 단위",
        note: r.lines[firstIssue.row][firstIssue.field].trim() ? firstIssue.message :
          firstIssue.field === "quantity" ? "실수령 수량이 비어 있습니다." : "실수령 단위가 비어 있습니다." }
    : null;
  const issueTarget = firstIssue?.message === gptReviewMessage ? "si-gpt-reviewed" : firstIssue?.row != null
    ? firstIssue.field === "lines" ? "si-receipt-probes" : "si-line-" + r.lines[firstIssue.row].key + "-" + (firstIssue.field === "date" ? "acquisitionDate" : firstIssue.field)
    : "oi-purchase-" + firstIssue?.field;
  const sourceCheckId = firstIssue?.row != null && firstIssue.field === "spec" && !r.lines[firstIssue.row].spec.trim()
    ? commonSpecs && stage === "review" ? "si-common-unprinted" : "si-not-printed-" + r.lines[firstIssue.row].key : undefined;
  const issueFocus = () => {
    if (!metadataCurrent() || w.ui.intakeStage !== "review") return;
    const focus = () => {
      if (metadataCurrent() && w.ui.intakeStage === "review")
        focusReceiptField(document.getElementById(sourceCheckId ?? issueTarget));
    };
    if (sourceCheckId && !document.getElementById(sourceCheckId) && firstIssue?.row != null) {
      const alert = document.getElementById("si-line-" + r.lines[firstIssue.row].key + "-warning");
      if (alert?.getAttribute("aria-expanded") !== "true") alert?.click();
      requestAnimationFrame(focus);
      return;
    }
    if (firstIssue?.row != null && (firstIssue.field === "lines" || firstIssue.field === "name")) {
      const target = inspection?.targets.find(t => t.row === firstIssue.row &&
        (firstIssue.field === "lines" || t.field === "name" && (t.pdfReads || t.emptyTitle && w.options.compareEvidenceCells) && t.region && !t.fixed));
      if (target) { setProbeRequest({ id: target.id }); return; }
    }
    if (document.getElementById(sourceCheckId ?? issueTarget) || firstIssue?.row == null) focus();
    else {
      if (firstIssue.field === "category" || firstIssue.field === "location") document.getElementById("si-receipt-columns")?.click();
      else document.getElementById("si-line-" + r.lines[firstIssue.row].key + "-details")?.click();
      requestAnimationFrame(focus);
    }
  };
  const itemOptions = s.operations.items.filter(item => item.data.active).map(item =>
    <option key={item.id} value={item.id}>{[item.data.name, item.data.spec, item.data.unit, item.data.location].filter(Boolean).join(" · ")}</option>);
  const lineField = (line: ReceiptLine, key: "unit" | "acquisitionDate", label: string) => (
    <Field label={label}><input id={"si-line-" + line.key + "-" + key} value={line[key]}
      type={key === "unit" ? "text" : "date"} maxLength={key === "unit" ? 30 : undefined}
      onChange={event => w.change(() => {
        if (key === "unit") setReviewedUnit(line, event.target.value);
        else line[key] = event.target.value;
      })} /></Field>
  );
  const stockLines = receiptStockLines(r.lines);
  const namedReceiptLines = stockLines.filter(line => line.name.trim());
  const namedLines = namedReceiptLines.length;
  const pendingCellKeys = new Set(activeDocument?.pendingCells?.map(cell => cell.lineKey));
  const reviewCaption = activeDocument?.status === "attached" ? "" : r.gptSummary
    ? "GPT 판독 결과 · 검수표 " + namedLines + "품목" + (activeDocument?.gptInput?.trim() ? " · 반영 전 입력 있음" : "")
    : activeDocument && inventoryScanReviewCaption({
    firstRead: activeDocument.status === "reading" && !activeDocument.readingRegion ? "reading" : activeDocument.firstRead ?? "queued",
    regionRead: activeDocument.regionRead,
    namedRows: namedLines,
    issueRows: [...issues.map(issue => issue.row),
      ...r.lines.flatMap((line, index) => pendingCellKeys.has(line.key) ? [index] : [])],
    pendingSource: !!pendingSource || !!activeDocument.regionResult,
    hasOcrNote: !!activeDocument.ocrReview?.length,
    confirmed: stage === "confirm" && r.confirmed,
    saved: activeDocument.status === "saved",
  });
  const evidenceInput = <div className="si-document-files"><EvidenceImportPanel w={w} stage={stage} /></div>;
  const photographic = activeDocument && supportsRegion(activeDocument.file) ? activeDocument : undefined;
  const inspection = photographic && !scanning && (photographic.status === "ready" || photographic.status === "error")
    ? inspectReceipt(r.lines, exceptions, photographic.ocrReview) : undefined;
  const rowSource = photographic ? (line: Pick<ReceiptLine, "key" | "raw" | "evidence">, defaultExpanded = false) =>
    <ReceiptRowSource file={photographic.file} lineKey={line.key} marks={photographic.cellMarks ?? []} defaultExpanded={defaultExpanded}
      sourceRegion={line.evidence?.source.region} sourcePage={line.evidence?.source.page} sourceRow={photographic.gptApplied && !line.evidence?.source.region ? undefined : line.evidence?.source.row} raw={line.raw} /> : undefined;
  function lineWarning(line: ReceiptLine, index: number) {
    if (w.activeDocumentSaved() || scanning) return null;
    const check = sourceChecks.find(entry => entry.line === line);
    const entries = exceptions.filter(entry => entry.line === line);
    const target = inspection?.targets.find(t => t.key === line.key || t.heading?.rows.includes(index));
    const pending = activeDocument?.pendingCells?.find(cell => cell.lineKey === line.key);
    const specNeeded = check?.missingSpec && !line.specNotPrinted;
    const missingPrice = line.fromGpt && !line.unitPrice.trim();
    const defaultQuantity = !line.quantity.trim() && !!line.reviewOriginal;
    const missingUnit = line.fromGpt && !line.itemId && !line.unit.trim();
    const difference = gptDifference(line);
    if (!specNeeded && !check?.missingAmount && check?.calculatedAmount == null && !entries.length && !target && !pending &&
        !defaultQuantity && !missingPrice && !missingUnit && !difference) return null;
    return <fieldset className="si-line-checks" disabled={locked}>
      <legend>{index + 1}행 원본 확인 · {line.name || "물품명 미입력"}</legend>
      {defaultQuantity && <p>실제로 받은 수량을 입력해 주세요.</p>}
      {check?.missingSpec && <label className="si-check"><input id={"si-not-printed-" + line.key} type="checkbox" checked={!!line.specNotPrinted}
        onChange={e => w.change(() => { line.specNotPrinted = e.target.checked; })} />
        {index + 1}행 {line.name} · {receiptValueUnread(line.evidence, "spec", line.spec) ? "규격 판독 불가 · 빈칸으로 유지" : "원본에도 규격 미기재"}</label>}
      {missingUnit && <p>단위를 비우면 ‘개’로 입고합니다.{" "}
        <button type="button" onClick={() => document.getElementById("si-line-" + line.key + "-unit")?.focus()}>단위 입력</button></p>}
      {difference && <p>수량 × 단가가 GPT 금액과 다릅니다. 원본의 수량과 단가, 할인 내역을 확인하세요.</p>}
      {check?.calculatedAmount != null && <p>{line.fromGpt ? "GPT" : "원문"} 금액 미확인 · 단가×수량 {money(check.calculatedAmount)}</p>}
      {(check?.missingAmount || missingPrice) && <p>단가를 비워 두면 합계에서 제외됩니다.{" "}
        <button type="button" onClick={() => document.getElementById("si-line-" + line.key + "-unitPrice")?.focus()}>단가 입력</button></p>}
      {pending && <button type="button" onClick={() => openScan(pending)}>미반영 판독값 확인</button>}
      {target && !tableOpen && !activeDocument?.regionResult && <button type="button"
        onClick={() => setProbeRequest({ id: target.id })}>{probeLabels[target.field]} 원본 대조{target.held && " · 보류 중"}</button>}
      {!entries.length && rowSource?.(line)}
      <ReceiptExceptionQueue entries={entries} disabled={locked} renderSource={rowSource}
      onEdit={(line, field) => {
        const prefix = "si-line-" + line.key + "-";
        if (line.itemId && (field === "name" || field === "spec")) {
          const button = document.getElementById(prefix + "details");
          if (button?.getAttribute("aria-expanded") !== "true") button?.click();
          requestAnimationFrame(() => (document.getElementById(prefix + "panel")?.querySelector<HTMLElement>("button:not(:disabled)") ?? button)?.focus());
        } else document.getElementById(prefix + field)?.focus();
      }}
      canEdit={(line, field) => !(r.linkedOrder && line.itemId && (field === "name" || field === "spec"))}
      onScan={scanDisabledReason ? undefined : (line, field) => openScan({ lineKey: line.key, field })}
      onAcknowledge={(line, issue) => w.acknowledgeReceiptCell(line.key, issue.field, issue.fingerprint)} />
    </fieldset>;
  }
  const scanTools = <>
    {!scanDisabledReason && <div id="si-receipt-region-workspace" className="si-evidence-prompt" ref={scanRef} tabIndex={-1}
      role="region" aria-label="영수증 영역 선택">
      {scanning && <header className="si-region-heading"><h2>영수증 영역 선택</h2>
        {d.documents.length > 1 && <nav aria-label="증빙 원본 선택">{d.documents.map(doc =>
          <button type="button" key={doc.id} aria-label={doc.file.name + " 문서 선택"} aria-pressed={doc.id === d.activeDocumentId}
            disabled={locked} onClick={() => w.activateDocument(doc.id)}>{doc.file.name}</button>)}</nav>}
      </header>}
      {scanning && activeDocument && w.options.readEvidenceCell && scanTarget
        ? <ReceiptCellScanEditor file={activeDocument.file} lines={r.lines} fixedItem={!!r.linkedOrder} target={scanTarget} marks={activeDocument.cellMarks ?? []}
            tableRegions={activeDocument.tableRegions ?? {}} pendingCells={activeDocument.pendingCells ?? []}
            onTableChange={region => w.setReceiptTableRegion(activeDocument.id, r.id, region)}
            onReadTable={region => { closeScan(); void w.recognizeDocumentRegion(activeDocument.id, region); }}
            onPendingChange={cell => w.setPendingReceiptCell(activeDocument.id, r.id, cell)}
            onPendingRemove={target => w.removePendingReceiptCell(activeDocument.id, r.id, target)}
            read={(_file, region, progress, signal) => w.readReceiptCell(activeDocument.id, r.id, region, progress, signal)}
            disabled={locked} onTargetChange={setScanTarget}
            onMarkChange={mark => w.setReceiptCellRegion(activeDocument.id, r.id, mark)}
            onAddLine={() => {
              if (!metadataCurrent() || r.linkedOrder || r.lines.length >= 100) return null;
              const line = newLine();
              w.change(state => { state.receive.lines.push(line); });
              return line.key;
            }}
            onApply={(mark, value, unlinkName) => !(r.linkedOrder && unlinkName) && w.applyReceiptCell(activeDocument.id, r.id, mark, value, unlinkName)} onClose={closeScan} />
        : <div className="si-region-entry">
          <button type="button" id="si-open-cell-regions" disabled={locked} onClick={openRegionWorkspace}>예외 · 원본에서 한 칸씩 지정</button>
          {!!activeDocument?.pendingCells?.length && <span>미반영 판독값 {activeDocument.pendingCells.length}건</span>}
        </div>}
    </div>}
  </>;
  const reviewTools = activeDocument && !scanning && (sourceReview || photographic) &&
    <details className="si-review-tools" open={!!pendingSource || !!activeDocument.pendingCells?.length || (!namedLines && !!grid && !photographic) || undefined}>
      <summary>원문 표와 판독 도구</summary>
      {photographic && !photographic.gptApplied && <ReceiptSourcePreview file={photographic.file} />}
      {metadataReview}
      {scanTools}
      {sourceReview}
      <ReceiptScanPdfButton key={"pdf:" + activeDocument.id} file={activeDocument.file} disabled={!w.canPrepareEvidence()} />
      {namedLines > 0 && <ReceiptReviewPrintButton
        key={`print:${activeDocument.id}:${r.id}`} fileId={activeDocument.id} issues={issues} inspection={inspection}
        filename={activeDocument.file.name} date={r.date} vendor={r.vendor} reference={r.reference}
        lines={r.lines} saved={activeDocument.status === "saved"} disabled={locked || !!pendingSource || !!activeDocument.regionResult} />}
    </details>;
  const pendingOrder = !!w.suggestedReceiptOrderId && (stage === "upload" || w.suggestedReceiptOrderId !== r.linkedOrder?.orderId);
  const missingItems = photographic ? "품목표를 다시 읽거나 물품명이 보이는 다른 증빙을 확인하세요." :
    "증빙에서 품목을 읽거나 검수표에 물품명을 입력한 뒤 진행하세요.";
  const reviewBlocked = w.evidenceBlockReason() ||
    (activeDocument?.status === "attached" ? "연결한 원본을 이 기기에서 읽거나 기존 품목표를 붙여넣으세요." : "") ||
    (stage === "upload" && w.ui.pendingEvidenceOrderId ? "이 발주에 연결할 증빙 파일을 먼저 추가하세요." : "") ||
    (stage === "upload" && !r.lines.some(line => line.name.trim() || line.evidence) &&
      activeDocument?.status !== "ready" && activeDocument?.status !== "error" && activeDocument?.status !== "saved" ? missingItems : "");
  const pendingReviewAction = w.evidenceBlockReason() ||
    (r.gptSummary && !activeDocument?.gptApplied && !w.activeDocumentSaved() ? "입고 확정 전에 검수표에 원본을 연결하세요." : "") ||
    ((activeDocument ? activeDocument.gptInput : d.unboundGptInput)?.trim() ? "GPT 결과를 검수표에 적용하거나 입력만 지워 주세요." : "") ||
    (pendingOrder ? "검수표에서 발주 연결 여부를 선택하세요." :
      !namedLines ? missingItems :
      scanning ? "현재 품목 영역을 검수표에 반영하거나 닫아 주세요." :
      pendingSource ? "원문 표의 변경을 검수표에 적용하거나 제외하세요." :
      activeDocument?.regionResult ? "영역 판독 결과를 검수표에 반영하거나 닫아 주세요." :
      activeDocument?.pendingCells?.length ? "미반영 판독값을 검수표에 반영하거나 제외하세요." : "");
  const confirmBlocked = pendingReviewAction ||
    (blockingIssue ? `${blockingIssue.row == null ? "" : `${blockingIssue.row + 1}행 · `}${blockingIssue.message}` : "");
  const blockStage = (target: IntakeStage) => target === stage ? "" :
    target === "upload" ? w.evidenceBlockReason(true) :
    target === "review" ? reviewBlocked :
    stage === "upload" && !w.activeDocumentSaved() ? reviewBlocked || "2단계 품목 검수에서 물품명을 먼저 확인하세요." :
    w.activeDocumentSaved() ? w.evidenceBlockReason() : oneReview ? pendingReviewAction : confirmBlocked;
  const openStage = (target: IntakeStage) => {
    if (target === stage) return;
    const reason = blockStage(target);
    if (reason) { w.say(reason, true); return; }
    // The short review already contains the final, explicit action. Stage
    // navigation may focus it, but must never submit or ask for consent twice.
    if (oneReview && target === "confirm") {
      const targetControl = issues.length
        ? document.querySelector<HTMLElement>(".si-ready-choice button:enabled")
        : document.getElementById("si-post-reviewed");
      targetControl?.focus({ preventScroll: true });
      targetControl?.scrollIntoView({ block: "center" });
      return;
    }
    // Pin the displayed default through final confirmation, even across midnight.
    if (target === "confirm" && !r.date && !w.activeDocumentSaved()) r.date = seoulToday();
    setScanTarget(null);
    setStage(target);
  };
  const submitBlocked = !!confirmBlocked || !!issues.length || !r.confirmed || locked || w.locked() || !w.canReceive();
  const proof = activeDocument?.singleRead;
  const question = proof?.question;
  const offer = !editing && stage === "review" && activeDocument && proof && !scanning && !tableOpen &&
    issues.every(issue => question && issue.row === question.row && issue.field === question.field) &&
    !pendingOrder && !inspection?.targets.length && !inspection?.notices.length &&
    w.singleReadCurrent(activeDocument, proof);
  const oneReview = offer && <ReceiptReadyReview draft={r} filename={activeDocument.file.name}
    question={question} onAnswer={value => w.answerReceiptQuestion(activeDocument, proof, value)}
    needsAnswer={!!issues.length} disabled={locked || w.locked() || !!pendingReviewAction}
    saving={w.viewState().busy || w.ui.localBusy}
    archivesOriginal={proof.archive}
    onEdit={() => {
      setEditing(true);
      requestAnimationFrame(() => {
        if (!metadataCurrent() || w.ui.intakeStage !== "review") return;
        const heading = document.getElementById("si-receipt-heading");
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: "start" });
      });
    }}
    onPost={() => {
      if (metadataCurrent() && !issues.length && !pendingReviewAction && !w.locked()) void w.receive(false, proof);
    }} />;
  const commonSpecCheck = commonSpecs && <label className="si-check"><input type="checkbox" id="si-common-unprinted"
    checked={confirmedSpecs === missingSpecs.length}
    ref={input => { if (input) input.indeterminate = confirmedSpecs > 0 && confirmedSpecs < missingSpecs.length; }}
    onChange={e => {
      if (!metadataCurrent()) return;
      const confirmed = e.currentTarget.checked;
      w.change(() => { for (const { line } of missingSpecs) line.specNotPrinted = confirmed; });
    }} />{r.gptSummary ? "원본과 대조 후 빈 규격 " + missingSpecs.length + "행을 미기재로 확인" : "원본에 규격 열 없음 · 빈 규격 " + missingSpecs.length + "행 일괄 확인"}</label>;
  const todayChoice = photographic && !r.date && !r.linkedOrder && <button type="button" id="si-received-today"
    onClick={() => updateReceiptDate(seoulToday())}>오늘 수령으로 지정 · {seoulToday()}</button>;
  const reviewSheet = <>
    <div hidden={scanning}>
    {stage === "review" && !scanning && photographic && photographic.status !== "saved" &&
      (tableOpen || photographic.regionResult
        ? <EvidenceRegionReview w={w} document={photographic} open={tableOpen} setOpen={setTableOpen} />
        : inspection && <ReceiptInspectionPanel
          key={photographic.id + ":" + r.id} disabled={locked || !!pendingSource} file={photographic.file}
          firstFailed={photographic.firstRead === "failed" && !photographic.tableAccepted}
          report={inspection} names={r.lines.map(line => line.name)} request={probeRequest}
          read={w.options.compareEvidenceCells} afterTable={!!photographic.tableAccepted}
          onTable={w.options.readEvidenceRegion && !r.linkedOrder ? () => { if (metadataCurrent()) setTableOpen(true); } : undefined}
          saved={!!photographic.reviewCopy && !r.linkedOrder && !photographic.reviewCopy.draft.linkedOrder && !r.evidenceId &&
            r.suggestedOrderId === photographic.reviewCopy.draft.suggestedOrderId}
          onSave={() => w.saveReviewCopy(photographic.id)} onRestore={() => w.restoreReviewCopy(photographic.id)}
          onDecide={actions => w.decideReceiptCells(photographic.id, r.id, actions)} />)}
    </div>
    <fieldset disabled={locked}>
    <div hidden={scanning}>
    {r.linkedOrder && <p>발주와 연결된 물품입니다. 품목을 바꾸려면 발주 연결을 해제하세요.</p>}
    </div>
    {removed?.draft === r && removed.remaining === r.lines && !r.linkedOrder &&
      <div className="si-undo-row" role="status">
        <span>{removed.index + 1}행 {removed.line.name} 삭제됨</span>
        <button type="button" disabled={r.lines.length >= 100} onClick={undoRemoval}>삭제 취소</button>
      </div>}
    </fieldset>
    {!scanning && (r.gptSummary || r.evidence && namedLines > 0) && <GptAmounts draft={r} summary={r.gptSummary}
      edit={locked || r.linkedOrder || r.evidenceId ? undefined : work => {
        if (metadataCurrent() && w.ui.intakeStage === "review" && !r.linkedOrder && !r.evidenceId) w.change(work);
      }} />}
    {!scanning && <p className="si-intake-hint">{r.lines.some(line => line.reviewOriginal || line.fromGpt || line.evidence)
      ? "증빙에 수량이 없거나 단위가 불분명하면 실제 받은 수량과 단위를 확인해 주세요."
      : "물품명과 수량만 확인하세요. 수량을 비우면 1, 단위를 비우면 ‘개’로 입고합니다. 규격·단가·금액은 선택 사항입니다."}</p>}
    <InventoryReceiptTable key={`table:${d.activeDocumentId ?? "manual"}`} lines={r.lines} locked={locked} showSourceRows={!!photographic && !r.gptSummary}
      pendingReview={new Set(exceptions.map(({ line, issue }) => line.key + "/" + issue.field))}
      numberFor={line => itemNumbers.get(line.itemId || line.newId)}
      renderSource={rowSource && (line => rowSource(line))} renderWarning={lineWarning}
      onRemove={r.linkedOrder ? undefined : removeLine}
      actions={<fieldset className="si-check-heading" disabled={locked}>
      {firstIssue && <button type="button" className="si-next-cell" onClick={issueFocus}>확인할 칸으로</button>}
      <button type="button" id="oi-purchase-lines" disabled={!!r.linkedOrder || r.lines.length >= 100} onClick={() => {
        const line = newLine();
        w.change(x => { x.receive.lines.push(line); });
        focusRow(line);
      }}>＋ 행 추가</button>
      </fieldset>}
      onEdit={(key, field, value) => w.editReceiptCell(key, field, value)} onFinishIdentity={key => w.finishReceiptIdentity(key)}
      onEditUnit={(key, value) => {
        const line = r.lines.find(entry => entry.key === key);
        if (metadataCurrent() && line && (line.fromGpt || line.inlineUnit) && !line.itemId) w.change(() => setReviewedUnit(line, value));
      }}
      activeScan={scanning ? scanTarget : null} scanDisabledReason={scanDisabledReason}
      onScanCell={(lineKey, field) => openScan({ lineKey, field })} onUnlink={r.linkedOrder ? undefined : key => w.selectReceiptItem(key, "")} renderDetails={(line, index) => <fieldset disabled={locked}>
      <header><strong>{index + 1}행</strong>
        <span className={"si-badge " + (line.categorySource === "suggested" ? "si-warning" : "")}>{line.categorySource === "suggested" ? "분류 제안 · 검수 필요" : line.itemId ? "등록 물품 연결" : "새 물품"}</span>
      </header>
      <Field label="등록 물품 연결"><select value={line.itemId} disabled={!!r.linkedOrder} onChange={e => w.selectReceiptItem(line.key, e.target.value)}><option value="">새 물품으로 등록</option>{itemOptions}</select></Field>
      <VendorItemLink w={w} line={line} />
      {line.itemId && <dl className="si-restock-facts" aria-label="원장에서 가져온 물품 정보">
        <div><dt>물품명</dt><dd>{line.name}</dd></div><div><dt>단위</dt><dd>{line.unit}</dd></div>
        <div><dt>규격</dt><dd>{line.spec || "미기재"}</dd></div><div><dt>보관 위치</dt><dd>{line.location || "미지정"}</dd></div>
        <div><dt>종류</dt><dd>{line.kind === "loan" ? "대여품" : "소모품"}</dd></div>
      </dl>}
      {(!line.itemId && !line.fromGpt && !line.inlineUnit || s.stockExpiries) && <div className="si-line-grid">
        {!line.itemId && !line.fromGpt && !line.inlineUnit && lineField(line, "unit", "단위")}
        {s.stockExpiries && <ReceiptExpiryDate id={"si-line-" + line.key + "-expiresOn"} value={line.expiresOn}
          onChange={value => w.change(() => { line.expiresOn = value; })} />}
      </div>}
      <details key={line.itemId || "new"} open={(!!line.acquisitionDate && line.acquisitionDate !== r.date) || undefined}>
        <summary>{line.itemId ? "행별 취득일" : "물품 종류 · 행별 취득일"}</summary>
        <div className="si-line-grid">
          {!line.itemId && <Field label="물품 종류"><select value={line.kind} onChange={e => w.change(x => { x.receive.lines.find(row => row.key === line.key)!.kind = e.target.value as OpsItem["kind"]; })}><option value="consumable">소모품</option><option value="loan">대여품</option></select></Field>}
          {lineField(line, "acquisitionDate", "행별 취득일(선택)")}
        </div>
      </details>
      {!line.fromGpt && <EvidenceLineFacts evidence={line.evidence} />}
      {line.raw && <details><summary>{line.fromGpt ? "처음 붙여넣은 GPT 행" : "이 행의 인식 원문"}</summary><p className="si-raw">{line.raw}</p></details>}
      <small>확인하지 못한 단가는 비워 두세요. 무상 입고는 0원을 입력하세요.</small>
    </fieldset>} />
    {!scanning && photographic && namedLines > 0 && commonSpecCheck &&
      <fieldset className="si-ocr-common" role="group" aria-label="이 증빙의 공통 확인" disabled={locked}>{commonSpecCheck}</fieldset>}
    {!scanning && <fieldset disabled={locked}>
      <legend className="si-intake-subtitle">입고 세부사항</legend>
      {!r.date && <p className="si-help">입고일을 비우면 오늘({seoulToday()})로 등록합니다.</p>}
      {todayChoice}
    <div className="si-form-grid si-receive-meta"><Field label="취득일(입고일)"><input id="oi-purchase-date" type="date" value={r.date} onChange={e => updateReceiptDate(e.target.value)} /></Field>

      <Field label="거래처"><input id="oi-purchase-vendor" value={r.vendor} maxLength={200} onChange={e => w.change(x => { x.receive.vendor = e.target.value; })} /></Field><Field label="증빙 구분"><select id="oi-purchase-documentType" value={r.documentType} onChange={e => w.change(x => { x.receive.documentType = e.target.value as ReceiveDraft["documentType"]; })}><option value="receipt">영수증</option><option value="statement">거래명세서</option><option value="manual">직접 입력</option></select></Field><Field label="문서·영수증 번호"><input id="oi-purchase-reference" value={r.reference} maxLength={160} onChange={e => w.change(x => { x.receive.reference = e.target.value; })} /></Field></div>
    </fieldset>}
  </>;
  const reviewForm = <form id="oi-purchase-form" onSubmit={event => {
    event.preventDefault();
    if (stage === "review") openStage("confirm");
    else if (!submitBlocked) {
      const submitter = (event.nativeEvent as SubmitEvent).submitter;
      void w.receive(!(submitter instanceof HTMLButtonElement && submitter.value === "save-only"));
    }
  }}>
    {stage === "confirm" && <ReceiptPostingSummary lines={stockLines} date={r.date || seoulToday()} vendor={r.vendor}
      serialFor={id => itemNumbers.get(id)?.serial} onReview={() => setStage("review")}
      onUnits={photographic && !r.linkedOrder ? (keys, unit) => {
        if (!metadataCurrent() || w.ui.intakeStage !== "confirm" || !probeText("unit", unit)) return;
        const eligible = unprintedUnitRows(stockLines);
        if (keys.length < 2 || keys.length !== eligible.length || eligible.some((line, i) => line.key !== keys[i])) return;
        w.change(() => { for (const line of eligible) setReviewedUnit(line, unit); });
      } : undefined}
      locked={locked} onComplete={(key, field, value) => {
        if (locked) return;
        if (field === "quantity") { w.editReceiptCell(key, field, value); return; }
        const line = r.lines.find(entry => entry.key === key);
        if (line && !line.itemId) w.change(() => setReviewedUnit(line, value));
      }} />}
    <fieldset disabled={locked}>
    <div className="si-receipt-extras">
    {stage === "review" && !scanning && reviewTools}
    {stage === "review" && !scanning && r.warnings.length > 0 && <details className="si-review-warnings"><summary>검수 참고사항 {r.warnings.length}건</summary><ul>{r.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
    {stage === "review" && !scanning && <details className="si-sheet"><summary>입고 메모</summary><Field label="입고 메모"><textarea id="oi-purchase-notes" value={r.notes} maxLength={1000} rows={2} onChange={e => w.change(x => { x.receive.notes = e.target.value; })} /></Field></details>}
    {stage === "confirm" && r.gptSummary && <GptAmounts draft={r} summary={r.gptSummary} />}
    {r.evidence && !r.gptSummary && <details className="si-sheet" open={r.evidence.reconciliation === "mismatch" || undefined}><summary>원본 증빙과 금액 대조{r.evidence?.reconciliation === "mismatch" ? " · 차이 확인" : ""}</summary>
      <EvidenceAmounts draft={r} />
    </details>}
    </div>
    <div className="si-confirm-block">
      {grid && pendingSource && <div className="si-review-warnings">
        <p>검수표에 적용하지 않은 원문 표 변경이 있습니다. 원문 표에서 선택한 품목을 적용하세요.</p>
        <button type="button" onClick={() => w.change(() => { for (const group of grid.groups) group.pending = false; })}>변경 제외하고 현재 검수표 사용</button>
      </div>}
      {stage === "review" && confirmBlocked && <div className="si-block-reason si-review-next">
        <span role="status">{confirmBlocked}</span>
        {!pendingReviewAction && blockingIssue && <button type="button" disabled={locked}
          onClick={issueFocus}>{blockingIssue.row == null ? "확인 위치로" : (blockingIssue.row + 1) + "행 확인 위치로"}</button>}
      </div>}
      {stage === "review" ? <button type="button" className="si-primary" disabled={!!confirmBlocked}
        onClick={() => openStage("confirm")}>입고 확정 단계로</button> : <>
        <label className="admin-check-action"><input id="oi-purchase-confirm" type="checkbox" checked={r.confirmed} disabled={!!issues.length}
          onChange={e => { r.confirmed = e.target.checked; w.notify(); }} />실제로 받은 물품명과 수량을 확인했습니다.</label>
        {w.canWrite() && <ProductLabelOption w={w} id="si-receive-product-option" />}
        {!w.canReceive() && <p>입고를 확정하려면 입고 권한이 필요합니다.</p>}
        {d.file && <small>{w.canWrite() && w.options.canUploadEvidence?.() !== false && w.options.uploadEvidence ? "확정 시 원본을 보호 보관함에 연결합니다." : "현재 계정에서는 원본 공동 보관 없이 확인한 항목만 등록합니다."}</small>}
        {stage === "confirm" && firstIssue && <div className="si-review-next">
          <span role="status">{firstIssue.row != null && `${firstIssue.row + 1}행 · `}{actualField?.note ?? firstIssue.message}</span>
          {actualField ? <button type="button" aria-controls={actualField.id} disabled={locked} onClick={() => {
            if (!metadataCurrent() || w.ui.intakeStage !== "confirm") return;
            focusReceiptField(document.getElementById(actualField.id));
          }}>{actualField.label} 입력칸으로</button> :
            <button type="button" onClick={() => setStage("review")}>품목 검수로</button>}
        </div>}
        <div className="si-actions" role="group" aria-label="검수한 물품 입고 확정" aria-busy={w.viewState().busy || undefined}>
          {w.viewState().busy && <span role="status">입고 저장 중…</span>}
          {w.canWrite() || !w.canReceive() ? <>
            <button className="si-primary si-large" type="submit" disabled={submitBlocked}>등록 · QR 라벨 받기</button>
            <button type="submit" value="save-only" disabled={submitBlocked}>라벨 없이 입고 확정</button>
          </> : <button className="si-primary si-large" type="submit" value="save-only" disabled={submitBlocked}>입고 확정</button>}
        </div>
      </>}
    </div>
  </fieldset></form>;
  const quickOpen = (w.canWrite() || !w.canReceive()) && <button type="button" id="si-quick-open"
    disabled={pendingOrder || w.locked() || !w.canReceiveWithWriteAccess()} onClick={() => w.openQuickReceive()}>
    간편 물품 등록
  </button>;
  return <section className="si-receive" data-intake-stage={stage}>
    {stage === "upload" && quickOpen ? <div className="si-registration-entry">
      <h2>물품 등록</h2>
      <span className="si-guide">{!w.canReceiveWithWriteAccess() ? "간편 등록에는 물품 쓰기와 입고 권한이 필요합니다."
        : pendingOrder ? "연결할 발주를 먼저 확인하세요." : "일반은 증빙 검수, 간편은 코드나 물품명 입력 후 입고를 확정합니다."}</span>
      {quickOpen}
    </div> : <h2>물품 등록</h2>}
    <IntakeSteps stage={stage} blockStage={blockStage} onSelect={openStage} />
    {stage === "upload" && reviewBlocked !== missingItems &&
      <p className="si-intake-hint">{reviewBlocked || "증빙을 추가하거나 기존 검수표로 돌아가세요."}</p>}
    {oneReview || reviewCaption && <p className="si-read-status" role="status" aria-label="문서 판독·검수 상태">
      {activeDocument?.regionResult ? "2차 선택 영역 재판독 완료 · 적용할 품목을 확인하세요." : reviewCaption}
    </p>}
    {stage === "upload" ? <div className="si-intake-start">
      {orderPicker}
      {evidenceInput}
      {!quickOpen && <div className="si-actions">
          <button type="button" disabled={w.locked()} onClick={() => setStage("review")}>수기 입고</button>
          <button type="button" disabled={w.locked()} onClick={() => w.newItem()}>물품 정보만 등록</button>
        </div>}
    </div> : <>
      {!scanning && evidenceInput}
      {stage === "review" && !scanning && r.gptReview && <ReceiptGptNotices notices={r.gptReview.notices}
        disabled={locked || !activeDocument?.gptApplied} checked={r.gptReview.checkedFor === reviewVersion(r)}
        onCheck={checked => {
          if (!metadataCurrent() || !activeDocument?.gptApplied || !r.gptReview) return;
          w.change(() => { if (r.gptReview) r.gptReview.checkedFor = checked ? reviewVersion(r) : undefined; });
        }} />}
      {!oneReview && !scanning && orderPicker}
      {!oneReview && (stage === "confirm" && w.activeDocumentSaved()
        ? activeDocument?.savedLabels?.length
          ? <SavedRackLabels w={w} labels={activeDocument.savedLabels} caption="선택한 증빙의 입고 물품" />
          : <p role="status">{receiptSaved}</p>
        : <>
          {stage === "review" && scanning && scanTools}
          {stage === "review" && reviewSheet}
          {reviewForm}
        </>)}
    </>}
  </section>;
}
function LedgerSteps({ label, steps, current }: { label: string; steps: string[]; current: number }) {
  return <ol className="si-ledger-steps" aria-label={label}>{steps.map((name, index) =>
    <li key={name} aria-current={index === current ? "step" : undefined}>
      <span className="si-step-number" aria-hidden="true">{index + 1}</span>{name}
    </li>
  )}</ol>;
}

function DispatchRecoveryNotice({ w, recovery }: { w: SmartInventoryWorkspace; recovery: DispatchRecovery }) {
  const busy = w.viewState().busy || !!w.viewState().resolving;
  const transaction = w.snapshot()?.transactions.find(row =>
    row.entity === "movement" && row.record.id === recovery.movementId);
  const found = recovery.status === "found";
  const message = recovery.status === "missing" ? "아직 일치하는 전표가 보이지 않습니다. 최근 출고를 대조하거나 잠시 후 다시 조회하세요." :
    recovery.status === "unavailable" ? "연결이 끊겼습니다. 네트워크를 확인한 뒤 같은 배부를 다시 조회하세요." :
    found ? transaction?.voided ? "원래 출고 전표는 취소·원복됐습니다." : "원래 출고 전표가 공동 원장에 저장됐습니다." :
    "이 기기에서 마지막으로 보낸 배부의 처리 결과를 확인하세요.";
  return <section className="si-pending" aria-label="이전 배부 확인">
    <h2>{found ? "이전 배부 결과 확인" : "이전 배부 결과 조회"}</h2><p role="status">{message}</p>
    <div className="si-actions">
      {found && transaction ? <button type="button" className="si-primary" disabled={busy} onClick={() => {
        w.openJournalEntry("movement:" + transaction.record.id);
        w.options.smart?.dismissDispatch?.(recovery.requestId);
      }}>원래 출고 전표 열기</button> :
        <button type="button" className="si-primary" disabled={busy} onClick={() => void w.options.smart?.checkDispatch?.()}>원래 배부 조회</button>}
      {recovery.status === "missing" && (w.ui.tab === "history" ?
        <button type="button" disabled={busy} onClick={() => {
          if (window.confirm("최근 출고와 실물을 대조했습니까? 확인을 마치면 새 배부를 시작할 수 있습니다."))
            w.options.smart?.dismissDispatch?.(recovery.requestId);
        }}>전표 대조 완료</button> :
        <button type="button" disabled={busy} onClick={() => w.openJournal(null, null)}>최근 입출고 대조</button>)}
    </div>
  </section>;
}

function ScanPanel({ w, s }: { w: SmartInventoryWorkspace; s: InventorySnapshot }) {
  const permission = w.canDispatch(), d = permission ? w.ui.scan : newScan(), locked = w.locked() || w.recoveringDispatch();
  const ledger = permission && w.canLedgerDispatch() ? w.ui.ledgerDispatch : undefined;
  const ledgerRecipientScan = !!ledger?.scanTarget;
  const scanEntry = useRef<HTMLHeadingElement>(null);
  const alignedScanner = useRef(false);
  const manualInput = useRef<HTMLInputElement>(null);
  const [manual, setManual] = useState(false);
  const [utility, setUtility] = useState<"recipient" | "shortcut" | null>(null);
  const resumeAfterUtility = useRef(false);
  useEffect(() => {
    const previous = document.title;
    document.title = "물품 배부 · 화순장애인평생교육원";
    w.focusScanEntry(scanEntry.current);
    return () => { document.title = previous; w.stopCamera(false); };
  }, [w]);
  useEffect(() => {
    if (d.stage === "recipient" && d.cameraActive && window.matchMedia("(max-width: 640px)").matches) {
      scanEntry.current?.scrollIntoView({ block: "start" });
      return;
    }
    if (alignedScanner.current || (!d.cameraActive && !d.cameraFailed)) return;
    alignedScanner.current = true;
    const tabs = document.getElementById("si-tab-scan")?.closest<HTMLElement>(".si-tabs");
    const panel = scanEntry.current?.closest(".si-dispatch");
    const list = tabs?.querySelector<HTMLElement>('[role="tablist"]');
    if (tabs && list && panel && list.scrollWidth > list.clientWidth && panel.getBoundingClientRect().top > window.innerHeight / 4) {
      tabs.scrollIntoView({ block: "start" });
    }
  }, [d.stage, d.cameraActive, d.cameraFailed]);
  useEffect(() => {
    if (!permission) {
      setManual(false);
      if (utility === "recipient") setUtility(null);
      return;
    }
    if (ledger && !ledgerRecipientScan) return;
    if (manual && !locked && !utility && (d.stage === "item" || d.stage === "recipient")) manualInput.current?.focus();
    if (manual || locked || utility || !d.requestCamera) return;
    function startWhenVisible() {
      if (document.visibilityState === "hidden" || (d.stage !== "item" && d.stage !== "recipient") || !d.requestCamera) return;
      // A QR shortcut or an explicit scan action grants exactly one startup attempt.
      delete d.requestCamera;
      void w.startCamera();
    }
    startWhenVisible();
    document.addEventListener("visibilitychange", startWhenVisible);
    return () => document.removeEventListener("visibilitychange", startWhenVisible);
  }, [w, permission, d, d.stage, locked, utility, manual, ledger, ledgerRecipientScan]);
  useEffect(() => {
    if (permission && (d.stage === "roster" || d.stage === "review" || ledgerRecipientScan)) scanEntry.current?.focus();
  }, [permission, d.stage, ledgerRecipientScan]);
  function openUtility(which: "recipient" | "shortcut") {
    resumeAfterUtility.current = d.cameraActive;
    w.stopCamera(false); setUtility(which);
  }
  function closeUtility() {
    w.cancelRecipientPrint();
    setUtility(null);
    if (resumeAfterUtility.current) {
      resumeAfterUtility.current = false;
      void w.startCamera();
    }
  }
  function typeCode() {
    delete d.requestCamera;
    w.stopCamera(false);
    setManual(!manual);
  }
  function retryCamera() {
    delete d.requestCamera;
    setManual(false); void w.startCamera();
  }
  const count = Number(d.quantity);
  const validCount = d.item && Number.isSafeInteger(count) && count > 0 && count <= d.item.stock;
  const progress = <LedgerSteps label="배부 절차" steps={["물품 확인", "수량 확인", "수령인 확인", "처리 결과"]}
    current={({ item: 0, quantity: 1, recipient: 2, roster: 2, review: 2, posting: 3, done: 3 })[d.stage]} />;
  const recipients = filterDispatchRecipients(permission ? s.recipients : [], w.ui.recipientSearch);
  const recipientNames = dispatchRecipientNames(recipients);
  return <section className="si-dispatch" aria-label="물품 배부">
    {!permission && <p className="si-permission">물품 수정과 수령인 확인 권한이 있어야 물품 배부를 진행할 수 있습니다.</p>}
    {permission && !ledger && d.stage !== "quantity" && progress}
    <div className="si-scan-card" hidden={!permission}>
      <h2 ref={scanEntry} tabIndex={-1}>{d.stage === "recipient" ? "수령인 QR 스캔" : ledger ? "물품 대장에서 배부" : d.stage === "roster" ? "수령인 명부" : d.stage === "review" ? "배부 내용 확인" : d.stage === "item" && !d.cameraActive ? "배부할 물품 선택" : "물품 QR 배부"}</h2>
      {!ledger && d.stage === "item" && w.canLedgerDispatch() && <div className="si-ledger-entry">
        <button type="button" className="si-primary" disabled={locked} onClick={() => w.chooseLedgerItems()}>물품 대장에서 선택</button>
        {s.dispatchBatch && <button type="button" disabled={locked} onClick={() => w.beginRecipientDispatch()}>수령인 먼저 선택</button>}
        <span>{s.dispatchBatch ? "여러 사람에게 서로 다른 물품을 한 번에 배부할 수 있습니다." : "대장에서 물품을 고르고 명부에서 수령인을 선택하면 QR 없이 배부할 수 있습니다."}</span>
      </div>}
      {ledger && !ledgerRecipientScan && <LedgerDispatchPanel workspace={w} snapshot={s} draft={ledger} locked={locked} />}
      {(!ledger || ledgerRecipientScan) && <>
      <div className="si-camera" hidden={!d.cameraActive}>
        <video id="smart-inventory-camera" muted playsInline aria-label={d.stage === "recipient" ? "수령인 QR 카메라" : "물품 QR 카메라"} />
        <div className="si-camera-guide" aria-hidden="true" />
      </div>
      {(d.stage === "item" || d.stage === "recipient") && <>
        {ledgerRecipientScan && <p className="si-scan-mini">수령인 QR을 읽으면 배부 목록에 수령인이 지정됩니다.</p>}
        {!ledger && d.stage === "recipient" && d.item && <div className="si-scan-mini" role="status"><b>{inventoryPackageName(d.item.item.data.name, d.item.item.data.spec)}</b>
          <span><strong>{d.quantity} {d.item.item.data.unit}</strong> · 수령인 QR을 읽으면 즉시 배부가 확정됩니다.</span></div>}
        {d.camera && !manual && <p className="si-camera-status" role="status">{d.camera}</p>}
        <div className="si-actions si-scan-actions">
          {d.cameraActive ? <button type="button" onClick={() => w.stopCamera()}>카메라 닫기</button> :
            <button type="button" className={d.stage === "recipient" ? "si-primary" : undefined} disabled={locked} onClick={retryCamera}>{d.cameraFailed ? "카메라 다시 시도" : "카메라 열기"}</button>}
          <button type="button" id="si-manual-qr-open" disabled={locked} aria-expanded={manual} aria-controls="si-dispatch-code-entry"
            onClick={typeCode}>스캐너·직접 입력</button>
        </div>
        <form id="si-dispatch-code-entry" hidden={!manual} className="si-manual-qr" onSubmit={event => { event.preventDefault(); if (manual && d.raw.trim() && !locked) void w.acceptScan(d.raw); }}>
          <Field label={d.stage === "item" ? "물품 QR·바코드" : "수령인 카드 QR"}>
            <input ref={manualInput} value={d.raw} maxLength={512} autoComplete="off" autoCapitalize="none" spellCheck={false}
              aria-describedby="si-dispatch-code-help" enterKeyHint="done" disabled={!manual || locked}
              onChange={e => { d.raw = e.target.value; w.notify(); }} />
          </Field>
          <button type="submit" className="si-primary" disabled={!manual || locked || !d.raw.trim()}>{d.stage === "item" ? "물품 확인" : ledgerRecipientScan ? "수령인 확인" : "배부 확정"}</button>
          <small id="si-dispatch-code-help">{d.stage === "item" ? "외장 스캐너로 물품 라벨을 읽거나 등록된 바코드 번호를 입력하세요." : "수령인 카드의 QR을 스캐너로 읽거나 복사한 코드를 붙여 넣으세요."}</small>
        </form>
        {ledgerRecipientScan && <button type="button" onClick={() => w.cancelLedgerRecipientScan()} disabled={locked}>배부 목록으로 돌아가기</button>}
        {!ledger && d.stage === "recipient" && <button type="button" disabled={locked} onClick={() => w.nextRecipient("roster")}>명부에서 수령인 선택</button>}
        {!ledger && d.stage === "recipient" && <button className="si-text-button" disabled={locked} onClick={() => { w.stopCamera(false); d.stage = "quantity"; d.raw = ""; w.notify(); }}>← 수량으로 돌아가기</button>}
      </>}
      {d.stage === "quantity" && d.item && <InventoryDialog title="불출 수량 확인" closeDisabled={locked}
        onClose={() => { w.resetScan(); requestAnimationFrame(() => scanEntry.current?.focus()); }}>
        {progress}
        <div className="si-quantity-step">
          <h3>{inventoryPackageName(d.item.item.data.name, d.item.item.data.spec)}</h3>
          <p>{[d.item.item.data.location, d.item.category].filter(Boolean).join(" · ")}</p>
          <div className="si-live-stock"><span>보유 수량</span><strong>{d.item.stock.toLocaleString("ko-KR")}<small>{d.item.item.data.unit}</small></strong></div>
          <label htmlFor="si-dispatch-quantity">배부할 수량</label>
          <div className="si-quantity-controls">
            <button type="button" aria-label="수량 줄이기" disabled={locked || !validCount || count <= 1}
              onClick={() => { d.quantity = String(count - 1); w.notify(); }}>−</button>
            <input id="si-dispatch-quantity" type="number" min={1} max={d.item.stock} step={1} inputMode="numeric"
              value={d.quantity} aria-describedby="si-issue-stock-after" disabled={locked} onChange={e => { d.quantity = e.target.value; w.notify(); }} />
            <button type="button" aria-label="수량 늘리기" disabled={locked || d.item.stock < 1 || count >= d.item.stock}
              onClick={() => { d.quantity = String(validCount ? count + 1 : 1); w.notify(); }}>+</button>
          </div>
          <p id="si-issue-stock-after" role="status">{validCount
            ? "배부 후 예상 수량 " + (d.item.stock - count).toLocaleString("ko-KR") + " " + d.item.item.data.unit
            : d.item.stock < 1 ? "보유 수량이 0이라 배부할 수 없습니다." : "1부터 보유 수량까지 정수로 입력하세요."}</p>
          <button className="si-primary si-large" disabled={locked || !permission || !validCount} onClick={() => w.nextRecipient()}>수령인 스캔으로 배부 확정</button>
          <button type="button" className="si-large si-roster-option" disabled={locked || !permission || !validCount} onClick={() => w.nextRecipient("roster")}>명부에서 수령인 선택</button>
          <button className="si-text-button" disabled={locked} onClick={() => w.resetScan(true)}>물품 다시 스캔</button>
        </div>
      </InventoryDialog>}
      {permission && (d.stage === "roster" || d.stage === "review") && <DispatchRoster workspace={w} snapshot={s} locked={locked} />}
      {d.stage === "posting" && w.viewState().mutationOutcome !== "uncertain" && <div className="si-posting" role="status"><span className="si-spinner" aria-hidden="true" /><h3>배부 결과를 확인하고 있습니다</h3><p>중복 스캔을 멈췄습니다. 결과가 확인될 때까지 기다려 주세요.</p></div>}
      {d.stage === "done" && d.item && <div className="si-done"><span className="si-done-icon" aria-hidden="true">✓</span><h3>{d.doneCanceled ? "배부 취소·수량 복원 완료" : "배부 완료"}</h3><p><b>{d.recipient?.name}</b> · {inventoryPackageName(d.item.item.data.name, d.item.item.data.spec)}</p><strong>{d.quantity} {d.item.item.data.unit}</strong><p>보유 수량 {stockQuantity(s.operations, d.item.item.id).toLocaleString("ko-KR")} {d.item.item.data.unit}</p><div className="si-actions"><button className="si-primary si-large" onClick={() => w.resetScan(true)} disabled={locked}>다음 물품 스캔</button>{!d.doneCanceled && <button disabled={locked || !w.canWrite()} onClick={() => w.cancelLastDispatch()}>방금 배부 취소·수량 복원</button>}</div></div>}
      </>}
    </div>
    <div className="si-actions si-dispatch-tools">
      {permission && <button type="button" disabled={locked} aria-haspopup="dialog" onClick={() => openUtility("recipient")}>수령인 QR 발급·인쇄</button>}
      <button type="button" disabled={locked} aria-haspopup="dialog" onClick={() => openUtility("shortcut")}>휴대폰 바로가기</button>
    </div>
    {utility === "shortcut" && <InventoryDialog title="휴대폰 바로가기" onClose={closeUtility}>
      <a href={inventoryQuickScanHref}>물품 QR 배부 바로가기</a>
      <p>iPhone은 Safari의 공유 메뉴, Android는 브라우저 메뉴에서 ‘홈 화면에 추가’를 선택하세요.</p>
    </InventoryDialog>}
    {utility === "recipient" && permission && <InventoryDialog title="수령인 QR 발급·인쇄" onClose={closeUtility} closeDisabled={locked && !w.recipientPrintPending() && !w.viewState().pendingRequestId}>
      {w.viewState().pendingRequestId && w.viewState().mutationOutcome === "uncertain" && !w.viewState().busy && <button type="button" disabled={w.viewState().busy} onClick={() => void w.retry()}>같은 요청 결과 다시 확인</button>}
      {w.ui.error && w.ui.message && <p role="alert">{w.ui.message}</p>}
      <Field label="수령인 찾기"><input type="search" value={w.ui.recipientSearch} placeholder="이름" onChange={e => w.change(x => { x.recipientSearch = e.target.value; })} /></Field><p>현재 조회 범위 {recipients.length}명</p><ul className="si-recipient-list">{recipients.map(row => <li key={row.id}><div><strong>{recipientNames.get(row.id)}</strong></div><span className={"si-badge " + (!row.qrToken ? "si-muted" : "")}>{row.qrToken ? "QR 발급됨" : "미발급"}</span><div className="si-actions"><button disabled={locked || !w.canWrite()} onClick={() => w.issueRecipient(row)}>{row.qrToken ? "QR 재발급" : "QR 발급·PDF 받기"}</button>{row.qrToken && <><button disabled={locked} onClick={() => void w.printRecipient(row)}>QR 인쇄</button><button disabled={locked || !w.canWrite()} onClick={() => w.issueRecipient(row, true)}>기존 QR 무효화</button></>}</div></li>)}</ul>{!recipients.length && <p className="si-empty">확인 가능한 활성 수령인이 없습니다. 교육생 명부와 열람 권한을 확인해 주세요.</p>}
    </InventoryDialog>}
  </section>;
}

function HistoryPanel({ w, s }: { w: SmartInventoryWorkspace; s: InventorySnapshot }) {
  const writable = w.canWrite();
  return <HistoryJournal key={s.projectId + ":" + s.actorId + ":" + writable + ":" + w.canReadRecipients()} w={w} s={s}
    writable={writable} locked={w.locked()} readRecipients={w.canReadRecipients()} state={w.viewState()} />;
}

function HistoryJournal({ w, s, writable, locked, readRecipients, state }: {
  w: SmartInventoryWorkspace; s: InventorySnapshot; writable: boolean; locked: boolean; readRecipients: boolean;
  state: ReturnType<SmartInventoryWorkspace["state"]>;
}) {
  const pageSize = 50;
  const [filters, setFilters] = useState(() => ({
    search: "", kind: "all", period: (w.ui.journalPeriod ? "custom" : "all") as JournalPeriod,
    from: w.ui.journalPeriod?.from ?? "", to: w.ui.journalPeriod?.to ?? "", confirmedOnly: !!w.ui.journalPeriod,
  }));
  const [selected, setSelected] = useState<string | null>(w.ui.journalEntryKey ?? null);
  const [cancelAtRevision, setCancelAtRevision] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const journal = useMemo(() => inventoryJournal(s, readRecipients), [s, readRecipients]);
  const categories = useMemo(() => new Map(s.itemMetadata.map(row => [row.itemId, row.category])), [s.itemMetadata]);
  const today = seoulToday(), scopeItemId = w.ui.journalItemId;
  const { from, to } = journalDates(filters.period, today, filters);
  const invalidRange = !!from && !!to && from > to;
  const rows = useMemo(() => filterInventoryJournal(journal, { ...filters, from, to, itemId: scopeItemId }),
    [journal, filters, from, to, scopeItemId]);
  const summaries = useMemo(() => inventoryJournalSummaries(s, journal, rows), [s, journal, rows]);
  const [limit, setLimit] = useState(() => {
    // An outgoing voucher on Home can be older than a page of incoming ones.
    const key = w.ui.journalEntryKey;
    const index = key ? summaries.findIndex(row => "entries" in row ? row.entries.some(entry => entry.key === key) : row.key === key) : -1;
    return (1 + Math.floor(Math.max(0, index) / pageSize)) * pageSize;
  });
  const scopeItem = useMemo(() => scopeItemId && s.operations.items.find(item => item.id === scopeItemId), [scopeItemId, s.operations.items]);
  const entry = journal.find(row => row.key === selected);
  const transaction = entry?.transaction;
  const d = w.ui;
  const canOpenForm = writable && !state.pendingRequestId;
  const correction = canOpenForm ? d.correction : null;
  const correctionEntry = correction && journal.find(row => row.transaction.entity === correction.entity && row.transaction.record.id === correction.id);
  const correctionAvailable = transaction && canCorrectJournalLine(transaction, readRecipients);
  const cancelChanged = !!transaction && (transaction.voided || transaction.record.revision !== cancelAtRevision);
  const message = d.error ? d.message : state.mutationOutcome === "invalid" || state.mutationOutcome === "conflict" ? state.message : "";
  const steps = <LedgerSteps label="입출고 조회 절차" steps={["전표 찾기", "내역 대조", "정정·원복"]}
    current={d.movement || correction || cancelAtRevision !== null ? 2 : entry ? 1 : 0} />;
  function closeDetail() {
    delete w.ui.journalEntryKey;
    setSelected(null); setCancelAtRevision(null); setReason("");
  }
  function updateFilters(values: Partial<typeof filters>) {
    setFilters(current => ({ ...current, ...values }));
    setLimit(pageSize);
  }
  function clearFilters() {
    updateFilters({ search: "", kind: "all", period: "all", from: "", to: "", confirmedOnly: false });
    if (scopeItemId) w.clearJournalItem();
  }
  function exportResults() {
    if (!w.canExportSnapshot(s) || w.canReadRecipients() !== readRecipients || !rows.length || invalidRange) return;
    const current = w.snapshot();
    if (!current) return;
    // Roster visibility can change independently of the inventory revision.
    const authorizedRows = filterInventoryJournal(inventoryJournal(current, readRecipients), { ...filters, from, to, itemId: scopeItemId });
    if (authorizedRows.length) downloadInventoryCsv("입출고_조회결과_" + today + ".csv", journalCsvRows(authorizedRows));
  }
  const dashboardRows = useMemo(() => filterInventoryJournal(journal, { ...filters, from, to, kind: "all", itemId: scopeItemId }),
    [journal, filters, from, to, scopeItemId]);
  const shortcuts = [
    { kind: "purchase", label: "구매 입고 전표", count: dashboardRows.filter(row => row.kind === "purchase").length },
    { kind: "issue", label: "배부·대여 출고 전표", count: dashboardRows.filter(row => row.kind === "issue").length },
    { kind: "missingEvidence", label: "원본 미연결 입고", count: dashboardRows.filter(row => row.missingEvidence).length },
    { kind: "corrected", label: "정정 이력 있는 전표", count: dashboardRows.filter(row => row.corrected).length },
  ];
  const kinds = journalKinds;
  return <>
    <div className="si-panel-heading"><div><h2>최근 입출고</h2></div>
      <button disabled={locked || !writable} onClick={() => { closeDetail(); w.newMovement(); }}>반납·수량 정정 등록</button></div>
    <div className="si-journal-dashboard" role="group" aria-label="전표 빠른 조회">
      {shortcuts.map(card => <button type="button" key={card.kind} data-kind={card.kind} aria-pressed={filters.kind === card.kind}
        onClick={() => updateFilters({ kind: filters.kind === card.kind ? "all" : card.kind })}>
        <span>{card.label}</span><strong>{card.count.toLocaleString("ko-KR")}건</strong></button>)}
    </div>
    {readRecipients && <OutstandingLoans snapshot={s} disabled={locked || !writable} onReturn={loan => w.newMovement(loan)} />}
    {scopeItemId && <div className="si-journal-scope">
      <span>선택한 물품 <strong>{scopeItem ? inventoryPackageName(scopeItem.data.name, scopeItem.data.spec) : "물품 확인 필요"}</strong></span>
      <button type="button" onClick={() => { setLimit(pageSize); w.clearJournalItem(); }}>물품 제한 해제</button>
    </div>}
    <div className="si-ledger-filters">
      <Field label="입출고 전표 찾기"><input type="search" placeholder="물품명·수령인·거래처·전표번호·정정 사유" value={filters.search} onChange={e => updateFilters({ search: e.target.value })} /></Field>
      <Field label="입출고 구분"><select value={filters.kind} onChange={e => updateFilters({ kind: e.target.value, confirmedOnly: e.target.value === "voided" ? false : filters.confirmedOnly })}><option value="all">전체</option>
        {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}<option value="missingEvidence">원본 미연결 입고</option><option value="corrected">정정 이력 있는 전표</option><option value="voided">취소된 전표</option></select></Field>
      <Field label="조회 기간"><select value={filters.period} onChange={e => updateFilters({ period: e.target.value as JournalPeriod })}>
        <option value="all">전체 기간</option><option value="fortnight">최근 14일</option><option value="month">이번 달</option><option value="custom">직접 지정</option>
      </select></Field>
      {filters.period === "custom" && <div className="si-ledger-dates">
        <Field label="시작일"><input type="date" value={filters.from} max={filters.to || undefined} aria-invalid={invalidRange}
          onChange={e => updateFilters({ from: e.target.value })} /></Field>
        <Field label="종료일"><input type="date" value={filters.to} min={filters.from || undefined} aria-invalid={invalidRange}
          onChange={e => updateFilters({ to: e.target.value })} /></Field>
      </div>}
      <label className="si-journal-exclude"><input type="checkbox" checked={filters.confirmedOnly} disabled={filters.kind === "voided"}
        onChange={e => updateFilters({ confirmedOnly: e.target.checked })} />취소된 전표 제외</label>
    </div>
    {invalidRange && <p className="si-error" role="alert">종료일을 시작일과 같거나 이후로 지정하세요.</p>}
    <div className="si-journal-toolbar">
      <p className="si-result-count" role="status">검색 결과 <strong>{rows.length.toLocaleString("ko-KR")}건</strong>
        {summaries.length < rows.length && " · 요약 " + summaries.length.toLocaleString("ko-KR") + "행"}
        {summaries.length > limit && " · " + limit + "행 표시"}</p>
      <button type="button" disabled={!rows.length || invalidRange} onClick={exportResults}>엑셀용 검색 결과 내려받기</button>
    </div>
    {summaries.length > 0 ? <JournalSummaries rows={summaries.slice(0, limit)} initialVoucher={w.ui.journalEntryKey}
      busy={locked} onVoucher={key => { setSelected(key); setCancelAtRevision(null); setReason(""); }} /> : <div className="si-empty">
        <strong>{journal.length ? "조건에 맞는 전표가 없습니다." : "아직 입출고 기록이 없습니다."}</strong>
        {journal.length > 0 && <button type="button" onClick={clearFilters}>전체 전표 보기</button>}</div>}
    {summaries.length > limit && <button type="button" className="si-journal-more" onClick={() => setLimit(count => count + pageSize)}>전표 더 보기</button>}
    {entry && transaction && !state.pendingRequestId && !d.movement && !correction && <InventoryDialog wide title={cancelAtRevision === null ? "입출고 전표 상세" : "전표 취소 확인"}
      onClose={closeDetail} closeDisabled={locked}>
      {steps}
      <article className={"si-transaction" + (transaction.voided ? " si-voided" : "")}>
        <header><div><JournalDirection entry={entry} /><time>{transaction.record.data.date}</time><b>{transaction.voided ? "취소됨" : entry.corrected ? "정정됨" : "확정"}</b></div></header>
        <h3>{entry.party}</h3>
        <p className="si-journal-reference">전표번호 {transaction.record.id}</p>
        <ul className="si-transaction-lines">{entry.products.map((line, index) => <li key={index}>
          <div><strong>{line.name}</strong><small>{[line.code, line.spec, categories.get(line.itemId)].filter(Boolean).join(" · ")}</small></div>
          <div><b>{line.quantity.toLocaleString("ko-KR")} {line.unit}</b>
            {transaction.entity === "purchase" && <small>{line.price === null ? "단가 미기재" : money(line.price) + " / 단가"}</small>}</div>
          {cancelAtRevision === null && <button type="button" disabled={locked || !writable || !correctionAvailable}
            onClick={() => { closeDetail(); w.correct(transaction, transaction.entity === "purchase" ? index : null); }}>{s.lineCorrections ? "내용 정정" : "수량 수정"}</button>}
        </li>)}</ul>
        {entry.purchaseOrder && <p>연결 발주 {entry.purchaseOrder}</p>}
        {entry.reference && <p>{transaction.entity === "purchase" ? "증빙번호 " : "처리 사유 "}{entry.reference}</p>}
        {transaction.entity === "purchase" && <p>{transaction.record.data.evidenceId ? "원본 보호 증빙 연결됨" : "원본 미연결"}</p>}
        {entry.history.length > 0 && <section className="si-journal-events" aria-label="이 전표의 처리 이력"><h3>이 전표의 처리 이력</h3>
          <ol>{entry.history.map(event => <li key={event.requestId}><strong>{event.action === "cancel" ? "취소·원복" : event.action === "correctQuantity" ? "수량 정정" : "전표 내용 정정"}</strong>
            <small>{dateTime(event.at)} · 버전 {event.revision}</small><InventoryActorLabel snapshot={s} actorId={event.actorId} /><p>{event.reason}</p></li>)}</ol></section>}
        <footer>최근 처리 {dateTime(transaction.record.updatedAt)}<small>버전 {transaction.record.revision}</small><InventoryActorLabel snapshot={s} actorId={transaction.record.updatedBy} /></footer>
        {message && <p role="alert">{message}</p>}
        {cancelAtRevision === null && !transaction.voided && <button className="si-cancel" disabled={locked || !writable}
          onClick={() => setCancelAtRevision(transaction.record.revision)}>{transaction.entity === "purchase" ? "입고 건 전체 취소·원복" : "취소·수량 복원"}</button>}
        {cancelAtRevision !== null && <form onSubmit={e => {
          e.preventDefault();
          if (cancelChanged || locked || !writable || !reason.trim()) return;
          w.cancel(transaction, reason.trim()); setCancelAtRevision(null); setReason("");
        }}>
          <p>{cancelChanged ? "전표가 변경됐습니다. 최신 내역을 다시 확인하세요." : "이 전표의 모든 품목이 취소되고 보유 수량이 처리 전으로 돌아갑니다."}</p>
          <Field label="취소 사유"><input required value={reason} maxLength={1000} disabled={locked || cancelChanged} onChange={e => setReason(e.target.value)} /></Field>
          <div className="si-actions"><button disabled={locked} type="button" data-mobile-back="" onClick={() => setCancelAtRevision(null)}>전표로 돌아가기</button>
            <button className="si-primary" disabled={locked || !writable || cancelChanged || !reason.trim()} type="submit">취소·원복 확정</button></div>
        </form>}
      </article>
    </InventoryDialog>}
    {correction && <JournalCorrectionDialog draft={correction} transaction={correctionEntry?.transaction} snapshot={s}
      locked={locked} readRecipients={readRecipients} message={message} onClose={() => w.change(x => { x.correction = null; })}
      onChange={patch => w.change(x => { if (x.correction) Object.assign(x.correction, patch); })} onSubmit={() => w.saveCorrection()} />}
    {!!s.events?.length && <details className="si-audit"><summary>전체 처리 이력</summary><ol>{s.events.map(event => <li key={event.requestId + ":" + event.entity + ":" + event.id + ":" + event.revision}><b>{({ saveItem: "물품 저장", receive: "입고 확정", dispatch: "배부", dispatchBatch: "일괄 배부", saveMovement: "반납·수량 정정", correctQuantity: "수량 수정", correctTransactionLine: "전표 내용 정정", cancel: "취소·원복", issueRecipientQr: "수령인 QR 발급", revokeRecipientQr: "수령인 QR 무효화" } as Record<string, string>)[event.action] ?? "물품 기록 처리"}</b> · {dateTime(event.at)}<small>버전 {event.revision}</small><InventoryActorLabel snapshot={s} actorId={event.actorId} />{event.reason && <p>{event.reason}</p>}</li>)}</ol></details>}
  </>;
}
function MovementEditor({ w, s }: { w: SmartInventoryWorkspace; s: InventorySnapshot }) {
  const { data } = w.ui.movement!;
  const deleted = new Set(s.itemTrash?.map(entry => entry.itemId));
  const item = s.operations.items.find(row => row.id === data.itemId && !deleted.has(row.id));
  const readBorrowers = data.kind === "return" && !!data.itemId && w.canReadRecipients();
  const borrowers = useMemo(() => readBorrowers ? outstandingLoans(s, data.itemId).filter(row => row.canReturn) : [],
    [s, data.itemId, readBorrowers]);
  const stock = item ? stockQuantity(s.operations, item.id) : 0;
  const outstanding = borrowers.find(entry => entry.learnerId === data.learnerId)?.quantity ?? 0;
  const min = data.kind === "return" ? 1 : Math.max(-1000000, -stock);
  const max = data.kind === "return" ? Math.min(outstanding, 1000000) : 1000000;
  const valid = !!item && Number.isSafeInteger(data.quantity) && data.quantity !== 0 && data.quantity >= min && data.quantity <= max;
  const nextStock = stock + data.quantity;
  return <form id="oi-movement-form" onSubmit={event => {
    event.preventDefault(); if (valid && data.reason.trim()) w.saveMovement();
  }}><fieldset disabled={w.locked() || !w.canWrite()}><div className="si-form-grid">
    <Field label="처리일"><input type="date" required value={data.date} onChange={e => w.change(x => { x.movement!.data.date = e.target.value; })} /></Field>
    <Field label="물품"><select required value={data.itemId} onChange={e => w.change(x => {
      x.movement!.data.itemId = e.target.value; x.movement!.data.learnerId = null;
    })}><option value="">물품 선택</option>{s.operations.items.filter(row => !deleted.has(row.id)).map(row => <option key={row.id} value={row.id}>
      {inventoryPackageName(row.data.name, row.data.spec)} · {row.data.spec}
    </option>)}</select></Field>
    <Field label="처리 구분"><select value={data.kind} onChange={e => w.change(x => {
      x.movement!.data.kind = e.target.value as OpsMovement["kind"]; x.movement!.data.learnerId = null;
    })}><option value="return">대여품 반납</option><option value="adjust">수량 정정(증가·감소)</option></select></Field>
    {data.kind === "return" && <Field label="수령인"><select required value={data.learnerId || ""} onChange={e => w.change(x => { x.movement!.data.learnerId = e.target.value || null; })}>
      <option value="">수령인 선택</option>{borrowers.map(row => <option key={row.learnerId} value={row.learnerId}>{row.holder} · {row.institutionNumber} · 미반납 {row.quantity}</option>)}
    </select></Field>}
    <Field label={data.kind === "adjust" ? "정정 수량(감소는 음수)" : "반납 수량"}><input required type="number" min={min} max={max} step={1}
      value={data.quantity || ""} onChange={e => w.change(x => { x.movement!.data.quantity = Number(e.target.value); })} /></Field>
    <Field label="사유"><input required maxLength={1000} value={data.reason} onChange={e => w.change(x => { x.movement!.data.reason = e.target.value; })} /></Field>
    </div>
    {item && <p className="si-help" role="status">보유 수량 {stock.toLocaleString("ko-KR")} {item.data.unit}
      {valid && <> · 처리 후 예상 수량 {nextStock.toLocaleString("ko-KR")} {item.data.unit}</>}
      {data.kind === "return" && !borrowers.length && <> · 이 물품을 반납할 수 있는 대여 기록이 없습니다.</>}
      {data.kind === "return" && data.learnerId && data.quantity > outstanding && <> · 미반납 수량 {outstanding} {item.data.unit} 이내로 입력하세요.</>}
      {data.kind === "adjust" && nextStock < 0 && <> · 보유 수량보다 많이 차감할 수 없습니다.</>}
    </p>}
    <div className="si-actions"><button className="si-primary" type="submit" disabled={!valid || !data.reason.trim()}>반납·정정 저장</button>
      <button type="button" onClick={() => w.change(x => { x.movement = null; })}>닫기</button></div>
  </fieldset></form>;
}
