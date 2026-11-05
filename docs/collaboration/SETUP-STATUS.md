# 공동개발 설정 적용 상태

2026-11-05 작업에서 확인한 결과입니다. 로컬 구현, GitHub 원격 반영, 서비스의 강제 기능을 구분합니다. 권한·브랜치·서버 보호가 모두 활성화된 상태는 아닙니다.

| 항목 | 실제 결과 |
| --- | --- |
| 공개 버전 기준 | GitHub `5fd7a20`, Sites 버전 7의 배포 기록 확인 |
| 두 공동 개발자의 GitHub 접근 | `OHJOOHEE`, `wwemy28-dev` 모두 쓰기 권한 조회 성공 |
| 소유자 수준 관리 권한 | 개인 저장소의 공동 작업자는 소유자와 다른 역할. 쓰기 권한을 소유자 관리 권한으로 안내하지 않음 |
| `develop` | native 브랜치 생성 422 `Reference update failed`. 일반 Git push도 `fatal error in commit_refs`로 원격 거절. 로컬 기준은 준비했으나 원격 생성 실패 |
| `release/production` | native 생성과 일반 Git push가 같은 오류로 거절. 원격 생성 실패 |
| 다른 이름의 기준 브랜치 | `codex/team-develop` 생성도 native 422로 거절. 이름만 바꾸는 것으로 해결되지 않음 |
| 개인 작업 시작 브랜치 | 로컬 `collab/OHJOOHEE/start`, `collab/wwemy28-dev/start` 생성·훅 설치 완료. 원격 생성 완료를 주장하지 않음 |
| 기본 브랜치 | 기존 초기 상태의 `main` 유지. 이후 통합 기준 생성에 성공하면 Cloud 시작 브랜치를 `develop`로 선택해야 함 |
| 서버 브랜치 보호·필수 검사 | rules API가 403과 `Upgrade to GitHub Pro or make this repository public to enable this feature.`를 반환. 적용되지 않음. 요금제·공개 범위를 임의 변경하지 않음 |
| 로컬 충돌 방지 도우미 | 작업별 worktree 생성, worktree 전용 사용자 설정, 공유 브랜치 push 훅 준비. 원격 `develop`이 있어야 도우미의 새 작업 생성 가능 |
| PR 검사·CODEOWNERS | `.github` 구성 준비. 구현 브랜치 `collab/wngk1149-spec/team-collaboration-guards` 정상 push도 서버 `fatal error in commit_refs`로 거절. 원격 PR·workflow 실행은 미완료 |
| 준비한 서버 정책 | `config/github-team-ruleset.json`을 적용 가능한 권한·요금제에서 검토 후 사용할 수 있도록 준비. 파일 존재만으로 서버 보호가 적용되지 않음 |
| Sites 방문 권한 | 두 이메일을 외부 방문자로 추가하는 native 요청 성공. 방문 역할이며 편집자가 아님 |
| Sites 편집·배포 권한 | 편집자 API는 같은 workspace 사용자만 지원. 두 외부 개인 계정의 편집·배포 권한은 미부여 |
| 앱 가입·프로젝트 역할 | 두 대상 이메일 모두 Auth 가입 조회 `registered=false`, 프로젝트 역할 `[]`. 실제 가입 전에 membership을 만들지 않음 |
| 자동 배포 | 아직 구성·검증하지 않음 |

## 다음 적용 순서

1. 소유자 계정의 GitHub 저장소 관리 화면에서 원격 ref 갱신 거절 원인을 확인합니다. 기존 이력 삭제·강제 push·저장소 공개 전환으로 우회하지 않습니다.
2. 원격 쓰기가 정상화되면 준비한 구현 브랜치와 `develop`, `release/production`을 정상 push하고 정확한 SHA를 확인합니다. 로컬 백업이 제공되었다면 그 백업의 커밋과 파일 목록부터 확인합니다.
3. 비공개 저장소 보호 기능을 사용할 수 있는 요금제·권한을 확인하고 준비한 ruleset의 대상 브랜치, 필수 검사, 검토, 강제 push·삭제 차단을 적용·조회 검증합니다. 비용 변경은 현재 작업에서 실행하지 않았습니다.
4. 각자 최신 통합 브랜치를 받은 뒤 `npm run team:hooks -- <본인 GitHub 사용자명>`을 실행합니다. `npm run team:worktree -- <본인 GitHub 사용자명> <새 작업명>`은 원격 기준을 조회하고 별도 디렉터리를 만듭니다.
5. Sites 배포까지 나눠 맡으려면 두 사람을 실제 같은 workspace의 편집자로 등록할 수 있는 계정 구성을 준비합니다. 외부 방문자 초대를 편집 권한으로 바꾸어 설명하지 않습니다.
6. 내부 자료 검증이 필요한 사람은 본인 이메일로 실제 가입·확인을 마친 뒤 정확한 Auth 계정과 프로젝트를 확인하고 승인된 역할을 부여합니다.

