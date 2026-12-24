import type { SupabaseClient } from "@supabase/supabase-js";
import { escapePageText as esc } from "./role-page-groups";
import "./account-change-history.css";

const labels = { display_name: "계정명", email: "이메일", password: "비밀번호" };
const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
type Change = { id: string; userId: string; label: string; field: keyof typeof labels; previous: string | null; current: string | null; changedAt: string };
const value = (v: unknown) => v === null || (typeof v === "string" && v.length <= 300);
function isChange(row: Change) {
  return row && typeof row.id === "string" && /^[1-9]\d{0,18}$/.test(row.id) &&
    typeof row.userId === "string" && /^[a-f0-9-]{36}$/i.test(row.userId) && typeof row.label === "string" &&
    typeof row.field === "string" && Object.hasOwn(labels, row.field) && value(row.previous) && value(row.current) &&
    (row.field !== "password" || row.previous === null && row.current === null) &&
    typeof row.changedAt === "string" && Number.isFinite(Date.parse(row.changedAt));
}
function rowView(row: Change) {
  const cell = (label: string, value: string | null, hint = "") =>
    `<td class="ach-value"><span aria-hidden="true">${label}</span><div><bdi>${esc(value || (row.field === "display_name" ? "별도 계정명 없음" : "미설정"))}</bdi>${hint}</div></td>`;
  const hint = row.field === "email" && row.previous && row.previous === row.current
    ? "<small>가려진 부분이 변경되었습니다.</small>" : "";
  return `<tr><th scope="row"><bdi>${esc(row.label)}</bdi><small>계정번호 끝 ${esc(row.userId.slice(-8))}</small></th>
    <td class="ach-field"><span>${labels[row.field]}</span></td>
    ${row.field === "password" ? '<td colspan="2" class="ach-password">비밀번호 변경 완료</td>' :
      cell("변경 전", row.previous) + cell("변경 후", row.current, hint)}
    <td class="ach-time"><span aria-hidden="true">변경 시각</span><time datetime="${esc(row.changedAt)}">${esc(date.format(new Date(row.changedAt)))}</time></td></tr>`;
}

export function accountChangeHistoryView() {
  return `<section id="account-change-history" class="account-access-workspace" aria-labelledby="ach-title">
    <header class="aa-heading"><h2 id="ach-title">계정 변경 이력</h2><button type="button" id="ach-reload">새로고침</button></header>
    <p>이 기관에서 변경이 완료된 내역만 표시합니다. 이메일은 일부만 표시하고 비밀번호는 변경 시각만 기록합니다.</p>
    <form class="ach-filters"><label>계정 검색<input type="search" placeholder="이름 또는 계정번호" maxlength="120" autocomplete="off"></label>
    <label>변경 항목<select><option value="">전체 항목</option><option value="display_name">계정명</option><option value="email">이메일</option><option value="password">비밀번호</option></select></label>
    <div class="ach-actions"><button type="submit" class="primary">검색</button><button type="reset">초기화</button></div></form>
    <div class="ach-feedback"><p role="status" class="ach-status"></p><button type="button" id="ach-retry" hidden>다시 시도</button></div>
    <div class="ach-results"></div>
    <button type="button" id="ach-more" hidden>이전 기록 더 보기</button>
  </section>`;
}

const mounts = new WeakMap<HTMLElement, { actor: string; project: string; dispose: () => void }>();

