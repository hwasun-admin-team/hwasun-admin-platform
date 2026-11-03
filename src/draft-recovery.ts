/** Private in-memory quarantine. Callers must supply freshly verified identity/scope. */
export class DraftRecovery<T> {
  private held: { user: string; project: string; value: T } | null = null;
  hold(user: string, project: string, value: T) {
    if (!user || !project || this.held) return;
    this.held = { user, project, value };
  }
  recover(user: string, project: string): T | undefined {
    const held = this.held;
    this.held = null;
    return held && held.user === user && held.project === project
      ? held.value
      : undefined;
  }
  clear() {
    this.held = null;
  }
  get pending() {
    return this.held !== null;
  }
}
