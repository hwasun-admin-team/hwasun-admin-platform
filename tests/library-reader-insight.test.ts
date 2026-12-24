import { describe, expect, it } from "vitest";
import { readerInsight } from "../src/library-reader-insight";

const literature = "813", history = "980", science = "430";
function loans(...codes: (string | null)[]) {
  return codes.map((kdcClassification, index) => ({
    bookId: `book-${index}`, title: "시험용 제목", author: "시험용 저자", kdcClassification,
    loanedAt: new Date(Date.UTC(2026, 0, 1, index)).toISOString(), hasReview: false,
  }));
}

describe("readerInsight", () => {
  it("summarizes empty, unclassified and sparse histories without predicting", () => {
    expect(readerInsight([])).toMatchObject({ predicted: false, headline: "아직 대여 기록이 없어요" });
    const unknown = readerInsight(loans(null, "other:임의 문구", "group:11", "80"));
    expect(unknown.predicted).toBe(false);
    expect(unknown.description).toContain("4건");
    expect(unknown.description).not.toContain("임의 문구");
    const few = readerInsight(loans(literature, history, literature, history));
    expect(few).toMatchObject({ predicted: false, headline: "문학·역사, 나란히 2건씩" });
  });

  it("counts repeated loans, groups codes and temporary headings, and excludes custom labels", () => {
    const items = loans("004", "010", "group:0", "004", "004", "other:문학", null);
    items[3].bookId = items[0].bookId;
    const result = readerInsight(items);
    expect(result).toMatchObject({ predicted: false, headline: "총류 책을 5번 빌렸어요" });
    expect(result.description).toContain("나머지 2건");
    expect(readerInsight(loans(...Array(6).fill(literature))).predicted).toBe(false);
  });

  it("uses chronological transitions even when field totals are identical, without mutating the input", () => {
    const items = loans(literature, history, "group:8", "910", science, science, literature);
    items[0].loanedAt = "2026-01-01T09:00:00+09:00";
    const newestFirst = Object.freeze([...items].reverse());
    const result = readerInsight(newestFirst);
    expect(result).toEqual(readerInsight(items));
    expect(result.predicted).toBe(true);
    expect(result.headline).toContain("역사");
    expect(result.description).toContain("문학 책 다음에 역사 책을 빌린 경우가 2번");
    expect(result.description).toContain("7건 중 역사 책은 2건");
    const alternate = readerInsight(loans(literature, science, literature, science, history, history, literature));
    expect(alternate.predicted).toBe(true);
    expect(alternate.headline).toContain("자연과학");
  });

  it("uses the reader's field frequencies to smooth equally frequent transitions, but never breaks an exact tie arbitrarily", () => {
    const cycle = [literature, history, literature, science];
    const tied = readerInsight(loans(...cycle, ...cycle, literature));
    expect(tied.predicted).toBe(false);
    expect(tied.description).toContain("9건 중 5건이 문학");
    const moreScience = readerInsight(loans(...cycle, ...cycle, science, literature));
    expect(moreScience.predicted).toBe(true);
    expect(moreScience.headline).toContain("자연과학");
  });

  it("does not bridge a missing field, predict from a single pair or guess the latest field", () => {
    const sequence = [literature, history, literature, history, literature];
    expect(readerInsight(loans(...sequence)).predicted).toBe(true);
    for (const gap of [null, "other:문학", "bad"]) {
      expect(readerInsight(loans(literature, gap, history, literature, history, literature)).predicted).toBe(false);
      expect(readerInsight(loans(...sequence, gap)).predicted).toBe(false);
    }
    expect(readerInsight(loans(literature, history, history, history, literature)).predicted).toBe(false);
  });

  it("does not invent a sequence inside or across a batch, or when the dates cannot be ordered", () => {
    const items = loans(literature, history, literature, history, literature);
    items[1].loanedAt = items[0].loanedAt;
    expect(readerInsight(items).predicted).toBe(false);
    expect(readerInsight([...items].reverse())).toEqual(readerInsight(items));
    const invalid = loans(history, literature, history, literature, history, literature);
    invalid[0].loanedAt = "invalid";
    expect(readerInsight(invalid).predicted).toBe(false);
  });

  it("uses only the field and date, without inferring completion or a personal trait", () => {
    const items = loans(literature, literature, history, literature, literature);
    const result = readerInsight(items);
    expect(result.predicted).toBe(true);
    expect(result.headline).toContain("문학");
    const changed = items.map(item => ({
      ...item, bookId: "another", author: "다른 저자", title: "다른 제목", hasReview: true,
      borrowerName: "테스트용 이름", review: "테스트용 후기",
    }));
    expect(readerInsight(changed)).toEqual(result);
    expect(result.headline + result.description).not.toMatch(/완독|성향|취향|읽었|후기|테스트용|시험용/u);
  });
});
