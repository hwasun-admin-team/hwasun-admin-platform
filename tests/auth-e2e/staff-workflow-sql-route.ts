import { expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor } from "../staff-workflow-db-fixture";

// Serialize role changes on the shared in-process database connection.
export function workflowSqlService() {
  let queue: Promise<unknown> = Promise.resolve();
  function run<T>(actor: string, sql: string, args: unknown[]) {
    const result = queue.then(() => asActor<T>(actor, sql, args));
    queue = result.catch(() => undefined);
    return result;
  }
  async function attachRpcs(page: Page, actor: string, rpcNames: readonly string[]) {
    for (const rpc of rpcNames) await page.route("**/rest/v1/rpc/" + rpc, async route => {
      const params = route.request().postDataJSON();
      expect(params).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: actor });
      const keys = Object.keys(params);
      expect(keys.every(key => /^p_[a-z0-9_]+$/.test(key))).toBe(true);
      const named = keys.map((key, i) => key + " => $" + (i + 1));
      const json = await run(actor, "select public." + rpc + "(" + named.join(",") + ") result", keys.map(key => params[key]));
      await route.fulfill({ json });
    });
  }
  return { run, attachRpcs };
}
