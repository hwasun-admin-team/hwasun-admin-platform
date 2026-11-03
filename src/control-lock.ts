/** Temporary UI lock only, never an authorization boundary. */
export class ControlLock {
  private original = new Map<{ disabled: boolean }, boolean>();
  disable(controls: Iterable<{ disabled: boolean }>) {
    for (const control of controls) {
      if (!this.original.has(control))
        this.original.set(control, control.disabled);
      control.disabled = true;
    }
  }
  release() {
    for (const [control, disabled] of this.original)
      control.disabled = disabled;
    this.original.clear();
  }
}
