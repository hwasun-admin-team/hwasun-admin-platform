export type DutyLeadTeam = "교육팀" | "행정팀";
export type DutyBudgetSource = "교육청" | "지자체";
export type DutyPaymentMethod = "카드" | "계좌이체";
export type DutyMetadata = {
  leadTeam: DutyLeadTeam | null;
  expenditure: boolean | null;
  budgetSource: DutyBudgetSource | null;
  paymentMethod: DutyPaymentMethod | null;
  amount: number | null;
  memo: string;
};

export const emptyDutyMetadata: DutyMetadata = {
  leadTeam: null, expenditure: null, budgetSource: null, paymentMethod: null, amount: null, memo: "",
};

type Budget = Partial<Pick<DutyMetadata, "expenditure" | "budgetSource" | "paymentMethod" | "amount">>;

export function validDutyMetadata(value: unknown): value is DutyMetadata {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const m = value as Partial<DutyMetadata>;
  return (m.leadTeam === null || m.leadTeam === "교육팀" || m.leadTeam === "행정팀") &&
    (m.expenditure === null || typeof m.expenditure === "boolean") &&
    (m.budgetSource === null || m.budgetSource === "교육청" || m.budgetSource === "지자체") &&
    (m.paymentMethod === null || m.paymentMethod === "카드" || m.paymentMethod === "계좌이체") &&
    (m.amount === null || typeof m.amount === "number" && Number.isSafeInteger(m.amount) && m.amount >= 0) &&
    (m.expenditure === true || m.budgetSource === null && m.paymentMethod === null && m.amount === null) &&
    typeof m.memo === "string" && [...m.memo].length <= 2000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(m.memo);
}

export function dutyBudgetBadge(budget?: Budget | null): string {
  if (budget?.expenditure == null) return "미입력";
  if (!budget.expenditure) return "무지출";
  const source = budget.budgetSource === "교육청" ? "교" : budget.budgetSource === "지자체" ? "지" : "미정";
  const method = budget.paymentMethod === "계좌이체" ? "이체" : budget.paymentMethod ?? "미정";
  return source === "미정" && method === "미정" ? "미정" : `${source}·${method}`;
}

export function dutyBudgetSummary(budget?: Budget | null): string {
  if (budget?.expenditure == null || !budget.expenditure) return dutyBudgetBadge(budget);
  const terms = ["지출 있음", budget.budgetSource ?? "예산 출처 미정", budget.paymentMethod ?? "결제 방식 미정"];
  if (budget.amount != null) terms.push(budget.amount.toLocaleString("ko-KR") + "원");
  return terms.join(" · ");
}
