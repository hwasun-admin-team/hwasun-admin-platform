import { escapeText as esc } from "./practical-workspace";
import { journalLecture } from "./structured-journal";
import { journalSessions, openEndedJournal, type JournalProgramRow } from "./journal-model";
import { educationProgramTitle } from "./education-order";

export type PaperEntry = { sessionDate?: string | null; topic: string; content: string; notes: string; photos: [string, string] };
export type PaperMode = "single" | "bundle" | "six";
export function journalPaper(program: JournalProgramRow, current: number, read: (session:number) => PaperEntry, mode: PaperMode = "single", recorded:number[] = []) {
  const p = program.data, dates = [...p.sessionDates].sort(), count = Math.max(journalSessions(program),current,...recorded);
  const sheet = (index: number) => {
    const first = 2 * index + 1;
    const lectures = [first, first + 1].filter(n => n <= count).map(n => {
      const date = read(n).sessionDate ?? dates[n - 1];
      return journalLecture(read(n), n, p, date, false, false, program.attendanceByDate?.[date], true);
    });
    return `<section class="sj-a4" aria-label="${first}강부터 A4 양식">${lectures.join("")}</section>`;
  };
  if (mode === "single") return sheet(Math.floor((current - 1) / 2));
  const actual = recorded.map(n=>read(n).sessionDate).filter((v):v is string=>!!v).sort();
  const period = dates.length ? dates : actual;
  const range = period.length ? period[0] + " ~ " + period[period.length - 1] : "일정 미정";
  const cover = `<section class="sj-a4 sj-cover"><dl>
    <dt>프로그램명</dt><dd>${esc(educationProgramTitle(p.title))}</dd><dt>강사명</dt><dd>${esc(p.instructorName)}</dd>
    <dt>강의기간</dt><dd>${esc(range)}</dd><dt>강의횟수</dt><dd>${openEndedJournal(program) ? "등록 "+recorded.length : count}강</dd>
    <dt>강사비 지급차수</dt><dd></dd><dt>비 고</dt><dd>(1 ~ ${count}강)</dd></dl></section>`;
  const toc = Array.from({length: Math.ceil(count / 30)}, (_, i) => {
    const rows = Array.from({length: Math.min(count - i * 30, 30)}, (_, j) => {
      const n = i * 30 + j + 1;
      return `<li>${n}강 · ${esc(read(n).sessionDate || dates[n-1] || "일정 미정")}　${esc(read(n).topic || "—")}</li>`;
    });
    return `<section class="sj-a4 jw-contents"><h2>목차 · ${esc(educationProgramTitle(p.title))}</h2><ul>${rows.join("")}</ul></section>`;
  });
  const pages = [cover, ...toc, ...Array.from({length: Math.ceil(count/2)}, (_,i) => sheet(i))];
  if (mode === "bundle") return pages.join("");
  return Array.from({length: Math.ceil(pages.length/6)}, (_,i) =>
    `<div class="sj-six-page">${pages.slice(i*6,i*6+6).map(page => `<div class="sj-six-cell">${page}</div>`).join("")}</div>`).join("");
}
