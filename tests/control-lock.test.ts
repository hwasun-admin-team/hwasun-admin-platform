import { it, expect } from "vitest";
import { ControlLock } from "../src/control-lock";
it("locks editable controls and restores original permission-disabled values", () => {
  const lock = new ControlLock(),
    editable = { disabled: false },
    denied = { disabled: true };
  lock.disable([editable, denied]);
  expect(editable.disabled).toBe(true);
  lock.release();
  expect(editable.disabled).toBe(false);
  expect(denied.disabled).toBe(true);
});
it("repeated render locking does not overwrite originals; newly rendered controls also restore", () => {
  const lock = new ControlLock(),
    first = { disabled: false },
    later = { disabled: false };
  lock.disable([first]);
  lock.disable([first, later]);
  lock.release();
  expect(first.disabled).toBe(false);
  expect(later.disabled).toBe(false);
  lock.release();
  expect(first.disabled).toBe(false);
});
