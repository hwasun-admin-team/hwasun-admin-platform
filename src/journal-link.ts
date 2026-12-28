import type { JournalProgramRow, JournalRecord } from "./journal-model";

type JournalTarget = Pick<JournalRecord, "programId" | "instructorId" | "session">;
const keys = ["journalProgram", "journalInstructor", "journalLesson"] as const;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export function journalHref({ programId, instructorId, session }: JournalTarget): string {
  return "?" + new URLSearchParams({
    view: "education-journal", journalProgram: programId, journalInstructor: instructorId, journalLesson: String(session),
  });
}

export function removeJournalLink(params: URLSearchParams) {
  for (const key of keys) params.delete(key);
}

export function hasJournalLink(params: URLSearchParams) {
  return keys.some(key => params.has(key));
}

// undefined permits ordinary resume. A broken or expired link must never resume another lesson.
export function resolveJournalLink(params: URLSearchParams, data: {
  programs: Pick<JournalProgramRow, "id" | "instructorId">[];
  journals: JournalTarget[];
}): JournalTarget | null | undefined {
  if (!hasJournalLink(params)) return undefined;
  if (keys.some(key => params.getAll(key).length !== 1)) return null;
  const programId = params.get("journalProgram")!.toLowerCase();
  const instructorId = params.get("journalInstructor")!.toLowerCase();
  const lesson = params.get("journalLesson")!;
  const session = Number(lesson);
  if (!uuid.test(programId) || !uuid.test(instructorId) || !/^[1-9]\d{0,2}$/.test(lesson) || session > 500) return null;
  if (!data.programs.some(p => p.id === programId && p.instructorId === instructorId) ||
      !data.journals.some(r => r.programId === programId && r.instructorId === instructorId && r.session === session)) return null;
  return { programId, instructorId, session };
}
