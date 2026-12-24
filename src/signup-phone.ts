import { normalizeSignupPhone } from "./signup-profile";

export function formatSignupPhone(value: string): string {
  const digits = normalizeSignupPhone(value);
  if (value.length > 80 || !/^0\d{0,10}$/.test(digits)) return value;
  const area = digits.startsWith("02") ? 2 : 3;
  const exchange = /^(010|070)/.test(digits) || digits.length - area > 7 ? 4 : 3;
  return [digits.slice(0, area), digits.slice(area, area + exchange), digits.slice(area + exchange)]
    .filter(Boolean).join("-");
}

// Count from the right so replacing the +82 prefix does not displace the caret.
function phoneOffset(raw: string, formatted: string, offset: number) {
  let remaining = raw.slice(offset).replace(/\D/g, "").length;
  let position = formatted.length;
  while (remaining > 0 && position > 0) {
    if (formatted[--position] !== "-") remaining--;
  }
  if (raw[offset] === "-" && formatted[position - 1] === "-") position--;
  return position;
}

export function bindSignupPhone(form: HTMLFormElement) {
  const phone = form.querySelector<HTMLInputElement>("#signup-phone");
  if (!phone) return;
  // Include the adjacent digit in a native deletion so a separator never traps the cursor.
  phone.onbeforeinput = event => {
    const at = phone.selectionStart;
    if (event.isComposing || at === null || at !== phone.selectionEnd || !/^\d+(?:-\d+){1,2}$/.test(phone.value)) return;
    if (event.inputType === "deleteContentBackward" && phone.value[at - 1] === "-" && at >= 2)
      phone.setSelectionRange(at - 2, at);
    if (event.inputType === "deleteContentForward" && phone.value[at] === "-" && at + 1 < phone.value.length)
      phone.setSelectionRange(at, at + 2);
  };
  phone.oninput = event => {
    if (event instanceof InputEvent && event.isComposing) return;
    const raw = phone.value, formatted = formatSignupPhone(raw);
    if (raw === formatted) return;
    const start = phone.selectionStart ?? raw.length, end = phone.selectionEnd ?? start;
    phone.value = formatted;
    phone.setSelectionRange(phoneOffset(raw, formatted, start), phoneOffset(raw, formatted, end));
  };
}
