import { hrEscape as esc, type Trip, type TripPerson } from "./hr-model";
import { calculateSettlement, evidenceGroups, type SettlementDraft } from "./travel-settlement-model";
import styles from "./travel-settlement.css?inline";

type Context = { trip?: Trip; person?: TripPerson };
const date = (value: string) => value ? value.slice(0, 10).replaceAll("-", ". ") + "." : "";
const money = (value: number) => value.toLocaleString("ko-KR");
function amount(d: SettlementDraft, key: keyof ReturnType<typeof calculateSettlement>) {
  try { return money(calculateSettlement(d)[key]); } catch { return "—"; }
}
function input(d: SettlementDraft, key: string, label: string, type = "text", readonly = false) {
  const parts = key.split(".");
  const value = parts[0] === "fare" ? d.fares[Number(parts[1])][parts[2] as keyof typeof d.fares[number]] : d[key as keyof SettlementDraft];
  if (readonly) return `<span class="settlement-value">${type === "date" ? esc(date(String(value))) : esc(String(value)) || "&nbsp;"}</span>`;
  if (key === "fuelType") return `<select name="settlement-${key}" data-settlement="${key}" aria-label="${esc(label)}">${["휘발유", "경유", "LPG"].map(fuel => `<option${fuel === value ? " selected" : ""}>${fuel}</option>`).join("")}</select>`;
  if (["reportContent", "reportExcess", "carReason", "note", "lodgingNote"].includes(key)) return `<textarea name="settlement-${key}" data-settlement="${key}" aria-label="${esc(label)}" maxlength="${key === "reportContent" ? 2000 : 500}" rows="${key === "reportContent" ? 5 : 2}">${esc(String(value))}</textarea>`;
  return `<input name="settlement-${key}" data-settlement="${key}" aria-label="${esc(label)}" type="${type}" value="${esc(String(value))}" ${type === "number" ? 'min="0" step="' + (["distance", "oilPrice"].includes(key) ? "0.001" : "1") + '" inputmode="decimal"' : type === "text" ? 'maxlength="180"' : ""}>`;
}
export function renderSettlementSheet(d: SettlementDraft, context: Context, readonly = false) {
  const f = (key: string, label: string, type = "text") => input(d, key, label, type, readonly);
  const { person: p, trip: t } = context;
  const out = (key: keyof ReturnType<typeof calculateSettlement>) => `<output data-settlement-total="${key}">${amount(d, key)}</output>`;
  return `<article class="settlement-page" data-settlement-page="main"><h2>여비정산신청서</h2><table class="settlement-grid"><colgroup>${Array.from({ length: 10 }, () => "<col>").join("")}</colgroup><tbody>
    <tr><th>소속</th><td colspan="3">${esc(p?.department ?? "—")}</td><th>직급<br>(직위)</th><td colspan="2">${esc(p?.position ?? "—")}</td><th>성명</th><td colspan="2">${esc(p?.name ?? "—")}</td></tr>
    <tr><th rowspan="2">출장<br>일정</th><th>일시</th><td colspan="8">${t ? `${esc(date(t.start))} ${esc(t.start.slice(11,16))} ~ ${esc(date(t.end))} ${esc(t.end.slice(11,16))}` : "—"}</td></tr>
    <tr><th>출장지</th><td colspan="8">${esc(t?.destination ?? "—")}</td></tr>
    <tr><th>일비</th><th>기간</th><td colspan="2">${f("dailyStart", "일비 시작일", "date")}</td><td>~</td><td colspan="2">${f("dailyEnd", "일비 종료일", "date")}</td><th>일비정산금</th><td colspan="2">${out("daily")}</td></tr>
    <tr><th>식비</th><th>기간</th><td colspan="2">${f("mealStart", "식비 시작일", "date")}</td><td>~</td><td colspan="2">${f("mealEnd", "식비 종료일", "date")}</td><th>식비정산금</th><td colspan="2">${out("meals")}</td></tr>
    <tr><th>식사공제</th><td>${f("deductions", "식사공제횟수", "number")}</td><th colspan="2">일비 단가</th><td colspan="2">${f("dailyRate", "일비 단가", "number")}</td><th colspan="2">식비 단가</th><td colspan="2">${f("mealRate", "식비 단가", "number")}</td></tr>
    <tr><th rowspan="3">숙박비</th><th colspan="2">시작일자</th><th colspan="2">종료일자</th><th colspan="2">급지등급</th><th>지급방법</th><th colspan="2">금액</th></tr>
    <tr><td colspan="2">${f("lodgingStart", "숙박 시작일", "date")}</td><td colspan="2">${f("lodgingEnd", "숙박 종료일", "date")}</td><td colspan="2">${f("lodgingGrade", "숙박 급지등급")}</td><td>${f("lodgingPayment", "숙박비 지급방법")}</td><td colspan="2">${f("lodgingAmount", "숙박비 금액", "number")}</td></tr>
    <tr><th>비고</th><td colspan="8">${f("lodgingNote", "숙박비 비고")}</td></tr>
    <tr><th rowspan="10">운임</th><th rowspan="6">대중교통<br>이용시</th><th colspan="2">일자</th><th>교통편</th><th>출발지</th><th>도착지</th><th>등급</th><th>지급방법</th><th>금액</th></tr>
    ${d.fares.map((_, i) => `<tr><td colspan="2">${f(`fare.${i}.date`, `대중교통 ${i+1} 일자`, "date")}</td>${["transport", "from", "to", "grade", "payment", "amount"].map((key,j) => `<td>${f(`fare.${i}.${key}`, `대중교통 ${i+1} ${["교통편", "출발지", "도착지", "등급", "지급방법", "금액"][j]}`, key === "amount" ? "number" : "text")}</td>`).join("")}</tr>`).join("")}
    <tr><th colspan="7">대중교통 운임 합계</th><td>${out("fares")}</td></tr>
    <tr><th rowspan="4">자가용<br>이용시</th><th colspan="2">일자</th><th colspan="2">출발지</th><th colspan="2">도착지</th><th>유가</th><th>유종</th></tr>
    <tr><td colspan="2">${f("carDate", "자가용 이용일자", "date")}</td><td colspan="2">${f("carFrom", "자가용 출발지")}</td><td colspan="2">${f("carTo", "자가용 도착지")}</td><td>${f("oilPrice", "유가", "number")}</td><td>${f("fuelType", "유종")}</td></tr>
    <tr><th colspan="3">이동거리(km)</th><th colspan="2">통행료 및 주차료</th><th colspan="3">유류비지급액 (자동계산)</th></tr>
    <tr><td colspan="3">${f("distance", "이동거리(km)", "number")}</td><td colspan="2">${f("tolls", "통행료 및 주차료", "number")}</td><td colspan="3">${out("fuel")}</td></tr>
    <tr><th colspan="2">자가용 이용 사유</th><td colspan="8">${f("carReason", "자가용 이용 사유")}</td></tr><tr><th colspan="2">비고</th><td colspan="8">${f("note", "정산서 비고")}</td></tr>
    <tr class="settlement-grand-total"><th colspan="8">여비 총 합계(자동계산)</th><td colspan="2">${out("total")} 원</td></tr>
  </tbody></table><p class="settlement-declaration">「공무원여비규정」제16조 제1항 및 제2항의 규정에 의하여 관계서류를 첨부하여 위와 같이 여비의 정산을 신청합니다.</p>
  <p class="settlement-attachment-list">【붙 임】 1. 출장결과보고서 1부<br>2. 현지 증빙영수증(통행료, 주유, 현장사진 등)<br>3. 거리산정(네이버길찾기 캡처화면) - 자가용 이용시에만<br>4. 유가 평균 공급 가격표(오피넷 캡처화면) - 자가용 이용시에만</p>
  <footer><label>신청일 ${f("appliedOn", "정산 신청일", "date")}</label><p>신청인 ${esc(p?.name ?? "—")}　(서명 또는 인)</p></footer></article>`;
}
function renderPayment(d: SettlementDraft, { trip: t, person: p }: Context) {
  return `<article class="settlement-page" data-settlement-page="payment"><h2>국내여비 지급내역서</h2><p>○ 지급내역</p><table class="settlement-grid"><thead><tr>${["성명", "소속 및 직위", "일시", "출장지", "출장목적", "금액", "서명"].map(label => `<th>${label}</th>`).join("")}</tr></thead><tbody><tr><th>계</th><td>1명</td><td colspan="3"></td><td>${amount(d,"total")}</td><td></td></tr><tr><td>${esc(p?.name ?? "—")}</td><td>${esc(p?.department ?? "")}<br>${esc(p?.position ?? "")}</td><td>${esc(date(t?.start ?? ""))}<br>${esc(t?.start.slice(11,16) ?? "")} ~ ${esc(t?.end.slice(11,16) ?? "")}<br>${t?.end.slice(0,10) !== t?.start.slice(0,10) ? esc(date(t?.end ?? "")) : ""}</td><td>${esc(t?.destination ?? "")}</td><td>${esc(t?.content ?? "")}</td><td>${amount(d,"total")}</td><td></td></tr></tbody></table></article>`;
}
export function renderSettlementReport(d: SettlementDraft, { trip: t, person: p }: Context, readonly = false) {
  const f = (key: string, label: string) => input(d, key, label, "text", readonly);
  return `<article class="settlement-page" data-settlement-page="report"><p>[붙임 1]</p><h2>출 장 결 과 보 고 서</h2><table class="settlement-grid"><tbody>
  <tr><th>소속</th><td>${esc(p?.department ?? "—")}</td><th>직급(직위)</th><td>${esc(p?.position ?? "—")}</td><th>성명</th><td>${esc(p?.name ?? "—")}</td></tr>
  <tr><th rowspan="3">출장일정</th><th>출장기간</th><td colspan="4">${esc(date(t?.start ?? ""))} ${esc(t?.start.slice(11,16) ?? "")} ~ ${esc(date(t?.end ?? ""))} ${esc(t?.end.slice(11,16) ?? "")}</td></tr><tr><th>출장지</th><td colspan="4">${esc(t?.destination ?? "")}</td></tr><tr><th>출장목적</th><td colspan="4">${esc(t?.content ?? "")}</td></tr>
  <tr><th>숙박비</th><th>상한액 또는 지급받은 선금</th><td>${f("reportAdvance", "숙박비 상한액 또는 선금")}</td><th>실제 소요액</th><td>${f("reportActual", "숙박비 실제 소요액")}</td><td><label>초과지출사유${f("reportExcess", "숙박비 초과지출사유")}</label></td></tr>
  <tr><th colspan="6">운임</th></tr><tr>${["일자", "교통편", "출발지", "도착지", "금액", "비고"].map(label => `<th>${label}</th>`).join("")}</tr>
  ${d.fares.map(fare => `<tr><td>${esc(date(fare.date)) || "&nbsp;"}</td><td>${esc(fare.transport)}</td><td>${esc(fare.from)}</td><td>${esc(fare.to)}</td><td>${esc(fare.amount)}</td><td>${esc(fare.grade)} ${esc(fare.payment)}</td></tr>`).join("")}
  <tr><th colspan="6">출 장 내 용</th></tr><tr><td colspan="6" class="settlement-report-content">${f("reportContent", "출장 결과 내용")}</td></tr></tbody></table><footer><p>위와 같이 출장 보고서를 제출합니다.</p><p>${esc(date(d.appliedOn))}</p><p>출장자: ${esc(p?.name ?? "—")}　(서명 또는 인)</p></footer></article>`;
}
export function renderSettlementEvidence(d: SettlementDraft, readonly = false) {
  return (Object.entries(evidenceGroups) as [keyof typeof evidenceGroups, string][]).map(([group, label], index) => {
    const photos = d.photos[group];
    // 한 장의 영수증 사진, 가로 지도·유가 화면을 자르지 않고 각 인쇄 페이지에 배치한다.
    const pages = readonly ? (photos.length ? photos.map(photo => [photo]) : [[]]) : [photos];
    return pages.map(pagePhotos => `<article class="settlement-page settlement-evidence ${group === "receipts" ? "" : "settlement-landscape"}" data-evidence-page="${group}"><p>[붙임 ${index+2}]</p><h2>${label}</h2><div class="settlement-photos">
      ${pagePhotos.map(photo => `<figure><${readonly ? "div" : `button type="button" data-replace-photo="${group}:${esc(photo.id)}" aria-label="${label} 사진 교체 · ${esc(photo.name)}"`}><img src="${esc(photo.dataUrl)}" alt="${esc(photo.name)}"></${readonly ? "div" : "button"}>${readonly ? "" : `<figcaption>${esc(photo.name)}<button type="button" data-remove-photo="${group}:${esc(photo.id)}" aria-label="${label} 사진 삭제 · ${esc(photo.name)}">삭제</button></figcaption>`}</figure>`).join("")}
      ${readonly ? "" : `<button type="button" class="settlement-photo-add" data-add-photo="${group}" ${photos.length >= 6 ? "disabled" : ""}><span aria-hidden="true">＋</span>${label} 사진 넣기<small>이 칸을 눌러 사진을 선택하세요</small></button>`}
      </div>${readonly ? "" : `<input type="file" data-evidence-input="${group}" accept="image/jpeg,image/png,image/webp" multiple hidden>`}</article>`).join("");
  }).join("");
}
export function renderSettlementBody(d: SettlementDraft, context: Context) {
  return `${renderSettlementSheet(d, context)}${renderSettlementReport(d, context)}${renderSettlementEvidence(d)}`;
}
export function renderSettlementPrint(d: SettlementDraft, context: Context) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>여비정산신청서 및 붙임</title><style>${styles}</style></head><body class="settlement-print"><button class="settlement-print-control" id="settlement-print">인쇄 · PDF로 저장</button>${renderSettlementSheet(d,context,true)}${renderPayment(d,context)}${renderSettlementReport(d,context,true)}${renderSettlementEvidence(d,true)}</body></html>`;
}
