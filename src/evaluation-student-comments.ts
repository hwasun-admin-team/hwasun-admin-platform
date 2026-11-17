import type { EvaluationData } from "./evaluation-results";
import { educationProgramTitle } from "./education-order";

/** Deduplicate within each course only; retain wording and distinct opinions. */
export function studentComments(data: EvaluationData | null): string {
  if (!data || data.kind !== "satisfaction") return "";
  const groups = new Map<string, { title: string; comments: Map<string,string> }>();
  for (const row of data.rows) {
    const text = (row[11] || "").trim().replace(/\s+/g," ");
    if (!text || /^(없음|없다|특별히\s*없다|해당\s*없음|[-.]+)$/.test(text)) continue;
    const title = educationProgramTitle(row[1]), key=title.normalize("NFC").replace(/\s+/g,"");
    let group = groups.get(key);
    if (!group) { group={title,comments:new Map()}; groups.set(key,group); }
    const normalized=text.normalize("NFC").replace(/\s+/g,"").replace(/[.!！。]+$/g,"");
    if (!group.comments.has(normalized)) group.comments.set(normalized,text);
  }
  return [...groups.values()].sort((a,b)=>a.title.localeCompare(b.title,"ko")).map((g)=>g.title+": "+[...g.comments.values()].join(" / ")).join("\n");
}
