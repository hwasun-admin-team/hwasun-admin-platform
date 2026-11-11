import type { OpsScope } from "./operations-types";
export type PeopleKind = "instructor" | "learner";
export type PeopleValue = string | number | boolean | null;
export type PeopleData = { name: string; phone: string; email: string; gender: string; birthDate: string; address: string; status: "active" | "inactive"; guardianName: string; guardianPhone: string; guardianRelationship: string; specialty: string; qualifications: string; engagementType: "internal" | "external" | "unspecified"; startDate: string; endDate: string; notes: string; extraValues: Record<string, PeopleValue> };
export type PeopleSource = { system: "hamkke-baeum-platform"; id: string; revision: number; maskedPhone: string; importedAt: string };
export type PersonRecord = { id: string; kind: PeopleKind; revision: number; baseRevision: number | null; institutionNumber: string | null; data: PeopleData; source: PeopleSource | null; updatedAt: string; updatedBy: string };
export type PeopleFieldData = { kind: PeopleKind; label: string; type: "text" | "multiline" | "number" | "date" | "choice" | "boolean"; choices: string[]; active: boolean };
export type PeopleField = { id: string; revision: number; data: PeopleFieldData };
export type InstructorAssignment = { programId: string; instructorId: string | null; revision: number; notes: string };
export type PeopleImportSummary = { requestId: string; sourceRevision: number; importedAt: string; instructors: number; learners: number; skipped: number; assignments: number; enrollments: number; unresolved: number };
export type PeopleSnapshot = { contractVersion: "people-directory-1"; projectId: string; people: PersonRecord[]; fields: PeopleField[]; assignments: InstructorAssignment[]; imports: PeopleImportSummary[] };
export type PeopleImportPerson = { sourceId: string; kind: PeopleKind; data: PeopleData; maskedPhone: string };
export type PeopleImportPayload = { system: "hamkke-baeum-platform"; sourceRevision: number; extractedAt: string; people: PeopleImportPerson[]; assignments: { sourceProgramId: string; sourceInstructorId: string }[]; enrollments: { sourceProgramId: string; sourceLearnerId: string }[] };
export type PeopleCommand = { type: "savePerson"; id: string; kind: PeopleKind; expectedRevision: number; expectedBaseRevision: number | null; data: PeopleData } | { type: "saveField"; id: string; expectedRevision: number; data: PeopleFieldData } | { type: "assignInstructor"; programId: string; instructorId: string | null; expectedRevision: number; expectedProgramRevision: number; notes: string } | { type: "importPeople"; payload: PeopleImportPayload };
export type PeopleReceipt = { contractVersion: "people-directory-1"; requestId: string; id: string | null; revision: number | null; imported: number; skipped: number; unresolved: number };
export type PeopleState = { phase: "disconnected" | "loading" | "ready" | "denied" | "unavailable"; snapshot: PeopleSnapshot | null; busy: boolean; message: string; mutationOutcome: "none" | "saved" | "conflict" | "invalid" | "uncertain" | "access"; pendingRequestId?: string };
export interface PeoplePort { state(): PeopleState; subscribe(listener: () => void): () => void; execute(command: PeopleCommand, requestId?: string): Promise<boolean>; refresh(): Promise<boolean>; }
export type PeopleScope = OpsScope;
