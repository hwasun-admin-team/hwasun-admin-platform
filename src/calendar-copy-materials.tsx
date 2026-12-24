import { useEffect, useRef, useState } from "react";
import type { DutyAttachmentApi, DutyOriginal } from "./shared-duty-attachment-api";
import type { SharedDuty } from "./shared-staff-duty-api";

type Props = {
  api: DutyAttachmentApi;
  source: SharedDuty;
  actor: string;
  files: File[];
  hasMemo: boolean;
  hasSteps: boolean;
  disabled: boolean;
  onMemo: (value: string) => void;
  onFiles: (files: File[]) => void;
  onPending: (busy: boolean) => void;
};

export function CalendarCopyMaterials({ api, source, actor, files, hasMemo, hasSteps, disabled, onMemo, onFiles, onPending }: Props) {
  const own = source.assigneeId === actor && source.assignedByMe !== false;
  const memo = own && source.metadata?.memo;
  const [originals, setOriginals] = useState<DutyOriginal[]>();
  const [reading, setReading] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const selected = useRef(new Map<string, File>());
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; onPending(false); }, [onPending]);
  const transferable = (item: DutyOriginal) => !item.isResponseOriginal && (item.canManageAccess ?? own);

  async function load() {
    if (loading || originals) return;
    const seq = generation.current;
    setLoading(true);
    setError("");
    try {
      const rows = await api.list(source.id);
      if (seq === generation.current) setOriginals(rows.filter(transferable));
    } catch {
      if (seq === generation.current) setError("원본 목록을 불러오지 못했습니다. 선택 없이 등록할 수도 있습니다.");
    } finally {
      if (seq === generation.current) setLoading(false);
    }
  }

  async function choose(item: DutyOriginal) {
    if (disabled || reading) return;
    const existing = selected.current.get(item.id);
    setError("");
    if (existing && files.includes(existing)) {
      selected.current.delete(item.id);
      onFiles(files.filter(file => file !== existing));
      return;
    }
    const seq = generation.current;
    setReading(item.id);
    onPending(true);
    try {
      const blob = await api.download(source.id, item, transferable);
      if (seq !== generation.current) return;
      const file = new File([blob], item.name, { type: item.mime, lastModified: Date.parse(item.uploadedAt) });
      selected.current.set(item.id, file);
      onFiles([...files, file]);
    } catch {
      if (seq === generation.current) setError("파일을 가져오지 못했습니다. 원본과 접근 권한을 확인한 후 다시 시도해 주세요.");
    } finally {
      if (seq === generation.current) { setReading(""); onPending(false); }
    }
  }

  return <details className="calendar-copy-materials" onToggle={event => { if (event.currentTarget.open) void load(); }}>
    <summary>원본 메모·자료 선택</summary>
    <small>선택한 내용만 새 업무에 복사합니다. 메모 수정과 파일 교체는 ‘메모·첨부’에서 할 수 있습니다.</small>
    {memo && <button type="button" disabled={disabled || hasMemo} onClick={() => onMemo(memo)}>
      {hasMemo ? "작성 중인 메모 유지" : "원본 메모 가져오기"}</button>}
    {loading && <small role="status">자료 확인 중</small>}
    {originals && (originals.length ? <ul>{originals.map(item => {
      const file = selected.current.get(item.id);
      const action = file && files.includes(file) ? "제외" : "가져오기";
      return <li key={item.id}><span>{item.name}</span>
        <button type="button" aria-label={action + " · " + item.name} disabled={disabled || !!reading} onClick={() => void choose(item)}>
          {reading === item.id ? "확인 중" : action}</button></li>;
    })}</ul> : <small>가져올 수 있는 업무 첨부 파일이 없습니다.</small>)}
    {error && <div role="alert">{error}{!originals && <button type="button" onClick={() => void load()}>다시 확인</button>}</div>}
    {hasSteps && <small>원본 첨부 파일은 선택한 것만 복사합니다. 단계·점 업무 자료는 해당 단계에 연결됩니다.</small>}
  </details>;
}
