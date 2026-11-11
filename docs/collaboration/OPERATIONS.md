# 통합과 기존 Sites 배포 운영 절차

2026-11-11 이후 검사·게시에는 [변경 규모에 맞춘 최적화 절차](DELIVERY-OPTIMIZATION.md)를 함께 적용합니다. 동일 검증 소스의 전체 검사를 릴리스마다 반복하지 않고, 게시 준비는 `sites:prepare-release`로 묶습니다. 실제 게시 권한·네이티브 저장·게시 결과 확인은 유지합니다.

최신 사용자 지시는 **새 계정 없이 기존 Sites에 실제 개선본을 계속 게시**하는 것입니다. Cloudflare 계정·Pages 프로젝트·배포 Secret·활성화 Variable을 새로 준비하는 절차는 사용하지 않습니다. 현재 기준은 [AGENTS.md](../../AGENTS.md) 한 곳이며 이전 경로·승인 문장을 현재 지시 위에 다시 적용하지 않습니다. 간단한 요청 방법과 배포 순서는 [DEPLOYMENT-SETUP.md](DEPLOYMENT-SETUP.md)를 따릅니다.

## 개발·검토와 게시의 구분

새 작업은 최신 origin/develop에서 개인 브랜치와 별도 디렉터리로 시작합니다. 편집 책임자·검토자·수정 범위·완료 조건을 정하고, 일반 기능은 동업자 상호 검토와 검사 후 통합합니다. 공통 정책·분야 간 이견은 전체관리자가 조율합니다. 교육·예산 주도 분야는 수정 권한의 제한이 아닙니다. [역할](TEAM-ROLES.md)과 [작업 순서](NEXT-WORK.md)를 봅니다.

GitHub PR·릴리스 CI는 해당 커밋을 검사하고 게시 대기 기록을 남깁니다. 검사 성공, develop 통합, release/production 반영, Sites 버전 저장, 실제 게시 성공과 실계정 검증을 각각 구분합니다. **GitHub merge만으로 기존 사이트가 자동 게시된다고 설명하지 않습니다.** 검사된 버전의 게시 요청을 받으면 에이전트가 소스 준비부터 네이티브 Sites 도구의 저장·게시·결과 확인까지 이어서 진행합니다.

## 기존 대상 유지

- GitHub 저장소: `hwasun-admin-team/hwasun-admin-platform`.
- 개발·릴리스 경로: 개인 작업 브랜치 → `develop` → `release/production`.
- 기존 공개 주소: https://hwasun-admin-review-20261103.parkjuha.chatgpt.site
- Site ID: `appgprj_6ae94f0251048191b9645ccf5f5eca2d`.
- 호스팅 manifest: `.openai/hosting.json`, static directory `dist`.
- 공개 범위: 기존 public 유지. 신규 사이트 생성·주소·도메인·요금제·공개 범위 변경은 수행하지 않습니다.

다음은 **2026-11-05 20:47 KST(11:47 UTC) 회복점검 당시의 실제 버전 8 게시 증거**입니다. saved version `appgprj_6ae94f0251048191b9645ccf5f5eca2d~appgver_364815f43b648191afc764ff569f739e`의 게시 deployment `appgdep_6aec6cd7e24c8191bfa080d0a90f2823`가 succeeded로 확인됐습니다. GitHub 소스 `6a39b13c14073c744d2de0d15f1d2ac6ad328be9`와 Sites mirror `e0a2e916e9700a482ee918221ee73fa83b26bf03`의 트리가 일치했고 기존 URL·public 범위를 유지했습니다. 이 기록이 이후에도 최신 공개 버전을 뜻하지는 않습니다. 이후 상태는 네이티브 Sites와 최종 PR의 실제 게시 결과, [연속 개선 기록](CONTINUATION-LOG.md)을 기준으로 확인합니다.

교육·예산의 새 가상 작업실 구현은 회복점검 이후의 후속 소스·게시 대상입니다. 회복점검 당시의 포함 범위와 후속 구현·공개 여부를 구분하며 실제 게시 결과 전 번호를 미리 쓰지 않습니다.

이전 성공 버전 7의 GitHub 원본은 `5fd7a20633c80eefb9b7834cd22603b79d75a864`, Sites mirror는 `1920c419dc3b4c0e64a98bc1fe02e38bacb8c476`입니다. 이전 버전 복구가 필요하면 해당 saved version ID를 네이티브 버전 조회에서 확인해 사용합니다. 앞으로의 버전 번호는 실제 저장·게시 결과 전 미리 단정하지 않습니다.

## 소스·인증·빌드 계약

네이티브 도구에서 기존 Site의 단기 source credential을 받아 `scripts/sites-source.mjs`로 표준 Git clone/fetch·정상 push를 수행합니다. 이 runner는 저장소가 구현한 **호환 도구**이며 설치된 공식 Sites helper가 아닙니다. 허용된 Site·remote·mirror branch를 확인하고 기존 이력·origin을 보존합니다. mirror의 main은 GitHub main과 다른 저장소의 브랜치이며 GitHub main 이력을 바꾸는 작업이 아닙니다.

토큰은 세션 메모리 → 숨김 stdin → 필요한 자식 Git 환경으로만 전달합니다. 파일·명령 인자·Git config·원격 URL·로그·산출물에 기록하지 않으며 응답을 통째로 출력하지 않습니다. work_proxy와 공식 단기 토큰 모두 지원 계약에 맞게 사용합니다. 동일 대상의 인증 갱신·재게시 승인은 반복해서 요청하지 않습니다. 다른 Site·계정·DB로 인증을 우회하지 않습니다.

