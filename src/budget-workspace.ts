export type BudgetRole = "작성자 체험" | "검토자 체험";
export type BudgetStatus = "작성 중" | "검토 대기" | "반려" | "승인";
export type BudgetCategory = { id: string; year: number; name: string; allocated: number };
export type BudgetDraft = { categoryId: string; title: string; date: string; purpose: string; amount: number; evidence: string };
export type BudgetSnapshot = BudgetDraft & { revision: number };
export type BudgetRequest = BudgetDraft & {
  id: string; revision: number; status: BudgetStatus; submittedRevision: number | null;
  submissions: BudgetSnapshot[]; approvedSnapshot?: BudgetSnapshot;
  history: { action: "초안 저장" | "제출" | "반려" | "승인"; revision: number; note: string }[];
};
export type BudgetExecution = { id: string; requestId: string; date: string; amount: number; reference: string };
export type BudgetCancellation = { id: string; executionId: string; date: string; reason: string };
export type BudgetState = {
  schemaVersion: 1; revision: number; categories: BudgetCategory[]; requests: BudgetRequest[];
  executions: BudgetExecution[]; cancellations: BudgetCancellation[];
};
export const budgetStorageKey = "hwasun-budget-dev-v1";
const statuses: BudgetStatus[] = ["작성 중", "검토 대기", "반려", "승인"];
const actions = ["초안 저장", "제출", "반려", "승인"];
const LIMIT = 1_000_000_000_000;
function fail(message: string): never { throw new Error(message); }
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : fail("가상 예산 저장 형식이 올바르지 않습니다.");
function text(v: unknown, label: string, max: number, required = true): string {
  if (typeof v !== "string" || v.length > max || (required && !v.trim())) fail(`${label}을 확인해 주세요. 최대 ${max}자입니다.`);
  return v as string;
}
function id(v: unknown): string { const value = text(v, "기록 ID", 80); if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) fail("기록 ID 형식이 올바르지 않습니다."); return value; }
function integer(v: unknown, label: string, min = 0, max = LIMIT): number { if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) fail(`${label}은 ${min.toLocaleString("ko-KR")}부터 ${max.toLocaleString("ko-KR")}까지 정수로 입력해 주세요.`); return v as number; }
function date(v: unknown): string {
  const value = text(v, "날짜", 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) fail("날짜를 확인해 주세요.");
  return value;
}
function list(v: unknown, max: number): unknown[] { if (!Array.isArray(v) || v.length > max) fail("가상 예산 저장 목록이 올바르지 않거나 시연 보관 한도를 넘었습니다."); return v as unknown[]; }
function unique(values: { id: string }[]) { if (new Set(values.map(v => v.id)).size !== values.length) fail("중복된 기록 ID가 있습니다."); }
function draft(v: unknown): BudgetDraft {
  const x = object(v);
  return { categoryId: id(x.categoryId), title: text(x.title, "품의 제목", 100), date: date(x.date), purpose: text(x.purpose, "지출 목적", 1500), amount: integer(x.amount, "가상 금액", 1), evidence: text(x.evidence, "가상 증빙 참조", 120, false) };
}
const sameDraft = (a: BudgetDraft, b: BudgetDraft) => (Object.keys(a) as (keyof BudgetDraft)[]).filter(k => k !== ("revision" as keyof BudgetDraft)).every(k => a[k] === b[k]);
function snapshot(v: unknown): BudgetSnapshot { const x = object(v); return { ...draft(v), revision: integer(x.revision, "제출 버전", 1, 500) }; }

