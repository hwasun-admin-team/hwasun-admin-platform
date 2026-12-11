# 기존 Sites에 배포하는 간단한 절차

2026-11-11 이후 검사·게시에는 [변경 규모에 맞춘 최적화 절차](DELIVERY-OPTIMIZATION.md)를 함께 적용합니다. 동일 검증 소스의 전체 검사를 릴리스마다 반복하지 않고, 게시 준비는 `sites:prepare-release`로 묶습니다. 실제 게시 권한·네이티브 저장·게시 결과 확인은 유지합니다.

2026-11-05 최신 사용자 지시를 기준으로 합니다. **새 서비스 계정을 만들지 않고 현재 Sites 사이트에 개선본을 계속 게시합니다.** Cloudflare 계정 가입, 별도 Pages 프로젝트, GitHub의 Cloudflare Secret/Variables, `DEPLOYMENT_ENABLED` 설정은 필요하지 않습니다. 과거 Cloudflare 배포 제안은 현재 경로가 아닙니다.

## 사용할 사이트

- 공개 주소: https://hwasun-admin-review-20261103.parkjuha.chatgpt.site
- Site ID: `appgprj_6ae94f0251048191b9645ccf5f5eca2d`
- 공개 범위: 현재 `public` 유지.
- 소스 저장소: `hwasun-admin-team/hwasun-admin-platform`.
- 개발·릴리스 경로: 개인 작업 브랜치 → `develop` → `release/production`.

**2026-11-05 20:47 KST(11:47 UTC) 회복점검의 증거:** 당시 공개 Sites 버전 8의 게시 deployment `appgdep_6aec6cd7e24c8191bfa080d0a90f2823`가 succeeded였고 기존 URL·public 범위를 유지했습니다. 표준 Git 소스 접근·정상 push, 승인된 공개 DB 설정 빌드, 네이티브 저장·게시 경로를 실제로 사용했으며 새 계정은 만들지 않았습니다. 소스·저장 버전·archive 증거는 [시점별 기록](SETUP-STATUS.md)에 보존합니다. 이 버전 번호는 상시 최신 상태를 뜻하지 않으며, 이후 상태는 네이티브 Sites와 최종 PR의 실제 게시 결과, [연속 개선 기록](CONTINUATION-LOG.md)을 따릅니다.

교육·예산의 새 가상 작업실 구현은 후속 소스에 포함된 게시 대상입니다. 회복점검의 버전 8 범위와 후속 소스·실제 게시를 구분하고, 준비·GitHub 통합만으로 공개됐다고 설명하지 않습니다. 사이트를 새로 만들거나 주소·공개 범위를 바꾸지 않습니다.

## 사용자가 평소 할 일

자동 검사를 통과한 변경을 기존 사이트에 올릴 때 에이전트에게 **“검사 통과한 이번 버전을 기존 사이트에 배포하고 결과를 확인해 주세요”**라고 한 번 요청합니다. 이미 승인된 개선·후속 게시 범위 안에서는 소스 준비부터 빌드·저장·게시·결과 확인까지 이어서 진행하며, 같은 사이트 게시 권한이나 일상적인 인증 갱신 승인을 반복해서 묻지 않습니다.

사용자가 토큰·비밀번호·키를 채팅에 보내거나 별도 호스팅 계정을 준비할 필요는 없습니다. 실제 서비스 로그인이 필요한 경우에만 해당 공식 로그인 화면에서 본인이 인증합니다. 일반 GitHub 조회 플러그인이나 다른 사람의 계정 공유로 대신하지 않습니다.

## GitHub 검사는 자동, 실제 Sites 게시는 별도

GitHub의 PR·릴리스 검사는 변경 버전을 확인하고 게시 대기 산출물을 남깁니다. **PR 병합이나 GitHub Actions 성공만으로 Sites 사이트가 자동 갱신되지는 않습니다.** 게시 대기 기록에 담긴 정확한 GitHub SHA와 검사 결과를 기준으로 에이전트가 아래 Sites 절차를 실행합니다.

