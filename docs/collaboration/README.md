# 행정망 공동개발 안내

이 안내는 `hwasun-admin-team/hwasun-admin-platform`의 공동개발 기준입니다. **조직 연결을 복구했고 공동개발 도구·PR 검사를 초기 설정 PR #4로 `develop`에 통합했습니다.** [역할 안내](TEAM-ROLES.md), [다섯 단계와 다음 작업](NEXT-WORK.md), [설정 적용 상태](SETUP-STATUS.md)를 함께 확인합니다. 개인 AI 대화 대신 GitHub의 커밋·작업·PR에 결정과 검증 결과를 남깁니다. 각자 선택한 GPT 모델과 개발 도구를 사용할 수 있습니다.

## 참여자와 권한

| GitHub 계정 | 역할 |
| --- | --- |
| `wngk1149-spec` | 전체관리자: 두 분야 통합·공통 기준·우선순위 조율 |
| `OHJOOHEE` | 행정팀·예산 전반 개발 주도, 분야 간 협업 |
| `wwemy28-dev` | 교육팀·교육일지와 교육 기능 개발 주도, 분야 간 협업 |

세 사람은 같은 코드 검사·통합 절차를 사용합니다. 두 공동 개발자의 조직 Owner 역할은 각자의 초대 수락 후 활성화되며, 초대 대기와 활성 회원을 구분합니다. Sites에는 두 이메일을 외부 방문자로 추가했으며, 이는 편집·배포 역할이 아닙니다. GitHub 조직 Owner도 다른 서비스의 편집·배포 권한을 자동으로 얻지는 않습니다. 실제 활성화 결과와 제한은 [설정 적용 상태](SETUP-STATUS.md)를 확인합니다.

GPT 이메일 초대, GitHub 접근, Sites 편집·배포, 앱 계정과 프로젝트 회원권한은 별개입니다. 공개 사이트를 볼 수 있다고 코드 수정·배포나 내부 자료 조회가 허용되는 것은 아닙니다. 개인 구독·연결·인증 정보를 다른 사람과 공유하지 않습니다.

## 브랜치와 작업 디렉터리

| 브랜치 | 용도 | 변경 경로 |
| --- | --- | --- |
| `develop` | 공동개발 통합 기준 | 개인 작업 브랜치의 PR을 검사한 뒤 통합 |
| `release/production` | 게시 기준과 배포 후보 | 검증된 `develop`의 릴리스 PR |
| `collab/<github-user>/<task>` | 한 사람의 한 작업 | 해당 작업 디렉터리에서 커밋·정상 push |
| `main` | 이전 기본 브랜치 | 현재 기준·보호 설정은 적용 상태 문서 참조. 개인 개발 시작점으로 쓰지 않음 |

새 작업의 시작 기준은 **항상 최신 `origin/develop`**입니다. 과거 공개 버전의 원본 SHA나 예전 개발 브랜치에서 다시 시작하지 않습니다. 게시 버전과 개발 시작점을 구분하며 실제 Sites 게시·복구 기록은 [운영 절차](OPERATIONS.md), 진행 중인 후속 작업과 검증은 [연속 개선 기록](CONTINUATION-LOG.md), 계정·원격 적용 범위는 [설정 적용 상태](SETUP-STATUS.md)를 따릅니다.

한 작업에는 책임자 한 명, 목표, 수정 범위, 완료 조건을 둡니다. 같은 파일을 동시에 바꿀 수는 있지만 `src/main.ts`, `src/style.css`, 공통 모델, 인증, DB 스키마는 먼저 작업 범위를 조정합니다. 브랜치와 worktree는 서로의 로컬 파일을 덮어쓰는 일을 줄여 주며, 서로 다른 변경을 합칠 때의 논리 충돌까지 자동 해결하지는 않습니다.

## 처음 연결하기

