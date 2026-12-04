import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { WorkflowMapNode } from "./staff-workflow-map";

export type CardRename = {
  node: WorkflowMapNode;
  limit: number;
  save: (node: WorkflowMapNode, title: string) => Promise<void>;
};

export function MapRenameField({ edit, onClose }: { edit: CardRename; onClose: () => void }) {
  const [value, setValue] = useState(edit.node.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const composing = useRef(false);
  const scopeHint = edit.node.recurring || edit.node.repeat ? "모든 회차에 적용됩니다."
    : edit.node.kind === "occurrence" ? "원본 업무 이름을 변경합니다." : "";
  useLayoutEffect(() => {
    input.current?.focus({preventScroll: true}); input.current?.select();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const name = value.trim();
    if (!name || inFlight.current || composing.current) return;
    if (name === edit.node.title) { onClose(); return; }
    inFlight.current = true;
    setSaving(true); setError("");
    try {
      await edit.save(edit.node, name);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "이름을 저장하지 못했습니다.");
    } finally {
      inFlight.current = false; setSaving(false);
    }
  }
  return <form className="work-map-rename-field" aria-label="카드 이름 수정" onSubmit={submit}
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={event => {
      if ((event.key === "Enter" || event.key === "Escape") && (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
        event.stopPropagation(); return;
      }
      if (event.key === "Escape" && !inFlight.current) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <input ref={input} aria-label="새 업무 이름" value={value} required disabled={saving}
      maxLength={edit.limit} onChange={event => setValue(event.target.value)} />
    <span><button type="submit" disabled={saving || !value.trim()}>저장</button>
      <button type="button" disabled={saving} onClick={onClose}>취소</button></span>
    {scopeHint && <small>{scopeHint}</small>}
    {error && <small role="alert">{error}</small>}
  </form>;
}