export function validateBudgetState(value: unknown): BudgetState {
  const x = object(value);
  if (x.schemaVersion !== 1) fail("지원하지 않는 가상 예산 저장 버전입니다.");
  const categories = list(x.categories, 200).map(v => { const c = object(v); return { id: id(c.id), year: integer(c.year, "회계연도", 2000, 2200), name: text(c.name, "예산 항목", 80), allocated: integer(c.allocated, "가상 배정액") }; });
  const requests = list(x.requests, 1000).map(v => {
    const r = object(v), revision = integer(r.revision, "문서 버전", 1, 500), status = text(r.status, "품의 상태", 10) as BudgetStatus;
    if (!statuses.includes(status)) fail("알 수 없는 품의 상태입니다.");
    const submissions = list(r.submissions, 500).map(snapshot);
    const history = list(r.history, 500).map((v, i) => {
      const h = object(v), action = text(h.action, "처리 이력", 20) as BudgetRequest["history"][number]["action"];
      if (!actions.includes(action) || h.revision !== i + 1) fail("가상 품의 처리 이력의 순서가 올바르지 않습니다.");
      return { action, revision: i + 1, note: text(h.note, "처리 사유", 500, action === "반려") };
    });
    if (history.length !== revision) fail("가상 품의 버전과 처리 이력이 일치하지 않습니다.");
    let historyStatus: BudgetStatus | null = null;
    for (const event of history) {
      if (event.action === "초안 저장" && (historyStatus === null || historyStatus === "작성 중" || historyStatus === "반려")) historyStatus = "작성 중";
      else if (event.action === "제출" && historyStatus === "작성 중") historyStatus = "검토 대기";
      else if ((event.action === "승인" || event.action === "반려") && historyStatus === "검토 대기") historyStatus = event.action;
      else fail("가상 품의 처리 이력의 상태 순서가 올바르지 않습니다. 승인 뒤 원본은 변경할 수 없습니다.");
    }
    if (historyStatus !== status || submissions.length !== history.filter(event => event.action === "제출").length) fail("품의 상태·제출본과 처리 이력이 일치하지 않습니다.");
    const submittedRevision = r.submittedRevision === null ? null : integer(r.submittedRevision, "제출 버전", 1, revision);
    const request: BudgetRequest = { ...draft(r), id: id(r.id), revision, status, submittedRevision, submissions, history };
    if (submissions.some((s, i) => s.revision > revision || (i > 0 && s.revision <= submissions[i - 1].revision) || history[s.revision - 1]?.action !== "제출")) fail("제출본 이력이 올바르지 않습니다.");
    if ((submissions.at(-1)?.revision ?? null) !== submittedRevision) fail("최근 제출본과 제출 버전이 일치하지 않습니다.");
    const last = history.at(-1)!.action;
    if ((status === "작성 중" && last !== "초안 저장") || (status === "검토 대기" && last !== "제출") || (status === "반려" && last !== "반려") || (status === "승인" && last !== "승인")) fail("품의 상태와 처리 이력이 일치하지 않습니다.");
    if (status !== "작성 중" && (!submissions.length || !sameDraft(draft(request), submissions.at(-1)!))) fail("검토 대상 내용이 보존된 제출본과 다릅니다.");
    if (status === "승인") {
      const approved = snapshot(r.approvedSnapshot);
      if (approved.revision !== submittedRevision || !sameDraft(draft(request), approved)) fail("승인 원본이 제출본과 일치하지 않습니다.");
      request.approvedSnapshot = approved;
    } else if (r.approvedSnapshot !== undefined) fail("승인되지 않은 품의에 승인 원본이 있습니다.");
    return request;
  });
  const executions = list(x.executions, 5000).map(v => { const e = object(v); return { id: id(e.id), requestId: id(e.requestId), date: date(e.date), amount: integer(e.amount, "가상 집행액", 1), reference: text(e.reference, "가상 집행 근거", 120) }; });
  const cancellations = list(x.cancellations, 5000).map(v => { const c = object(v); return { id: id(c.id), executionId: id(c.executionId), date: date(c.date), reason: text(c.reason, "취소 사유", 500) }; });
  for (const values of [categories, requests, executions, cancellations]) unique(values);
  if (new Set(categories.map(c => `${c.year}:${c.name.trim()}`)).size !== categories.length) fail("같은 연도·이름의 예산 항목이 중복됐습니다.");
  const categoryMap = new Map(categories.map(c => [c.id, c]));
  const requestMap = new Map(requests.map(r => [r.id, r]));
  const executionMap = new Map(executions.map(e => [e.id, e]));
  for (const r of requests) {
    const c = categoryMap.get(r.categoryId);
    if (!c || Number(r.date.slice(0, 4)) !== c.year || r.submissions.some(s => s.categoryId !== r.categoryId || Number(s.date.slice(0, 4)) !== c.year)) fail("품의의 예산 항목·회계연도 연결이 올바르지 않습니다.");
  }
  const cancelled = new Set<string>();
  for (const c of cancellations) { const e = executionMap.get(c.executionId); if (!e || cancelled.has(e.id) || c.date < e.date) fail("집행 취소 원본·날짜가 올바르지 않거나 이미 취소됐습니다."); cancelled.add(e.id); }
  for (const e of executions) { const r = requestMap.get(e.requestId); if (!r || r.status !== "승인" || e.date < r.date || Number(e.date.slice(0, 4)) !== categoryMap.get(r.categoryId)!.year) fail("집행 기록의 승인 품의·날짜 연결이 올바르지 않습니다."); }
  for (const r of requests) {
    const active = executions.filter(e => e.requestId === r.id && !cancelled.has(e.id)).reduce((sum, e) => sum + e.amount, 0);
    if (!Number.isSafeInteger(active) || active > r.amount) fail("집행 합계가 승인 금액을 넘었습니다.");
  }
  for (const c of categories) { const sum = executions.filter(e => requestMap.get(e.requestId)?.categoryId === c.id && !cancelled.has(e.id)).reduce((n, e) => n + e.amount, 0); if (!Number.isSafeInteger(sum)) fail("항목 집행 합계가 안전한 정수 범위를 넘었습니다."); }
  return { schemaVersion: 1, revision: integer(x.revision, "저장 버전", 0, Number.MAX_SAFE_INTEGER - 1), categories, requests, executions, cancellations };
}

