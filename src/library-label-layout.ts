import { isLibraryKdcClassification, isLibraryKdcGroup, libraryKdcGroups, libraryKdcOtherPrefix, libraryKdcTopic } from "./library-kdc";

/** Millimetres from the top-left of portrait A4, shared by print and its on-screen proof. */
export const librarySheet = {
  width: 210, height: 297,
  left: 10, top: 13, columns: 2, rows: 5, cellWidth: 95, cellHeight: 54,
  ratingHeight: 5.3, classificationHeight: 6.7,
} as const;

// The old label code may carry a historical recommendation. It is never a KDC number.
export function validLibraryClassification(code: unknown): code is number {
  return typeof code === "number" && /^[1-3][0-2][01]$/.test(String(code));
}

const groupColors = ["#475569", "#6D45AC", "#993966", "#1B56A5", "#166440", "#006A75", "#AE3535", "#A34B08", "#3F4091", "#744E36"] as const;

export function libraryLabelBand(value?: string | null) {
  if (!isLibraryKdcClassification(value)) {
    return { code: "", name: "미분류", color: "#E9EDF2", topic: "미분류" };
  }
  if (value.startsWith(libraryKdcOtherPrefix)) {
    const name = value.slice(libraryKdcOtherPrefix.length);
    return { code: "기타", name, color: "#555E67", topic: name };
  }
  const temporary = isLibraryKdcGroup(value);
  const group = Number(temporary ? value.at(-1) : value[0]);
  const name = libraryKdcGroups[group];
  return { code: temporary ? "임시" : value, name, color: groupColors[group], topic: temporary ? `임시 · ${name}` : libraryKdcTopic(value) };
}

// The order is also the position on the proof, left to right, top to bottom.
export const libraryProofBooks = [
  { kdcClassification: "004", title: "처음 만나는 컴퓨터", author: "서다은", publisher: "온기문고", recommendationLevel: 2 },
  { kdcClassification: "180", title: "마음을 돌보는 시간", author: "이서윤", publisher: "들길출판", recommendationLevel: 0 },
  { kdcClassification: "220", title: "산사에서 보낸 하루", author: "정하늘", publisher: "느린숲", recommendationLevel: 1 },
  { kdcClassification: "370", title: "함께 배우는 교실", author: "한지우", publisher: "작은걸음", recommendationLevel: 0 },
  { kdcClassification: "430", title: "부엌에서 만나는 화학", author: "박온유", publisher: "모아책방", recommendationLevel: 2 },
  { kdcClassification: "590", title: "혼자서도 즐거운 요리", author: "김나루", publisher: "온기문고", recommendationLevel: 1 },
  { kdcClassification: "650", title: "내 손으로 그린 정원", author: "고하랑", publisher: "들길출판", recommendationLevel: 0 },
  { kdcClassification: "710", title: "우리말로 쓰는 편지", author: "진소라", publisher: "느린숲", recommendationLevel: 1 },
  { kdcClassification: "813", title: "비가 그친 뒤의 우체국", author: "최나무", publisher: "작은걸음", recommendationLevel: 2 },
  { kdcClassification: "980", title: "지도로 걷는 우리 고장", author: "송아름", publisher: "모아책방", recommendationLevel: 0 },
] as const;
