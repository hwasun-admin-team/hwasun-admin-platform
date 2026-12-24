import type { WorkflowMapSnapshot, WorkflowMapLink } from "./staff-workflow-map";
import { seoulToday } from "./directory-presentation";

export function linkedOccurrenceDone(link: WorkflowMapLink) {
  return !!link.completedAt && (!link.recurring || !link.occurrenceOn || seoulToday(new Date(link.completedAt)) === link.occurrenceOn);
}

// The timeline API accepts an opaque 64-character key, not arbitrary extra
// metadata. Keep a fresh identity per occurrence and an optional, versioned
// group fingerprint. This is only a display hint, never a grant or file link.
const copyKey = /^ds1_([A-Za-z0-9_-]{22})_[a-f0-9]{32}$/;
const groupOf = (key: string) => copyKey.exec(key)?.[1];

async function fingerprint(parts: string[]) {
  const data = new TextEncoder().encode(JSON.stringify(parts));
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data), 0, 16);
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

const occurrence = (group: string) => "ds1_" + group + "_" + crypto.randomUUID().replaceAll("-", "");
const sourceGroup = (caseId: string, stepKey: string, dotKey: string, duplicate: boolean) =>
  fingerprint(duplicate ? ["stage", caseId, stepKey, dotKey] : ["dot", caseId, dotKey]);

export async function seriesDotKey(caseId: string, stepKey: string, dotKey: string, duplicate = false) {
  return occurrence(groupOf(dotKey) ?? await sourceGroup(caseId, stepKey, dotKey, duplicate));
}

type Linked = { id: string; dutyId: string; childIndex: number | null };
// Child indices can be reassigned after deletion. Use the stable link ID there.
const linkedGroup = (link: Linked) => fingerprint(link.childIndex == null ? ["duty", link.dutyId] : ["link", link.id]);
export async function seriesLinkedKey(link: Linked) {
  return occurrence(await linkedGroup(link));
}

export type SeriesEntry = {
  caseId: string; stepKey: string; dotKey: string; title: string; done: boolean; original: boolean; linkId?: string;
};

export async function workflowDotSeries(snapshot: WorkflowMapSnapshot) {
  const groups = new Map<string, SeriesEntry[]>();
  const originals: { entry: SeriesEntry; duplicate: boolean }[] = [];
  const visibleCases = new Set(snapshot.cases.map(row => row.id));
  for (const row of snapshot.cases) {
    const counts = new Map<string, number>();
    for (const step of row.stages) for (const dot of step.dots) counts.set(dot.key, (counts.get(dot.key) ?? 0) + 1);
    for (const step of row.stages) for (const dot of step.dots) {
      const group = groupOf(dot.key);
      const entry = {caseId: row.id, stepKey: step.key, dotKey: dot.key, title: dot.title, done: dot.done, original: !group};
      if (group) {
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group)!.push(entry);
      } else originals.push({ entry, duplicate: counts.get(dot.key)! > 1 });
    }
  }
  if (!groups.size) return [];
  // Only compare against visible records. Never look up an unavailable origin.
  // A key unique within its case can follow a move between stages.
  for (let start = 0; start < originals.length; start += 64) {
    await Promise.all(originals.slice(start, start + 64).map(async ({ entry, duplicate }) => {
      const { caseId, stepKey, dotKey } = entry;
      const match = async (qualified: boolean) => groups.get(await sourceGroup(caseId, stepKey, dotKey, qualified))?.push(entry);
      await match(true);
      if (!duplicate) await match(false);
    }));
  }
  for (const link of snapshot.links) {
    if (!visibleCases.has(link.caseId) || link.wholeCase) continue;
    const entries = groups.get(await linkedGroup(link));
    if (entries && !entries.some(e => e.linkId)) entries.push({
      caseId: link.caseId, stepKey: link.stepKey, dotKey: "", linkId: link.id,
      title: link.title, original: true, done: linkedOccurrenceDone(link),
    });
  }
  return [...groups].filter(([, entries]) => entries.length > 1).map(([id, entries]) => ({id, entries}));
}
