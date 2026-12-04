import { isLibraryKdcNumber } from "./library-kdc";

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

export type LibraryLabelRgb = readonly [red: number, green: number, blue: number];
type LibraryLabelPalette = { fill: LibraryLabelRgb; ink: LibraryLabelRgb };

// Keys 0–9 are the first digit of a saved KDC number. The other keys are
// independent so adjusting an exception color never changes a KDC group.
const libraryLabelPalettes = {
  "0": { fill: [226, 233, 242], ink: [47, 67, 89] },
  "1": { fill: [237, 227, 244], ink: [74, 50, 90] },
  "2": { fill: [242, 226, 214], ink: [87, 64, 45] },
  "3": { fill: [219, 234, 247], ink: [33, 73, 101] },
  "4": { fill: [221, 235, 221], ink: [38, 75, 50] },
  "5": { fill: [214, 235, 235], ink: [23, 75, 80] },
  "6": { fill: [242, 223, 234], ink: [97, 43, 71] },
  "7": { fill: [244, 234, 206], ink: [89, 69, 25] },
  "8": { fill: [226, 228, 246], ink: [51, 57, 97] },
  "9": { fill: [238, 223, 215], ink: [87, 64, 54] },
  "unclassified": { fill: [232, 234, 237], ink: [51, 59, 67] },
  "기타1": { fill: [232, 235, 212], ink: [65, 76, 35] },
  "기타2": { fill: [241, 223, 224], ink: [95, 55, 62] },
} satisfies Record<string, LibraryLabelPalette>;

type LibraryLabelPaletteKey = keyof typeof libraryLabelPalettes;
export type LibraryLabelColorOverrides = Partial<Record<LibraryLabelPaletteKey, LibraryLabelPalette>>;

export function libraryLabelPalette(value?: string | null, overrides?: LibraryLabelColorOverrides): LibraryLabelPalette {
  const key = isLibraryKdcNumber(value) ? value[0] as LibraryLabelPaletteKey
    : value === "기타1" || value === "기타2" ? value : "unclassified";
  return overrides?.[key] ?? libraryLabelPalettes[key];
}
