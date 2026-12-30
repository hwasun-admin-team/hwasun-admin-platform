import { createClient } from "npm:@supabase/supabase-js@2.118.0";

const bucket = "hwasun-assessment-materials";
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
function error(message: string, status: number) {
  return Response.json({ message }, { status, headers });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return error("Unsupported method", 405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return error("Unauthorized", 401);
  let input: {
    projectId?: string;
    materialId?: string;
    fileId?: string;
    mode?: string;
  };
  try {
    input = await request.json();
  } catch {
    return error("Invalid request", 400);
  }
  if (
    !input ||
    !uuid.test(input.projectId ?? "") ||
    !uuid.test(input.materialId ?? "") ||
    !["preview", "download", "purge"].includes(input.mode ?? "") ||
    (input.mode !== "purge" && !uuid.test(input.fileId ?? ""))
  ) {
    return error("Invalid request", 400);
  }
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !serviceKey) return error("Storage unavailable", 503);
  const user = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const purge = input.mode === "purge";
  const permission = await user.rpc("portal_assessment_material_manage", {
    p_project: input.projectId,
    p_action: purge ? "purge_start" : "file",
    p_id: input.materialId,
    p_data: purge ? {} : { mode: input.mode, fileId: input.fileId },
  });
  if (permission.error) return error("Access denied", 403);
  const service = createClient(url, serviceKey, {
    auth: { persistSession: false },
  });
  const folder = `${input.projectId}/${input.materialId}/`;
  if (purge) {
    const paths: unknown = permission.data;
    if (
      !Array.isArray(paths) ||
      paths.some(
        (path) =>
          typeof path !== "string" ||
          !path.startsWith(folder) ||
          !uuid.test(path.slice(folder.length)),
      )
    ) {
      return error("Storage unavailable", 503);
    }
    for (let i = 0; i < paths.length; i += 100) {
      const response = await service.storage
        .from(bucket)
        .remove(paths.slice(i, i + 100));
      if (response.error) return error("Disposal did not complete", 503);
    }
    const result = await service.rpc(
      "portal_assessment_material_purge_finish",
      { p_project: input.projectId, p_id: input.materialId },
    );
    return result.error
      ? error("Disposal did not complete", 503)
      : new Response(null, { status: 204, headers });
  }
  if (permission.data?.path !== folder + input.fileId)
    return error("Storage unavailable", 503);
  const result = await service.storage
    .from(bucket)
    .download(permission.data.path);
  if (result.error || !result.data) return error("File unavailable", 404);
  return new Response(result.data.stream(), {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
    },
  });
});
