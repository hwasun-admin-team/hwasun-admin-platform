import { describe, expect, it } from "vitest";
import { temporaryStatusText } from "../src/status-toast-policy";

describe("transient status policy", () => {
  it.each(["설정을 저장했습니다.", "업무가 등록되었습니다.", "요청을 보냈습니다.", "첨부 자료를 복사했습니다.", "수정이 완료되었습니다."])(
    "recognizes a plain completed action %s", text => expect(temporaryStatusText(text, null)).toBe(true));
  it.each(["", "저장 중입니다.", "최근 업무 3건", "목록을 읽고 있습니다.", "저장 전 변경", "업무명 미입력", "학기 운영 계획"])(
    "keeps ongoing or permanent content inline %s", text => expect(temporaryStatusText(text, null)).toBe(false));
  it.each(["저장하지 못했습니다.", "일부 저장했습니다. 오류가 발생했습니다.", "저장했습니다. 다시 시도해 주세요.",
    "권한을 변경했습니다.", "파일을 불러오는 중입니다.", "로그아웃했습니다.", "삭제했습니다. 다시 시도", "긴".repeat(501)])(
    "preserves protected results even with an explicit marker %s", text => expect(temporaryStatusText(text, "")).toBe(false));
  it("supports explicit informational results and the inline opt-out", () => {
    expect(temporaryStatusText("새 안내가 도착했습니다.", "result")).toBe(true);
    expect(temporaryStatusText("선택한 목록을 비웠습니다.", "")).toBe(true);
    expect(temporaryStatusText("변경을 저장했습니다.", "inline")).toBe(false);
  });
});