Vite의 공개 DB URL과 publishable/anon 설정은 빌드 시점에 주입합니다. 승인된 개발 DB `gbqmrsyjxdoyusfcjlna`의 공개 값만 네이티브 연결에서 확인하고 빌드 stdin으로 전달합니다. service_role·secret 키·다른 프로젝트 설정은 사용하지 않습니다. DB 설정 없는 검사 빌드를 실제 연결 사이트에 게시하거나 runtime 변수만 추가해 이미 만들어진 자산을 바꾸려 하지 않습니다.

## 릴리스 한 번의 순서

1. 게시할 GitHub SHA·범위·검사 결과·미완성 기능을 확정하고 기존 Site·공개 범위·진행 중 배포·복구 버전을 확인합니다. 공통 파일 변경은 먼저 통합 순서를 맞춥니다.
2. Site의 단기 소스 접근으로 별도 mirror checkout을 엽니다. 원격이 최신인지 확인하고 검증한 GitHub 소스를 반영합니다. 두 저장소의 SHA가 달라도 파일·트리가 일치해야 하며 각각의 SHA를 기록합니다.
3. 기존 hosting manifest를 보존하고 승인된 공개 DB 설정으로 검사·빌드합니다. 동작이나 대상이 바뀐 경우 필요한 검사를 수행하며 같은 소스에서 이미 통과한 검사는 이유 없이 반복하지 않습니다.
4. mirror에 정상 커밋·fast-forward push하고 원격 HEAD를 다시 확인합니다. 상대방의 최신 게시 소스를 강제로 덮거나 이력을 초기화하지 않습니다.
5. `scripts/sites-package.mjs`가 호스팅 manifest와 dist를 담은 로컬 tar를 준비합니다. 아카이브 절대 경로·해시와 실제 push된 Sites HEAD를 일치시킵니다. 저장이 완료되기 전 해당 archive를 바꾸지 않습니다.
6. 네이티브 `save_site_version`에 정확한 Sites SHA와 archive를 전달합니다. 반환된 saved version ID를 보존하고 public 사이트용 `deploy_site_version`으로 게시합니다. 같은 사이트에 게시 중인 다른 실행과 겹치지 않습니다.
7. 반환된 deployment ID의 진행 상태를 확인하고 terminal success와 기존 URL을 기록합니다. 진행·실패·미확인을 성공으로 보고하지 않습니다. 이후 실제 화면·로그인·관련 흐름의 확인 결과와 제한을 덧붙입니다.

세 사람 중 실제 Sites 권한이 확인된 한 명이 이번 게시를 실행합니다. GitHub 저장소 admin만으로 Sites 편집·배포 권한이 생기지는 않습니다. 에이전트는 진행 상태와 이미 받은 saved version/deployment ID를 이어 사용하며 성공한 단계를 이유 없이 처음부터 반복하지 않습니다. GitHub의 검사 직렬화가 수동 네이티브 게시까지 자동 잠근다고 가정하지 않습니다.

## 결과 기록과 이전 버전 복구

이 문서의 버전 번호와 증거는 시점별 기록이며 상시 갱신되는 대시보드가 아닙니다. 최신 게시 판단은 네이티브 결과와 최종 PR 기록을 따릅니다. 게시 후 문서 숫자를 맞추기 위해 같은 소스의 전체 검사·사이트 게시를 반복하지 않습니다.

배포 기록에는 GitHub SHA·Sites SHA·파일/트리 일치, 로컬 archive의 형식·해시와 네이티브 canonical archive 해시, saved version ID·번호, deployment ID, 실제 URL·상태, 수행한 검사·미실시·제한, 이전 성공 saved version ID를 남깁니다. 압축·canonical tar 변환으로 두 archive 해시가 다를 수 있으며 실제 파일·소스 검증 결과와 구분합니다. 비밀값·개인정보는 제외합니다. 네이티브 도구의 성공 결과와 실제 검증을 구분하고 자료 보관·권한·백업·지원 책임이 준비됐는지 전체관리자가 운영 전환을 판단합니다.

복구는 같은 Site의 이전 성공 저장 버전을 조회·확인한 뒤 해당 **saved version ID**를 네이티브 `deploy_site_version`에 지정해 재게시하는 작업입니다. 동일한 게시 순서와 상태 확인을 따릅니다. 복구할 버전을 선택하거나 명령을 시작한 것만으로 완료했다고 표시하지 않습니다. DB 자료·스키마 복구는 별도 마이그레이션·보존·복구 계획이 필요합니다.

## 실계정과 실제 업무 범위

같은 공개 주소를 유지하므로 새 호스팅 주소로 옮기거나 새 Auth Redirect URL을 등록할 필요는 없습니다. 다만 기존 주소의 실제 가입 이메일·확인·로그인, 프로젝트 membership·앱 역할, 독립된 두 계정의 공유·권한 경계는 별도로 확인합니다. 코드 관리 권한이나 공개 클라이언트 설정 확인으로 대신하지 않습니다.

교육·예산 작업 화면의 가상 입력·검토·출력·브라우저 저장과 공용 프로젝트 자료의 Supabase 저장을 구분합니다. 브라우저에 보관한 가상 기록은 다른 사용자에게 자동 공유되지 않으며 실제 교육일지·예산 DB나 기관 운영·송금 기능이 완성됐다는 뜻이 아닙니다. 마지막으로 확인한 상태는 [SETUP-STATUS.md](SETUP-STATUS.md)를 봅니다.
