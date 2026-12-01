import { validSharedDutyColor, type SharedDutyCalendarSettings } from "./shared-staff-duty-api";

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
