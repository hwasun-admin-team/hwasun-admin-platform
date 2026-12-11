# 공동개발·기존 Sites 적용 상태

2026-11-05 사용자 지시와 회복점검의 시점별 기록입니다. **새 계정이나 외부 호스팅을 추가하지 않고 기존 Sites 주소에 실제 개선을 게시합니다.** Cloudflare 계정·Pages·Secret·`DEPLOYMENT_ENABLED`를 준비하는 제안은 사용하지 않습니다. **2026-11-05 20:47 KST(11:47 UTC) 회복점검에서 버전 8의 게시 succeeded를 확인한 증거**를 아래에 보존합니다. 이 번호를 이후에도 최신 공개 상태로 단정하지 않습니다. 이후 상태는 네이티브 Sites와 최종 PR의 실제 게시 결과, [연속 개선 기록](CONTINUATION-LOG.md)을 따릅니다. 소스 준비·검사·실제 게시·실계정 검증을 구분하며 후속 결과 전 버전 번호·SHA·deployment ID를 미리 쓰지 않습니다. 절차는 [DEPLOYMENT-SETUP.md](DEPLOYMENT-SETUP.md)와 [OPERATIONS.md](OPERATIONS.md)를 봅니다.

## 회복점검 증거와 유지할 게시 경로

| 항목 | 20:47 KST 회복점검 증거·후속 소스 범위 |
| --- | --- |
| 공개 사이트 | https://hwasun-admin-review-20261103.parkjuha.chatgpt.site · public · 회복점검 당시 버전 8. 이후 게시 상태는 네이티브 결과·최종 PR 기준 |
| 고정 Site ID | `appgprj_6ae94f0251048191b9645ccf5f5eca2d`. 신규 생성·주소·공개 범위 변경 없음 |
| 이전 성공 버전 7 · 복구 참고 | GitHub `5fd7a20633c80eefb9b7834cd22603b79d75a864`, Sites mirror `1920c419dc3b4c0e64a98bc1fe02e38bacb8c476` |
| GitHub 검사 | PR·릴리스 CI가 정확한 커밋을 검사하고 게시 대기 산출물을 제공. GitHub merge·workflow 성공만으로 기존 Sites 자동 게시가 되는 것은 아님 |
| 소스 접근 | 네이티브 단기 Bearer credential과 표준 Git clone·정상 mirror push를 실제 수행. 토큰은 세션 메모리·숨김 stdin·필요한 자식 Git 환경에만 전달 |
| 호환 runner | `scripts/sites-source.mjs`, `scripts/sites-package.mjs`로 지원되는 소스·tar archive 계약을 구현. 설치된 공식 Sites helper라고 설명하지 않음 |
| 빌드 설정 | 승인된 개발 DB의 공개 연결 설정을 확인해 빌드 stdin으로 전달하고 버전 8을 빌드. service_role·secret 키와 다른 DB 설정은 제외. 실계정 공유 검증을 대신하지 않음 |
| 패키징·저장 | 기존 hosting manifest와 dist를 포함한 로컬 tar 절대 경로, 실제 push된 Sites mirror HEAD로 native save_site_version 사용. GitHub SHA와 mirror SHA는 각각 기록 |
| 회복점검의 실제 게시 | 버전 8을 public용 native deploy_site_version으로 게시. deployment `appgdep_6aec6cd7e24c8191bfa080d0a90f2823` succeeded, 기존 URL·public 유지 확인 |
| 버전 8 저장 ID | `appgprj_6ae94f0251048191b9645ccf5f5eca2d~appgver_364815f43b648191afc764ff569f739e` |
| 버전 8 소스 | GitHub `6a39b13c14073c744d2de0d15f1d2ac6ad328be9`, Sites mirror `e0a2e916e9700a482ee918221ee73fa83b26bf03`. 두 소스 트리 일치 확인 |
| 버전 8 archive | 로컬 gzip SHA-256 `885e1618655f6859bef0bae31c6e6c7aea8a3cf6e2627d07ae21d9659d5bca00`, 네이티브 canonical tar SHA-256 `411137ea530acb7ff74ddc140f5e67cecef4a45673a9a8958548fee78a295e42`. 압축 해제·tar 표현 변환 차이를 각각 기록 |
| 복구 | 같은 Site의 이전 성공 saved version ID를 native deploy_site_version으로 재게시. 버전 선택만으로 복구 완료가 아니며 DB 자료 복구와는 별도 |
| 사용자 절차 | 검사·검토한 버전을 기존 사이트에 배포해 달라고 에이전트에 한 번 요청. 같은 대상 게시나 일상적 인증 갱신 승인을 반복하지 않음 |

