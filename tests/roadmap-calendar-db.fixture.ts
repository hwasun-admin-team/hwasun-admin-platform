import { readFileSync, readdirSync } from "node:fs";
import { db } from "./staff-workflow-db-fixture";
import { setupCooperationDatabase } from "./staff-cooperation-db.fixture";

export async function setupRoadmapCalendarDatabase() {
  await setupCooperationDatabase();
  // The workflow fixture substitutes the external page/account services.
  // The sheet, grants, policy checks, plan links and calendar writes are real.
  await db.exec(`
    grant update(role) on public.portal_memberships to portal_foundation_executor;
    create function portal_private.access_verified(uuid) returns boolean language sql as
      $$select exists(select from public.portal_memberships where user_id=$1)$$;
    create function portal_private.role_page_read_v5(uuid,uuid,integer) returns jsonb language plpgsql as $$
    begin
      if $2 is distinct from portal_private.foundation_actor() then raise insufficient_privilege; end if;
      return '{"allowedPages":["roadmap"],"mandatoryPages":[]}'::jsonb;
    end;
    $$;
  `);
  const sql = (suffix: string) => {
    const names = readdirSync("supabase/migrations").filter(file => file.endsWith("_" + suffix + ".sql"));
    if (names.length !== 1) throw Error("Missing or duplicate " + suffix);
    return readFileSync("supabase/migrations/" + names[0], "utf8");
  };
  const history = sql("project_update_history");
  await db.exec(history.slice(history.indexOf("create function portal_private.update_history_line"),
    history.indexOf("create function portal_private.project_update_history")));
  await db.exec(sql("roadmap_sheet"));
  await db.exec(sql("roadmap_calendar_plans"));
}