1. 본인 GitHub 계정에서 협업 초대를 수락하고 [조직 저장소](https://github.com/hwasun-admin-team/hwasun-admin-platform)의 쓰기 권한을 확인합니다. 작업 브랜치에 올리려면 Write 권한으로 충분합니다. Codex Cloud 사용자는 본인 GPT 계정에 본인 GitHub를 연결합니다. 조직의 GitHub App 설치 설정에서 Codex 연결에 이 저장소가 허용되어 있는지도 확인합니다. GitHub 연결은 별도 플러그인 파일을 다운로드하는 절차가 아닙니다.
2. 각자 Codex Cloud 환경 또는 자기 컴퓨터의 별도 clone을 준비합니다. Cloud 환경의 기본 브랜치는 `develop`을 선택합니다. 메뉴 명칭과 환경 선택 기능은 앱 버전에 따라 다를 수 있습니다.
3. 저장소의 `AGENTS.md`, 이 안내, 작업과 관련된 `projects/*/start.md`를 읽습니다.
4. 원격 `develop`에 이 도우미와 검사 구성이 반영된 것을 확인한 뒤 아래 도우미로 작업별 브랜치와 sibling worktree를 만듭니다. 기존 공용 디렉터리에서 브랜치를 바꾸며 여러 사람이 동시에 편집하지 않습니다.

기존 개인 clone이나 Cloud 체크아웃을 계속 사용할 때는 해당 저장소에서 원격 주소를 새 조직으로 갱신하고 확인합니다. 새 환경에서는 위 조직 저장소를 선택합니다. 원격 `develop`과 도우미가 활성화됐는지는 [설정 적용 상태](SETUP-STATUS.md)를 먼저 확인합니다.

```sh
git remote set-url origin https://github.com/hwasun-admin-team/hwasun-admin-platform.git
git remote get-url origin
```

```sh
npm run team:worktree -- OHJOOHEE budget-expense-draft
# 다른 사람 예시: npm run team:worktree -- wwemy28-dev education-daily-log
```

도우미는 원격 `develop`을 조회하고 새로운 `collab/<github-user>/<task>`와 별도 작업 디렉터리를 만듭니다. 성공 시 출력한 경로에서 작업합니다. 같은 작업 이름이나 기존 경로를 덮어쓰지 않습니다. GitHub 인증·네트워크가 막히면 환경의 본인 연결을 해결하고 다시 실행합니다.

```sh
npm run team:hooks -- OHJOOHEE
npm ci
npm run dev -- --port 4173
```

로컬 push 훅은 공유 브랜치에 직접 push하는 실수를 줄입니다. 각 clone에서 본인 GitHub 사용자명을 지정해 설치해야 하며 제거하거나 우회할 수 있으므로 서버 보호의 대체물이 아닙니다. `team:worktree`는 새 worktree의 사용자명을 worktree 전용 Git 설정에 기록하지만 훅 설치 명령을 대신 실행하지는 않습니다. 서로 다른 작업자가 같은 clone의 Git 설정까지 공유하지 않도록 개인별 clone/Cloud 환경을 권장합니다.

## 계정 등록과 기존 작업 이어가기

- 관리자는 GitHub 저장소의 쓰기 권한을 먼저 확인합니다. [브랜치 승인 목록](../../scripts/team-branches.mjs)의 `members`에 검증한 계정만 추가하고 `npm run test:team`으로 검사한 뒤 변경을 PR로 `develop`에 합칩니다. 이 목록은 작업 폴더 생성, 훅 설정, 푸시 및 PR 경로 검사에서 함께 사용합니다. GitHub 권한은 별도로 관리합니다.
- 새 작업은 변경이 없는 개인 `develop`에서 `npm run team:update`로 기준을 갱신한 뒤 시작합니다. 예를 들어 `npm run team:worktree -- kimmyqwer next-task`를 실행하고 출력된 폴더에서 `npm run team:hooks -- kimmyqwer`를 실행합니다.
- 브랜치 이름은 `collab/kimmyqwer/next-task`처럼 만듭니다. 작업명은 소문자 영문·숫자를 단일 하이픈으로 연결하고 64자 이내로 정합니다. 계정명만으로는 등록되지 않습니다.

**기존 개인 커밋이 있는 경우** 새 작업 폴더를 만들 필요가 없습니다. 현재 브랜치와 변경 상태를 확인하고 저장하지 않은 작업이 있으면 먼저 보존합니다. 아래 명령은 자신의 깨끗한 개인 브랜치에서 한 줄씩 실행합니다. 원격이 다르거나 충돌·검사 실패가 발생하면 푸시 전에 중단합니다.

```sh
git status --short --branch
git log -1 --oneline
git fetch origin develop
git merge --no-edit origin/develop
npm run team:hooks -- kimmyqwer
npm run test:team
```

다른 공동작업자는 자신의 계정명을 사용합니다. `fetch`만으로는 현재 작업 폴더의 훅 파일이 갱신되지 않습니다. `git merge-base --is-ancestor <기존커밋> HEAD`의 종료 코드가 0인지 확인합니다. 본인 브랜치 이름과 변경 범위를 확인한 뒤 `git push -u origin <현재브랜치명>`으로 같은 이름에 올리고 `develop`을 대상으로 Draft PR을 만듭니다. 같은 작업의 PR이 있으면 이어서 사용합니다.

로컬 승인 오류가 사라져도 GitHub에서 403이 발생하면 연결된 GitHub 사용자명, 해당 저장소의 Write 권한, 조직의 앱 설치 범위를 구분해 확인합니다. 비밀번호·토큰을 전달하거나 훅을 끄거나 강제 푸시하지 않습니다.

## 매 작업의 종료

1. 완료 조건을 확인하고 자기 작업 디렉터리에서 `npm run typecheck`, `npm test`, `npm run test:team`, `npm run build` 및 관련 브라우저 회귀를 실행합니다. 실제 실행과 미실행을 구분합니다.
2. `git status`와 diff를 확인합니다. 다른 사람의 변경, `.env`, 인증파일, 실제 개인정보를 커밋하지 않습니다.
3. 자신의 작업 브랜치만 정상 push합니다. `main`, `develop`, `release/production`에 직접 push하거나 공유 이력을 강제로 바꾸지 않습니다.
4. `develop`을 base로 PR을 작성하고 목적·수정 범위·검증 결과·DB/배포 영향·충돌 여부를 기록합니다. `.github`의 PR 양식을 사용합니다.
5. 검사 결과를 확인한 뒤 통합합니다. 다른 공동개발자의 리뷰 요청이나 승인은 필수 조건에서 제외됐습니다.

작업 중 기준이 바뀌면 자신의 작업 브랜치에서 최신 `origin/develop`을 병합하고 충돌을 해결한 다음 검사합니다. 다른 사람의 미커밋 작업이 있는 디렉터리에서 이를 수행하지 않습니다. CI 성공만으로 기능 검토나 실제 다중 사용자 시험이 완료되는 것은 아닙니다.

배포 절차와 동시 배포 방지는 [운영 절차](OPERATIONS.md)를 따릅니다. 원격 권한·보호·배포 결과는 [설정 적용 상태](SETUP-STATUS.md)에 기록합니다.
