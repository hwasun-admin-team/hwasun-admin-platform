type NumberReviewRow = { line: number; number: string; barcode: string };
export type NumberReviewCopy = { serial: number; title: string; barcode: string | null; verified: boolean };
export function parseLibraryNumberRows(text: string): NumberReviewRow[] {
  const lines = text.replace(/^\uFEFF/u, "").split(/\r?\n/u);
  const rows = lines.map((line, index) => ({ line: index + 1, cells: line.split("\t").map(value => value.trim()) }))
    .filter(row => row.cells.some(Boolean));
  if (/^(?:도서 ?번호|소장 ?번호)$/u.test(rows[0]?.cells[0] ?? "") && rows[0].cells[1] === "실물 바코드") rows.shift();
  if (!rows.length || rows.length > 1000 || rows.some(row => row.cells.length !== 2)) {
    throw new Error("도서 번호와 실물 바코드 두 열을 1~1,000줄 붙여 넣으세요.");
  }
  return rows.map(({ line, cells: [number, barcode] }) => ({ line, number, barcode }));
}
function serialOf(value: string) {
  const serial = Number(value);
  return /^\d{1,10}$/u.test(value) && serial > 0 && serial <= 2_147_483_647 ? serial : null;
}
export function libraryReviewSerials(rows: NumberReviewRow[]) {
  return [...new Set(rows.map(row => serialOf(row.number)).filter(number => number !== null))];
}
export function reviewLibraryNumbers(rows: NumberReviewRow[], books: NumberReviewCopy[]) {
  const copies = new Map(books.map(book => [book.serial, book]));
  const counts = new Map<number, number>();
  for (const row of rows) {
    const serial = serialOf(row.number);
    if (serial != null) counts.set(serial, (counts.get(serial) ?? 0) + 1);
  }
  return rows.map(row => {
    const serial = serialOf(row.number);
    const book = serial == null ? undefined : copies.get(serial);
    const issues: string[] = [];
    if (!row.number) issues.push("빈 도서 번호");
    else if (serial == null) issues.push("잘못된 도서 번호");
    else if ((counts.get(serial) ?? 0) > 1) issues.push("중복 도서 번호");
    if (serial != null && !book) issues.push("대장에 없는 도서 번호");
    if (!row.barcode) issues.push("실물 바코드 미입력");
    else if (book && !book.verified) issues.push("대장 실물 미확인");
    else if (book && !book.barcode) issues.push("대장 바코드 미등록");
    else if (book && book.barcode !== row.barcode) issues.push("실물 바코드 불일치");
    return { ...row, title: book?.title ?? "", issues };
  });
}
