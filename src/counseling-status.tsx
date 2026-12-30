export function CounselingStatus({ label }: { label: string }) {
  let tone: "neutral" | "restricted" | "pending" | "progress" | "success" =
    "neutral";
  if (/비동의|철회|취소|열람 제한/.test(label)) tone = "restricted";
  else if (/미작성|미확인|보완|보류|예정|연락 불가/.test(label))
    tone = "pending";
  else if (/일부 동의|진행 중|작성 중|등록 안내|변경/.test(label))
    tone = "progress";
  else if (/완료|동의|확인 기록/.test(label)) tone = "success";
  return (
    <span className="counsel-badge" data-tone={tone}>
      {label}
    </span>
  );
}
