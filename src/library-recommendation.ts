import { validLibraryClassification } from "./library-label-layout";

export type RecommendationLevel = 0 | 1 | 2;
export const levelNames = ["기본도서", "권장도서", "추천도서"] as const;

// An explicit zero clears a historical recommendation while preserving the original label.
export function recommendationLevel(book?: { recommendationLevel?: RecommendationLevel; classificationCode?: number | null } | null): RecommendationLevel {
  const code = book?.classificationCode;
  return book?.recommendationLevel ?? (validLibraryClassification(code) && code % 10 === 1 ? 1 : 0);
}

export function recommendationText(level: RecommendationLevel) {
  return level ? "★".repeat(level) + " " + levelNames[level] : levelNames[level];
}
