# 공동개발과 배포 설정 적용 상태

2026-11-05 확인 기준입니다. 비공개 조직 저장소 연결, 공동개발 도구와 역할·중간점검 개선은 `develop`에 통합됐습니다. 반복 배포 중단을 줄이기 위해 **GitHub Actions → Cloudflare Pages Direct Upload**의 고정 경로를 구성합니다. **Cloudflare 계정과 최초 연결·실제 게시·복구 검증은 아직 미완료**이며 기존 공개 Sites는 버전 7을 유지합니다. 최초 설정은 [DEPLOYMENT-SETUP.md](DEPLOYMENT-SETUP.md), 실행 기준은 [OPERATIONS.md](OPERATIONS.md)를 따릅니다.

## GitHub와 공동개발

| 항목 | 확인 결과 |
| --- | --- |
| 저장소 | 비공개 [hwasun-admin-team/hwasun-admin-platform](https://github.com/hwasun-admin-team/hwasun-admin-platform). 이전 전과 동일한 저장소 ID `1443655041`, 소유자 유형 Organization |
| 연결 | 조직 이전 후 공식 App 허용으로 API·Git 접근 복구. 현재 연결의 admin·push·pull과 정상 fetch/push 확인 |
| 기본 브랜치 | `develop`. 기존 Cloud 환경에 저장된 시작 ref까지 자동 변경되는 것은 아니므로 각자 확인 |
| 초기 도구 | [PR #4](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/4)로 작업별 worktree·사용자 설정·로컬 push 보호·PR 검사를 통합 |
| 역할과 순서 | [PR #5](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/5)로 교육 주도·행정예산 주도·전체관리자의 책임과 다섯 단계를 통합 |
| 중간점검 | [PR #6](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/6)으로 홈·참여·설계·개발 시작 안내와 로드맵/검색 최적화를 통합. 병합 `d0106a0`, 검증 head `642223fd`의 CI `41973858241`에서 타입·빌드와 총 288개 통과 |
| 게시 후보 | [PR #7](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/7)은 기존 중간점검 개선의 릴리스 준비 기록. 최신 포함 범위와 실제 통합·게시 여부는 해당 PR과 workflow 결과로 확인 |
| 개인 시작 환경 | `collab/OHJOOHEE/start`, `collab/wwemy28-dev/start`와 별도 로컬 worktree를 준비. 새 작업은 최신 origin/develop에서 새 작업명으로 생성 |
| 두 동업자의 GitHub 권한 | `wwemy28-dev`, `OHJOOHEE` 모두 조직 저장소 admin 확인. 조직 전체 Owner 초대 수락·정확한 역할은 별도 미검증 |
| 각자의 Codex | 본인 계정의 조직 저장소 조회·Cloud clone/fetch·개인 작업 push·PR 확인이 각각 필요. ChatGPT 프로젝트 공유만으로 개인 실행 환경이 자동 생성되지는 않음 |
| 서버 보호 | 미적용. 준비한 ruleset은 비공개 조직 저장소의 지원 요금제 확인 필요. 결제·공개 전환 미실행. 로컬 훅은 우회 가능 |

현재 GitHub 연결이 정상인 점과 각 개인 계정의 미검증 항목을 구분합니다. 과거 App 설치 오류·404·403을 현재 차단 상태로 재사용하지 않습니다. 최고 권한 부여와 승인된 범위의 재게시 승인을 반복해서 요청하지 않습니다. 역할은 [TEAM-ROLES.md](TEAM-ROLES.md), 작업 순서는 [NEXT-WORK.md](NEXT-WORK.md)를 따릅니다.

## 반복 중단 개선과 고정 배포 경로

| 항목 | 실제 상태와 완료 조건 |
| --- | --- |
| 현재 정책 | AGENTS.md를 현재 승인·보호 원칙 하나로 정리. 과거 merge 금지·work_proxy 전용 문장을 현재 요청 위에 다시 적용하지 않음 |
| 기존 Sites 인증 | 공식 work_proxy 또는 공식 단기 토큰을 지원 절차로 사용. 단기 토큰은 메모리·공식 helper stdin에서만 취급. 방식 이름 때문에 동일 게시 승인을 재요청하지 않음 |
| 고정 실행 | `.github/workflows/publish.yml`의 Publish website와 `scripts/release.mjs`, `config/deployment.json`으로 정의. 개인 환경의 Sites helper와 세션 인증을 장기 의존성에서 제외 |
| 초기 자동 시작 | `DEPLOYMENT_ENABLED` 미등록/false이면 release push는 연결 대기만 기록하고 네트워크·검사·게시를 하지 않음. 준비 전 실패 반복을 피하며 배포 성공으로 보지 않음 |
| 최초 준비 | 사용자가 Cloudflare 계정 없음 확인. 무료 자가 가입·이메일 확인·로그인과 해당 계정 Pages Edit 토큰 생성이 필요. 플러그인 연결은 확인되지 않음 |
| GitHub 설정 | Secret `CLOUDFLARE_API_TOKEN` 1개, 연결 Variables 4개. 최초 setup·새 주소·로그인 점검 후 다섯 번째 Variable `DEPLOYMENT_ENABLED=true`로 자동 시작 활성화. 실제 등록은 미완료 |
| 프로젝트 생성 | release/production에서 operation setup을 최초 한 번 실행. 지정 계정의 정확한 404일 때만 Direct Upload 프로젝트 생성, 기존 대상이 다르면 중단. 아직 실제 프로젝트 생성 미실시 |
| 배포 절차 | 준비 확인 → 같은 커밋 검사 → 승인 DB 설정 빌드 → 업로드 직전 최신 HEAD 확인 → 단일 직렬 게시 → 실제 release.json SHA/asset hash 확인·기록. 현재 원격 게시 미검증 |
| 복구 절차 | 이전 성공 production deployment ID를 수동 rollback에 입력. 게시와 같은 실행 잠금·대상 검증·결과 기록. 실제 복구 미검증 |
| 자동화 활성화 | 코드 구현·로컬/모의 검사와 실제 운영 활성화는 다름. 첫 게시·주소·로그인·공유·복구를 확인한 결과를 각각 기록한 뒤 실제 완료로 변경 |

무료 계정·Pages 무료 범위로 시작하도록 안내하며 이번 작업에서 요금제·결제·도메인을 변경하지 않습니다. GitHub 비공개 Free의 Environment 승인 기능에 의존하지 않고 Repository Secrets/Variables를 사용합니다. 실제 자동화 검사 결과는 이번 변경 PR의 최종 커밋을 기준으로 확인합니다.

## 기존 주소와 개발 DB·앱

| 항목 | 확인 결과 |
| --- | --- |
| 기존 공개 사이트 | https://hwasun-admin-review-20261103.parkjuha.chatgpt.site · 버전 7 · public · Site ID `appgprj_6ae94f0251048191b9645ccf5f5eca2d` 유지 |
| 기존 배포 기준 | GitHub `5fd7a20633c80eefb9b7834cd22603b79d75a864`, Sites source `1920c419dc3b4c0e64a98bc1fe02e38bacb8c476`. 중간점검 개선이 이 주소에 게시됐다고 설명하지 않음 |
| 새 Cloudflare 주소 | 미생성·미확인. 최초 setup의 실제 응답에서 확인하며 기존 chatgpt.site 주소를 그대로 이전할 수는 없음. 시험·전환 전 기존 사이트 삭제/공개범위 변경 없음 |
| 새 주소의 Auth | 새 root URL을 승인 개발 DB의 Redirect URLs에 정확히 추가하고 기존 Site URL은 운영 전환 전 유지해야 함. 이번 소스 변경에서 외부 Auth/DB 설정을 변경하지 않음 |
| 기존 Sites 권한 | 두 이메일은 외부 viewer. 편집·배포 권한 미부여. 같은 workspace의 실제 계정 구성과 서비스 지원 범위는 별도 |
| 개발 DB | 승인된 hwasun-admin-dev (`gbqmrsyjxdoyusfcjlna`)만 대상. Supabase 조직 hwasun-admin은 Free |
| 앱 최고 역할 | 마지막 자격 조회에서 두 대상 이메일 모두 부여 조건 미충족, 프로젝트 역할 `[]`. 실제 가입·이메일 확인·정확한 프로젝트 확인 후 적용 필요 |
| 역할 부여 준비 | `scripts/grant-team-coordinators.sql` 준비, 기본 ROLLBACK. 실제 원격 역할 부여 미실행 |
| 실제 공동 이용 | 첫 가입 이메일·로그인과 독립 계정 두 명의 저장·재조회·권한 경계는 미검증. 모의 인증과 공개 Auth 설정 API 성공으로 대체하지 않음 |
| 업무 기능 | 교육일지 샘플·가상 결재와 개발 협업 기능. 교육·예산의 실제 운영 백엔드·사진 저장·송금 기능은 완성되지 않음 |

GitHub admin/Owner, Cloudflare 계정 권한, 기존 Sites editor, Supabase 조직 Owner와 앱 coordinator는 별도입니다. GitHub에서 파이프라인을 실행할 수 있다는 사실이 내부 교육생 자료 열람권한을 주지 않습니다. [최고 권한 안내](OWNER-ACCESS.md)의 실제 계정 확인도 별도로 진행합니다.

## 다음 순서

1. 자동화 변경을 검사·검토해 develop과 release/production에 통합합니다. 초기 자동 실행은 연결 대기이며 실제 게시가 아닙니다.
2. 계정 소유자가 Cloudflare 무료 가입·로그인, Pages Edit 토큰과 GitHub Secret 1개·연결 Variables 4개를 한 번 등록합니다. 값은 채팅으로 전달하지 않습니다.
3. Publish website에서 release/production·setup을 수동 실행해 첫 프로젝트·검사·시험 게시와 버전 기록을 확인합니다.
4. 새 주소 root의 Auth Redirect URL과 첫 로그인 흐름을 확인한 뒤 DEPLOYMENT_ENABLED=true를 등록합니다. 독립 계정 공유·실제 복구 검증을 계속 기록하며 남은 항목을 완료로 가정하지 않습니다.
5. 이후 릴리스 PR 병합으로 자동 게시하고 교육·행정 담당자가 결과를 확인합니다. 각자의 Codex 작업, 실제 앱 계정 역할과 교육·예산 첫 흐름 구현은 병행합니다.

## 백업과 재현

- 초기 공동개발 CI: PR #4 head `512ec867`, 실행 `41967784841`, 총 284개 통과.
- 중간점검 CI: PR #6 head `642223fd`, 실행 `41973858241`, 총 288개 통과. 실제 계정 검증을 대신하지 않음.
- 이전 전 원격 7개 ref 백업: `/workspace/artifacts/hwasun-before-transfer.bundle`.
- 중간점검 소스·패치·bundle·측정·상태: `/workspace/artifacts/hwasun-midpoint-*`.
- 별도 worktree는 상대방의 개인 Cloud 계정에 폴더 접근권한을 부여한 것이 아닙니다.
- 복구 파일과 과거 원격 활성화 기록은 [RESTORE.md](RESTORE.md)를 참고하되 실제 사이트 게시·서비스 권한의 최신 기준은 이 문서와 workflow 결과입니다.
