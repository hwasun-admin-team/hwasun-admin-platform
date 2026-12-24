import { useEffect, useRef, useState } from "react";
import { presentStatusToast } from "./status-toast";

type Props = { message: string; startedAt?: number; id?: string; className?: string };

export function StatusToast({ message, startedAt, id, className = "" }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // Wait until the receipt dialog's layout effect has entered the top layer.
  useEffect(() => {
    if (ref.current?.isConnected) return presentStatusToast(ref.current, message, startedAt);
  }, [message, startedAt]);
  return <div ref={ref} id={id} role="status" className={"portal-status-toast " + className} />;
}

// Mixed notices default to inline so recovery instructions remain available.
export function useResultNotice() {
  const [notice, setNotice] = useState({ text: "", result: false });
  const update = (text: string, result = false) => setNotice({ text, result });
  return [notice.text, update, notice.result ? "" : "inline"] as const;
}
