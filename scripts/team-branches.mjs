// Canonical branch spelling. Repository write access is managed separately on GitHub.
export const members = Object.freeze(["wngk1149-spec", "OHJOOHEE", "wwemy28-dev", "kimmyqwer"]);

export function teamMember(login) {
  if (typeof login !== "string" || !/^[a-zA-Z0-9-]+$/.test(login)) return;
  return members.find((name) => name.toLowerCase() === login.toLowerCase());
}

export function validTask(task) {
  return typeof task === "string" && task.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(task);
}

export function taskBranchOwner(branch) {
  const [prefix, login, task, ...extra] = branch.split("/");
  if (prefix !== "collab" || extra.length || !validTask(task)) return;
  return teamMember(login);
}

export const memberHelp = "현재 작업 폴더의 승인 명단에 없는 계정입니다. GitHub 사용자명과 최신 develop의 scripts/team-branches.mjs를 확인하세요. GitHub 쓰기 권한은 별도로 필요합니다.";
