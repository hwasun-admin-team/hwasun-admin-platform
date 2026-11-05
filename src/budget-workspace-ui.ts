import {
  actBudgetRequest, budgetSeed, budgetStorageKey, budgetTotals, cancelBudgetExecution,
  recordBudgetExecution, saveBudgetCategory, saveBudgetRequest, validateBudgetState,
  type BudgetDraft, type BudgetRequest, type BudgetRole, type BudgetState,
} from "./budget-workspace";

type FormMemory = { values: Record<string, string>; requestRevision?: number };
let state = budgetSeed(), loaded = false, baseline: string | null = null, selectedId = "REQ-DEMO";
let role: BudgetRole = "작성자 체험", busy = false, storageFailure = "", message = "가상 예산 항목에서 품의와 집행 기록을 차례로 확인하세요.";
const drafts = new Map<string, FormMemory>();
let refreshView: (() => void) | undefined, storageListenerInstalled = false;
const esc = (v: unknown) => String(v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const won = (amount: number) => `${amount.toLocaleString("ko-KR")}원`;
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const hasLocks = () => typeof navigator !== "undefined" && !!navigator.locks?.request;
const selected = () => state.requests.find(r => r.id === selectedId);
const formKey = (kind: string, id = selectedId || "new") => `${kind}:${id}`;
const memory = (key: string, fallback: Record<string, string>): FormMemory => drafts.get(key) ?? { values: fallback };
const muted = (yes: boolean) => yes ? "disabled" : "";
const draftNotice = () => drafts.size ? `미저장 편집 ${drafts.size}곳 · 해당 저장·처리 버튼을 눌러야 기록됩니다. 화면 이동 중 유지하지만 새로고침하면 사라집니다.` : "";
function valuesFromForm(form: HTMLFormElement): Record<string, string> {
  const values: Record<string, string> = Object.create(null);
  new FormData(form).forEach((value, key) => { values[key] = String(value); });
  return values;
}

function loadStored() {
  try {
    const raw = window.localStorage.getItem(budgetStorageKey);
    const next = raw === null ? budgetSeed() : validateBudgetState(JSON.parse(raw));
    state = next; baseline = raw; storageFailure = "";
    if (selectedId && !selected()) selectedId = state.requests[0]?.id ?? "";
  } catch {
    storageFailure = "브라우저의 가상 예산 기록을 읽을 수 없거나 저장 형식이 손상됐습니다. 기존 값을 덮어쓰지 않습니다. 최신 내용 다시 불러오기 또는 아래 명시적 초기화를 사용하세요.";
    try { baseline = window.localStorage.getItem(budgetStorageKey); } catch { /* keep access failure visible */ }
  }
  loaded = true;
}
function refresh() { refreshView?.(); document.querySelector<HTMLElement>("#budget-notice")?.focus(); }
function remember(form: HTMLFormElement) {
  const key = form.dataset.budgetDraftKey;
  if (!key) return;
  const existing = drafts.get(key), revision = form.dataset.budgetBaseRevision;
  drafts.set(key, { values: valuesFromForm(form), requestRevision: existing?.requestRevision ?? (revision ? Number(revision) : undefined) });
  const note = document.querySelector("#budget-draft-notice"), next = draftNotice();
  if (note && note.textContent !== next) note.textContent = next;
}
function rememberVisible() { document.querySelectorAll<HTMLFormElement>(".budget-workspace form[data-budget-draft-key]").forEach(form => { if (form.dataset.budgetDirty === "true") remember(form); }); }
function notice(error: unknown) { message = typeof error === "string" ? error : error instanceof Error ? error.message : "가상 예산 처리에 실패했습니다."; const node = document.querySelector("#budget-notice"); if (node) node.textContent = message; }
function orphanDrafts() {
  return [...drafts].filter(([key]) => {
    const [kind, target] = key.split(":");
    if (!target || target === "new") return false;
    const request = state.requests.find(request => request.id === target);
    if (kind === "request") return !request || !["작성 중", "반려"].includes(request.status);
    if (kind === "review") return !request || request.status !== "검토 대기";
    if (kind === "execution") return !request || request.status !== "승인";
    return kind === "cancel" && (!state.executions.some(execution => execution.id === target) || state.cancellations.some(cancellation => cancellation.executionId === target));
  });
}
function recoveryText(key: string, draft: FormMemory) {
  const labels: Record<string, string> = { categoryId: "원래 예산 항목 ID", title: "가상 품의 제목", date: "가상 날짜", purpose: "가상 지출 목적", amount: "가상 금액 (원)", evidence: "가상 증빙 참조", note: "검토 의견", reference: "가상 집행 근거", reason: "취소 사유" };
  return [`미저장 편집: ${key}`, ...(draft.requestRevision === undefined ? [] : [`기준 문서 버전: ${draft.requestRevision}`]), ...Object.entries(draft.values).map(([field, value]) => `${labels[field] ?? field}: ${value}`)].join("\n");
}
function orphanRecoveryView() {
  const orphans = orphanDrafts();
  if (!orphans.length) return "";
  return `<section class="card budget-orphan-drafts" aria-label="보관된 미저장 편집 복구"><h2>현재 기록에 적용할 수 없는 미저장 편집</h2><p>다른 탭의 초기화·검토 처리 등으로 원본이 없거나 해당 입력 단계가 달라졌습니다. 입력은 지우거나 새 저장본에 덮어쓰지 않았습니다. 아래 내용을 복사해 새 가상 기록에 옮기거나 명시적으로 폐기할 수 있습니다.</p>${orphans.map(([key, draft], index) => { const fieldId = `budget-orphan-draft-${index}`; return `<article data-budget-orphan="${esc(key)}"><h3>${esc(key)}</h3><label for="${fieldId}">보관된 미저장 편집</label><textarea id="${fieldId}" readonly rows="7" data-budget-orphan-text="${esc(key)}">${esc(recoveryText(key, draft))}</textarea><button type="button" data-budget-copy-draft="${esc(key)}" ${muted(busy)}>이 미저장 편집 복사</button><button type="button" data-budget-discard="${esc(key)}" ${muted(busy)}>이 미저장 편집 명시적 폐기</button></article>`; }).join("")}</section>`;
}
async function commit(operation: () => BudgetState, success: string, clearKeys: string[] = [], choose?: () => string) {
  if (busy) return;
  if (!hasLocks()) { notice(new Error("이 브라우저는 안전한 동시 저장 기능(Web Locks)을 지원하지 않습니다. 지원 브라우저에서 열어 주세요. 미저장 입력은 유지합니다.")); return; }
  if (storageFailure) { notice(new Error(storageFailure)); return; }
  rememberVisible(); busy = true; refresh();
  try {
    await navigator.locks.request(budgetStorageKey, { mode: "exclusive" }, () => {
      if (window.localStorage.getItem(budgetStorageKey) !== baseline) throw new Error("다른 탭의 저장 내용이 바뀌었습니다. 미저장 입력은 유지했습니다. 최신 저장 내용 다시 불러오기를 눌러 비교하세요.");
      const next = operation(), encoded = JSON.stringify(next);
      window.localStorage.setItem(budgetStorageKey, encoded);
      state = next; baseline = encoded;
    });
    clearKeys.forEach(key => drafts.delete(key));
    if (choose) selectedId = choose();
    message = `${success} 현재 브라우저에만 저장했으며 공동 DB·실제 송금과 연결되지 않습니다.`;
  } catch (error) { notice(error); }
  finally { busy = false; refresh(); }
}

function requestForm(request: BudgetRequest | undefined, writable: boolean) {
  const category = state.categories.find(c => c.id === request?.categoryId) ?? state.categories[0];
  const key = formKey("request"), fallback = request ? Object.fromEntries(["categoryId", "title", "date", "purpose", "amount", "evidence"].map(field => [field, String(request[field as keyof BudgetDraft])])) : { categoryId: category?.id ?? "", title: "", date: `${category?.year ?? 2026}-01-01`, purpose: "", amount: "10000", evidence: "" };
  const saved = memory(key, fallback), value = saved.values, baseRevision = saved.requestRevision ?? request?.revision;
  const stale = request && baseRevision !== request.revision;
  return `<form data-budget-form="request" data-budget-draft-key="${esc(key)}" ${baseRevision ? `data-budget-base-revision="${baseRevision}"` : ""}><fieldset ${muted(!writable || !category)}><legend>가상 지출품의 초안</legend><label for="budget-category">예산 항목</label><select id="budget-category" name="categoryId" ${request ? "disabled" : ""}>${state.categories.map(c => `<option value="${esc(c.id)}" ${value.categoryId === c.id ? "selected" : ""}>${c.year} · ${esc(c.name)}</option>`).join("")}</select>${request ? `<input type="hidden" name="categoryId" value="${esc(request.categoryId)}">` : ""}<label>가상 품의 제목<input name="title" required maxlength="100" value="${esc(value.title)}"></label><label>가상 품의 날짜<input name="date" type="date" required value="${esc(value.date)}"></label><label>가상 품의 금액 (원)<input name="amount" type="number" required min="1" max="1000000000000" step="1" value="${esc(value.amount)}"></label><label for="budget-purpose">가상 지출 목적</label><textarea id="budget-purpose" name="purpose" rows="4" required maxlength="1500">${esc(value.purpose)}</textarea><label>가상 증빙 참조 (선택)<input name="evidence" maxlength="120" value="${esc(value.evidence)}" placeholder="예: 가상 견적 A"></label>${stale ? '<p class="warning">최신 품의 버전과 미저장 초안의 기준 버전이 다릅니다. 저장본과 비교하고 초안을 지운 뒤 다시 편집하세요.</p>' : ""}<button type="submit" ${muted(!!stale)}>가상 품의 초안 저장</button></fieldset></form>${drafts.has(key) ? `<p class="warning">이 품의에 저장하지 않은 편집이 있습니다. 화면 이동·역할 전환 동안 유지되지만 새로고침하면 사라집니다.</p><button type="button" data-budget-discard="${esc(key)}">이 품의의 미저장 편집 지우기</button>` : ""}`;
}
function printView(request: BudgetRequest) {
  const c = state.categories.find(c => c.id === request.categoryId)!, total = budgetTotals(state, c.id), document = request.approvedSnapshot ?? request;
  const entries = state.executions.filter(e => e.requestId === request.id);
  return `<article class="budget-print" aria-label="가상 예산 A4 기록"><p class="demo-watermark">가상자료 · 브라우저 저장 · 실제 증빙/승인/송금 아님</p><h2>예산·지출 기록 (DEV 검증용)</h2><p>${esc(request.id)} · ${request.status} · 문서 버전 ${request.revision}${request.approvedSnapshot ? ` · 승인 원본 제출 버전 ${request.approvedSnapshot.revision}` : ""}</p><h3>${esc(document.title)}</h3><p>${document.date} · ${c.year} · ${esc(c.name)} · 품의 금액 ${won(document.amount)}</p><p class="approval-text">${esc(document.purpose)}</p><p>가상 증빙 참조: ${esc(document.evidence || "없음")}</p><h3>집행·취소 근거</h3>${entries.length ? `<ol>${entries.map(e => { const cancelled = state.cancellations.find(c => c.executionId === e.id); return `<li>${esc(e.id)} · ${e.date} · ${won(e.amount)} · ${esc(e.reference)}${cancelled ? `<br>취소 ${cancelled.date} · ${esc(cancelled.reason)} · 원본 ${esc(cancelled.executionId)}` : " · 집계 반영"}</li>`; }).join("")}</ol>` : "<p>집행 기록 없음 · 승인만으로 잔액이 차감되지 않습니다.</p>"}<p>이 예산 항목 전체: 가상 배정 ${won(total.allocated)} / 집행 ${won(total.executed)} / 잔액 ${won(total.remaining)}${total.overBudget ? " · 배정액 초과 확인 대상" : ""}</p><h3>품의 이력</h3><ol>${request.history.map(h => `<li>버전 ${h.revision} · ${h.action}${h.note ? ` · ${esc(h.note)}` : ""}</li>`).join("")}</ol><p>기관 서식·회계 규정·세율·법적 승인 효력은 별도 검증 대상입니다.</p></article>`;
}

export function budgetWorkspaceView(): string {
  if (!loaded) loadStored();
  const request = selected(), writable = !busy && !storageFailure && hasLocks(), editable = writable && role === "작성자 체험" && (!request || ["작성 중", "반려"].includes(request.status));
  const reviewKey = formKey("review"), review = memory(reviewKey, { note: "" }), executionKey = formKey("execution"), execution = memory(executionKey, { date: today(), amount: "10000", reference: "" });
  const staleReview = !!request && review.requestRevision !== undefined && review.requestRevision !== request.revision;
  const categoryDraft = memory("category", { year: "2026", name: "", allocated: "100000" }).values;
  return `<section class="budget-workspace"><header><p class="eyebrow">DEV · 가상 예산 흐름</p><h1>예산 작업실</h1><p class="callout"><strong>현재 브라우저의 가상자료만 저장합니다. 공동 DB 저장이 아닙니다.</strong> 실제 계좌·거래·영수증·개인정보를 입력하지 마세요. 승인·집행 기록은 실제 결재나 송금이 아니며 세율·원천징수는 계산하지 않습니다.</p><p>예산 항목 → 지출품의 → 제출·검토 → 가상 집행 기록 → 잔액의 근거를 확인합니다. 체험 역할 선택은 로그인·실제 권한 부여가 아닙니다.</p></header><p id="budget-notice" tabindex="-1" role="status" aria-live="polite">${esc(message)}</p><p id="budget-draft-notice" class="warning" role="status" aria-live="polite">${esc(draftNotice())}</p>${storageFailure ? `<p class="warning">${esc(storageFailure)}</p>` : ""}${!hasLocks() ? '<p class="warning">이 브라우저는 동시 저장 잠금(Web Locks)을 지원하지 않아 저장·처리를 비활성화했습니다. 지원 브라우저에서 열어 주세요. 입력 초안은 화면 이동 동안 유지됩니다.</p>' : ""}<p class="subtle">${baseline === null ? "초기 가상 예시 · 아직 브라우저에 저장하지 않음" : `브라우저 저장본 · 저장 버전 ${state.revision}`} · 자동 공동 공유·실시간 회계 연동 없음</p><div class="row"><label for="budget-role">예산 체험 역할</label><select id="budget-role" ${muted(busy)}><option ${role === "작성자 체험" ? "selected" : ""}>작성자 체험</option><option ${role === "검토자 체험" ? "selected" : ""}>검토자 체험</option></select><button type="button" data-budget-action="reload" ${muted(busy)}>최신 저장 내용 다시 불러오기</button><button type="button" data-budget-action="new" ${muted(busy || role !== "작성자 체험")}>새 가상 품의 작성</button></div><section aria-label="예산 항목별 집계"><h2>예산 항목과 잔액 근거</h2><p>잔액은 배정액에서 취소되지 않은 가상 집행 기록만 뺍니다. 승인 품의 금액은 잔액을 차감하지 않습니다.</p><div class="budget-category-grid">${state.categories.map(c => { const t = budgetTotals(state, c.id); return `<article class="card"><h3>${c.year} · ${esc(c.name)}</h3><dl><div><dt>가상 배정액</dt><dd>${won(t.allocated)}</dd></div><div><dt>승인 품의액</dt><dd>${won(t.approved)}</dd></div><div><dt>가상 집행액</dt><dd>${won(t.executed)}</dd></div><div><dt>가상 잔액</dt><dd>${won(t.remaining)}</dd></div></dl>${t.overBudget ? '<p class="warning">배정액 초과 · 확인 대상입니다. 기관의 승인 규칙은 별도로 정해야 합니다.</p>' : ""}</article>`; }).join("")}</div><details><summary>새 가상 예산 항목 추가</summary><form data-budget-form="category" data-budget-draft-key="category"><fieldset ${muted(!writable || role !== "작성자 체험")}><legend>가상 예산 편성 예시</legend><label>회계연도<input name="year" type="number" min="2000" max="2200" required value="${esc(categoryDraft.year)}"></label><label>가상 예산 항목명<input name="name" required maxlength="80" value="${esc(categoryDraft.name)}"></label><label>가상 배정액 (원)<input name="allocated" type="number" min="0" max="1000000000000" step="1" required value="${esc(categoryDraft.allocated)}"></label><button type="submit">가상 예산 항목 저장</button></fieldset></form>${drafts.has("category") ? '<button type="button" data-budget-discard="category">항목의 미저장 편집 지우기</button>' : ""}</details></section><div class="budget-layout"><aside class="card"><h2>가상 품의 목록</h2>${state.requests.map(r => `<button type="button" data-budget-select="${esc(r.id)}" aria-pressed="${selectedId === r.id}"><strong>${esc(r.title)}</strong><br>${r.status} · ${won(r.amount)}<br><small>${esc(r.id)} · 버전 ${r.revision}</small></button>`).join("") || '<p>저장된 가상 품의가 없습니다.</p>'}</aside><section class="card"><h2>${request ? `${esc(request.title)} · ${request.status}` : "새 가상 품의"}</h2>${editable || !request ? requestForm(request, editable) : `<p>저장된 제출본·승인 원본을 확인하는 상태입니다. 현재 상태·체험 역할에서는 문서 내용을 수정하지 않습니다.</p>${drafts.has(formKey("request")) ? `<p class="warning">이 품의의 이전 미저장 편집을 보관하고 있습니다. 제출·승인에는 포함되지 않습니다.</p><button type="button" data-budget-discard="${esc(formKey("request"))}">이 품의의 미저장 편집 지우기</button>` : ""}`}${request?.status === "작성 중" && role === "작성자 체험" ? `<button type="button" data-budget-action="submit" ${muted(!writable)}>저장된 가상 초안 제출</button><p>미저장 편집은 제출되지 않습니다. 먼저 초안을 저장하세요.</p>` : ""}${request?.status === "검토 대기" && role === "검토자 체험" ? `<form data-budget-form="review" data-budget-draft-key="${esc(reviewKey)}" data-budget-base-revision="${review.requestRevision ?? request.revision}"><fieldset ${muted(!writable || staleReview)}><legend>저장된 제출본 검토</legend><label for="budget-review-note">검토 의견 / 반려 사유</label><textarea id="budget-review-note" name="note" maxlength="500" rows="3">${esc(review.values.note)}</textarea><button type="button" data-budget-action="approve">제출본 모의 승인</button><button type="button" data-budget-action="return">사유를 적고 모의 반려</button></fieldset></form>${staleReview ? '<p class="warning">미저장 검토 의견은 이전 제출본을 기준으로 합니다. 최신 출력본을 확인하고 이전 의견을 지운 뒤 다시 검토하세요.</p>' : ""}${drafts.has(reviewKey) ? `<button type="button" data-budget-discard="${esc(reviewKey)}">이전 미저장 검토 의견 지우기</button>` : ""}` : ""}${request?.status === "승인" ? `<section><h3>가상 집행 기록</h3><p>승인 원본은 수정하지 않습니다. 집행 기록은 금전 지급 기능이 아니며 실제 송금을 실행하지 않습니다.</p><form data-budget-form="execution" data-budget-draft-key="${esc(executionKey)}"><fieldset ${muted(!writable || role !== "검토자 체험")}><legend>부분 집행 기록 추가</legend><label>가상 집행일<input name="date" type="date" required value="${esc(execution.values.date)}"></label><label>가상 집행액 (원)<input name="amount" type="number" required min="1" max="1000000000000" step="1" value="${esc(execution.values.amount)}"></label><label>가상 집행 근거 참조<input name="reference" required maxlength="120" value="${esc(execution.values.reference)}" placeholder="예: 가상 집행 A"></label><button type="submit">가상 집행 기록 저장</button></fieldset></form>${state.executions.filter(e => e.requestId === request.id).map(e => { const cancellation = state.cancellations.find(c => c.executionId === e.id), key = formKey("cancel", e.id), values = memory(key, { date: today(), reason: "" }).values; return `<article class="budget-execution"><p>${e.date} · ${won(e.amount)} · ${esc(e.reference)}<br><small>${esc(e.id)}</small></p>${cancellation ? `<p>취소 기록 ${cancellation.date} · ${esc(cancellation.reason)} · 원본은 보존하고 잔액 집계에서 제외했습니다.</p>` : `<details><summary>이 가상 집행을 취소 기록으로 정정</summary><form data-budget-form="cancel" data-budget-execution="${esc(e.id)}" data-budget-draft-key="${esc(key)}"><fieldset ${muted(!writable || role !== "검토자 체험")}><legend>원본을 보존하는 취소</legend><label>가상 취소일<input name="date" type="date" required value="${esc(values.date)}"></label><label for="budget-cancel-reason-${esc(e.id)}">취소 사유</label><textarea id="budget-cancel-reason-${esc(e.id)}" name="reason" required maxlength="500" rows="2">${esc(values.reason)}</textarea><button type="submit">가상 집행 취소 기록 추가</button></fieldset></form></details>`}</article>`; }).join("")}</section>` : ""}</section></div>${request && !storageFailure ? `<section class="card"><h2>저장된 가상 기록 출력</h2><p>미저장 입력은 인쇄하지 않습니다. 가상 저장본과 승인 원본·집행·취소 이력을 A4로 확인합니다.</p><button type="button" data-budget-action="print" ${muted(busy || baseline === null)}>가상 예산 기록 인쇄</button></section>${printView(request)}` : ""}${orphanRecoveryView()}<details class="budget-reset"><summary>이 브라우저의 가상 예산 기록 초기화</summary><p>이 작업실의 가상 기록만 초기 예시로 바꿉니다. 공동 DB·교육 기록·다른 업무 자료는 바꾸지 않습니다.</p><label><input id="budget-reset-confirm" type="checkbox">가상 예산 기록과 미저장 편집을 지우는 데 동의합니다</label><button type="button" data-budget-action="reset" ${muted(busy || !hasLocks())}>확인한 가상 예산 기록 초기화</button></details></section>`;
}

export function bindBudgetWorkspace(render: () => void): void {
  refreshView = render;
  const container = document.querySelector<HTMLElement>(".budget-workspace");
  if (!container) return;
  if (!storageListenerInstalled) {
    window.addEventListener("storage", event => {
      if (event.key === budgetStorageKey && event.newValue !== baseline) {
        message = "다른 탭의 가상 예산 기록이 바뀌었습니다. 입력 초안을 유지한 채 최신 저장 내용을 다시 불러와 비교하세요.";
        if (document.querySelector(".budget-workspace")) notice(new Error(message));
      }
    });
    window.addEventListener("beforeunload", event => {
      if (drafts.size) {
        event.preventDefault();
        event.returnValue = "";
      }
    });
    storageListenerInstalled = true;
  }
  container.oninput = event => { const form = (event.target as HTMLElement).closest<HTMLFormElement>("form[data-budget-draft-key]"); if (form) { form.dataset.budgetDirty = "true"; remember(form); } };
  container.onchange = event => {
    const target = event.target as HTMLInputElement;
    if (target.id === "budget-role") { rememberVisible(); role = target.value as BudgetRole; message = "체험 역할만 바뀌었습니다. 저장하지 않은 편집은 보관하며 실제 권한과 무관합니다."; refresh(); }
    else { const form = target.closest<HTMLFormElement>("form[data-budget-draft-key]"); if (form) { form.dataset.budgetDirty = "true"; remember(form); } }
  };
  container.onsubmit = event => {
    event.preventDefault(); const form = event.target as HTMLFormElement; if (!form.isConnected || busy) return;
    remember(form); const values = valuesFromForm(form), key = form.dataset.budgetDraftKey!;
    try {
      if (form.dataset.budgetForm === "category") {
        if (role !== "작성자 체험") throw new Error("작성자 체험에서 가상 예산 항목을 추가해 주세요.");
        void commit(() => saveBudgetCategory(state, { year: Number(values.year), name: values.name, allocated: Number(values.allocated) }, newId("CAT"), state.revision), "가상 예산 항목을 저장했습니다.", [key]);
      } else if (form.dataset.budgetForm === "request") {
        const request = selected(), targetId = request?.id ?? newId("REQ"), baseRevision = drafts.get(key)?.requestRevision;
        void commit(() => saveBudgetRequest(state, { categoryId: values.categoryId, title: values.title, date: values.date, purpose: values.purpose, amount: Number(values.amount), evidence: values.evidence }, role, targetId, state.revision, baseRevision), "가상 품의 초안을 저장했습니다.", [key], () => targetId);
      } else if (form.dataset.budgetForm === "execution") {
        const request = selected(); if (!request) throw new Error("품의를 선택해 주세요.");
        void commit(() => recordBudgetExecution(state, { id: newId("EXE"), requestId: request.id, date: values.date, amount: Number(values.amount), reference: values.reference }, role, state.revision), "가상 집행 기록을 저장했습니다. 승인만으로 잔액을 차감하지 않습니다.", [key]);
      } else if (form.dataset.budgetForm === "cancel") {
        void commit(() => cancelBudgetExecution(state, { id: newId("CAN"), executionId: form.dataset.budgetExecution!, date: values.date, reason: values.reason }, role, state.revision), "원본을 남기고 가상 집행 취소를 기록했습니다.", [key]);
      }
    } catch (error) { notice(error); }
  };
  container.onclick = event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button"); if (!button || button.disabled || busy) return;
    if (button.dataset.budgetCopyDraft) {
      const key = button.dataset.budgetCopyDraft, draft = drafts.get(key);
      if (!draft) return;
      const fallback = () => {
        const field = Array.from(container.querySelectorAll<HTMLTextAreaElement>("[data-budget-orphan-text]")).find(field => field.dataset.budgetOrphanText === key);
        field?.focus(); field?.select();
        notice("자동 복사를 사용할 수 없어 보관된 내용을 선택했습니다. 직접 복사해 주세요. 미저장 편집은 그대로 보관합니다.");
      };
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(recoveryText(key, draft)).then(() => notice("보관된 미저장 편집을 복사했습니다. 내용을 옮긴 뒤 명시적으로 폐기할 때까지 보관합니다.")).catch(fallback);
      else fallback();
      return;
    }
    if (button.dataset.budgetDiscard) { drafts.delete(button.dataset.budgetDiscard); message = "선택한 미저장 편집만 지웠습니다. 저장 기록은 유지합니다."; refresh(); return; }
    if (button.dataset.budgetSelect) { rememberVisible(); selectedId = button.dataset.budgetSelect; message = "저장된 가상 품의를 선택했습니다. 다른 품의의 미저장 편집은 보관합니다."; refresh(); return; }
    const action = button.dataset.budgetAction; if (!action) return;
    try {
      if (action === "new") { rememberVisible(); selectedId = ""; message = "실제 거래 정보 없이 새 가상 품의를 작성하세요."; refresh(); }
      else if (action === "reload") { rememberVisible(); loadStored(); message = storageFailure || "최신 저장 내용을 불러왔습니다. 미저장 초안은 보관했고 저장된 내용과 비교할 수 있습니다."; refresh(); }
      else if (action === "print") window.print();
      else if (action === "reset") {
        if (!document.querySelector<HTMLInputElement>("#budget-reset-confirm")?.checked) throw new Error("초기화 확인란을 먼저 선택해 주세요.");
        busy = true; refresh();
        void navigator.locks.request(budgetStorageKey, { mode: "exclusive" }, () => {
          if (window.localStorage.getItem(budgetStorageKey) !== baseline) throw new Error("다른 탭이 기록을 바꿨습니다. 최신 저장 내용을 확인한 뒤 초기화해 주세요.");
          const next = budgetSeed(), encoded = JSON.stringify(next); window.localStorage.setItem(budgetStorageKey, encoded); state = next; baseline = encoded; storageFailure = ""; drafts.clear(); selectedId = next.requests[0]?.id ?? ""; message = "이 브라우저의 가상 예산 기록만 초기 예시로 바꿨습니다.";
        }).catch(notice).finally(() => { busy = false; refresh(); });
      } else {
        const request = selected(); if (!request) throw new Error("가상 품의를 선택해 주세요.");
        const form = container.querySelector<HTMLFormElement>('[data-budget-form="review"]'); if (form) remember(form);
        const key = formKey("review"), review = drafts.get(key), operation = action === "submit" ? "제출" : action === "approve" ? "승인" : action === "return" ? "반려" : null;
        if (!operation) return;
        const expected = operation === "제출" ? request.revision : review?.requestRevision ?? request.revision;
        void commit(() => actBudgetRequest(state, request.id, operation, role, state.revision, expected, review?.values.note ?? ""), `${operation} 상태를 기록했습니다.`, [key]);
      }
    } catch (error) { notice(error); }
  };
}