과거 work_proxy 전용 제약이나 공식 helper 파일 부재를 이유로 현재 지원되는 표준 Git·아카이브 절차를 처음부터 다시 멈추지 않습니다. 인증 방식은 공식 도구의 지원 계약과 비밀 보호 원칙으로 다룹니다. 저장소 runner는 필요한 대상·이력·자격증명 전달을 확인하는 호환 구현이며 공식 helper를 설치했다고 주장하지 않습니다. 버전 8에서 표준 소스 접근·공개 설정 빌드·네이티브 저장·게시 경로를 실제 확인했습니다. 후속 게시도 GitHub/Sites SHA, saved version ID·번호, deployment ID·성공 상태·URL·남은 제한을 각각 기록합니다. 새 계정은 추가하지 않았으며 실계정 공유 검증은 별도입니다.

## GitHub와 공동개발

| 항목 | 확인 결과 |
| --- | --- |
| 저장소 | 비공개 [hwasun-admin-team/hwasun-admin-platform](https://github.com/hwasun-admin-team/hwasun-admin-platform), Organization 소유, 기존과 동일 ID `1443655041` |
| 연결 | 조직 이전 후 공식 App 허용으로 API·Git 접근 복구. 현재 연결의 admin·push·pull과 정상 fetch/push 확인 |
| 기본 브랜치 | develop. 기존 개인 Cloud 환경에 저장된 시작 ref는 각자 확인 |
| 초기 도구 | [PR #4](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/4)로 개인 worktree·사용자 설정·로컬 push 보호·PR 검사 통합 |
| 역할과 순서 | [PR #5](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/5)로 교육 주도·행정예산 주도·전체관리자와 다섯 단계 통합 |
| 중간점검 | [PR #6](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/6)으로 목적·역할·공개 설계·시작 안내와 로드맵/검색 최적화 통합. 당시 검증 head `642223fd`, CI `41973858241`에서 총 288개 통과 |
| 이후 배포 제안 | 외부 Cloudflare 경로를 준비했으나 사용자가 새 계정을 원하지 않아 현재 경로로 채택하지 않음. 해당 준비 기록을 실제 외부 게시 성공으로 해석하지 않음 |
| 후속 소스의 작업실 | 교육·예산의 새 가상 작업실 구현이 후속 소스·게시 대상에 포함됨. 회복점검 당시 범위와 구분하며 실제 공개 여부·최종 검사는 해당 head·CI·네이티브 게시 결과로 확인 |
| 개인 환경 | 두 동업자의 start 브랜치·별도 로컬 worktree 준비. 새 작업은 최신 origin/develop에서 새 작업명으로 생성. 개인 Cloud 계정에 같은 폴더가 자동 공유되는 것은 아님 |
| 두 사람 GitHub 권한 | wwemy28-dev·OHJOOHEE 모두 조직 저장소 admin 확인. 조직 전체 Owner의 정확한 활성 상태는 별도 미검증 |
| 개인 Codex 연결 | 본인 계정의 저장소 조회·clone/fetch·개인 push·PR을 각각 확인해야 함. ChatGPT 프로젝트 공유와 별개 |
| 서버 보호 | 미적용. 준비한 ruleset은 비공개 조직 저장소의 지원 요금제 확인 필요. 이번 작업에서 결제·공개 전환하지 않음. 로컬 훅은 우회 가능 |

과거 App 설치 실패·404·403을 현재 GitHub 차단 상태로 다시 안내하지 않습니다. 주도 분야는 수정 권한의 제한이 아니며 일반 기능은 검사한 뒤 통합하고, 공통 정책·분야 간 이견은 전체관리자가 조율합니다. 역할과 다음 작업은 [TEAM-ROLES.md](TEAM-ROLES.md), [NEXT-WORK.md](NEXT-WORK.md)를 따릅니다.

## 앱·개발 DB와 실제 공동 이용

| 항목 | 확인 결과·구분 |
| --- | --- |
| 승인 개발 DB | hwasun-admin-dev (`gbqmrsyjxdoyusfcjlna`)만 대상. 외부 운영 DB나 다른 프로젝트는 수정하지 않음 |
| 공용 프로젝트 자료 | 기존 Supabase 인증·membership·RLS 경로를 사용. 브라우저의 가상 업무 자료를 이 경로에 자동 업로드하지 않음 |
| 교육·예산 후속 화면 | 가상 입력·검토·재조회·출력과 브라우저 보관 흐름을 개선하는 범위. 실제 교육일지·예산 DB 연결이나 기관 운영 완료는 아님 |
| 브라우저 보관 | 해당 브라우저의 체험 자료이며 다른 참여자와 자동 공유되지 않음. 실제 교육생 정보·사진·비밀값을 넣지 않음 |
| 기존 Sites 권한 | 두 이메일은 마지막 확인에서 외부 viewer. 편집·배포 역할이 아님. 실제 같은 workspace 계정과 서비스 지원 역할을 따로 확인 |
| 앱 최고 역할 | 마지막 자격 조회에서 두 대상 이메일은 부여 조건 미충족, 프로젝트 역할 `[]`. 실제 가입·이메일 확인과 정확한 프로젝트 확인 후 적용 필요 |
| 역할 부여 준비 | scripts/grant-team-coordinators.sql 준비, 기본 ROLLBACK. 실제 원격 역할 부여 미실행 |
| 실계정 검증 | 실제 가입 이메일·확인·로그인, 독립된 두 계정의 공유·저장·재조회·권한 경계는 별도. 모의 검사나 공개 설정 조회로 완료 처리하지 않음 |
| 주소와 Auth | 기존 URL을 유지하므로 새 호스팅 주소 전환·새 Redirect URL 추가를 선행 조건으로 만들지 않음. 기존 주소의 실제 인증 흐름은 계속 점검 |
| 업무 범위 | 실제 사진 저장·운영 예산·송금 기능은 완성되지 않음. 교육일지와 예산의 작은 흐름을 각각 검증한 뒤 강사비 등으로 연결 |

GitHub admin/Owner, Sites editor, Supabase 조직 Owner와 앱 coordinator는 별도 권한입니다. 저장소나 소스 수정 권한만으로 교육생 자료 열람권한이 생기지 않습니다. [최고 권한 안내](OWNER-ACCESS.md)의 실제 계정 확인도 별도로 진행합니다.

## 이어서 할 일

1. 버전 8의 실제 게시 결과와 이전 성공 버전 7 참고를 보존합니다. 같은 사이트·공개 범위를 유지합니다.
2. 후속 소스에 포함된 교육·예산 가상 작업실의 최종 검사와 정확한 게시 소스를 확인합니다. 회복점검의 버전 8 기록을 최신 포함 범위로 재사용하지 않습니다.
3. 같은 표준 소스·공개 설정 빌드·네이티브 저장·게시 경로로 후속 개선을 게시하고 실제 버전·deployment 결과를 기록합니다. 준비·진행·실패 상태를 성공으로 안내하지 않습니다.
4. 후속 가상 흐름의 실제 주소 검토와 실계정 공유·필요 권한·실제 DB 업무 구현을 각각 이어 확인합니다.

이 문서는 시점별 증거 기록입니다. 백업·과거 복구는 [RESTORE.md](RESTORE.md)를 참고하고 최신 게시 판단은 네이티브 Sites와 최종 PR의 실제 결과를 따릅니다. 문서의 버전 숫자를 맞추기 위해 같은 소스의 전체 검사·게시를 반복하지 않습니다. 이전 외부 호스팅의 계정 가입·Secret 등록·활성화 작업을 반복하지 않습니다.
