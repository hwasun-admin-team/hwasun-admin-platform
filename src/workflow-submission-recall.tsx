import { useState } from "react";

export function SubmissionRecall({ fileName, disabled, recall }: {
  fileName?: string; disabled: boolean; recall: () => Promise<boolean>;
}) {
  const [confirming, setConfirming] = useState(false);
  const label = fileName ? fileName + " 회수" : "제출 전체 회수";
  if (!confirming) return <button type="button" aria-label={label} disabled={disabled}
    onClick={() => setConfirming(true)}>{fileName ? "파일 회수" : label}</button>;
  return <div role="group" aria-label={label + " 확인"} className="workflow-controls">
    <span>{fileName ? "이 파일을 회수할까요?" : "제출 내용과 직접 올린 파일을 모두 회수할까요?"}</span>
    <small>상대방이 이미 내려받은 사본은 기기에 남습니다.</small>
    <button type="button" disabled={disabled} onClick={() => setConfirming(false)}>유지</button>
    <button type="button" disabled={disabled} onClick={() => void recall().then(done => { if (done) setConfirming(false); })}>회수 확인</button>
  </div>;
}
