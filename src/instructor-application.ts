import { instructorGender } from "./instructor-evidence";

export const instructorSubjectLabels = { subject: "주과목", preferredSecond: "2순위 희망 과목", preferredThird: "3순위 희망 과목" } as const;
export type InstructorSubjectKey = keyof typeof instructorSubjectLabels;
export type InstructorApplication = Partial<Record<"name" | "phone" | "gender" | "email" | InstructorSubjectKey, string>>;
const label = (value: string) => value.normalize("NFKC").replace(/[\s:：]/gu, "").toLowerCase();
const text = (value = "") => value.normalize("NFKC").replace(/\s+/gu, " ").trim();

function preferredSubjects(cells: string[]): Partial<Record<InstructorSubjectKey, string>> {
  const section = cells.findIndex(cell => label(cell).replace(/^[◉○●■□]+/u, "") === "교육희망분야");
  if (section < 0) return {};
  const nextSection = cells.findIndex((cell, index) => index > section && /^\s*[◉○●■□]/u.test(cell));
  const choices = cells.slice(section + 1, nextSection < 0 ? undefined : nextSection);
  const first = choices.findIndex(cell => /^[123]순위$/u.test(label(cell)));
  if (first < 0) return {};
  const headers = choices.slice(0, first).map(label);
  const categoryColumn = headers.indexOf("구분");
  const subjectColumn = headers.indexOf("과목명");
  if (categoryColumn < 0 || subjectColumn <= categoryColumn) return {};
  const keys = Object.keys(instructorSubjectLabels) as InstructorSubjectKey[];
  const subjects: Partial<Record<InstructorSubjectKey, string>> = {};
  keys.forEach((key, index) => {
    const row = choices.findIndex(cell => label(cell) === `${index + 1}순위`);
    if (row < 0) return;
    const column = row + subjectColumn - categoryColumn;
    if (choices.slice(row + 1, column + 1).some(cell => /^[123]순위$/u.test(label(cell)))) return;
    const value = text(choices[column]);
    if (value && value.length <= 120 && !/^(?:미정|없음|과목명|교육주제)$/u.test(label(value))) subjects[key] = value;
  });
  return subjects;
}

export function readInstructorApplicationTables(tables: readonly string[][]): InstructorApplication {
  const cover = tables.find(cells => label(cells[0] ?? "") === "강사지원서" && cells.some(cell => label(cell) === "과목명"));
  if (!cover) return {};
  const resume = tables.find(cells => ["성명", "연락처", "e-mail"].every(key => cells.some(cell => label(cell) === key)));
  const after = (cells: string[] | undefined, keys: string[], offset = 1) => {
    const index = cells?.findIndex(cell => keys.includes(label(cell))) ?? -1;
    return index >= 0 ? text(cells?.[index + offset]) : "";
  };
  const name = after(resume, ["성명", "이름"]);
  const signature = cover.find(cell => /^성\s*명\s*[:：]/u.test(cell));
  if (signature && name && !label(signature).includes(label(name))) return {};
  const phone = after(resume, ["연락처", "전화번호", "휴대폰", "휴대전화"]);
  const email = after(resume, ["e-mail", "email", "이메일", "전자우편"]);
  const gender = instructorGender(after(resume, ["성별"]) || after(cover, ["성별"]));
  return {
    ...(/^[\p{L} .'-]{2,120}$/u.test(name) ? { name } : {}),
    ...(/^01[016789][ -]?\d{3,4}[ -]?\d{4}$/u.test(phone) ? { phone } : {}),
    ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) && email.length <= 254 ? { email } : {}),
    ...(gender ? { gender } : {}),
    ...preferredSubjects(cover),
  };
}

export function splitInstructorAssignment(value: string) {
  const subjects = { subject: "", preferredSecond: "", preferredThird: "" };
  let notes = value;
  for (const key of Object.keys(instructorSubjectLabels) as InstructorSubjectKey[]) {
    const prefix = `${instructorSubjectLabels[key]}:`;
    if (!notes.startsWith(prefix)) continue;
    const [line] = notes.split(/\r?\n/u, 1);
    subjects[key] = line.slice(prefix.length).trim();
    notes = notes.slice(line.length).replace(/^\r?\n/u, "");
  }
  return { ...subjects, notes };
}

export function formatInstructorAssignment(subjects: Record<InstructorSubjectKey, string>, notes: string) {
  const entries = Object.keys(instructorSubjectLabels) as InstructorSubjectKey[];
  return [...entries.flatMap(key => subjects[key].trim() ? [`${instructorSubjectLabels[key]}: ${subjects[key].trim()}`] : []), notes].filter(Boolean).join("\n");
}
