type Entry = {
  actorId: string;
  projects: unknown[];
  institutions: { code: string; projectId: string }[];
  requests: { id: string; status: string; projectId: string }[];
};
export type Delivery = {
  getUser: () => Promise<{ id: string; email_confirmed_at?: string } | null>;
  entry: (actor: string) => Promise<Entry>;
  claim: (actor: string, request: string, attempt: string) => Promise<string>;
  mail: () => Promise<void>;
  failed?: (actor: string, attempt: string) => Promise<void>;
  finish: (actor: string, attempt: string) => Promise<void>;
};

export async function deliver(expectedActor: unknown, service: Delivery) {
  const user = await service.getUser();
  if (!user?.email_confirmed_at || expectedActor !== user.id) return "denied";
  const entry = await service.entry(user.id);
  if (entry.actorId !== user.id || entry.projects.length) return "denied";
  const institution = entry.institutions.find(i => i.code === "hwasun");
  if (!institution) return "denied";
  const request = entry.requests.find(r => r.projectId === institution.projectId && r.status === "pending");
  if (!request?.id) return "denied";
  const attempt = crypto.randomUUID();
  const result = await service.claim(user.id, request.id, attempt);
  if (result === "sent" || result === "busy") return result;
  if (result !== "claimed") throw new Error("Delivery unavailable");
  try { await service.mail(); }
  catch (error) {
    if (error instanceof Error && error.message !== "unconfirmed") await service.failed?.(user.id, attempt);
    throw error;
  }
  await service.finish(user.id, attempt);
  return "sent";
}
