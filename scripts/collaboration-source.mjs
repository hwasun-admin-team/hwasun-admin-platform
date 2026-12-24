import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
export const baseline = { version: 253, source: '4a1b0d9aecc59d8020d92c40c1179ba3b810530d' };
const describe = {
  includes: '공동 개발판 반영', behind: '새 변경 있음', unknown: '최신 여부 미확인',
};
export function previewPort(args) {
  if (!args.length) return 4173;
  const [flag, value] = args;
  if (args.length !== 2 || flag !== '--port' || !/^\d+$/.test(value) || +value < 1024 || +value > 65535)
    throw Error('포트 지정 예시 · npm run dev:collab -- --port 4174');
  return Number(value);
}

export function sourceChecker(cwd = root) {
  const git = (...args) => {
    const result = spawnSync('git', args, {cwd, encoding:'utf8', timeout:15000, windowsHide:true,
      env:{...process.env, GIT_TERMINAL_PROMPT:'0', GCM_INTERACTIVE:'never', GIT_OPTIONAL_LOCKS:'0'}});
    return result.status === 0 ? result.stdout.trim() : null;
  };
  const remote = () => git('ls-remote','--exit-code','--refs','origin','refs/heads/develop')?.split(/\s/)[0];
  const branchName = () => git('symbolic-ref','--quiet','--short','HEAD');
  const head = () => git('rev-parse','--verify','HEAD');
  const clean = () => git('status','--porcelain','--untracked-files=normal') === '';
  const contains = (sha, branch) => git('merge-base','--is-ancestor',sha,branch) !== null;
  let verifiedHead=null;
  // Inspect only. This path never runs pull, fetch, checkout, stash or merge.
  return {
    workspace(status) {
      const current=head(), branch=branchName() || '브랜치 없음';
      return {...status,branch,hash:current?.slice(0,8)||'소스 번호 없음',
        modified:!current || !clean(), localAhead:!current || current!==verifiedHead};
    },
    inspect(online = true) {
      const current = head(), branch = branchName() || '브랜치 없음';
      const latest = current && online ? remote() : null;
      const state = !latest ? 'unknown' : latest === current || contains(latest, current) ? 'includes' : 'behind';
      // ls-remote does not fetch the new commit. If the local commit is
      // already in the last known shared history, an ordinary upstream
      // update must not turn a clean checkout into a personal workspace.
      const knownShared = current && latest && (latest===current || contains(current,latest) ||
        (!git('rev-parse','--verify','--quiet',latest+'^{commit}') &&
          contains(current,'refs/remotes/origin/develop')));
      verifiedHead = knownShared ? current : null;
      return {localAhead:!verifiedHead,state, message:describe[state], branch, hash:current?.slice(0,8)||'소스 번호 없음',
        modified:current ? !clean() : false, baseline:baseline.version, remote:latest?.slice(0,8) || null};
    },
    update() {
      const branch = branchName(), before = head();
      if (!before || !(branch === 'develop' || branch?.startsWith('collab/') || branch?.startsWith('codex/')))
        throw Error('develop 또는 개인 작업 브랜치에서 실행해 주세요.');
      if (!clean()) throw Error('저장하지 않은 변경이나 새 파일이 있습니다. 작업을 커밋하거나 별도 폴더에서 시작하세요.');
      const tip = remote();
      if (!tip || !/^[a-f0-9]{40,64}$/.test(tip)) throw Error('origin/develop을 조회하지 못했습니다. Git 연결을 확인하세요.');
      if (contains(tip,before)) return '이미 공동 개발판을 반영했습니다.';
      if (git('fetch','--no-tags','--no-recurse-submodules','origin','refs/heads/develop') === null ||
          git('rev-parse','FETCH_HEAD') !== tip || branchName() !== branch || head() !== before || !clean())
        throw Error('버전을 확인하는 동안 상태가 바뀌었거나 가져오지 못했습니다. 다시 확인하세요.');
      if (!contains(before,tip)) throw Error('개인 커밋과 공동 변경이 갈라져 있습니다. 자동으로 합치지 않았습니다. 별도 작업 폴더에서 비교하세요.');
      if (git('merge','--ff-only',tip) === null) throw Error('자동 갱신에 실패했습니다. git status로 작업 상태를 확인하세요.');
      return '공동 개발판 '+tip.slice(0,8)+' 반영 완료 · 실행 중인 서버를 다시 시작하세요.';
    },
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(sourceChecker().update()); }
  catch (error) { console.error(error.message); process.exitCode=1; }
}
