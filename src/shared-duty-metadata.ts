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

/** Read a validated, non-negative whole-won amount using Korean ten-thousand groups. */
export function dutyAmountInWords(amount: number): string {
  if (amount === 0) return "금영원";
  const groups = String(amount).match(/\d{1,4}(?=(?:\d{4})*$)/g) ?? [];
  const places = ["", "십", "백", "천"];
  const units = ["", "만", "억", "조"];
  const words = groups.map((group, index) => {
    if (Number(group) === 0) return "";
    let phrase = "";
    for (let i = 0; i < group.length; i++) {
      const digit = Number(group[i]);
      if (!digit) continue;
      const place = group.length - 1 - i;
      if (digit !== 1 || place === 0) phrase += "영일이삼사오육칠팔구"[digit];
      phrase += places[place];
    }
    return phrase + units[groups.length - 1 - index];
  });
  return "금" + words.join("") + "원";
}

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

function budgetBadgeParts(budget: Budget) {
  return {
    source: budget.budgetSource === "교육청" ? "교" : budget.budgetSource === "지자체" ? "지" : null,
    method: budget.paymentMethod === "계좌이체" ? "이체" : budget.paymentMethod,
  };
}

export function dutyBudgetBadge(budget?: Budget | null): string {
  if (budget?.expenditure == null) return "미입력";
  if (!budget.expenditure) return "무지출";
  const { source, method } = budgetBadgeParts(budget);
  return !source && !method ? "미정" : `${source ?? "미정"}·${method ?? "미정"}`;
}

export function dutyBudgetSummary(budget?: Budget | null): string {
  if (budget?.expenditure == null || !budget.expenditure) return dutyBudgetBadge(budget);
  const terms = ["지출 있음", budget.budgetSource ?? "예산 출처 미정", budget.paymentMethod ?? "결제 방식 미정"];
  if (budget.amount != null) terms.push(budget.amount.toLocaleString("ko-KR") + "원");
  return terms.join(" · ");
}

export function calendarDutyBudget(budget?: Budget | null) {
  if (budget?.expenditure !== true) return null;

  const { source, method } = budgetBadgeParts(budget);
  const amount = budget.amount == null ? null : budget.amount.toLocaleString("ko-KR") + "원";
  return {
    badge: [source, method].filter(Boolean).join("·"),
    summary: ["지출 있음", budget.budgetSource, budget.paymentMethod, amount].filter(Boolean).join(" · "),
  };
}