현재 경로는 GitHub 검사·기록과 Sites의 네이티브 저장·게시 도구를 연결한 절차입니다. 계정 연결 없는 외부 서버가 Sites 게시 권한을 가진 것처럼 설명하거나 완전 무인 배포가 검증됐다고 표시하지 않습니다.

## 공동개발자에게 Sites 접근이 없을 때

Sites 404는 해당 연결의 게시 경로를 막지만, 정상 접근 가능한 GitHub의 수정·검사까지 막지 않습니다. [공동개발자 프롬프트](CONTRIBUTOR-PROMPT.md)를 사용해 GitHub 작업과 게시를 분리합니다. 외부 viewer를 editor로 간주하거나 다른 사람의 인증값을 전달하지 않습니다.

릴리스 CI는 `scripts/sites-handoff.mjs`로 schemaVersion 2의 대기 기록을 만듭니다. 정확한 SHA·트리·release ref·CI run/attempt·요청자를 보존하고, 검토와 native Sites 권한은 미확인, 게시는 미시작으로 표시합니다. 다른 대상·개발 브랜치·실패/취소/건너뛴 검사·변경된 checkout은 거부합니다. 기록만 신뢰하지 않고 원격의 실제 CI 결과와 현재 릴리스 SHA, 사용자 승인 범위, 본인 Sites 역할을 확인합니다. 게시 자동화나 주석 처리 봇을 활성화한 것은 아닙니다.

## 에이전트가 실행할 배포 순서

1. **대상·버전 확인:** 기존 Site의 ID·URL·public 범위, 마지막 성공 버전, 게시할 GitHub SHA와 검사 결과를 확인합니다. 진행 중인 다른 게시가 있으면 먼저 결과를 확인하고 순서를 맞춥니다.
2. **기존 Sites 소스 열기:** 네이티브 `create_source_repository_write_credential`로 이 Site의 단기 소스 접근을 받습니다. `scripts/sites-source.mjs`가 표준 Git으로 고정된 기존 mirror를 정상 clone/fetch합니다. 다른 저장소·Site·브랜치에 자격증명을 재사용하지 않습니다.
3. **검증한 소스 반영:** 해당 GitHub 커밋의 파일을 Sites checkout에 반영하고 `.openai/hosting.json`의 기존 Site ID를 보존합니다. 두 소스의 파일·트리를 비교합니다. Git 이력은 서로 다를 수 있으므로 GitHub SHA와 Sites mirror SHA를 각각 기록합니다.
4. **연결된 빌드 준비:** 승인된 `hwasun-admin-dev`의 공개 클라이언트 설정을 네이티브 연결에서 확인해 빌드 입력으로 전달합니다. DB 설정 없는 검사용 빌드를 연결 사이트에 덮어 게시하지 않습니다.
5. **mirror 정상 커밋·push와 패키징:** 기존 mirror 이력을 유지하고 정상 커밋·fast-forward push를 합니다. `scripts/sites-package.mjs`로 호스팅 manifest와 빌드된 `dist`를 포함한 로컬 tar 아카이브를 준비하고 절대 경로를 기록합니다. 저장에 사용할 Sites SHA는 실제 push된 mirror HEAD여야 합니다.
6. **저장·게시:** 네이티브 `save_site_version`에 정확한 Sites SHA와 일치하는 로컬 archive를 전달해 버전을 저장합니다. 기존 사이트는 public이므로 그 저장 버전을 `deploy_site_version`으로 게시합니다. 저장 성공은 게시 성공과 다릅니다.
7. **결과·실제 주소 확인:** 반환된 deployment ID로 진행 상태를 확인하고 terminal success와 기존 URL을 확인합니다. 이후 해당 화면의 실제 검증 결과·남은 제한과 복구할 이전 저장 버전을 기록합니다.

