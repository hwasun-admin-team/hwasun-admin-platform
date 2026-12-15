/** 원 단위의 산술 대조만 한다. 예산 판본 선택, 승인, 집행은 여기서 처리하지 않는다. */
export type BudgetAmounts = { original: bigint; change: bigint; proposed: bigint };
export type LastRow = "total" | "item";
export type ReconciledBudget = { kind: "matched"; rows: BudgetAmounts[]; sums: BudgetAmounts; lastRow?: LastRow };
export function lastRowNote(choice?: LastRow) {
  return choice === "total" ? "마지막 합계 줄 제외 · " : choice === "item" ? "마지막 줄도 개별 항목으로 포함 · " : "";
}
type Issue = { line: number; message: string };
type Review = { kind: "empty" } | { kind: "fix"; issues: Issue[] } |
  { kind: "confirm"; line: number } | ReconciledBudget;

export function won(n: bigint) {
  if (typeof n !== "bigint") throw Error("검산할 금액을 확인해 주세요.");
  return n.toLocaleString("ko-KR");
}
export const signedWon = (n: bigint) => (n > 0n ? "+" : "") + won(n);

function amount(cell: string, signed = false) {
  const text = cell.trim().replace(/^−/, "-");
  if (!signed && /^[+-]/.test(text)) return null;
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
  const digits = text.replace(/,/g, "");
  // No Number coercion, decimal rounding, formulas or empty cells treated as zero.
  return digits.replace(/^[+-]/, "").length <= 15 ? BigInt(digits) : null;
}

export function reviewBudgetChanges(input: string, lastRow?: LastRow): Review {
  if (!input.trim()) return { kind: "empty" };
  const lines = input.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (lines.length > 1000 || input.length > 100000)
    return { kind: "fix", issues: [{ line: 1, message: "한 번에 1,000줄 이내로 나눠 검산하세요. 일부만 계산하지 않습니다." }] };
  const rows: BudgetAmounts[] = [], issues: Issue[] = [];
  const sums = { original: 0n, change: 0n, proposed: 0n };
  for (const [index, text] of lines.entries()) {
    const line = index + 1;
    // Tabs preserve empty spreadsheet cells. Spaces are for a hand-typed line.
    const cells = text.includes("\t") ? text.split("\t") : text.trim().split(/ +/);
    if (cells.length !== 3) {
      issues.push({ line, message: "기존액, 증감액, 변경액 세 칸을 확인하세요." });
      continue;
    }
    const original = amount(cells[0]), change = amount(cells[1], true), proposed = amount(cells[2]);
    if (original === null || change === null || proposed === null) {
      const names = [original, change, proposed].flatMap((n, i) => n === null ? [["기존액", "증감액", "변경액"][i]] : []);
      issues.push({ line, message: names.join("·") + "에 15자리 이내 원 단위 정수를 입력하세요. 부호는 증감액에만 씁니다." });
      continue;
    }
    const expected = original + change;
    if (expected < 0n) {
      issues.push({ line, message: "감액이 기존액보다 큽니다. 변경 근거를 확인하세요." });
      continue;
    }
    if (expected !== proposed) {
      issues.push({ line, message: `계산한 변경액 ${won(expected)}원과 입력한 ${won(proposed)}원이 다릅니다.` });
      continue;
    }
    sums.original += original;
    sums.change += change;
    sums.proposed += proposed;
    rows.push({ original, change, proposed });
  }
  if (issues.length) return { kind: "fix", issues };
  // Treat matching totals as ambiguous. Identical individual items are valid too.
  const last = rows.at(-1);
  if (last && rows.length >= 3 && (last.original > 0n || last.proposed > 0n) &&
      last.original * 2n === sums.original && last.change * 2n === sums.change && last.proposed * 2n === sums.proposed) {
    if (!lastRow) return { kind: "confirm", line: rows.length };
    return lastRow === "total" ? { kind: "matched", rows: rows.slice(0, -1), sums: last, lastRow }
      : { kind: "matched", rows, sums, lastRow };
  }
  return { kind: "matched", rows, sums };
}

const labels = ["기존액", "증감액", "변경액"];
export function budgetTable(rows: BudgetAmounts[], offset = 0) {
  return `<table class="budget-numbers" aria-label="예산 편성·변경 대비표 금액 대조">
    <thead><tr><th scope="col">순번</th>${labels.map(label => `<th scope="col">${label}(원)</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row, i) => `<tr><th scope="row">${offset + i + 1}</th>${
      [won(row.original), signedWon(row.change), won(row.proposed)].map((value, k) =>
        `<td data-label="${labels[k]}(원)">${value}</td>`).join("")
    }</tr>`).join("")}</tbody></table>`;
}

export function amountSummary({ original, change, proposed }: BudgetAmounts) {
  return `기존액 ${won(original)}원 · 순증감 ${signedWon(change)}원 · 변경액 ${won(proposed)}원`;
}
