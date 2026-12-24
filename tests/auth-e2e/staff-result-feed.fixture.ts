import { expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { recordedAt } from "./staff-workflow-fixture";

export async function mockFeed(page: Page, actor: string) {
  let revision = 1;
  let wake: ((project?: string) => void) | undefined;
  await page.routeWebSocket("wss://gbqmrsyjxdoyusfcjlna.supabase.co/realtime/v1/websocket*", socket => {
    socket.onMessage(raw => {
      const [joinRef, ref, topic, event, payload] = JSON.parse(String(raw));
      const reply = (response = {}) => socket.send(JSON.stringify([joinRef, ref, topic, "phx_reply", {status:"ok", response}]));
      if (event !== "phx_join") {
        if (event === "heartbeat" || event === "phx_leave") reply();
        return;
      }
      const table = "portal_staff_result_revisions";
      const filter = {event: "*", schema: "public", table, filter: "actor_id=eq." + actor};
      expect(payload.config.postgres_changes).toEqual([filter]);
      reply({ postgres_changes: [{ id: 1, ...filter }] });
      wake = (project = ids.project) => socket.send(JSON.stringify([null, null, topic, "postgres_changes", {
        ids: [1], data: { schema:"public", table, type: "UPDATE", commit_timestamp: recordedAt, columns: [],
          record: { project_id: project, actor_id: actor, revision: ++revision }, old_record: {}, errors: null },
      }]));
    });
  });
  return () => wake;
}
