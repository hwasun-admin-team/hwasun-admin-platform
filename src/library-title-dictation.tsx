import { useCallback, useEffect, useId, useRef, useState } from "react";
import { InventoryNameDictation } from "./inventory-name-dictation";

export function useLibraryTitleDictation(onTitle: (title: string) => void) {
  const [speech] = useState(() => new InventoryNameDictation());
  const [enabled, setEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState("");
  const enabledNow = useRef(false);
  const generation = useRef(0);
  const statusId = useId();

  const cancel = useCallback(() => {
    generation.current++;
    speech.cancel();
    setListening(false);
    setStatus("");
  }, [speech]);

  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") cancel(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", cancel);
    return () => {
      generation.current++;
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", cancel);
      speech.dispose();
    };
  }, [speech, cancel]);

  function toggle(next: boolean) {
    cancel();
    enabledNow.current = next && speech.supported;
    setEnabled(enabledNow.current);
    if (enabledNow.current) speech.armCue();
  }

  // Capture the operator's preference at scan time. A late lookup cannot
  // activate a newly enabled microphone or overwrite a title edited meanwhile.
  function beginScan(titleEmpty: boolean): number | null {
    cancel();
    return titleEmpty && enabledNow.current && document.visibilityState !== "hidden" ? generation.current : null;
  }

  async function listen(turn: number | null) {
    if (turn === null || turn !== generation.current || !enabledNow.current || document.visibilityState === "hidden") return;
    setListening(true);
    setStatus("마이크 연결 중…");
    const result = await speech.listen(() => setStatus("도서명을 말하세요."));
    if (turn !== generation.current) return;
    setListening(false);
    if (result.status === "recognized") {
      onTitle(result.text.slice(0, 300));
      setStatus("도서명을 입력했습니다. 등록 전에 확인해 주세요.");
    } else if (result.status === "denied" || result.status === "unavailable") {
      toggle(false);
      setStatus(result.status === "denied" ? "마이크 사용 권한을 확인하거나 도서명을 직접 입력하세요." : "이 브라우저에서는 도서명을 직접 입력해 주세요.");
    } else if (result.status !== "cancelled") {
      setStatus("도서명을 인식하지 못했습니다. 직접 입력해 주세요.");
    } else setStatus("");
  }

  const control = <div className="lb-title-voice">
    <label className="admin-switch-action">
      <span>도서명 음성 입력</span><strong aria-hidden="true">{enabled ? "켜짐" : "꺼짐"}</strong>
      <input type="checkbox" role="switch" checked={enabled} disabled={!speech.supported} aria-describedby={!speech.supported ? statusId : undefined}
        onChange={event => toggle(event.target.checked)} />
    </label>
    {listening && <button type="button" onClick={cancel}>음성 입력 건너뛰기</button>}
    <span id={statusId} role="status">{status || (!speech.supported ? "이 브라우저에서는 도서명을 직접 입력해 주세요." : "")}</span>
  </div>;
  return { beginScan, listen, cancel, listening, control };
}
