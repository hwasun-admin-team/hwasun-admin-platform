const maxBookSerial = 2147483647;
type NumberedBook = { serial: number; bookNumber?: string | null };

export function parseLibraryBookNumber(value: string): string | null {
  const number = value.trim();
  if (/^\d{1,10}$/.test(number)) {
    const serial = Number(number);
    return serial >= 1 && serial <= maxBookSerial ? String(serial) : null;
  }
  const parts = /^([1-9]\d{0,9})-([1-9]\d{0,9})$/.exec(number);
  return parts && Number(parts[1]) <= maxBookSerial && Number(parts[2]) <= maxBookSerial ? number : null;
}

export function libraryBookNumber(book: NumberedBook): string {
  return book.bookNumber ?? String(book.serial);
}

export function compareLibraryBookNumbers(left: NumberedBook, right: NumberedBook): number {
  const [leftNumber, leftCopy = 0] = libraryBookNumber(left).split("-").map(Number);
  const [rightNumber, rightCopy = 0] = libraryBookNumber(right).split("-").map(Number);
  return leftNumber - rightNumber || leftCopy - rightCopy;
}
