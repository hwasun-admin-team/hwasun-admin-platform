// A live region is often a field description, a progress indicator or a
// recovery prompt. Only short action results are eligible for a timed layer.
const recovery = /(?:권한|로그인|로그아웃|비밀번호|본인 인증|보안|인증번호|계정 전환|오류|실패|경고|잠금|충돌|불가|거부|다시 시도|필요합니다|수 없|지 못|되지 않|하지 않|[하해]세요|주세요|주시기|어떻게|대기 중|는 중|중입니다|진행 중[. ]*$|저장 전|미저장|[?？])/u;
const outcome = /(?:(?:저장|수정|등록|추가|삭제|복사|반영|전송|이동|변경|처리|해제|취소|확정|연결|공유|적용|완료|제출|발송|갱신|가져오기|내보내기|복원|업로드|다운로드|초기화|정리)(?:을 |를 |이 |가 )?(?:했습니다|하였습니다|되었습니다|됐습니다|완료(?:했습니다|되었습니다)?)|(?:보냈|옮겼|되돌렸|지웠|불러왔|받았|맡겼|만들었)습니다)(?:[.!…\s·]|$)/u;

export function temporaryStatusText(text: string, marker: string | null): boolean {
  const message = text.trim();
  if (!message || message.length > 500 || marker === "inline" || recovery.test(message)) return false;
  if (marker !== null) return marker === "" || marker === "result";
  return message.length <= 200 && outcome.test(message);
}
