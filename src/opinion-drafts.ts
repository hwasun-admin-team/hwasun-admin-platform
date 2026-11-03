/** In-memory drafts only. No auth fields, browser storage, URLs or remote writes. */
export class OpinionDrafts {
  private opinions = new Map<string, { kind: string; description: string }>();
  private replies = new Map<string, string>();
  rememberOpinion(
    version: string,
    target: string,
    value: { kind: string; description: string },
  ) {
    const key = JSON.stringify([version, target]);
    if (!value.description.trim()) {
      this.opinions.delete(key);
      return;
    }
    this.opinions.set(key, { ...value });
  }
  opinion(version: string, target: string) {
    const value = this.opinions.get(JSON.stringify([version, target]));
    return value ? { ...value } : undefined;
  }
  removeOpinion(version: string, target: string) {
    this.opinions.delete(JSON.stringify([version, target]));
  }
  rememberReply(id: string, body: string) {
    if (body.trim()) this.replies.set(id, body);
    else this.replies.delete(id);
  }
  reply(id: string) {
    return this.replies.get(id) ?? "";
  }
  removeReply(id: string) {
    this.replies.delete(id);
  }
  clear() {
    this.opinions.clear();
    this.replies.clear();
  }
  get opinionCount() {
    return this.opinions.size;
  }
  get size() {
    return this.opinions.size + this.replies.size;
  }
}
