# 공동개발 설정 적용 상태

2026-11-05 확인 기준입니다. **비공개 저장소의 조직 이전·API·Git 접근 복구와 협업 구현의 원격 게시를 확인했습니다.** [초안 PR #4](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/4)에서 CI를 확인 중이며 `develop` 통합과 서버 보호는 아직 완료되지 않았습니다. 로컬 구현, 원격 게시, 서비스의 강제 기능을 구분합니다.

## GitHub와 클라우드 연결

| 항목 | 확인 결과 |
| --- | --- |
| 현재 저장소 | 비공개 [hwasun-admin-team/hwasun-admin-platform](https://github.com/hwasun-admin-team/hwasun-admin-platform). 로그인된 GitHub 관리 화면에서 조직 이전 완료와 비공개 상태 확인 |
| 이전 주소 | `wngk1149-spec/hwasun-admin-platform`은 이전 주소. 새 작업은 조직 저장소 기준 |
| 이전 전 백업 | 실제 원격 브랜치 7개를 포함한 `/workspace/artifacts/hwasun-before-transfer.bundle` 생성·검증 완료 |
| 로컬 연결 | `/workspace/hwasun-team`의 `origin`을 새 조직 주소로 변경 완료 |
| 브라우저 로그인 | TinyFish 프로필 저장 완료. GitHub 계정 `wngk1149-spec` 확인. 초기 $10 크레딧 사용, 자동 충전·요금제 변경 없음 |
| 현재 API 접근 | 조직 저장소 조회 성공. 소유자 유형 `Organization`, 저장소 ID `1443655041`로 이전 전과 같은 저장소임을 확인. 현재 연결의 admin·push·pull 권한 모두 true |
| 현재 Git 접근 | 새 `origin`의 `git ls-remote` 성공. 이전 전 원격 브랜치 7개의 ref 조회 확인 |
| Codex 연결 | 사용자가 공식 App을 조직에 직접 설치한 뒤 API·Git 접근 복구 확인. 각 개발자의 본인 Codex 계정 연결·Cloud 작업은 별도 확인 필요 |
| `wwemy28-dev` | 현재 조직 저장소의 `admin` 권한 확인. 조직 전체 Owner 역할의 정확한 상태는 별도 미검증 |
| `OHJOOHEE` | 현재 조직 저장소의 `admin` 권한 확인. 조직 전체 Owner 역할의 정확한 상태는 별도 미검증 |

두 사람의 저장소 관리 권한은 현재 조직 저장소에서 다시 확인한 결과입니다. 저장소 `admin`을 조직 전체 `Owner`와 같은 역할로 설명하지 않습니다. 최고 권한 부여는 이미 승인됐으며 중복 초대나 재승인을 요청하지 않고 나머지 준비를 진행합니다.

## 코드·브랜치·충돌 방지

| 항목 | 실제 적용 범위 |
| --- | --- |
| 공개 버전 기준 | Sites 버전 7의 GitHub 원본 `5fd7a20633c80eefb9b7834cd22603b79d75a864`, `codex/practical-workspace-ux` |
| 기본 브랜치 | 초기 `main` 유지. 공개 사이트 소스와 같지 않으므로 새 개발의 기준으로 바로 사용하지 않음 |
| 통합·게시 브랜치 | 원격 `develop`, `release/production` 생성 완료. `git ls-remote`로 모두 공개 기준 `5fd7a20633c80eefb9b7834cd22603b79d75a864`인 것을 검증. 협업 구현 코드는 아직 반영 전 |
| 구현 브랜치 | `collab/wngk1149-spec/team-collaboration-guards` 정상 push와 초안 PR #4 생성 완료. 대상은 `develop`이며 아직 미병합 |
| 개인 시작 환경 | 로컬 `collab/OHJOOHEE/start`, `collab/wwemy28-dev/start`와 별도 worktree 준비. 원격 생성은 미실행 |
| 로컬 도우미 | 작업별 worktree·사용자 설정, 공유 브랜치 직접 push·다른 사람 브랜치 push 차단 훅 준비. 새 작업 생성에는 접근 가능한 원격 `develop` 필요 |
| PR 검사 | 개인 브랜치 → `develop` → `release/*` → `main` 경로, `collaboration-check`, CODEOWNERS 게시. GitHub Actions 실행 시작, 전체 CI 결과는 PR #4에서 확인 중 |
| 서버 보호 | **미적용**. `config/github-team-ruleset.json` 준비. 비공개 조직 저장소 보호는 Team 등 지원 요금제 확인 필요. 유료·공개 전환 미실행 |
| 자동 배포 | 구성·검증하지 않음. GitHub push와 Sites 게시를 별도 관리 |

현재 API·Git 접근은 정상이며 원격 통합·게시 브랜치는 공개 소스 기준으로 검증됐습니다. 협업 코드는 구현 브랜치와 초안 PR #4에 게시됐고 전체 CI와 검토·통합은 대기 중입니다. 기본 브랜치 변경은 아직 완료 확인 전입니다. 로컬 훅은 우회할 수 있어 서버 보호를 대신하지 않으며 모든 병합 충돌을 막지는 못합니다.

초기 자동 App 설치와 브라우저 브랜치 생성은 실패했으나, 이후 사용자의 조직 App 설치로 404·403 접근 오류를 해결했습니다. 이 과거 실패를 현재 차단 상태로 안내하지 않습니다. 저장소 이전 완료 브라우저 증거는 `4403315a-7988-4d29-a49c-391d0d622851`입니다.

## 사이트·DB·앱 권한

| 항목 | 확인 결과 |
| --- | --- |
| 공개 사이트 | 기존 Sites 버전 7 유지. 이번 협업 설정을 공개 사이트에 재배포하지 않음 |
| Sites 권한 | 두 이메일은 외부 `viewer`. 편집·배포 권한 미부여. 편집자 API에는 같은 workspace의 실제 사용자 계정 필요 |
| 개발 DB | 승인된 `hwasun-admin-dev` (`gbqmrsyjxdoyusfcjlna`)만 대상. Supabase 조직 `hwasun-admin`은 Free |
| 앱 최고 역할 | 두 대상 이메일 모두 마지막 자격 조회에서 부여 조건 미충족, 프로젝트 역할 `[]`. 실제 계정 가입·확인 전 역할을 만들지 않음 |
| 역할 부여 준비 | `scripts/grant-team-coordinators.sql` 준비. 두 계정과 정확한 프로젝트를 함께 검증, 기본 `ROLLBACK`. 실제 원격 SQL 미실행 |

GitHub Owner, Supabase Owner, ChatGPT workspace Owner, Sites editor, 앱 coordinator는 별도 권한입니다. [최고 권한 안내](OWNER-ACCESS.md)를 따릅니다.

## 남은 적용 순서

1. 개인 시작 브랜치를 게시·검증하고 기본 브랜치 변경도 실제 응답으로 확인합니다. 원격 `develop`과 `release/production`은 공개 소스 기준으로 생성·검증됐습니다.
2. 초안 PR #4의 전체 CI 결과를 확인하고 다른 동업자의 검토를 거쳐 `develop`에 통합합니다. 공유 이력 강제 변경으로 우회하지 않습니다.
3. 지원 요금제·권한이 준비되면 서버 ruleset을 적용하고 필수 검사·다른 사람의 검토·강제 push 및 삭제 차단을 조회 검증합니다. 현재 작업에서는 비용을 변경하지 않습니다.
4. 각자 본인 GPT/Codex와 GitHub를 연결해 조직 저장소 접근을 확인합니다. 원격 `develop`이 준비된 뒤 개인 clone 또는 worktree에서 시작합니다. 초대 수락 대기 때문에 독립적인 준비를 중단하지 않습니다.
5. 같은 workspace의 Sites 편집자 구성과 Supabase 조직 Owner 초대를 각각 처리합니다. 외부 방문자 접근을 수정·배포 권한으로 안내하지 않습니다.
6. 실제 가입·이메일 확인 후 두 Auth 계정과 프로젝트를 검증하고 coordinator 부여·다중 사용자 검증을 진행합니다.

## 로컬 준비와 검사

- 구현 저장소: `/workspace/hwasun-team`.
- OHJOOHEE worktree: `/workspace/hwasun-team-worktrees/OHJOOHEE/start`.
- wwemy28-dev worktree: `/workspace/hwasun-team-worktrees/wwemy28-dev/start`.
- 별도 worktree와 훅은 준비됐지만 상대방 개인 Cloud 계정에 이 폴더 접근권한을 부여한 것은 아닙니다.
- 첫 GitHub Actions 실행에서 타입 검사·단위/PGlite 185개·협업 검사 10개·빌드 통과를 확인했습니다. 브라우저 검사를 포함한 전체 CI는 확인 중이며 최신 결과는 PR #4를 따릅니다. 일부 단계 통과를 전체 CI 성공으로 안내하지 않습니다.
- 구현 백업과 복원 절차는 [복구 안내](RESTORE.md)에 있습니다. 이전 전 원격 백업과 로컬 구현 백업은 별도 파일입니다.
