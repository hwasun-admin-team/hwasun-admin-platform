import { expect, it } from "vitest";
import { parseLibraryNumberRows, reviewLibraryNumbers } from "../src/library-number-review-model";

it.each(["도서 번호", "소장번호"])("compares pasted labels under the %s header without approving invalid copies", header => {
  const input = `${header}\t실물 바코드\n12\t000ABC\n0012\t000ABC\n\tA\n13\tWrong\n14\tNew\n15\tMatch`;
  const rows = parseLibraryNumberRows(input);
  const books = [
    { serial: 12, title: "같은 제목", barcode: "000ABC", verified: true },
    { serial: 13, title: "같은 제목", barcode: "Right", verified: true },
    { serial: 15, title: "확인 도서", barcode: "Match", verified: true },
  ];
  expect(reviewLibraryNumbers(rows, books).map(row => row.issues)).toEqual([
    ["중복 도서 번호"], ["중복 도서 번호"], ["빈 도서 번호"], ["실물 바코드 불일치"],
    ["대장에 없는 도서 번호"], [],
  ]);
});
