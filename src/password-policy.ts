/** Shared signup and self-service password policy. Password text is never trimmed. */
export const MIN_PASSWORD_LENGTH = 8;

export function validateNewPassword(password: string, confirmation: string): string | null {
  if (typeof password !== "string" || Array.from(password).length < MIN_PASSWORD_LENGTH) {
    return `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상 입력해 주세요.`;
  }
  if (typeof confirmation !== "string" || password !== confirmation) {
    return "새 비밀번호와 확인 입력이 같아야 합니다.";
  }
  return null;
}
