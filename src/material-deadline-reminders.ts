import type { HelpPopupScope } from "./staff-help-popup-preference";
import type { MaterialGap, materialSnapshot } from "./pending-materials";

// Only identifiers and the server-issued slot are saved. A file's next
// reminder, or the next submitted version, has a different key.
const slot=(row:MaterialGap)=>[row.fileId,row.status,row.remindAt].join("|");
export function materialReminderQueue(scope: HelpPopupScope) {
  const identity=scope.projectId+":"+scope.userId;
  const storage="hwasun.material.reminders:"+identity;
  let memory=new Set<string>();
  let visible=new Set<string>();
  function seen() {
    try {
      const keys:unknown=JSON.parse(localStorage.getItem(storage)||"[]");
      if(Array.isArray(keys))return new Set([...memory,...keys.filter(k=>typeof k==="string")]);
    } catch { /* In-memory deduplication when browser storage is unavailable. */ }
    return memory;
  }
  return {
    visible:()=>!!visible.size,
    close:()=>visible.clear(),
    next(snapshot:ReturnType<typeof materialSnapshot>){
      if(snapshot.failed || snapshot.scope!==identity ||
        (snapshot.checkedAt && Date.now()-snapshot.checkedAt>65_000)) return [];
      const candidates=snapshot.rows.filter(r=>r.fileId && r.remindAt && r.deadlineOn &&
        (r.followUp==="due"||r.followUp==="soon"||r.followUp==="late") &&
        ((r.status==="review"&&r.canReview) || (r.status==="correction"&&(r.canUpload||r.escalated))));
      const active=candidates.filter(r=>visible.has(slot(r)));
      if(active.length)return active;
      const previous=seen();
      const fresh=candidates.filter(r=>!previous.has(slot(r)));
      if(!fresh.length)return [];
      visible=new Set(fresh.map(slot));
      memory=new Set([...Array.from(previous).slice(-200),...visible]);
      try { localStorage.setItem(storage,JSON.stringify([...memory])); } catch { /* Session only */ }
      return fresh;
    },
  };
}
