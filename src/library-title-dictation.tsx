import { useCallback, useEffect, useId, useRef, useState } from "react";
import { InventoryNameDictation } from "./inventory-name-dictation";

export type LibraryDictationField = "title" | "publisher" | "author";

const fields = {
  title: { name: "도서명", prompt: "도서명을 말하세요.", limit: 300 },
  publisher: { name: "출판사", prompt: "출판사를 말하세요.", limit: 200 },
  author: { name: "지은이", prompt: "지은이를 말하세요.", limit: 200 },
};

export function useLibraryBookDictation(onRecognized: (field: LibraryDictationField, value: string) => void) {
  const [speech] = useState(() => new InventoryNameDictation());
  const [enabled, setEnabled] = useState(false);
  const [field, setField] = useState<LibraryDictationField | null>(null);
  const [status, setStatus] = useState("");
  const enabledNow = useRef(false);
  const generation = useRef(0);
  const statusId = useId();

  const cancel = useCallback(() => {
    generation.current++;
    speech.cancel();
    setField(null);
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

  // Capture the preference at scan time. A late lookup cannot turn on a
  // newly enabled microphone or overwrite a title edited in the meantime.
  function beginScan(titleEmpty: boolean): number | null {
    cancel();
    return titleEmpty && enabledNow.current && document.visibilityState !== "hidden" ? generation.current : null;
  }

  async function hear(target: LibraryDictationField, turn: number, afterScan = false) {
    const canListen = () => turn === generation.current && document.visibilityState !== "hidden";
    if (!canListen()) return;
    const { name, prompt, limit } = fields[target];
    setField(target);
    setStatus("마이크 연결 중…");
    if (afterScan) {
      // Let the camera completion tone finish before opening the microphone.
      await new Promise<void>(resolve => window.setTimeout(resolve, 150));
      if (!canListen()) return;
    }
    const result = await speech.listen(() => setStatus(prompt), { endCue: true });
    if (turn !== generation.current) return;
    setField(null);
    if (result.status === "recognized") {
      onRecognized(target, result.text.slice(0, limit));
      setStatus(`${name} 입력을 마쳤습니다. 저장 전에 확인해 주세요.`);
    } else if (result.status === "denied" || result.status === "unavailable") {
      if (afterScan) toggle(false);
      setStatus(result.status === "denied" ? "마이크 사용 권한을 확인하거나 직접 입력해 주세요." : "이 브라우저에서는 직접 입력해 주세요.");
    } else if (result.status !== "cancelled") {
      setStatus(`${name} 인식에 실패했습니다. 다시 말하거나 직접 입력해 주세요.`);
    } else setStatus("");
  }

  function listen(turn: number | null) {
    if (turn !== null && enabledNow.current) return hear("title", turn, true);
  }

  function button(target: LibraryDictationField, disabled = false) {
    const active = field === target;
    const { name } = fields[target];
    return <button type="button" className="lb-voice-button" disabled={disabled || !speech.supported || (!!field && !active)}
      aria-label={active ? `${name} 음성 입력 중지` : `${name} 음성으로 입력`} aria-describedby={statusId}
      onClick={() => {
        cancel();
        if (active) return;
        speech.armCue();
        void hear(target, generation.current);
      }}>{active ? "음성 입력 중지" : "음성 입력"}</button>;
  }

  const control = <div className="lb-title-voice">
    <label className="admin-switch-action">
      <span>스캔 후 도서명 음성 입력</span><strong aria-hidden="true">{enabled ? "켜짐" : "꺼짐"}</strong>
      <input type="checkbox" role="switch" checked={enabled} disabled={!speech.supported} aria-describedby={statusId}
        onChange={event => toggle(event.target.checked)} />
    </label>
  </div>;
  const feedback = <p id={statusId} className="lb-voice-status" role="status">{status || (!speech.supported ? "이 브라우저에서는 직접 입력해 주세요." : "")}</p>;

  return { beginScan, listen, cancel, listening: !!field, control, button, feedback };
}
