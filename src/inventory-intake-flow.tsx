import { useState } from "react";
import { WorkflowActionIcon } from "./workflow-action-button";
import { receiptQuantity, receiptStockLines, type InventoryLineEvidence, type ReceiptCellSources } from "./inventory-receipt";
import "./inventory-intake-flow.css";
import { hasReceiptPacking, printedPackChoice } from "./receipt-review-unit";
import { inventorySheetColumns } from "./inventory-sheet-columns";

const intakeStages = ["upload", "review", "confirm"] as const;
export type IntakeStage = typeof intakeStages[number];
export const intakeStageTitles: Record<IntakeStage, string> = {
  upload: "증빙 준비",
  review: "품목 검수",
  confirm: "입고 확정",
};

export function IntakeSteps({ stage, blockStage, onSelect }: {
  stage: IntakeStage; blockStage: (stage: IntakeStage) => string; onSelect: (stage: IntakeStage) => void;
}) {
  return <ol className="si-intake-stages" aria-label="물품 등록 흐름">
    {intakeStages.map((name, index) => {
      const id = "si-intake-step-" + name, reason = blockStage(name);
      const previous = !reason && index < intakeStages.indexOf(stage);
      return <li key={name}>
        <button id={id} type="button" aria-label={`${index + 1}단계 ${intakeStageTitles[name]}`} aria-current={name === stage ? "step" : undefined}
          aria-disabled={!!reason || undefined} aria-describedby={reason ? id + "-help" : undefined} onClick={() => onSelect(name)}>
          <span aria-hidden="true" className="si-intake-stage-number" data-previous={previous}>
            {previous ? <WorkflowActionIcon icon="check" /> : index + 1}
          </span>
          <strong>{intakeStageTitles[name]}</strong>
        </button>
        {reason && <span id={id + "-help"} hidden>{reason}</span>}
      </li>;
    })}
  </ol>;
}

export function ReceiptExpiryDate({ value, onChange, id, collapsible }: {
  value: string; onChange: (value: string) => void; id?: string; collapsible?: boolean;
}) {
  const field = <label className="si-field"><span>소비기한(선택)</span>
    <input id={id} type="date" min="1900-01-01" max="2200-12-31" value={value} onChange={event => onChange(event.target.value)} />
  </label>;
  return collapsible ? <details className="si-expiry-option">
    <summary>{value ? `소비기한 · ${value}` : "소비기한 추가"}</summary>{field}
  </details> : field;
}

type SummaryLine = { key: string; itemId: string; newId: string; name: string; spec: string; unit: string; quantity: string; unitPrice: string; expiresOn?: string; unitSuggested?: boolean; unitFromCatalog?: boolean; unitConcern?: string; evidence?: InventoryLineEvidence;
  cellSources?: ReceiptCellSources; reviewOriginal?: { unit?: string; spec?: string }; fromGpt?: boolean };

export const actualReceiptFieldId = (key: string, field: "quantity" | "unit") => "si-actual-" + key + "-" + field;

const receiptUnits = ["개", "팩", "세트", "박스", "장", "권"];
function actualUnitOptions(line: SummaryLine) {
  const pack = printedPackChoice(line);
  if (!pack || receiptUnits.includes(pack)) return receiptUnits;
  if (/^BOX$/iu.test(pack)) return receiptUnits.map(unit => unit === "박스" ? pack : unit);
  return [pack, ...receiptUnits];
}

/** Only a genuinely absent unit is eligible. Unreadable, previously edited
 * and catalogue-linked cells need separate review. */
export function unprintedUnitRows(lines: readonly SummaryLine[]) {
  return lines.filter(line => line.name.trim() && !line.itemId && line.evidence &&
    line.reviewOriginal?.unit === "" && !line.unit && !line.unitConcern && !line.cellSources?.unit &&
    !line.evidence.unconfirmedFields?.includes("unit") &&
    // Clearing a previously chosen BOX must not turn a packed row into a bulk default.
    !hasReceiptPacking(line.name, line.spec, line.reviewOriginal.spec));
}

