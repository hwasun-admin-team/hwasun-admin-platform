export const documentKinds = {
  contract: "강사계약서",
  consent: "개인정보동의서",
  identity: "신분증 사본",
  bank: "통장사본",
  residence: "주민등록초본",
  journal: "교육일지",
} as const;
export type VaultScope = { userId: string; projectId: string };
export type IncomeType = "business" | "other";
export type Contract = {
  incomeType?: IncomeType;
  otherCaseGross?: number;
  taxMode?: "automatic" | "manual";
  year: number;
  semester: number;
  start: string;
  end: string;
  programIds: string[];
  firstRate: number;
  extraRate: number;
  bank: string;
  account: string;
  holder: string;
  state: "draft" | "active" | "ended";
};
export type Session = {
  year: number;
  semester: number;
  programId: string;
  date: string;
  minutes: number;
  confirmed: boolean;
  journalFileId: string;
  incomeTax: number;
  localTax: number;
  content: string;
};
export type VaultFile = {
  source?: "document-library";
  sourceDocumentId?: string;
  sourceVersionId?: string;
  programId?: string;
  year: number;
  semester: number;
  category: keyof typeof documentKinds;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  path: string;
  state: "pending" | "committed";
  review: "pending" | "accepted" | "revision";
  reason?: string;
};
export type VaultRecord = {
  project_id: string;
  id: string;
  instructor_id: string;
  kind: "contract" | "session" | "file";
  revision: number;
  data: Contract | Session | VaultFile;
  updated_by: string;
  updated_at: string;
};
export type PaymentLine = {
  sessionId: string;
  date: string;
  minutes: number;
  first: number;
  extra: number;
  gross: number;
  incomeTax: number;
  localTax: number;
  net: number;
  content: string;
  journalFileId: string;
};
export function paymentLines(
  contract: Contract,
  sessions: Session[],
  ids: string[],
): PaymentLine[] {
  if (
    !Number.isSafeInteger(contract.firstRate) ||
    !Number.isSafeInteger(contract.extraRate) ||
    contract.firstRate < 0 ||
    contract.extraRate < 0 ||
    contract.firstRate > 1000000000 ||
    contract.extraRate > 1000000000
  )
    throw Error("계약 단가를 확인하세요.");
  const seen = new Set<string>();
  const lines = sessions.map((s, i) => {
    if (
      !s.confirmed ||
      !Number.isInteger(s.minutes) ||
      s.minutes < 1 ||
      s.minutes > 1440 ||
      s.date < contract.start ||
      s.date > contract.end ||
      !contract.programIds.includes(s.programId) ||
      s.year !== contract.year ||
      s.semester !== contract.semester
    )
      throw Error("계약 기간·과목·실제 출강 확인이 필요합니다.");
    const key = s.programId + ":" + s.date;
    if (seen.has(key)) throw Error("같은 과목·날짜의 출강이 중복되었습니다.");
    seen.add(key);
    // Per-session first 60 minutes, remaining actual minutes; amount is rounded to won once per component.
    const first = Math.round(
        (contract.firstRate * Math.min(60, s.minutes)) / 60,
      ),
      extra = Math.round(
        (contract.extraRate * Math.max(0, s.minutes - 60)) / 60,
      ),
      gross = first + extra;
    if (
      ![s.incomeTax, s.localTax].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      ) ||
      s.incomeTax + s.localTax > gross
    )
      throw Error("확인된 공제액을 입력하세요.");
    return {
      sessionId: ids[i],
      date: s.date,
      minutes: s.minutes,
      first,
      extra,
      gross,
      incomeTax: s.incomeTax,
      localTax: s.localTax,
      net: gross - s.incomeTax - s.localTax,
      content: s.content,
      journalFileId: s.journalFileId,
    };
  });
  if (contract.taxMode === "manual") return lines;
  for (const programId of new Set(sessions.map((s) => s.programId))) {
    const indices = sessions.flatMap((s, i) =>
        s.programId === programId ? [i] : [],
      ),
      gross = indices.reduce((n, i) => n + lines[i].gross, 0);
    if (
      contract.incomeType === "other" &&
      (!Number.isSafeInteger(contract.otherCaseGross) ||
        contract.otherCaseGross! < gross)
    )
      throw Error("기타소득은 동일 과정 전체 지급액을 확인하세요.");
    const tax = calculateWithholding(
      gross,
      contract.incomeType || "business",
      contract.otherCaseGross,
    );
    let cumulative = 0,
      allocatedIncome = 0,
      allocatedLocal = 0;
    for (const index of indices) {
      const line = lines[index];
      cumulative += line.gross;
      const income = gross
          ? Math.floor((tax.incomeTax * cumulative) / gross)
          : 0,
        local = gross ? Math.floor((tax.localTax * cumulative) / gross) : 0;
      line.incomeTax = income - allocatedIncome;
      line.localTax = local - allocatedLocal;
      line.net = line.gross - line.incomeTax - line.localTax;
      allocatedIncome = income;
      allocatedLocal = local;
    }
  }
  return lines;
}
export function paymentTotals(lines: PaymentLine[]) {
  return lines.reduce(
    (a, l) => ({
      minutes: a.minutes + l.minutes,
      gross: a.gross + l.gross,
      tax: a.tax + l.incomeTax + l.localTax,
      net: a.net + l.net,
    }),
    { minutes: 0, gross: 0, tax: 0, net: 0 },
  );
}
export function vaultRecord(value: unknown): VaultRecord {
  const r = value as VaultRecord;
  if (
    !r ||
    !["contract", "session", "file"].includes(r.kind) ||
    !r.id ||
    !r.instructor_id ||
    !Number.isInteger(r.revision) ||
    r.revision < 1 ||
    !r.data ||
    !r.project_id
  )
    throw Error("서버 응답을 확인하지 못했습니다.");
  return r;
}

