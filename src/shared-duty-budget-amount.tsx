import { useId, useState } from "react";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { dutyAmountInWords } from "./shared-duty-metadata";

const pasteAmount = /^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/;
const formatError = "금액은 원 단위 숫자로 입력하거나 1,234처럼 붙여 넣으세요.";

export function DutyBudgetAmount({ amount, onChange, onReject, label = "금액(원, 선택)" }: {
  amount: number | null; onChange: (amount: number | null) => void; onReject?: () => void; label?: string;
}) {
  const id = useId();
  const [invalid, setInvalid] = useState<{ text: string; error: string } | null>(null);
  // Rejected text stays in this field and is absent from the parent draft signature.
  useCalendarDrawerDraft({ dirty: !!invalid, label: "금액", saveHint: invalid?.error });
  const hint = invalid?.error ?? (amount === null ? "" : dutyAmountInWords(amount));

  function reject(input: HTMLInputElement, text: string, error: string) {
    input.setCustomValidity(error);
    setInvalid({ text, error });
    onReject?.();
  }

  function edit(input: HTMLInputElement, inputType: string) {
    const raw = input.value;
    const digits = raw.replaceAll(",", "");
    if (raw && !/^[0-9]+$/.test(digits)) {
      reject(input, raw, formatError);
      return;
    }
    const next = digits ? Number(digits) : null;
    if (next !== null && !Number.isSafeInteger(next)) {
      reject(input, raw, "금액은 9,007,199,254,740,991원까지 입력할 수 있습니다.");
      return;
    }
    const formatted = next?.toLocaleString("ko-KR") ?? "";
    // Keep the caret next to the same digit as separators move, including when leading zeros disappear.
    const after = raw.slice(input.selectionStart ?? raw.length).replaceAll(",", "").length;
    let before = Math.max(0, (next?.toString().length ?? 0) - after);
    let cursor = 0;
    while (before > 0 && cursor < formatted.length) {
      if (formatted[cursor++] !== ",") before--;
    }
    // Soft keyboards may delete just the separator without sending a keydown.
    if (inputType === "deleteContentForward" && formatted[cursor] === ",") cursor++;
    input.value = formatted;
    input.setSelectionRange(cursor, cursor);
    input.setCustomValidity("");
    setInvalid(null);
    onChange(next);
  }

  return <label htmlFor={id} className="duty-budget-amount">
    <span id={id + "-label"}>{label}</span>
    {hint && <small id={id + "-hint"} aria-live="polite">{hint}</small>}
    <input id={id} type="text" inputMode="numeric" aria-labelledby={id + "-label"}
      aria-describedby={hint ? id + "-hint" : undefined} aria-invalid={!!invalid}
      value={invalid?.text ?? amount?.toLocaleString("ko-KR") ?? ""}
      onChange={event => edit(event.currentTarget, (event.nativeEvent as InputEvent).inputType)}
      onKeyDown={event => {
        const input = event.currentTarget;
        const cursor = input.selectionStart;
        if (cursor === null || cursor !== input.selectionEnd || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "Backspace" && cursor >= 2 && input.value[cursor - 1] === ",") {
          input.setSelectionRange(cursor - 2, cursor);
        } else if (event.key === "Delete" && input.value[cursor] === ",") {
          input.setSelectionRange(cursor, cursor + 2);
        }
      }}
      onPaste={event => {
        const pasted = event.clipboardData.getData("text/plain");
        if (!pasted || pasteAmount.test(pasted)) return;
        event.preventDefault();
        const input = event.currentTarget;
        input.setRangeText(pasted, input.selectionStart ?? 0, input.selectionEnd ?? 0, "end");
        reject(input, input.value, formatError);
      }} />
  </label>;
}
