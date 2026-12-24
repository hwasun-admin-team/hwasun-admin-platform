import type { ReportLoan, ReportPeriod } from "./library-api";
import { libraryLabelBand } from "./library-label-layout";
import { libraryKdcOtherPrefix } from "./library-kdc";

const calendar = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Seoul" });
export const reportDay = (at?: string) => calendar.format(at ? new Date(at) : new Date());

function monthIndex(date: string) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

export function readerStats(loans: ReportLoan[], period: ReportPeriod) {
  const last = monthIndex(period.asOf);
  const counts = new Map<number, number>();
  const titles = new Map<string, number>();
  const authors = new Map<string, number>();
  const fields = new Map<string, { name: string; count: number; color: string }>();
  let first = last, reviews = 0, active = 0, overdue = 0;
  for (const loan of loans) {
    const month = monthIndex(reportDay(loan.loanedAt));
    first = Math.min(month, first);
    counts.set(month, (counts.get(month) ?? 0) + 1);
    titles.set(loan.title, (titles.get(loan.title) ?? 0) + 1);
    const author = loan.author.trim();
    if (author) authors.set(author, (authors.get(author) ?? 0) + 1);
    if (loan.hasReview) reviews++;
    if (!loan.returnedAt) {
      active++;
      if (loan.dueDate < period.asOf) overdue++;
    }
    const code = loan.kdcClassification;
    if (!code || code.startsWith(libraryKdcOtherPrefix)) continue;
    const { name, color } = libraryLabelBand(code);
    const item = fields.get(name) ?? { name, color, count: 0 };
    item.count++;
    fields.set(name, item);
  }
  const months = last - (period.from ? monthIndex(period.from) : first) + 1;
  const bars = Array.from({ length: Math.min(12, months) }, (_, index) => {
    const month = last - Math.min(12, months) + 1 + index;
    return { label: Math.floor(month / 12) + "년 " + (month % 12 + 1) + "월", month: month % 12 + 1, count: counts.get(month) ?? 0 };
  });
  const groups = [...fields.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"));
  function mostFrequent(items: Map<string, number>) {
    const [top, next] = [...items.entries()].sort((a,b) => b[1] - a[1]);
    return top && top[1] > 1 && top[1] !== next?.[1] ? top : null;
  }
  return { months, activeMonths: counts.size, frequentTitle: mostFrequent(titles), frequentAuthor: mostFrequent(authors), average: (loans.length / months).toFixed(1), active, reviews, overdue, bars, groups,
    unclassified: loans.length - groups.reduce((sum, group) => sum + group.count, 0),
    repeat: loans.length - new Set(loans.map(loan => loan.bookId)).size };
}
