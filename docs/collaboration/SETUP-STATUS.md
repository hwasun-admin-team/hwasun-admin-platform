# 공동개발 설정 적용 상태

2026-11-05 확인 기준입니다. **비공개 저장소의 조직 이전은 완료됐지만, 현재 연결의 저장소 접근과 원격 브랜치 적용은 복구되지 않았습니다.** 로컬 구현, 서비스 권한, 서버의 강제 기능을 구분합니다.

## GitHub와 클라우드 연결

| 항목 | 확인 결과 |
| --- | --- |
| 현재 저장소 | 비공개 [hwasun-admin-team/hwasun-admin-platform](https://github.com/hwasun-admin-team/hwasun-admin-platform). 로그인된 GitHub 관리 화면에서 조직 이전 완료와 비공개 상태 확인 |
| 이전 주소 | `wngk1149-spec/hwasun-admin-platform`은 이전 주소. 새 작업은 조직 저장소 기준 |
| 이전 전 백업 | 실제 원격 브랜치 7개를 포함한 `/workspace/artifacts/hwasun-before-transfer.bundle` 생성·검증 완료 |
| 로컬 연결 | `/workspace/hwasun-team`의 `origin`을 새 조직 주소로 변경 완료 |
| 브라우저 로그인 | TinyFish 프로필 저장 완료. GitHub 계정 `wngk1149-spec` 확인. 초기 $10 크레딧 사용, 자동 충전·요금제 변경 없음 |
| 현재 API 접근 | 연결 도구의 새 저장소 조회는 404, 조직 목록은 빈 목록. 조직 이전 실패를 뜻하는 것으로 해석하지 않음 |
| 현재 Git 접근 | 새 `origin`의 `git ls-remote`는 403. GitHub 관리 화면에서는 저장소 정상이며 계정 제한 표시 없음. 연결 실패를 실제 저장소 중단으로 해석하지 않음 |
| Codex 연결 | 공식 `ChatGPT Codex Connector`는 개인 계정에만 설치된 상태. 조직 설치 시 GitHub가 `Could not complete installation. Please verify repository selection and try again.`을 반환해 실패. 조직 설치는 생성되지 않았으며 API 404 지속 |
| `wwemy28-dev` | 조직 **Owner 초대 대기** 확인. 수락 전에는 활성 Owner가 아님 |
| `OHJOOHEE` | 현재 대기 초대에서 발견되지 않음. 활성 회원·Owner 여부는 미확인으로 수락 완료를 추정하지 않음 |

두 사람의 기존 개인 저장소 쓰기 권한은 이전 전 확인 결과이며 현재 조직 Owner 상태의 근거가 아닙니다. 최고 권한 부여는 이미 승인됐습니다. 중복 초대나 재승인을 요청하지 않고 나머지 준비를 진행합니다.

## 코드·브랜치·충돌 방지

| 항목 | 실제 적용 범위 |
| --- | --- |
| 공개 버전 기준 | Sites 버전 7의 GitHub 원본 `5fd7a20633c80eefb9b7834cd22603b79d75a864`, `codex/practical-workspace-ux` |
| 기본 브랜치 | 초기 `main` 유지. 공개 사이트 소스와 같지 않으므로 새 개발의 기준으로 바로 사용하지 않음 |
| 통합·게시 브랜치 | 로컬 `develop`, `release/production` 준비. 브라우저에서 `develop` 생성을 제출했으나 후속 읽기 검증에서 `404 - page not found. Ref is invalid.` 확인. 원격 `develop` 생성 실패, `release/production` 생성은 미실행 |
| 구현 브랜치 | 로컬 `collab/wngk1149-spec/team-collaboration-guards`에 협업 도구·검사·문서 준비. 원격 push·PR·Actions 실행 미완료 |
| 개인 시작 환경 | 로컬 `collab/OHJOOHEE/start`, `collab/wwemy28-dev/start`와 별도 worktree 준비. 원격 생성은 미실행 |
| 로컬 도우미 | 작업별 worktree·사용자 설정, 공유 브랜치 직접 push·다른 사람 브랜치 push 차단 훅 준비. 새 작업 생성에는 접근 가능한 원격 `develop` 필요 |
| PR 검사 | 개인 브랜치 → `develop` → `release/*` → `main` 경로, `collaboration-check`, CODEOWNERS 준비. 원격 실행은 미완료 |
| 서버 보호 | **미적용**. `config/github-team-ruleset.json` 준비. 비공개 조직 저장소 보호는 Team 등 지원 요금제 확인 필요. 유료·공개 전환 미실행 |
| 자동 배포 | 구성·검증하지 않음. GitHub push와 Sites 게시를 별도 관리 |

이전 전 원격 ref 생성·push도 서버에서 거절됐습니다. 이전 뒤 API/Git 접근 복구와 웹 브랜치 생성 모두 미완료입니다. 기본 브랜치 변경은 실행하지 않았습니다. 로컬 훅은 우회할 수 있어 서버 보호를 대신하지 않으며 모든 병합 충돌을 막지는 못합니다.

브라우저 작업 증거: 이전 완료 `4403315a-7988-4d29-a49c-391d0d622851`, 조직 App 설치 오류 `d63ebd00-2b97-49ad-b69e-08b99f51078d`, 브랜치 생성 시도 `f79a7cf6-c6df-4a35-8367-50523507bedf`, `develop` 부재 확인 `14a9323e-209a-45f9-a46b-1642b68344c7`. 같은 쓰기 시도를 반복하지 않고 조직 App 설치 오류를 먼저 해결합니다.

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

1. 공식 App의 조직 설치 오류를 해결한 뒤 대상 저장소 허용과 원격 조회·정상 쓰기를 검증합니다. [해당 조직의 설치 화면](https://github.com/apps/chatgpt-codex-connector/installations/new/permissions?target_id=352706069&target_type=Organization)을 기록하며, 같은 실패를 반복하거나 기존 개인 계정 App의 다른 저장소 선택을 변경하지 않습니다.
2. 백업과 공개 기준 SHA를 확인한 뒤 준비한 구현·통합·게시 브랜치를 정상 push하고 PR 검사·검토로 통합합니다. 공유 이력 강제 변경으로 우회하지 않습니다.
3. 지원 요금제·권한이 준비되면 서버 ruleset을 적용하고 필수 검사·다른 사람의 검토·강제 push 및 삭제 차단을 조회 검증합니다. 현재 작업에서는 비용을 변경하지 않습니다.
4. 각자 본인 GPT/Codex와 GitHub를 연결해 조직 저장소 접근을 확인합니다. 원격 `develop`이 준비된 뒤 개인 clone 또는 worktree에서 시작합니다. 초대 수락 대기 때문에 독립적인 준비를 중단하지 않습니다.
5. 같은 workspace의 Sites 편집자 구성과 Supabase 조직 Owner 초대를 각각 처리합니다. 외부 방문자 접근을 수정·배포 권한으로 안내하지 않습니다.
6. 실제 가입·이메일 확인 후 두 Auth 계정과 프로젝트를 검증하고 coordinator 부여·다중 사용자 검증을 진행합니다.

## 로컬 준비와 검사

- 구현 저장소: `/workspace/hwasun-team`.
- OHJOOHEE worktree: `/workspace/hwasun-team-worktrees/OHJOOHEE/start`.
- wwemy28-dev worktree: `/workspace/hwasun-team-worktrees/wwemy28-dev/start`.
- 별도 worktree와 훅은 준비됐지만 상대방 개인 Cloud 계정에 이 폴더 접근권한을 부여한 것은 아닙니다.
- 기존 단위/PGlite 181개, 협업·CI 검사 10개, 타입 검사·빌드 통과. coordinator SQL용 신규 PGlite 4개와 타입 검사도 별도 통과. 전체 브라우저 회귀와 실제 GitHub Actions 실행은 미실시입니다.
- 구현 백업과 복원 절차는 [복구 안내](RESTORE.md)에 있습니다. 이전 전 원격 백업과 로컬 구현 백업은 별도 파일입니다.
