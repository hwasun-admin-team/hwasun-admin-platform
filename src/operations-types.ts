export type OpsScope = { userId: string; projectId: string };
export type OpsProgram = { sourceId: string | null; title: string; category: string; academicYear: number; semester: 1 | 2; weekday: number; startTime: string; endTime: string; room: string; active: boolean; scheduleMode: "weekly" | "specific_dates"; sessionDates: string[]; capacity: number | null; instructorName: string; notes: string };
export type OpsLearner = { institutionNumber: string; name: string; phone: string; guardianName: string; guardianPhone: string; status: "active" | "inactive"; notes: string };
export type OpsEnrollment = { programId: string; learnerId: string; assignedFrom: string; assignedTo: string; status: "active" | "waitlisted" | "withdrawn"; notes: string };
export type OpsItem = { name: string; spec: string; unit: string; kind: "consumable" | "loan"; location: string; minimumQuantity: number; active: boolean; notes: string };
export type OpsPurchase = { date: string; vendor: string; documentType: "receipt" | "statement" | "manual"; evidenceId: string | null; reference: string; lines: { itemId: string; quantity: number; unitPrice: number }[]; notes: string };
export type OpsMovement = { date: string; itemId: string; learnerId: string | null; kind: "issue" | "return" | "adjust"; quantity: number; reason: string };
export type OpsEntityMap = { program: OpsProgram; learner: OpsLearner; enrollment: OpsEnrollment; item: OpsItem; purchase: OpsPurchase; movement: OpsMovement };
export type OpsEntity = keyof OpsEntityMap;
export type OpsRecord<K extends OpsEntity = OpsEntity> = { id: string; revision: number; data: OpsEntityMap[K]; updatedAt: string; updatedBy: string };
export type OpsSnapshot = { contractVersion: "operations-ledger-1"; projectId: string; role: "operator"; programs: OpsRecord<"program">[]; learners: OpsRecord<"learner">[]; enrollments: OpsRecord<"enrollment">[]; items: OpsRecord<"item">[]; purchases: OpsRecord<"purchase">[]; movements: OpsRecord<"movement">[] };
export type OpsSaveCommand = { [K in OpsEntity]: { type: "save"; entity: K; id: string; expectedRevision: number; data: OpsEntityMap[K] } }[OpsEntity];
export type OpsCommand = OpsSaveCommand | { type: "importPrograms"; programs: OpsProgram[] };
export type OpsReceipt = { contractVersion: "operations-ledger-1"; requestId: string; id: string | null; revision: number | null; importedCount: number };
export type OpsPhase = "disconnected" | "loading" | "ready" | "denied" | "unavailable";
export type OpsViewState = { phase: OpsPhase; snapshot: OpsSnapshot | null; busy: boolean; message: string; mutationOutcome?: "none" | "saved" | "conflict" | "invalid" | "uncertain" | "access"; pendingRequestId?: string };
export interface OpsWorkspacePort {
 state(): OpsViewState;
 subscribe(listener: () => void): () => void;
 execute(command: OpsCommand, requestId?: string): Promise<boolean>;
 refresh(): Promise<boolean>;
}
export type ReceiptDraftLine = { name: string; spec: string; unit: string; quantity: number | null; unitPrice: number | null; raw: string };
/** Left edge x and vertical center y from the top of the upright page or rectified OCR canvas. */
export type ReceiptLayoutToken = {
  text: string; x: number; y: number; width: number; height?: number;
  /** Tesseract word score (0–100) and a stronger isolated reading for optional review. */
  confidence?: number; reread?: string; otherReading?: string; otherWeak?: boolean;
};
/** Ephemeral comparison of an uncertain printed title with the same pixels in
 * the upright OCR canvas. The first reading stays in the original page text. */
export type ReceiptTitleRead = {
  row: number; uncertain: boolean; candidate?: string;
  shape?: "narrowLatin" | "mixedHangul" | "overlap";
  left: number; top: number; width: number; height: number;
};
export type ReceiptPosFigure = {
  row: number; valuesRow: number; index: number; code: string;
  field: "unitPrice" | "amount" | "quantity"; text: string; corroborated?: string;
  left: number; top: number; width: number; height: number;
};
export type ReceiptPaperPerspective = {
  leftTop: number; leftBottom: number; rightTop: number; rightBottom: number; start: number; span: number;
};
export type ReceiptSourceTransform = [number, number, number, number, number, number];
export type ReceiptLayoutPage = { panel?: "왼쪽" | "오른쪽"; toSource?: ReceiptSourceTransform; sourceFrame?: { x: number; y: number; width: number; height: number }; perspective?: ReceiptPaperPerspective; page: number; width: number; height: number; tokens: ReceiptLayoutToken[]; text?: string; titleReads?: ReceiptTitleRead[]; posFigures?: ReceiptPosFigure[] };
export type ReceiptDraft = { layoutPages?: ReceiptLayoutPage[]; date: string; vendor: string; reference: string; lines: ReceiptDraftLine[]; rawText: string; warnings: string[] };
export type ReceiptOCRProgress = { status: string; progress: number };
export interface ReceiptOCRService { recognize(file: File, onProgress: (progress: ReceiptOCRProgress) => void, signal?: AbortSignal): Promise<ReceiptDraft>; }
