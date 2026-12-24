import { expect, it, vi } from "vitest";
import { type WorkflowStart } from "../src/staff-workflow-model";
import {
  favoriteDotTarget, queueFavoriteUploads, runStageAction, verifyFavoriteFile, verifyStageActions, type ReceivedServices,
} from "../src/staff-workflow-received-plan";
import { staffWorkflowFileMaxBytes } from "../src/staff-workflow-files-api";

const first = { stepKey: "prepare", dotKey: "collect", file: new File(["자료"], "새 자료.txt") };
const second = { stepKey: "result", dotKey: "collect", file: new File(["결과"], "결과.txt") };

it("validates file bytes before creating a copy, without touching the original", async () => {
  const services = {} as ReceivedServices;
  await verifyStageActions(services, queueFavoriteUploads([first, second]));
  const renamed = { ...first, file: new File(["문서"], "오류.pdf") };
  await expect(verifyStageActions(services, queueFavoriteUploads([renamed]))).rejects.toThrow("파일 형식");
  await expect(verifyFavoriteFile(new File([], "empty.txt"))).rejects.toThrow("1바이트");
  await expect(verifyFavoriteFile({ size: staffWorkflowFileMaxBytes + 1 } as File)).rejects.toThrow("20 MB");
});

it("keeps new files on their own step and dot through a rename and refuses missing or replaced targets", () => {
  const steps = [second, first].map(({stepKey, dotKey}) => ({
    key: stepKey, title: "단계", requirement: "required" as const,
    subtasks: [{key: dotKey, title: "수정 " + stepKey, done: false, important: false}],
  }));
  const plan: WorkflowStart = { steps, mode: "new", category: "general", year: 2026, basisVersion: "1", sourceCaseId: null };
  expect(favoriteDotTarget(plan, first)?.title).toBe("수정 prepare");
  expect(favoriteDotTarget(plan, second)?.title).toBe("수정 result");
  expect(favoriteDotTarget({ ...plan, steps: [steps[0]] }, first)).toBeUndefined();
  expect(favoriteDotTarget(plan, { ...first, dotKey: "deleted" })).toBeUndefined();
  expect(favoriteDotTarget({ ...plan, mode: "template" }, first)).toBeUndefined();
  expect(favoriteDotTarget(null, first)).toBeUndefined();
});

it("uploads only into the new duty with stable operation IDs on retry and never sends a help request", async () => {
  const upload = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("retry")).mockResolvedValue({});
  const services = { files: { upload } } as unknown as ReceivedServices;
  const [a, b] = queueFavoriteUploads([first, second]);
  expect(a.requestId).not.toBe(b.requestId);
  await runStageAction(services, "copy", a);
  await expect(runStageAction(services, "copy", b)).rejects.toThrow("retry");
  await runStageAction(services, "copy", b);
  expect(upload.mock.calls).toEqual([
    ["copy", "material", first.file, a.requestId, first.stepKey, first.dotKey],
    ["copy", "material", second.file, b.requestId, second.stepKey, second.dotKey],
    ["copy", "material", second.file, b.requestId, second.stepKey, second.dotKey],
  ]);
});