export function budgetSeed(): BudgetState {
  return { schemaVersion: 1, revision: 0, categories: [{ id: "CAT-DEMO", year: 2026, name: "가상 교육 재료비", allocated: 100000 }], requests: [{ id: "REQ-DEMO", categoryId: "CAT-DEMO", title: "가상 색 카드 준비", date: "2026-11-05", purpose: "가상 교육 활동 재료를 준비하는 품의 예시입니다.", amount: 50000, evidence: "가상 견적 예시", revision: 1, status: "작성 중", submittedRevision: null, submissions: [], history: [{ action: "초안 저장", revision: 1, note: "가상 초기 예시 · 실제 거래 아님" }] }], executions: [], cancellations: [] };
}
function changed(state: BudgetState, expected: number): BudgetState { const next = validateBudgetState(state); if (next.revision !== expected) fail("저장 내용이 이미 바뀌었습니다. 최신 기록을 불러와 비교해 주세요."); next.revision++; return next; }
const writer = (role: BudgetRole) => { if (role !== "작성자 체험") fail("작성자 체험에서 진행해 주세요."); };
const reviewer = (role: BudgetRole) => { if (role !== "검토자 체험") fail("검토자 체험에서 진행해 주세요."); };
function currentRequest(state: BudgetState, requestId: string, expected?: number): BudgetRequest { const r = state.requests.find(r => r.id === requestId); if (!r) fail("가상 품의를 찾을 수 없습니다."); if (expected !== undefined && r.revision !== expected) fail("품의 버전이 이미 바뀌었습니다. 최신 제출본을 확인해 주세요."); return r; }

