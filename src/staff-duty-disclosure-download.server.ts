import { mayReadSharedItem, type Duty } from "./staff-duty-disclosure-policy";
import { foundationFileLimit } from "./foundation-file-import";

type Actor = Readonly<{ projectId: string; actorId: string }>;
type Target = Readonly<{ projectId: string; dutyId: string; itemId: string }>;
type Snapshot = Readonly<{
  actor: Actor;
  now: number;
  duty: Duty;
  activeMember: (id: string) => boolean;
  canReleaseItem: (id: string) => boolean;
  // Server-side reference to an immutable file version, not a URL or client input.
  fileVersion: string;
}>;
export type DownloadPorts = Readonly<{
  authenticate: (request: Request) => Promise<Actor | null>;
  readFreshAuthorization: (actor: Actor, target: Target) => Promise<Snapshot | null>;
  readPrivateObject: (target: Target, version: string, maxBytes: number) => Promise<ArrayBuffer | null>;
}>;

const baseHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const unavailable = () => new Response(null, { status: 404, headers: baseHeaders });

function allowed(snapshot: Snapshot | null, actor: Actor, target: Target) {
  if (!snapshot || snapshot.actor.projectId !== actor.projectId || snapshot.actor.actorId !== actor.actorId ||
      snapshot.duty.id !== target.dutyId || !snapshot.fileVersion ||
      !Number.isSafeInteger(snapshot.now) || snapshot.now < 0) return null;
  if (!mayReadSharedItem(snapshot.duty, actor.actorId, target.itemId, snapshot.now, snapshot)) return null;
  return snapshot.duty.items.find(i => i.kind === "file" && i.id === target.itemId) ?? null;
}

function contentDisposition(title: string) {
  const clean = Array.from(title.replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, "_")).slice(0, 140).join("");
  try {
    const name = encodeURIComponent(clean).replace(/['()*]/g, s => "%" + s.charCodeAt(0).toString(16).toUpperCase());
    if (name) return "attachment; filename=\"attachment\"; filename*=UTF-8''" + name;
  } catch { /* use the generic filename for malformed input */ }
  return "attachment; filename=\"attachment\"";
}

// Isolated dev boundary. Runtime adapters must use real session validation,
// current membership and file rights, and a bounded private object reader.
// No direct Storage URL or bearer credential is released to the caller.
export async function serveScopedAttachment(request: Request, target: Target, ports: DownloadPorts): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...baseHeaders, Allow: "GET" } });
  try {
    const actor = await ports.authenticate(request);
    if (!actor || actor.projectId !== target.projectId) return unavailable();
    const initial = await ports.readFreshAuthorization(actor, target);
    if (!initial || !allowed(initial, actor, target)) return unavailable();
    const file = await ports.readPrivateObject(target, initial.fileVersion, foundationFileLimit);
    if (!file || file.byteLength < 1 || file.byteLength > foundationFileLimit) return unavailable();
    const verifiedActor = await ports.authenticate(request);
    if (!verifiedActor || verifiedActor.projectId !== actor.projectId || verifiedActor.actorId !== actor.actorId) return unavailable();
    const final = await ports.readFreshAuthorization(actor, target);
    if (!final || final.fileVersion !== initial.fileVersion || final.now < initial.now) return unavailable();
    const item = allowed(final, actor, target);
    if (!item) return unavailable();
    return new Response(file, { headers: {
      ...baseHeaders,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": contentDisposition(item.title),
    } });
  } catch {
    return unavailable();
  }
}
