import type { StageHelpHistoryItem, StageHelpRequest } from "./staff-workflow-stage-help-api";

const reasonLabels = {
  material: "같은 요청 자료", dot: "같은 점 업무", stage: "같은 단계", case: "같은 업무", partner: "같은 상대와 주고받은 자료",
};
const reasonWeights = { material: 1.25, dot: 0.7, stage: 0.4, case: 0.24, partner: 0.12 };
const common = new Set("요청 자료 제출 첨부 확인 부탁드립니다 파일 관련 업무 보내주세요 준비 자료를 확인해 주세요 pdf hwp hwpx xlsx docx jpg jpeg png txt".split(" "));

function vector(request: StageHelpRequest) {
  const counts = new Map<string, number>();
  function add(token: string, weight: number) { counts.set(token, (counts.get(token) ?? 0) + weight); }
  function read(value: string, weight: number) {
    const words = value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    for (const word of words) {
      if (word.length < 2 || common.has(word) || /^\d+$/.test(word)) continue;
      add(word, weight);
      // Korean forms often join modifiers and particles to the document name.
      if (/^[가-힣]{3,}$/.test(word)) {
        for (let i = 1; i < word.length; i++) add("#" + word.slice(i-1,i+1), weight * 0.4);
      }
    }
  }
  read(request.material ?? "", 3);
  read(request.note, 1);
  for (const file of request.files) read(file.name, 2);
  return counts;
}

// Fit IDF only on the caller's authorized exchange history. No request text or
// file names leave the portal, and rankings do not persist after access changes.
export function rankHelpHistory(current: StageHelpRequest, candidates: StageHelpHistoryItem[]) {
  // A structural match cannot make a nonparticipant's exchange eligible.
  if (!current.recipientId) return [];
  const history = candidates.filter(({request}) => request.id !== current.id &&
    (request.senderId === current.recipientId || request.recipientId === current.recipientId));
  const vectors = history.map(({request}) => vector(request));
  const frequency = new Map<string,number>();
  for (const document of vectors) for (const term of document.keys()) frequency.set(term,(frequency.get(term) ?? 0) + 1);
  function normalize(counts: Map<string,number>) {
    let length = 0;
    for (const [term, count] of counts) {
      const idf = 1 + Math.log((history.length + 1) / (1 + (frequency.get(term) ?? 0)));
      const weight = Math.log1p(count) * idf;
      counts.set(term, weight);
      length += weight * weight;
    }
    if (length) for (const [term, weight] of counts) counts.set(term,weight / Math.sqrt(length));
    return counts;
  }
  const query = normalize(vector(current));
  return history.map(({request,reasons}, i) => {
    let similarity = 0;
    for (const [term, weight] of normalize(vectors[i])) similarity += weight * (query.get(term) ?? 0);
    const structural = Array.from(new Set(reasons));
    const score = structural.reduce((total,reason) => total + reasonWeights[reason], similarity);
    const labels = structural.map(reason => reasonLabels[reason]);
    if (similarity >= 0.12) labels.push("요청 내용·파일명의 표현이 비슷함");
    return {request, reasons:labels, score};
  }).filter(item => item.reasons.some(reason => reason !== reasonLabels.partner))
    .sort((a,b) => b.score - a.score ||
      (b.request.answeredAt ?? b.request.requestedAt).localeCompare(a.request.answeredAt ?? a.request.requestedAt) ||
      a.request.id.localeCompare(b.request.id))
    .slice(0,5).map(({request,reasons}) => ({request,reasons}));
}
