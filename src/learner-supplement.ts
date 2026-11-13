import { peopleDate } from "./people-model";
import type { PersonRecord } from "./people-types";
export type LearnerSupplement = {
  name: string;
  gender: string;
  birthDate: string;
  disability: string;
  severity: string;
};
export function parseLearnerSupplement(text: string): LearnerSupplement[] {
  if (text.length > 100000) throw Error("100KB 이내의 표를 입력하세요.");
  const rows: LearnerSupplement[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/).filter((s) => s.trim())) {
    const c = line.includes("|")
      ? line
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((s) => s.trim())
      : line.split("\t").map((s) => s.trim());
    if (c[0] === "성명" || c.every((s) => /^[-: ]*$/.test(s))) continue;
    if (c.length !== 5 && c.length !== 7)
      throw Error(
        "성명·성별·생년월일·장애유형·장애정도 5열 또는 나이·연령대를 포함한 7열 표를 입력하세요.",
      );
    const [name, gender, birthDate] = c,
      disability = c[c.length - 2],
      severity = c[c.length - 1];
    if (
      !name ||
      name.length > 120 ||
      !["남", "여"].includes(gender) ||
      !peopleDate(birthDate, false) ||
      !disability ||
      disability.length > 120 ||
      !["중증", "경증"].includes(severity)
    )
      throw Error("성명·성별·생년월일·장애정보 형식을 확인하세요.");
    const key = name.normalize("NFC") + ":" + birthDate;
    if (seen.has(key))
      throw Error("입력 표에 같은 성명·생년월일이 중복되어 있습니다.");
    seen.add(key);
    rows.push({
      name: name.normalize("NFC"),
      gender,
      birthDate,
      disability,
      severity,
    });
  }
  if (!rows.length || rows.length > 500)
    throw Error("1~500명의 표를 입력하세요.");
  return rows;
}
export function matchLearnerSupplement(
  input: LearnerSupplement,
  people: PersonRecord[],
) {
  const candidates = people.filter(
    (p) =>
      p.kind === "learner" &&
      p.data.name.trim().normalize("NFC") === input.name &&
      p.data.birthDate === input.birthDate,
  );
  return candidates.length === 1 ? candidates[0] : null;
}
