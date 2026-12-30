const fields = [
  ["term", "학기", "text"], ["date", "신청일자", "date"], ["applicant", "신청자 성명", "text"],
  ["program", "프로그램명", "text"], ["schedule", "수업 요일 및 시간", "text"],
  ["students", "수강인원", "number"], ["period", "활용 기간", "text"], ["purpose", "용도", "text"],
] as const;
const states = ["접수", "보완 요청", "구매 승인", "구매 완료"];
const vendors = ["바로존", "쿠팡", "네이버", "기타"];
const headings = ["순번", "품명", "규격", "수량", "단가(원)", "예상금액(원)", "희망 구입처·참고 링크"];
type Line = { item: string; spec: string; qty: number; price: number; source: string };
type Request = { id: string; info: Record<string, string>; lines: Line[]; state: string; vendor: string; review: string };
const html = (value: string | number) => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const money = (value: number) => value.toLocaleString("ko-KR");
const total = (lines: Line[]) => lines.reduce((sum, line) => sum + line.qty * line.price, 0);
const options = (items: string[], selected: string) =>
  items.map(item => `<option${item === selected ? " selected" : ""}>${html(item)}</option>`).join("");

export function materialRequestsView() {
  return `<section class="card" id="material-requests">
    <h1>교재교구신청 현황</h1>
    <p>과목별 신청서를 작성하고, 희망 구입처를 참고해 구매 여부를 검토합니다.</p>
    <p class="notice">이 미리보기의 기록은 현재 브라우저에 저장됩니다. 공동 접수와 실제 발주는 연결 전입니다.</p>
    <details><summary>교재·교구 구입 신청서 작성</summary>
      <form id="material-request-form">
        <div class="material-fields">${fields.map(([id, label, type]) =>
          `<label>${label}<input name="${id}" type="${type}" ${type === "number" ? 'min="1" max="9999"' : 'maxlength="120"'} required></label>`).join("")}</div>
        <div class="material-table"><table><thead><tr>${headings.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead><tbody></tbody></table></div>
        <p>총 합계 금액 <output id="material-total">0</output>원</p>
        <button type="button" id="material-add-line">품목 추가</button>
        <button type="submit">신청서 접수 기록</button>
      </form>
    </details>
    <h2>접수 및 구매 검토</h2>
    <p role="status" id="material-status"></p>
    <div id="material-list"></div>
  </section>`;
}