function receiptLineAmount(line: Pick<SummaryLine, "quantity" | "unitPrice">) {
  if (!line.unitPrice.trim()) return null;
  const quantity = Number(receiptQuantity(line.quantity)), price = Number(line.unitPrice), amount = quantity * price;
  return Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 1_000_000 &&
    Number.isSafeInteger(price) && price >= 0 && price <= 10_000_000_000 && Number.isSafeInteger(amount) ? amount : null;
}

export function receiptReviewTotal(lines: readonly Pick<SummaryLine, "name" | "quantity" | "unitPrice">[]) {
  let total = 0, unpriced = 0;
  const items = receiptStockLines(lines);
  for (const line of items) {
    const amount = receiptLineAmount(line);
    if (amount === null || !Number.isSafeInteger(total + amount)) unpriced++;
    else total += amount;
  }
  return { total, unpriced, count: items.length };
}

export function ReceiptPostingSummary({ lines, date, vendor, serialFor, onReview, locked, onComplete, onUnits }: {
  locked: boolean;
  onUnits?: (keys: string[], unit: string) => void;
  onComplete: (key: string, field: "quantity" | "unit", value: string) => void;
  lines: readonly SummaryLine[]; date: string; vendor: string; serialFor: (id: string) => number | undefined; onReview: () => void;
}) {
  // Keep the original gaps mounted while the user types, even after the first valid digit.
  const [gaps] = useState(() => new Map<string, { quantity: boolean; unit: boolean; options: string[] }>(lines.flatMap(line => {
    const quantity = !line.quantity.trim(), unit = !line.itemId && !line.unit.trim();
    return quantity || unit ? [[line.key, { quantity, unit, options: actualUnitOptions(line) }] as const] : [];
  })));
  const [proposed, setProposed] = useState({ scope: "", unit: "" });
  const missing = onUnits ? unprintedUnitRows(lines) : [];
  const scope = JSON.stringify(missing.map(l => [l.key, l.name]));
  const selected = proposed.scope === scope ? proposed.unit : "";
  const won = (amount: number) => amount.toLocaleString("ko-KR") + "원";
  const { total, unpriced } = receiptReviewTotal(lines);
  const columns = inventorySheetColumns(false);
  // The real table headers already identify each column for assistive technology.
  const compactLabel = (index: number) => <span className="si-posting-label" aria-hidden="true">{columns[index].label} </span>;
  return <section className="si-posting-summary" aria-label="입고 확정 요약">
    <div className="si-row-heading"><h3>입고할 물품 {lines.length}행</h3><button type="button" onClick={onReview}>검수표 수정</button></div>
    <p>{date || "입고일 미입력"} · {vendor || "거래처 미입력"}</p>
    {gaps.size > 0 && <fieldset className="si-stock-completion" disabled={locked}>
      <legend>실수령 정보 수정(선택)</legend>
      <p>빈 수량은 1, 빈 단위는 ‘개’로 입고합니다. 실제로 받은 수량이나 단위가 다르면 수정하세요.</p>
      {onUnits && missing.length > 1 && <section className="si-actual-units" id="si-actual-unit-all" aria-label="같은 실수령 단위 확인">
        <strong>단위가 없는 {missing.length}행을 모두 같은 단위로 받으셨나요?</strong>
        <p>{missing.map(l => l.name).join(" · ")}</p>
        <p>다른 단위가 섞여 있으면 아래에서 행별로 선택하세요.</p>
        <div className="si-actual-picks" role="group" aria-label="공통 단위 선택">
          {receiptUnits.map(unit => <button type="button" key={unit} aria-pressed={selected === unit}
            onClick={() => setProposed({ scope, unit: unit === selected ? "" : unit })}>{unit}</button>)}
        </div>
        <button type="button" disabled={!selected} onClick={() => {
          if (selected && receiptUnits.includes(selected)) onUnits(missing.map(l => l.key), selected);
        }}>{selected ? missing.length + "행 실수령 단위 ‘" + selected + "’ 적용" : "실수령 단위를 먼저 선택하세요"}</button>
      </section>}
      {lines.map((line, index) => {
        const gap = gaps.get(line.key);
        if (!gap) return null;
        const row = `${index + 1}행`;
        const unitNote = line.unitConcern ? actualReceiptFieldId(line.key, "unit") + "-note" : undefined;
        return <div key={line.key}>
          <strong>{row} · {line.name}
            {gap.unit && line.spec && <small>규격 {line.spec}</small>}
            {gap.unit && line.unitConcern && <small className="si-unit-caution" id={unitNote}>{line.unitConcern}</small>}
          </strong>
          {gap.quantity && <label className="si-field"><span>실수령 수량{line.unit && ` (${line.unit})`}</span>
            <input id={actualReceiptFieldId(line.key, "quantity")} type="number" inputMode="numeric"
              min={1} max={1000000} step={1} placeholder="1" aria-label={row + " 실수령 수량"}
              value={line.quantity} onChange={event => onComplete(line.key, "quantity", event.target.value)} />
          </label>}
          {gap.unit && !line.itemId && <label className="si-field"><span>단위</span>
            <input id={actualReceiptFieldId(line.key, "unit")} aria-describedby={unitNote} placeholder="개" maxLength={30} aria-label={row + " 실수령 단위"}
              value={line.unit} onChange={event => onComplete(line.key, "unit", event.target.value)} />
          </label>}
          {gap.quantity && <div className="si-actual-picks" role="group" aria-label={row + " 실제 수량 선택"}>
            <button type="button" disabled={Number(line.quantity) <= 1} aria-label={row + " 실제 수량 1 줄이기"}
              onClick={() => onComplete(line.key, "quantity", String(Number(line.quantity) - 1))}>−1</button>
            <button type="button" disabled={Number(line.quantity) >= 1000000} aria-label={row + " 실제 수량 1 늘리기"}
              onClick={() => onComplete(line.key, "quantity", String(Number(line.quantity) + 1))}>+1</button>
          </div>}
          {gap.unit && !line.itemId && <div className="si-actual-picks si-unit-options" role="group" aria-label={row + " 실제 단위 선택"}>
            {gap.options.map(unit =>
              <button type="button" key={unit} aria-pressed={line.unit === unit}
                onClick={() => onComplete(line.key, "unit", unit)}>{unit}</button>)}
          </div>}
        </div>;
      })}
    </fieldset>}
    <div className="si-table-wrap" tabIndex={0} role="region" aria-label="실수령 물품 요약표"><table>
      <thead><tr>{columns.map(({ key, label }) => <th key={key} scope="col">{label}</th>)}</tr></thead>
      <tbody>{lines.map(line => {
        const amount = receiptLineAmount(line);
        const serial = serialFor(line.itemId || line.newId);
        const price = Number(line.unitPrice);
        return <tr key={line.key}><td>{compactLabel(0)}{serial ?? (line.itemId ? "원장 확인 필요" : "등록 시 부여")}</td>
          <th scope="row">{line.name || "물품명 미입력"}
            {line.evidence?.source.printedNumber && <small>원문 연번 {line.evidence.source.printedNumber}</small>}
            {line.expiresOn && <small>소비기한 {line.expiresOn}</small>}</th><td>{compactLabel(2)}{line.spec || "미기재"}</td>
          <td>{compactLabel(3)}{receiptQuantity(line.quantity)} {line.unit.trim() || "개"}{line.unitSuggested && <small>기본 단위 · 검수표에서 수정 가능</small>}</td><td>{compactLabel(4)}{line.unitPrice.trim() && Number.isSafeInteger(price) && price >= 0 ? won(price) : "미기재"}</td>
          <td>{compactLabel(5)}{amount === null ? "미확인" : won(amount)}</td></tr>;
      })}</tbody>
    </table></div>
    <p className="si-posting-total">
      <strong>{unpriced === lines.length ? "입고 금액 미확인" : <>확인된 입고 금액 <span>{won(total)}</span></>}</strong>
      <span>배송비 제외{unpriced > 0 && ` · 금액 미확인 ${unpriced}행 제외`}</span>
    </p>
  </section>;
}