export function calculateWithholding(
  gross: number,
  type: IncomeType = "business",
  caseGross = gross,
) {
  if (
    !Number.isSafeInteger(gross) ||
    gross < 0 ||
    !["business", "other"].includes(type)
  )
    throw Error("소득 유형·지급액을 확인하세요.");
  const exempt = type === "other" && caseGross <= 125000;
  const incomeTax = exempt
    ? 0
    : Math.floor((gross * (type === "other" ? 8 : 3)) / 1000) * 10;
  const localTax = exempt
    ? 0
    : Math.floor((gross * (type === "other" ? 8 : 3)) / 10000) * 10;
  return {
    incomeTax,
    localTax,
    total: incomeTax + localTax,
    net: gross - incomeTax - localTax,
    exempt,
  };
}
export function formatInstructorPhone(value: string) {
  const v = value.trim(),
    digits = v.replace(/[^0-9]/g, "");
  if (digits.length === 11 && digits.startsWith("01"))
    return (
      digits.slice(0, 3) + "-" + digits.slice(3, 7) + "-" + digits.slice(7)
    );
  if (digits.length === 10 && digits.startsWith("02"))
    return (
      digits.slice(0, 2) + "-" + digits.slice(2, 6) + "-" + digits.slice(6)
    );
  if (digits.length === 9 && digits.startsWith("02"))
    return (
      digits.slice(0, 2) + "-" + digits.slice(2, 5) + "-" + digits.slice(5)
    );
  if (digits.length === 10)
    return (
      digits.slice(0, 3) + "-" + digits.slice(3, 6) + "-" + digits.slice(6)
    );
  return v;
}
export function withholdingNote(type: IncomeType = "business", manual = false) {
  if (manual)
    return (
      "※ 수동 검토 세액 적용 · 소득 유형별 기본률은 " +
      (type === "other" ? "기타소득 8.8%" : "사업소득 3.3%") +
      "이며 지급표에 표시된 확인 세액을 적용합니다."
    );
  return type === "other"
    ? "※ ｢소득세법｣ 제21조, 제127조, 제129조 및 ｢지방세법｣ 제103조의13에 따른 기타소득 원천징수 8.8% 적용(필요경비 60%, 과세최저한 적용 시 제외)."
    : "※ ｢소득세법｣제19조, 제127조, 제129조, ｢지방세법｣제103조의13에 의거 강사료 지급 시 사업소득 원천세 3.3% 징수됨.";
}
