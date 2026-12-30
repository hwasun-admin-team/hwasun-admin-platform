import type { SupabaseClient } from "@supabase/supabase-js";

export type ConsentSummary = {
  privacy: string;
  sensitive: string;
  photo: string;
  external: string;
  privacyReady: boolean;
  sensitiveReady: boolean;
};

export async function loadConsentSummary(
  client: SupabaseClient,
  projectId: string,
) {
  const { data, error } = await client.rpc("portal_consent_manage", {
    p_project: projectId,
    p_action: "summary",
    p_id: null,
    p_data: {},
  });
  return error ? {} : (data as Record<string, ConsentSummary>);
}
