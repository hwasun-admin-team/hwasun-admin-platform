import { isLibraryKdcClassification, isLibraryKdcGroup, libraryKdcGroups, libraryKdcOtherPrefix } from "./library-kdc";

type ReaderLoan = {
  bookId: string; title: string; author: string; kdcClassification: string | null;
  loanedAt: string; hasReview: boolean;
};

export function readerInsight(loans: readonly ReaderLoan[]): { predicted: boolean; headline: string; description: string } {
  const summary = (headline: string, description: string) => ({ predicted: false, headline, description });
  if (!loans.length) return summary("아직 대여 기록이 없어요", "책을 빌리면 분야별 대여 기록을 살펴볼 수 있어요.");

  // Only the ten public KDC headings can appear in an insight. Custom labels are free text.
  const groups = libraryKdcGroups.map(name => ({ name, count: 0, follows: 0 }));
  const history = loans.map(({ kdcClassification: code, loanedAt }) => {
    const group = isLibraryKdcClassification(code) && !code.startsWith(libraryKdcOtherPrefix)
      ? groups[Number(isLibraryKdcGroup(code) ? code.at(-1) : code[0])] : null;
    if (group) group.count++;
    return { group, time: Date.parse(loanedAt) };
  }).sort((a, b) => a.time - b.time);

  const seen = groups.filter(group => group.count);
  const known = seen.reduce((sum, group) => sum + group.count, 0);
  if (!known) return summary("아직 분야를 알 수 없어요", `대여 ${loans.length}건에 한국십진분류 대분류가 지정되지 않았어요.`);
  if (seen.length === 1) return summary(`${seen[0].name} 책을 ${known}번 빌렸어요`,
    known < loans.length ? `나머지 ${loans.length - known}건은 분야를 확인하기 어려워요.`
      : "여러 분야의 대여 기록이 쌓이면 다음에 둘러볼 서가를 제안해요.");

  // Learn only the Markov row for the latest field. A missing field or a batch
  // with identical timestamps breaks the sequence rather than implying an order.
  const ordered = history.map(({ time, group }, i) =>
    history[i - 1]?.time === time || history[i + 1]?.time === time ? null : group);
  const latest = ordered.at(-1);
  if (known >= 5 && latest && history.every(({ time }) => Number.isFinite(time))) {
    for (let i = 1; i < ordered.length; i++) {
      const next = ordered[i];
      if (ordered[i - 1] === latest && next) next.follows++;
    }
    // Smooth with two observations distributed by this reader's own frequencies.
    // Multiply by the common denominator so exact ties stay exact.
    const score = (group: typeof latest) => group.follows * known + 2 * group.count;
    const [best, second] = [...seen].sort((a, b) => score(b) - score(a));
    if (best.follows >= 2 && score(best) > score(second)) {
      const pattern = best === latest ? `${latest.name} 책을 연달아 빌린` : `${latest.name} 책 다음에 ${best.name} 책을 빌린`;
      return {
        predicted: true,
        headline: `다음엔 ${best.name} 서가를 둘러볼까요?`,
        description: `${pattern} 경우가 ${best.follows}번 있어요. 분야가 확인된 대여 ${known}건 중 ${best.name} 책은 ${best.count}건이에요.`,
      };
    }
  }

  const most = Math.max(...seen.map(group => group.count));
  const leaders = seen.filter(group => group.count === most);
  const headline = leaders.length === 1 ? `${leaders[0].name} 책을 가장 많이 빌렸어요`
    : `${leaders.length === 2 ? leaders.map(group => group.name).join("·") : `${leaders.length}개 분야`}, 나란히 ${most}건씩`;
  const total = known === loans.length ? `대여 ${known}건` : `분야가 확인된 대여 ${known}건`;
  return summary(headline, leaders.length === 1
    ? `${total} 중 ${most}건이 ${leaders[0].name} 분야예요.` : `${total}에 ${seen.length}개 분야가 담겨 있어요.`);
}
