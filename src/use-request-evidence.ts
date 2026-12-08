import { useEffect, useState } from "react";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { EvidenceAccessApi } from "./staff-evidence-access";

// A saved workflow link or an earlier request does not authorize its next recipient.
export function useRequestEvidence(files: StaffWorkflowFile[], recipient: string, api: EvidenceAccessApi) {
  const [lookup, setLookup] = useState<{ query: string; allowed: string[]; failed: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const candidates = files.filter(file => file.canManageAccess === true && file.stageHelpShareable !== false && !file.originalFileId);
  const query = JSON.stringify([recipient, candidates.filter(f => f.visibilityMode === "selected")
    .map(f => [f.caseId, f.id] as const), attempt]);
  useEffect(() => {
    let active = true;
    const [person, selected] = JSON.parse(query) as [string, [string, string][], number];
    if (!person || !selected.length) return;
    void Promise.all(selected.map(async ([parentId, fileId]) => {
      try {
        const policy = await api.get({source:"workflow", parentId, fileId});
        return { id: fileId, share: policy.canManage && (policy.visibility === "project" ||
          policy.visibility === "selected" && policy.recipientIds.includes(person)), failed: false };
      } catch { return { id: fileId, share: false, failed: true }; }
    })).then(rows => {
      if (active) setLookup({ query, allowed: rows.filter(r => r.share).map(r => r.id), failed: rows.some(r => r.failed) });
    });
    return () => { active = false; };
  }, [api, query]);
  const current = lookup?.query === query ? lookup : undefined;
  return {
    eligible: candidates.filter(file => recipient && (file.visibilityMode === "project" || current?.allowed.includes(file.id))),
    checking: !!recipient && candidates.some(file => file.visibilityMode === "selected") && !current,
    failed: !!current?.failed,
    retry: () => setAttempt(n => n + 1),
  };
}