서버 기능이 활성화되기 전에는 로컬 훅·별도 디렉터리·검토 절차만으로 우회나 모든 병합 충돌을 차단할 수 없습니다. PR의 검사 결과와 담당자의 조정을 함께 사용합니다. 실제 원격 게시·배포 성공은 응답을 확인한 뒤 이 문서에 추가합니다.

## 최고 권한 확대의 다음 단계

후속 사용자 화면에서는 `hwasun-admin-team` 조직의 Owner 초대 두 건을 확인했습니다. 두 사람 모두 수락 대기이며 조직 생성·초대를 다시 요청하지 않습니다. 대상 조직으로 저장소 이전을 CLI로 요청했으나 `Forbidden`으로 거절되어 미실행입니다. 컴퓨터 사용은 승인됐지만 이 채팅의 실제 제어 연결은 미설치 상태입니다. 제안한 TinyFish도 연결 확인 전이므로 자동 UI 작업은 아직 불가능합니다.

사용자는 두 동업자의 본인과 같은 최고 권한을 반복해서 승인했습니다. 재승인은 필요하지 않습니다. 2026-11-05 재조회에서도 GitHub 조직 목록은 비어 있었고, 두 앱 계정은 coordinator 부여 자격을 충족하지 못했습니다. 사용자가 제공한 github.com/wngk1149-spec/hwasun-admin-platform 주소는 기존 개인 저장소이며 이전 대상 조직 주소가 아닙니다.

[공동 Owner 설정 안내](OWNER-ACCESS.md)에 실제 조직 생성·Owner 초대·저장소 이전과 Supabase/ChatGPT/Sites 절차를 정리했습니다. Github Free 조직으로 공동 Owner 지정은 가능하며, 비공개 서버 보호의 유료 기능과 구분합니다. Supabase hwasun-admin 조직도 Free로 확인됐습니다.

`scripts/grant-team-coordinators.sql`은 두 본인 계정이 가입·확인을 완료한 뒤 최고 앱 역할을 부여하는 검증용 SQL입니다. 기본 ROLLBACK이며 실제 원격 실행은 하지 않았습니다. 잘못된 대상·미가입·미확인·정지·삭제·익명 계정을 차단하고 두 사람 모두 또는 아무도 적용하지 않도록 검사합니다. 관련 신규 PGlite 검사 4개와 타입 검사가 통과했습니다.

## 로컬 준비와 검사

- 구현 저장소: `/workspace/hwasun-team`.
- 로컬 통합 브랜치 `develop`과 게시 기준 `release/production`을 생성했습니다. 원격 GitHub에는 아직 없습니다.
- OHJOOHEE 시작 worktree: `/workspace/hwasun-team-worktrees/OHJOOHEE/start`.
- wwemy28-dev 시작 worktree: `/workspace/hwasun-team-worktrees/wwemy28-dev/start`.
- 두 worktree는 서로 다른 브랜치·파일·사용자 설정을 사용하며 push 훅이 설치되어 있습니다. 이 폴더 생성은 상대방 개인 Cloud 계정에 접근권한을 부여한 것이 아닙니다.
- 기존 단위/PGlite 181개, 새 협업·CI 테스트 10개, 타입 검사·빌드 통과. 브라우저 전체 회귀와 실제 GitHub Actions 실행은 이번에 하지 않았습니다.
- 백업과 원격 활성화 절차는 [복구 안내](RESTORE.md)에 있습니다.
