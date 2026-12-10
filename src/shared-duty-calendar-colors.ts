import { validSharedDutyColor, type SharedDuty, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";

export const dutyBandPalette = {
  institution: { label: "교육원", color: "#237354" },
  administration: { label: "행정팀", color: "#9c4d20" },
  education: { label: "교육팀", color: "#255f9d" },
  personal: { label: "내 업무", color: "#704698" },
} as const;
export type DutyBandScope = keyof typeof dutyBandPalette;

/** Calendar appearance only. Use a known team for shared records and keep private bands separate. */
export function dutyBandScope(task: Pick<SharedDuty, "visibility" | "metadata">, assigneeTeam?: string | null): DutyBandScope | undefined {
  if (task.visibility === "private") return "personal";
  const team = task.metadata?.leadTeam ?? assigneeTeam;
  if (team === "행정팀") return "administration";
  if (team === "교육팀") return "education";
  return undefined;
}

function colorSeed(key: string): number {
  let hash = 2166136261;
  for (const character of key) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  return hash >>> 0;
}

function colorFromSeed(seed: number): string {
  const hue = seed % 360;
  const saturation = (47 + (seed >>> 10) % 20) / 100;
  const lightness = (35 + (seed >>> 21) % 11) / 100;
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  function channel(offset: number) {
    const position = (offset + hue / 30) % 12;
    const value = lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  }
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

export function dutyDefaultColor(id: string): string {
  return colorFromSeed(colorSeed(id));
}

export function nextDutyDefaultColor(id: string, previous: string): string {
  const current = previous.toLowerCase();
  const seed = colorSeed(`${id}:${current}`);
  const next = colorFromSeed(seed);
  return next === current ? colorFromSeed((seed + 137) >>> 0) : next;
}

export function resolveDutyCalendarColor(settings?: SharedDutyCalendarSettings, id?: string): string | null {
  return settings?.color ?? settings?.defaultColor ?? (id ? dutyDefaultColor(id) : null);
}

export function normalizeRecentDutyColors(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.filter(validSharedDutyColor).map(color => color.toLowerCase()))].slice(0, 5);
}
