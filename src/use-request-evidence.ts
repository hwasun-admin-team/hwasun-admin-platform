import { useEffect, useState } from "react";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { EvidenceAccessApi, EvidencePolicy } from "./staff-evidence-access";

// A saved workflow link or an earlier request does not authorize its next recipient.
export function useRequestEvidence(files: StaffWorkflowFile[], recipient: string, api: EvidenceAccessApi) {
  const { eligibleByRecipient, ...status } = useRecipientRequestEvidence(files, recipient ? [recipient] : [], api);
  return { ...status, eligible: eligibleByRecipient.get(recipient) ?? [] };
}

export function useRecipientRequestEvidence(files: StaffWorkflowFile[], recipients: string[], api: EvidenceAccessApi) {
  const [lookup, setLookup] = useState<{ query: string; api: EvidenceAccessApi; policies: Map<string, EvidencePolicy | null> }>();
  const [attempt, setAttempt] = useState(0);
  const candidates = files.filter(file => file.canManageAccess === true && file.stageHelpShareable !== false && !file.originalFileId);
  const query = JSON.stringify([[...recipients].sort(), candidates.filter(f => f.visibilityMode === "selected")
    .map(f => [f.caseId, f.id] as const), attempt]);
  useEffect(() => {
    let active = true;
    const [people, selected] = JSON.parse(query) as [string[], [string, string][], number];
    if (!people.length || !selected.length) return;
    void Promise.all(selected.map(async ([parentId, fileId]) => {
      try {
        const policy = await api.get({source:"workflow", parentId, fileId});
        return [fileId, policy] as const;
      } catch { return [fileId, null] as const; }
    })).then(rows => {
      if (active) setLookup({ query, api, policies: new Map(rows) });
    });
    return () => { active = false; };
  }, [api, query]);
  const current = lookup?.query === query && lookup.api === api ? lookup : undefined;
  const eligibleByRecipient = new Map(recipients.map(recipient => [recipient, candidates.filter(file => {
    if (file.visibilityMode === "project") return true;
    const policy = current?.policies.get(file.id);
    return !!policy?.canManage && (policy.visibility === "project" ||
      policy.visibility === "selected" && policy.recipientIds.includes(recipient));
  })]));
  return {
    eligibleByRecipient,
    checking: recipients.length > 0 && candidates.some(file => file.visibilityMode === "selected") && !current,
    failed: !!current && [...current.policies.values()].some(policy => policy === null),
    retry: () => setAttempt(n => n + 1),
  };
}
