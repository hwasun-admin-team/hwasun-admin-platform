import { createRoot } from "react-dom/client";
import { validDate } from "./academic-schedule";
import { seoulToday } from "./directory-presentation";
import { DateCalendar } from "./shared-duty-date-picker";
import "./academic-date-picker.css";

/** The shared calendar portals its own native dialog above the existing editor. */
export function openAcademicDatePicker(
  parent: HTMLDialogElement,
  start: string,
  end: string,
  trigger: HTMLButtonElement,
  onApply: (start: string, end: string) => void,
  startPeriod = false,
): () => void {
  const first = validDate(start) ? start : validDate(end) ? end : seoulToday();
  const last = validDate(end) ? end : first;
  const root = createRoot(document.createElement("div"));
  const scroll = parent.scrollTop;
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    parent.removeEventListener("close", close);
    root.unmount();
    trigger.setAttribute("aria-expanded", "false");
    if (parent.open && parent.isConnected) {
      trigger.focus({ preventScroll: true });
      parent.scrollTop = scroll;
    }
  }
  parent.addEventListener("close", close);
  trigger.setAttribute("aria-expanded", "true");
  root.render(<DateCalendar academic singleDay startPeriod={startPeriod} startOn={first} dueOn={last} onCancel={close}
    onApply={({ startOn, dueOn }) => {
      if (closed || !dueOn) return;
      close();
      if (parent.open && parent.isConnected) onApply(startOn || dueOn, dueOn);
    }} />);
  return close;
}
