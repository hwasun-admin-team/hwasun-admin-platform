import { useEffect, useRef, useState } from "react";
import { opsDate } from "./operations-model";
import type { ReceiptOCRProgress } from "./operations-types";
import { ReceiptRegionEditor, ReceiptRegionExcerpt, type ReceiptRegion } from "./receipt-region-editor";
import type { ReceiptMetadata } from "./receipt-metadata";

type Fields = ReceiptMetadata;
type Field = keyof Fields;
export type ReceiptMetadataReader = (file: File, region: ReceiptRegion,
  progress: (value: ReceiptOCRProgress) => void, signal?: AbortSignal, field?: Field) => Promise<Fields>;
type Props = {
  file: File;
  current: Fields; original?: Fields;
  read: ReceiptMetadataReader;
  blocked: boolean;
  isCurrent: () => boolean;
  apply: (patch: Partial<Fields>) => boolean;
};
const keys: Field[] = ["date", "vendor"];
const labels: Record<Field, string> = { date: "거래일", vendor: "거래처" };

export function ReceiptMetadataReview({ file, current, original, read, blocked, isCurrent, apply }: Props) {
  const initial = original ?? { date: "", vendor: "" };
  const [field, setField] = useState<Field | undefined>();
  const [open, setOpen] = useState(false);
  const [candidate, setCandidate] = useState<{ region: ReceiptRegion; fields: Fields; raw: Fields } | null>(null);
  const [selected, setSelected] = useState({ date: false, vendor: false });
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState("");
  const job = useRef<AbortController | null>(null);
  const latest = useRef(current);
  useEffect(() => {
    const previous = latest.current;
    latest.current = current;
    // A change in the normal form invalidates permission to replace that field.
    if (previous.date !== current.date || previous.vendor !== current.vendor) {
      setSelected(value => ({
        date: previous.date === current.date && value.date,
        vendor: previous.vendor === current.vendor && value.vendor,
      }));
    }
  }, [current.date, current.vendor]);
  useEffect(() => () => { job.current?.abort(); }, [file]);
  useEffect(() => {
    if (blocked) {
      job.current?.abort();
      job.current = null;
      setReading(false);
      setMessage("");
      setCandidate(null);
      setOpen(false);
    }
  }, [blocked]);
  function close() {
    job.current?.abort();
    job.current = null;
    setReading(false);
    setCandidate(null);
    setOpen(false);
    setMessage("");
  }
  async function readArea(region: ReceiptRegion) {
    if (job.current || blocked || !isCurrent()) return;
    const controller = new AbortController();
    job.current = controller;
    setReading(true);
    setMessage("선택한 영역을 읽고 있습니다.");
    try {
      const values = await read(file, region, value => {
        if (!controller.signal.aborted && isCurrent()) setMessage(value.status);
      }, controller.signal, field);
      if (controller.signal.aborted || !isCurrent()) return;
      setCandidate({ region, fields: values, raw: values });
      setSelected({ date: field !== "vendor" && !!values.date && !latest.current.date, vendor: field !== "date" && !!values.vendor && !latest.current.vendor });
      setOpen(false);
      setMessage((field ? values[field] : values.date && values.vendor) ? "" : "읽지 못한 값은 원본에서 확인해 입력할 수 있습니다.");
    } catch (error) {
      if (!controller.signal.aborted && isCurrent()) setMessage(error instanceof Error ? error.message : "거래정보를 읽지 못했습니다. 영역을 다시 선택하세요.");
    } finally {
      if (job.current === controller && !controller.signal.aborted) {
        job.current = null;
        setReading(false);
      }
    }
  }
  function edit(key: Field, value: string) {
    if (!candidate) return;
    setCandidate({ ...candidate, fields: { ...candidate.fields, [key]: value } });
    if (!value.trim() || !current[key]) setSelected({ ...selected, [key]: !!value.trim() });
  }
  const offered = field ? [field] : keys;
  const changes = candidate ? offered.filter(key => selected[key] && !!candidate.fields[key].trim() && candidate.fields[key].trim() !== current[key]) : [];
  if (candidate) return <section id="si-metadata-result" className="si-review-warnings" aria-label="거래정보 판독 결과">
    <h3>{candidate.region.page}쪽 {field ? labels[field] : "거래일·거래처"} 확인</h3>
    <ReceiptRegionExcerpt file={file} region={candidate.region} />
    <p>원본을 대조한 뒤 적용할 항목을 선택하세요.</p>
    <div className="si-line-grid">{offered.map(key => <div key={key}>
      <label>{labels[key]} <input type={key === "date" ? "date" : "text"} maxLength={100}
        min={key === "date" ? "1900-01-01" : undefined} max={key === "date" ? "2200-12-31" : undefined}
        aria-label={labels[key] + " 판독값"} value={candidate.fields[key]} onChange={event => edit(key, event.target.value)} /></label>
      <small>{initial[key] ? (candidate.raw[key] ? (initial[key] === candidate.raw[key] ? "자동 추출값과 일치" : "자동 추출값과 다름") : "영역 판독값 미확인") + " · 최초 " + initial[key] : "자동 추출값 미확인"}</small>
      <small>현재 값 · {current[key] || "미입력"}</small>
      <label className="si-check"><input type="checkbox" checked={selected[key]} disabled={!candidate.fields[key].trim()}
        onChange={event => setSelected({ ...selected, [key]: event.target.checked })} />{labels[key]} 적용</label>
    </div>)}</div>
    {message && <p role="status">{message}</p>}
    <div className="si-actions"><button type="button" className="si-primary" id="si-metadata-apply" disabled={blocked || !changes.length}
      onClick={() => {
        if (!isCurrent() || !changes.length) return;
        const patch: Partial<Fields> = {};
        for (const key of changes) patch[key] = candidate.fields[key].trim();
        if (patch.date && !opsDate(patch.date)) {
          setMessage("거래일을 확인하세요."); return;
        }
        if (apply(patch)) { close(); setMessage("선택한 거래정보를 현재 문서 초안에 적용했습니다."); }
      }}>선택한 거래정보 적용</button>
      <button type="button" onClick={() => { close(); setOpen(true); }}>다른 영역 선택</button>
      <button type="button" onClick={close}>결과 닫기</button></div>
  </section>;
  if (open) return <><ReceiptRegionEditor purpose="metadata" file={file} subjectLabel={field ? labels[field] : undefined} requireSelection={!!field} disabled={blocked || reading}
    onRead={region => void readArea(region)} onClose={close} />{message && <p role="status">{message}</p>}</>;
  function openField(next?: Field) {
    setField(next); setMessage(""); setOpen(true);
  }
  return <div className="si-actions">
    {keys.map(key => <button type="button" key={key} disabled={blocked} onClick={() => openField(key)}>{labels[key]} 영역</button>)}
    <button type="button" id="si-metadata-open" disabled={blocked} onClick={() => openField()}>원본에서 거래일·거래처 읽기</button>
    {message && <p role="status">{message}</p>}</div>;
}
