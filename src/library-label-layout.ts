/** Millimetres from the top-left of portrait A4, shared by print and its on-screen proof. */
export const librarySheet = {
  width: 210, height: 297,
  left: 10, top: 13, columns: 2, rows: 5, cellWidth: 95, cellHeight: 54,
} as const;

export const libraryShelfCategories = [
  { digit: 1, name: "기존장서", color: [0.13, 0.39, 0.29] },
  { digit: 2, name: "자기계발", color: [0.38, 0.24, 0.48] },
  { digit: 3, name: "국내소설", color: [0.14, 0.29, 0.50] },
] as const;
export const libraryBookFormats = ["글책", "만화책", "글과 만화"] as const;

export function validLibraryClassification(code: unknown): code is number {
  return typeof code === "number" && /^[1-3][0-2][01]$/.test(String(code));
}

export function libraryClassification(code?: number | null) {
  if (!validLibraryClassification(code)) return null;
  return {
    category: libraryShelfCategories[Math.floor(code / 100) - 1],
    format: libraryBookFormats[Math.floor(code / 10) % 10],
    steady: code % 10 === 1,
  };
}