function exportEvidence(request: Request) {
  const rows = request.lines.map((line, index) => [index + 1, line.item, line.spec,
    line.qty, money(line.price), money(line.qty * line.price), line.source]);
  const content = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>교재·교구 구입 신청서</title>
  <style>body{font:15px sans-serif;margin:2rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #666;padding:.5rem;overflow-wrap:anywhere}dt{font-weight:bold}dd{margin-bottom:.5rem}@page{size:A4 landscape}</style>
  <h1>교재·교구 구입 신청서</h1><dl>${fields.map(([key,label]) => `<dt>${label}</dt><dd>${html(request.info[key])}</dd>`).join("")}</dl>
  <table><thead><tr>${headings.map(label => `<th>${label}</th>`).join("")}</tr></thead><tbody>
  ${rows.map(row => `<tr>${row.map(cell => `<td>${html(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>
  <p>총 합계 금액 ${money(total(request.lines))}원</p></html>`;
  const url = URL.createObjectURL(new Blob([content], {type:"text/html;charset=utf-8"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "교재교구-구입-신청서.html";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function bindMaterialRequests(host: HTMLElement, scope: string) {
  const key = "hwasun.material-requests:" + scope;
  const form = host.querySelector<HTMLFormElement>("form")!;
  const body = form.querySelector("tbody")!;
  const list = host.querySelector<HTMLElement>("#material-list")!;
  const status = host.querySelector<HTMLElement>("#material-status")!;
  const output = form.querySelector<HTMLOutputElement>("#material-total")!;
  const read = (): Request[] => JSON.parse(localStorage.getItem(key) ?? "[]");
  const save = (update: (records: Request[]) => Request[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(update(read())));
      render();
      status.textContent = "현재 브라우저에 저장했습니다.";
      return true;
    } catch {
      status.textContent = "저장에 실패했습니다. 입력 내용을 유지했습니다.";
      return false;
    }
  };
  const lines = () => Array.from(body.rows).map(row => {
    const [item, spec, qty, price, source] = Array.from(row.querySelectorAll("input"), input => input.value.trim());
    return { item, spec, qty: Number(qty), price: Number(price), source };
  });
  const addLine = () => {
    const index = body.rows.length + 1;
    body.insertAdjacentHTML("beforeend", `<tr><td>${index}</td>
      <td><input aria-label="${index}번 품명" maxlength="160" required></td>
      <td><input aria-label="${index}번 규격" maxlength="160"></td>
      <td><input aria-label="${index}번 수량" type="number" min="1" max="9999" step="1" required></td>
      <td><input aria-label="${index}번 단가" type="number" min="0" max="100000000" step="1" required></td>
      <td><output>0</output></td><td><input aria-label="${index}번 희망 구입처·참고 링크" maxlength="500"></td></tr>`);
  };
  const render = () => {
    const records = read();
    list.innerHTML = records.length ? records.map(request => `<details class="material-record">
      <summary>${html(request.info.term)} · ${html(request.info.program)} · ${html(request.info.applicant)} · ${html(request.state)} · ${money(total(request.lines))}원</summary>
      <div class="material-fields">${fields.slice(1).map(([key,label]) => `<p><strong>${label}</strong><br>${html(request.info[key])}</p>`).join("")}</div>
      <ul>${request.lines.map(line => `<li>${html(line.item)} ${html(line.spec)} · ${line.qty}개 × ${money(line.price)}원${line.source ? " · " + html(line.source) : ""}</li>`).join("")}</ul>
      <form data-request-id="${html(request.id)}"><div class="material-fields">
        <label>처리 상태<select name="state">${options(states,request.state)}</select></label>
        <label>구매처<select name="vendor"><option value="">미선택</option>${options(vendors,request.vendor)}</select></label>
        <label>검토 의견<input name="review" maxlength="300" value="${html(request.review)}"></label>
      </div><button type="submit">검토 저장</button>
      <button type="button" data-evidence="${html(request.id)}">증빙 신청서 내려받기</button></form>
    </details>`).join("") : "<p>접수 기록이 없습니다.</p>";
  };
  addLine();
  try { render(); } catch { status.textContent = "이 브라우저에서 접수 기록을 열 수 없습니다."; }
  form.querySelector<HTMLButtonElement>("#material-add-line")!.onclick = addLine;
  form.oninput = () => {
    const current = lines();
    current.forEach((line,index) => { body.rows[index].querySelector("output")!.value = money(line.qty * line.price); });
    output.value = money(total(current));
  };
  form.onsubmit = event => {
    event.preventDefault();
    const data = new FormData(form);
    const info = Object.fromEntries(fields.map(([name]) => [name,String(data.get(name) ?? "").trim()]));
    const items = lines();
    if (fields.some(([name]) => !info[name]) || items.some(line => !line.item)) {
      status.textContent = "신청 정보와 품명을 확인해 주세요.";
      return;
    }
    const record = { id: crypto.randomUUID(), info, lines: items, state: states[0], vendor: "", review: "" };
    if (save(records => [record,...records])) {
      form.reset();
      body.replaceChildren();
      addLine();
      output.value = "0";
    }
  };
  list.onsubmit = event => {
    event.preventDefault();
    const detail = event.target as HTMLFormElement;
    const data = new FormData(detail);
    const state = String(data.get("state")), vendor = String(data.get("vendor"));
    if (["구매 승인","구매 완료"].includes(state) && !vendor) {
      status.textContent = "구매처를 선택해 주세요.";
      return;
    }
    save(records => records.map(request => request.id === detail.dataset.requestId
      ? { ...request,state,vendor,review:String(data.get("review")).trim() } : request));
  };
  list.onclick = event => {
    const id = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-evidence]")?.dataset.evidence;
    if (!id) return;
    const request = read().find(record => record.id === id);
    if (request) exportEvidence(request);
  };
}