export function saveBudgetCategory(state: BudgetState, input: { year: number; name: string; allocated: number }, categoryId: string, expectedRevision: number): BudgetState {
  const next = changed(state, expectedRevision);
  next.categories.push({ id: id(categoryId), year: integer(input.year, "회계연도", 2000, 2200), name: text(input.name, "예산 항목", 80).trim(), allocated: integer(input.allocated, "가상 배정액") });
  return validateBudgetState(next);
}
export function saveBudgetRequest(state: BudgetState, input: BudgetDraft, role: BudgetRole, requestId: string, expectedRevision: number, expectedRequestRevision?: number): BudgetState {
  writer(role); const next = changed(state, expectedRevision), data = draft(input), existing = next.requests.find(r => r.id === requestId);
  if (existing) {
    currentRequest(next, requestId, expectedRequestRevision);
    if (expectedRequestRevision === undefined || !["작성 중", "반려"].includes(existing.status)) fail("작성 중·반려 품의의 현재 버전만 수정할 수 있습니다. 승인 원본은 보존합니다.");
    if (existing.categoryId !== data.categoryId) fail("기존 품의의 예산 항목을 바꾸지 않습니다. 새 품의로 작성해 주세요.");
    Object.assign(existing, data, { revision: existing.revision + 1, status: "작성 중" });
    existing.history.push({ action: "초안 저장", revision: existing.revision, note: "가상 초안 저장" });
  } else {
    if (expectedRequestRevision !== undefined) fail("수정할 가상 품의를 찾을 수 없습니다.");
    next.requests.push({ ...data, id: id(requestId), revision: 1, status: "작성 중", submittedRevision: null, submissions: [], history: [{ action: "초안 저장", revision: 1, note: "새 가상 품의" }] });
  }
  return validateBudgetState(next);
}
export function actBudgetRequest(state: BudgetState, requestId: string, action: "제출" | "반려" | "승인", role: BudgetRole, expectedRevision: number, expectedRequestRevision: number, note = ""): BudgetState {
  const next = changed(state, expectedRevision), r = currentRequest(next, requestId, expectedRequestRevision);
  if (action === "제출") {
    writer(role); if (r.status !== "작성 중") fail("작성 중인 저장 초안만 제출할 수 있습니다.");
    r.revision++; r.status = "검토 대기"; r.submittedRevision = r.revision; r.submissions.push({ ...draft(r), revision: r.revision });
  } else {
    reviewer(role); if (r.status !== "검토 대기") fail("검토 대기인 제출본만 승인·반려할 수 있습니다.");
    if (action !== "승인" && action !== "반려") fail("지원하지 않는 검토 동작입니다.");
    text(note, "검토 사유", 500, action === "반려"); r.revision++; r.status = action;
    if (action === "승인") r.approvedSnapshot = structuredClone(r.submissions.at(-1)!);
  }
  r.history.push({ action, revision: r.revision, note: note.trim() });
  return validateBudgetState(next);
}
export function recordBudgetExecution(state: BudgetState, input: BudgetExecution, role: BudgetRole, expectedRevision: number): BudgetState {
  reviewer(role); const next = changed(state, expectedRevision), r = currentRequest(next, input.requestId);
  if (r.status !== "승인") fail("승인된 가상 품의에만 집행 기록을 연결합니다. 기록은 송금이 아닙니다.");
  next.executions.push({ ...input }); return validateBudgetState(next);
}
export function cancelBudgetExecution(state: BudgetState, input: BudgetCancellation, role: BudgetRole, expectedRevision: number): BudgetState {
  reviewer(role); const next = changed(state, expectedRevision); next.cancellations.push({ ...input }); return validateBudgetState(next);
}
export function budgetTotals(state: BudgetState, categoryId: string) {
  const c = state.categories.find(c => c.id === categoryId); if (!c) fail("예산 항목을 찾을 수 없습니다.");
  const requests = state.requests.filter(r => r.categoryId === categoryId), ids = new Set(requests.map(r => r.id)), cancelled = new Set(state.cancellations.map(c => c.executionId));
  const approved = requests.filter(r => r.status === "승인").reduce((sum, r) => sum + r.amount, 0);
  const executed = state.executions.filter(e => ids.has(e.requestId) && !cancelled.has(e.id)).reduce((sum, e) => sum + e.amount, 0);
  return { allocated: c.allocated, approved, executed, remaining: c.allocated - executed, overBudget: executed > c.allocated };
}
