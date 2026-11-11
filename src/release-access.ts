/** Change through a reviewed release, never through a visitor-controlled URL or storage value. */
export type ReleaseStage = "prelaunch" | "launched";
export const releaseStage: ReleaseStage = "prelaunch";

/** Entry navigation only. Actual data and actions still require server authorization. */
export function requiresLoginEntry(stage: ReleaseStage, cloudMode: boolean, authenticated: boolean, page: string): boolean {
  return stage === "launched" && cloudMode && !authenticated && !["내 계정", "계정 생성"].includes(page);
}