export function mountAccountChangeHistory(host: HTMLElement, client: SupabaseClient, actor: string, project: string) {
  const previous = mounts.get(host);
  if (previous && previous.actor === actor && previous.project === project) return;
  previous?.dispose();
  if (!actor || !project) return;
  const form = host.querySelector("form")!, search = form.querySelector("input")!, field = form.querySelector("select")!;
  const status = host.querySelector<HTMLElement>(".ach-status")!, results = host.querySelector<HTMLElement>(".ach-results")!;
  const more = host.querySelector<HTMLButtonElement>("#ach-more")!;
  const retry = host.querySelector<HTMLButtonElement>("#ach-retry")!;
  const reload = host.querySelector<HTMLButtonElement>("#ach-reload")!;
  let rows: Change[] = [], active = false, filters = { p_search: "", p_field: "" };
  let pending: AbortController | null = null, disposed = false;
  const visible = () => !disposed && host.isConnected && !host.closest('[hidden],[aria-hidden="true"]') &&
    host.getClientRects().length > 0 && getComputedStyle(host).visibility === "visible";
  const clear = () => { rows = []; results.replaceChildren(); more.hidden = retry.hidden = true; };
  const suspend = () => {
    pending?.abort(); pending = null;
    clear(); active = false; status.textContent = ""; results.removeAttribute("aria-busy");
  };

  async function load(append: boolean) {
    if (!visible()) return;
    pending?.abort();
    const controller = pending = new AbortController();
    if (!append) { clear(); filters = { p_search: search.value.trim(), p_field: field.value }; }
    const current = () => pending === controller && visible();
    more.disabled = true; retry.hidden = true;
    results.setAttribute("aria-busy", "true");
    status.textContent = "변경 이력을 확인하고 있습니다.";
    try {
      const { data, error } = await client.rpc("portal_account_profile_history", {
        p_expected_actor_id: actor, p_project_id: project, p_before: rows.at(-1)?.id ?? null,
        p_field: filters.p_field || null, p_search: filters.p_search || null,
      }).abortSignal(controller.signal);
      if (!current()) return;
      if (error?.code === "42501" || error?.code === "PGRST301") {
        clear(); search.value = ""; field.value = "";
        status.textContent = "이 기관의 전체 관리자만 변경 이력을 볼 수 있습니다."; return;
      }
      if (error || data?.actorId !== actor || data?.projectId !== project || !Array.isArray(data.changes) ||
          data.changes.length > 30 || !data.changes.every(isChange) || typeof data.hasMore !== "boolean" ||
          (data.hasMore && !data.changes.length)) throw new Error();
      const firstNew = rows.length;
      rows.push(...data.changes);
      status.textContent = rows.length ? `최근 변경순 · ${rows.length}건 표시` :
        filters.p_search || filters.p_field ? "조건에 맞는 변경 이력이 없습니다." : "아직 변경 이력이 없습니다.";
      results.innerHTML = rows.length ? `<div class="aa-table-scroll" tabindex="0" role="region" aria-label="계정별 변경 내역">
        <table aria-label="계정별 변경 내역"><thead><tr><th scope="col">계정</th><th scope="col">항목</th>
        <th scope="col">변경 전</th><th scope="col">변경 후</th><th scope="col">변경 시각</th></tr></thead>
        <tbody>${rows.map(rowView).join("")}</tbody></table></div>` : "";
      more.hidden = !data.hasMore;
      if (append) {
        const next = results.querySelectorAll<HTMLElement>("tbody tr")[firstNew];
        if (next) { next.tabIndex = -1; next.focus({ preventScroll: true }); next.scrollIntoView({ block:"nearest" }); }
      }
    } catch {
      if (!current()) return;
      clear(); retry.hidden = false;
      status.textContent = "변경 이력을 불러오지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.";
    } finally {
      if (current()) { pending = null; more.disabled = false; results.removeAttribute("aria-busy"); }
    }
  }
  form.onsubmit = event => { event.preventDefault(); void load(false); };
  form.onreset = event => {
    event.preventDefault(); search.value = ""; field.value = ""; search.focus(); void load(false);
  };
  field.onchange = () => void load(false);
  reload.onclick = () => void load(false);
  retry.onclick = () => { reload.focus({ preventScroll:true }); void load(false); };
  more.onclick = () => void load(true);

  // The review and history tabs share this host. Observe its current ancestry,
  // including disclosure controls, and rebind when a workflow moves the host.
  const sync = () => {
    if (disposed) return;
    if (!host.isConnected) { dispose(); return; }
    const shown = visible();
    if (active === shown) return;
    if (shown) { active = true; void load(false); }
    else suspend();
  };
  const observer = new MutationObserver(records => {
    if (records.some(record => record.type === "childList")) observeParents();
    sync();
  });
  function observeParents() {
    observer.disconnect();
    for (let node: HTMLElement | null = host; node; node = node.parentElement) {
      observer.observe(node, { attributes: true, attributeFilter: ["hidden", "open", "aria-hidden", "class", "style"], childList: node !== host });
    }
  }
  const size = new ResizeObserver(sync);
  function dispose() {
    disposed = true; observer.disconnect(); size.disconnect(); suspend();
    form.onsubmit = form.onreset = field.onchange = reload.onclick = retry.onclick = more.onclick = null;
    search.value = ""; field.value = ""; mounts.delete(host);
  }
  mounts.set(host, { actor, project, dispose });
  observeParents();
  size.observe(host);
  sync();
}