게시 패키징에는 `--github-sha <검사한 릴리스의 40자리 SHA>`를 함께 지정합니다. 해당 GitHub commit 객체를 mirror에 가져온 상태에서 packager가 Sites HEAD와 파일 트리를 대조하고, 일치할 때만 공개 `dist/release.json`에 두 SHA·트리·패키징 시각·모듈 entry 경로를 기록합니다. 키·인증정보·회원 자료는 이 기록에 넣지 않습니다. 이전의 `--archive` 단독 호출도 지원하지만 GitHub 비교 정보는 `null`로 남겨 반영 여부를 추정하지 않습니다. 사이트 하단의 ‘게시본 확인’은 이 기록과 현재 탭의 스크립트 경로를 대조하는 보조 기능이며 실제 게시 성공은 네이티브 배포 결과로 확인합니다.

표준 Git과 tar 경로는 현재 네이티브 도구의 계약을 구현한 저장소 도구입니다. `sites-source.mjs`와 `sites-package.mjs`를 설치된 **공식 Sites helper**라고 부르지 않습니다. 공식 helper 파일의 유무와 현재 지원되는 표준 소스·아카이브 계약을 혼동해 준비 가능한 게시를 반복해서 멈추지 않습니다.

## 인증과 공개 DB 설정 취급

- 소스 자격증명은 네이티브 도구가 발급한 단기 값만 세션 메모리에 보관합니다. runner의 **숨김 stdin**으로 전달하고 인증 헤더는 필요한 자식 Git 프로세스 환경에만 넣습니다.
- 자격증명을 명령 인자·파일·Git config·원격 URL·로그·산출물·채팅 출력에 기록하지 않습니다. 도구 응답을 통째로 출력하지 않습니다. work_proxy 방식이면 토큰이나 인증 헤더를 덧붙이지 않습니다.
- 만료된 동일 Site 자격증명은 공식 도구에서 다시 받고 같은 단계부터 이어갑니다. 인증 방식 이름만으로 같은 게시 승인을 재요청하지 않습니다.
- Vite는 `VITE_SUPABASE_URL`과 `VITE_SUPABASE_PUBLISHABLE_KEY`를 **빌드 시점**에 읽습니다. 대상은 `https://gbqmrsyjxdoyusfcjlna.supabase.co`이며 이 프로젝트의 공개 publishable/anon 설정만 사용합니다. service_role·secret 키나 다른 DB 설정을 넣지 않습니다.
- 공개 설정은 허용된 네이티브 연결에서 확인해 빌드 stdin으로 전달합니다. 사용자에게 값을 채팅으로 요청하거나 다른 사람의 .env/인증파일을 복사하지 않습니다.

같은 주소를 유지하므로 새 호스팅 주소 전환이나 새 Redirect URL 등록이 이번 경로의 선행 조건은 아닙니다. 실제 이메일 확인·로그인·프로젝트 참여·독립 계정 간 공유와 필요한 권한은 별도로 확인합니다. 공개 설정으로 빌드했다는 사실이나 인증 모의시험은 실계정 검증을 대신하지 않습니다.

## 기록과 복구

게시 기록에는 GitHub SHA, Sites mirror SHA, 소스 일치 확인, 저장 버전 ID·번호, deployment ID, 실제 URL·성공 상태, 검사 결과·미검증 항목과 이전 성공 저장 버전을 남깁니다. 로컬 압축 archive와 네이티브 저장 과정의 canonical tar는 표현 형식이 달라 해시가 다를 수 있으므로 형식과 해시를 각각 기록합니다. 인증정보나 실제 개인정보는 넣지 않습니다.

복구가 필요하면 같은 Site의 **이전 성공 saved Sites version ID**를 확인하고 네이티브 `deploy_site_version`으로 그 버전을 재게시합니다. 진행 중인 다른 게시와 겹치지 않게 순서를 맞추고 결과를 확인합니다. 이전 버전 조회·선택만으로 복구가 완료됐다고 표시하지 않습니다. 프런트엔드 버전 복구는 DB 자료·스키마 복구가 아닙니다.

이번에 준비 중인 교육·예산 작업 화면은 가상자료를 브라우저에 보관하는 체험 범위입니다. 실제 교육일지·예산 DB 연결이나 기관 운영 완료와 구분합니다. 상세 운영 원칙은 [OPERATIONS.md](OPERATIONS.md), 마지막으로 확인한 적용 상태는 [SETUP-STATUS.md](SETUP-STATUS.md)를 따릅니다.
