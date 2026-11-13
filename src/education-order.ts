import type { OpsProgram } from "./operations-types";
type ProgramRow = { id: string; data: OpsProgram };
export const selfHelpProgram = (p: OpsProgram) =>
  /^자조\s*모임/.test(p.title.trim());
export function compareEducationPrograms(a: ProgramRow, b: ProgramRow): number {
  return (
    a.data.weekday - b.data.weekday ||
    a.data.startTime.localeCompare(b.data.startTime) ||
    Number(selfHelpProgram(a.data)) - Number(selfHelpProgram(b.data)) ||
    a.data.title.localeCompare(b.data.title, "ko") ||
    a.id.localeCompare(b.id)
  );
}

export const educationProgramTitle = (title: string): string => title.replace(/[（(]\s*(?:오전|오후|\d+\s*교시)\s*[)）]/g, "").replace(/\s+/g, " ").trim();

export const educationSearchText = (value: string): string => value.normalize("NFC").replace(/\s+/g, "").toLocaleLowerCase("ko-KR");
