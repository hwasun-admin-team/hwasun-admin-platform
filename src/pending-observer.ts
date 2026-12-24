import { signupSite } from "./signup-confirmation";
import type { SupabaseClient } from "@supabase/supabase-js";

export const isAccountEntryPage = (page: string) => ["내 계정", "계정 생성"].includes(page);

/** The server gets the verified actor from the session and selects the application and recipient. */
export class AccessAlert {
  private state: "ready" | "sending" | "registered" | "unavailable" = "ready";
  private checked = false;
  private generation = 0;
  private requestId = "";
  select(id: string) { if (id !== this.requestId) { this.clear(); this.requestId = id; } }
  clear() { this.requestId = ""; this.generation++; this.state = "ready"; this.checked = false; }
  async restore(client: SupabaseClient, actor: string) {
    if (this.checked || this.state !== "ready") return;
    this.checked = true;
    const generation = this.generation;
    try {
      const { data, error } = await client.rpc("portal_access_request_registered", { p_expected_actor_id: actor });
      if (!error && data === true && generation === this.generation && this.state === "ready") {
        this.state = "registered";
        this.bind();
      }
    } catch { if (generation === this.generation) this.checked = false; }
  }
  bind() {
    const result = document.querySelector<HTMLElement>("#access-alert-result");
    if (!result) return;
    result.textContent = {
      ready: "", sending: "교육원에 권한을 요청하고 있습니다.",
      registered: "권한 요청이 접수됐습니다. 다시 신청하지 않아도 됩니다.",
      unavailable: "요청을 확인할 수 없습니다. 승인 상태를 확인하거나 교육원에 전화해 주세요.",
    }[this.state];
    const button = document.querySelector<HTMLButtonElement>("#request-access");
    if (button) {
      button.disabled = button.dataset.locked === "true" || this.state === "sending" || this.state === "registered";
      button.textContent = this.state === "registered" ? "승인 대기 중" : "관리자 승인 기다리기";
    }
  }
  async send(client: SupabaseClient, actor: string) {
    if (this.state === "sending" || this.state === "registered") return;
    const generation = this.generation;
    this.state = "sending";
    this.bind();
    try {
      const result = await client.rpc("portal_record_access_request", { p_expected_actor_id: actor });
      if (generation !== this.generation) return;
      if (result.error || result.data !== "registered") {
        this.state = "unavailable";
        this.bind();
        return;
      }
      this.state = "registered";
      this.bind();
      // The configured site keeps its notification path across rebuilds. Previews
      // stay local unless explicitly enabled, and the server verifies the origin.
      const enabled = import.meta.env.VITE_ACCESS_ALERT_EMAIL;
      if (enabled !== "true" && !(enabled == null && import.meta.env.PROD && location.origin === new URL(signupSite).origin) &&
          !(import.meta.env.DEV && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY === "sb_publishable_test-only")) {
        return;
      }
      await client.functions.invoke("access-alert", { body: { expectedActor: actor } });
    } catch {
      if (generation === this.generation && this.state !== "registered") this.state = "unavailable";
    }
    if (generation === this.generation) this.bind();
  }
}
