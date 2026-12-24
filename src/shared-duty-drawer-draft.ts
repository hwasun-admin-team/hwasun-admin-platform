import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from "react";

/** An explicitly identified save action, using the same checks as its visible form. */
export type CalendarDrawerDraft = {
  dirty: boolean;
  busy?: boolean;
  canSave?: boolean;
  saveHint?: string;
  label: string;
  discard?: () => void;
  // true permits leaving; void means the editor owns its own completion/confirmation.
  save?: () => boolean | void | Promise<boolean | void>;
};
export type CalendarDraftRef = RefObject<CalendarDrawerDraft>;
export const CalendarDrawerDraftContext = createContext<((draft: CalendarDraftRef) => () => void) | null>(null);

export function useCalendarDrawerDraft(draft: CalendarDrawerDraft) {
  const register = useContext(CalendarDrawerDraftContext);
  const latest = useRef(draft);
  useLayoutEffect(() => { latest.current = draft; });
  useLayoutEffect(() => {
    if (draft.dirty || draft.busy) return register?.(latest);
  }, [register, draft.dirty, draft.busy, draft.canSave, draft.saveHint, draft.label]);
}
