import { expect, test, vi } from "vitest";
import { readCopyHistory } from "../src/calendar-copy-history";

function fixture() {
  const fileApi = { list: vi.fn(async () => [{caseId:"first",id:"mine"}, {caseId:"second",id:"other"}]) };
  const api = {
    get: vi.fn(async () => ({case:{id:"first"}})),
    help: {
      acknowledge: vi.fn(),
      messages: vi.fn(),
      byCase: vi.fn(async () => [
        {id:"requested",caseId:"first",senderId:"me",recipientId:"coworker",requestedAt:"2026-12-18T09:00:00Z"},
        {id:"answer",caseId:"first",senderId:"coworker",recipientId:"me",requestedAt:"2026-12-19T10:00:00Z"},
        {id:"unrelated",caseId:"first",senderId:"one",recipientId:"two"},
        {id:"other",caseId:"second",senderId:"me",recipientId:"two"},
      ]),
    },
    dotPlans: {
      byCase: vi.fn(async () => [
        {id:"mine",caseId:"first",requesterId:"coworker",assigneeId:"me",note:"확인증 제출"},
        {id:"other",caseId:"second",requesterId:"me",assigneeId:"coworker",note:"다른 회차"},
        {id:"others",caseId:"first",requesterId:"one",assigneeId:"two",note:"다른 요청"},
      ]),
    },
  };
  const active = vi.fn(() => true);
  const props = {api,fileApi,sourceId:"first",actorId:"me",active} as unknown as Parameters<typeof readCopyHistory>[0];
  return {api,fileApi,active,props};
}

test("원본 회차에서 참여한 협조와 자료만 남기며 열람 처리를 하지 않는다", async () => {
  const {api,fileApi,props} = fixture();
  const result = await readCopyHistory(props);
  expect(api.get).toHaveBeenCalledWith("first");
  expect(api.help.byCase).toHaveBeenCalledWith("first");
  expect(api.dotPlans.byCase).toHaveBeenCalledWith("first");
  expect(fileApi.list).toHaveBeenCalledWith("first");
  expect(result.files?.map(x => x.id)).toEqual(["mine"]);
  expect(result.requests?.map(x => x.id)).toEqual(["answer","requested"]);
  expect(result.plans?.map(x => x.id)).toEqual(["mine"]);
  expect(api.help.acknowledge).not.toHaveBeenCalled();
  expect(api.help.messages).not.toHaveBeenCalled();
});

test("원본 접근이 거부되면 자료와 대화를 조회하지 않는다", async () => {
  const {api,fileApi,props} = fixture();
  api.get.mockRejectedValueOnce(new Error("access"));
  await expect(readCopyHistory(props)).rejects.toThrow();
  expect(fileApi.list).not.toHaveBeenCalled();
  expect(api.help.byCase).not.toHaveBeenCalled();
  expect(api.dotPlans.byCase).not.toHaveBeenCalled();
});

test("다른 회차 응답 또는 계정 전환 뒤 도착한 결과를 폐기한다", async () => {
  const {api,props,active} = fixture();
  api.get.mockResolvedValueOnce({case:{id:"second"}});
  await expect(readCopyHistory(props)).rejects.toThrow();
  active.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(readCopyHistory(props)).rejects.toThrow();
});

test("조회 실패한 자료와 실제 빈 내역을 구분하고 정상 대화는 유지한다", async () => {
  const {api,fileApi,props} = fixture();
  fileApi.list.mockRejectedValueOnce(new Error("자료 열람 제한"));
  api.dotPlans.byCase.mockResolvedValueOnce([]);
  const result = await readCopyHistory(props);
  expect(result.files).toBeNull();
  expect(result.plans).toEqual([]);
  expect(result.requests).toHaveLength(2);
});
