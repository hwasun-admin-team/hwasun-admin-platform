# 통합과 배포 운영 절차

장기 게시 경로는 **GitHub Actions → Cloudflare Pages Direct Upload**입니다. 기존 Sites 주소는 유지하고 새 시험 주소에서 검증합니다. 현재 Cloudflare 계정 연결·첫 원격 게시·실제 복구 검증은 미완료입니다. 최초 한 번의 계정·설정 등록과 실행법은 [DEPLOYMENT-SETUP.md](DEPLOYMENT-SETUP.md)를 따릅니다. 현재 정책은 [AGENTS.md](../../AGENTS.md) 한 곳이며 과거 승인·금지 문장을 다시 적용하지 않습니다.

## 개발·통합·운영 판단

각 작업은 개인 브랜치와 별도 디렉터리에서 진행합니다. 편집 책임자·검토자·수정 범위·완료 조건을 먼저 정합니다. 일반 기능은 동업자 상호 검토와 검사 후 `develop`에 통합하고, 공통 정책·분야 간 이견은 전체관리자가 조율합니다. 교육·예산 주도 분야는 수정 권한의 제한이 아닙니다. 상세 책임은 [역할 안내](TEAM-ROLES.md)와 [다음 작업](NEXT-WORK.md)을 봅니다.

공통 모델·인증·DB·큰 공통 화면을 동시에 바꿀 때 먼저 변경 순서를 조율합니다. 로컬 훅은 실수 방지이며 서버의 강제 보호를 대신하지 않습니다. 서버 보호가 미적용이면 그 상태를 기록합니다. 검사·개발 통합·릴리스 준비·실제 게시·실계정 검증은 각각 구분합니다.

## 고정 배포 경로

- 대상 저장소: `hwasun-admin-team/hwasun-admin-platform`.
- 게시 브랜치: `release/production`.
- 자동화: `.github/workflows/publish.yml`의 **Publish website**.
- 대상·도구 기준: `config/deployment.json`, `scripts/release.mjs`.
- 게시 방식: Cloudflare Pages **Direct Upload**. Git 자동 배포를 별도로 연결하지 않습니다.
- 인증: Repository Secret `CLOUDFLARE_API_TOKEN`. 대상과 공개 클라이언트 설정은 Repository Variables 네 개로, 자동 시작은 다섯 번째 Variable `DEPLOYMENT_ENABLED`로 제공합니다. 처음에는 미등록/false로 두고 최초 setup·새 주소·로그인 점검 후 true로 켭니다. 무료 비공개 저장소에서 지원 여부가 다른 Environment 승인 게이트에 의존하지 않습니다.

개인 Codex 환경에 Sites helper가 있는지, 어떤 세션 인증 방식이 반환되는지가 장기 배포의 선행 조건이 되지 않게 합니다. 기존 Sites 게시가 필요한 경우에는 공식 도구의 지원 인증·helper를 쓰되, 단기 토큰이라는 이유만으로 동일 게시 승인을 반복하지 않습니다. 공식 준비가 없는 환경에서 경로 추측이나 임의 API·브라우저 우회를 반복하지 않습니다.

## 빌드 설정과 게시 전 확인

앱은 Vite 정적 빌드입니다. `VITE_SUPABASE_URL`과 `VITE_SUPABASE_PUBLISHABLE_KEY`를 **빌드 시점**에 넣어야 합니다. 승인된 개발 DB는 `gbqmrsyjxdoyusfcjlna`이며 공개 publishable/anon 키만 허용합니다. service_role·secret 키나 다른 프로젝트를 넣지 않습니다.

현재 PR CI는 설정 없는 가상·차단 회귀를 의도적으로 검사합니다. 그 빌드 산출물을 실제 연결 사이트에 그대로 게시하지 않습니다. 게시 작업은 설정·대상·공개 Auth 연결을 먼저 확인하고 같은 릴리스 커밋의 검사를 통과한 뒤 공개 설정을 넣어 별도 빌드합니다. 빌드 후 runtime 변수만 추가해 이미 만들어진 자산을 바꿀 수는 없습니다.

게시가 포함된 작업은 초기에 준비 상태를 확인합니다. 누락 조건은 한 번에 모아 기록하고 독립적인 소스 개선·검사는 계속합니다. Secret·인증정보를 채팅·소스·명령 인자·로그·산출물에 남기지 않으며 .env/인증파일을 커밋하지 않습니다.

## 릴리스 한 번의 순서

1. `develop`의 대상 범위와 완료 기준·제한을 정리합니다. 교육·행정 연결, DB 변경 여부, 복구할 이전 버전을 확인합니다.
2. `develop` → `release/production` PR을 검사·상호 검토 후 병합합니다. 최초 연결 전에는 [setup 절차](DEPLOYMENT-SETUP.md)를 먼저 준비합니다.
3. `DEPLOYMENT_ENABLED=true`일 때 병합 push가 **Publish website**의 게시 경로를 시작합니다. 처음 연결 전이나 스위치가 꺼진 동안에는 연결 대기만 기록하고 네트워크 접근·검사·게시를 하지 않습니다. 활성화 후에는 고정 실행 환경에서 준비 확인, 같은 커밋의 자동 검사, 승인된 DB 설정을 넣은 빌드가 이어집니다.
4. 업로드 직전에 현재 `release/production` HEAD를 다시 확인합니다. 다른 릴리스가 앞서 갔다면 오래된 실행은 중단하며 새 버전을 덮지 않습니다.
5. 단일 게시 잠금 아래 Direct Upload하고 실제 production의 `release.json`에서 저장소·SHA·승인 DB·asset hash가 대상과 일치하는지 확인합니다. 게시와 복구는 같은 잠금을 쓰며 진행 중 업로드를 취소하지 않습니다.
6. Actions Summary와 `deployment-record-…` 산출물에서 URL·source SHA·deployment ID·asset hash·이전 성공 배포를 확인합니다. 실패·미확인을 완료로 기록하지 않습니다.
7. 교육·행정 담당자가 실제 주소의 관련 흐름을 확인하고 전체관리자가 운영 준비를 종합합니다. 실제 계정 로그인·자료 공유는 별도 확인하며 자동 검사로 대체하지 않습니다.

초기 setup·새 주소·로그인 점검 후 `DEPLOYMENT_ENABLED=true`를 한 번 등록하면 평소 작업은 릴리스 PR 병합으로 게시를 시작합니다. 활성화 값만으로 실제 게시·공동 자료 검증이 완료된 것은 아닙니다. 별도 수동 게시가 필요하면 **Actions → Publish website → Run workflow**, 브랜치 `release/production`, operation `check` 또는 `deploy`를 사용합니다. 처음 프로젝트를 준비할 때만 `setup`을 선택합니다. 같은 대상을 재게시할 때 권한 승인을 다시 요청하지 않습니다.

## 복구와 기록

직전 성공 배포 ID를 해당 실행 Summary 또는 `deployment-record-…`에서 확인합니다. 수동 **Run workflow → `release/production` → `rollback`**을 선택하고 `deployment_id`에 이전 성공 Cloudflare production ID를 입력합니다. 같은 계정·프로젝트·성공 상태·기록된 SHA와 공개 버전을 확인한 뒤 복구하고 `rollback-record-…`에 결과를 남깁니다. 최초 게시 전에는 Cloudflare 복구 대상이 없습니다.

게시 전 상태 기록은 30일, 게시·복구 결과 산출물은 90일 보관하도록 정의합니다. 필요한 릴리스 기록은 만료 전에 저장소의 검토 가능한 기록으로 남기되 비밀값을 넣지 않습니다. 프런트엔드 복구는 DB 자료·스키마 복구와 다릅니다. DB 변경은 별도의 마이그레이션·보존·복구 계획으로 다룹니다.

## 기존 Sites 주소와 새 주소의 전환

마지막으로 확인한 기존 Sites 공개 버전은 7입니다.

- 주소: https://hwasun-admin-review-20261103.parkjuha.chatgpt.site
- Site ID: `appgprj_6ae94f0251048191b9645ccf5f5eca2d`
- GitHub 원본: `5fd7a20633c80eefb9b7834cd22603b79d75a864`
- Sites source: `1920c419dc3b4c0e64a98bc1fe02e38bacb8c476`

새 Cloudflare 주소에서 검증하기 전에는 기존 Sites를 삭제·재설정하거나 공개 범위를 바꾸지 않습니다. 기존 `chatgpt.site` 주소를 Cloudflare에 그대로 사용할 수는 없습니다. 새 주소 root를 Supabase Redirect URLs에 정확하게 추가하고 첫 가입 이메일·로그인·독립 계정 공유를 확인합니다. 기존 Site URL은 실제 운영 전환 판단 전 유지합니다. 이번 자동화 소스 변경은 원격 Auth/DB 설정을 변경하지 않습니다.

GitHub 저장소 관리 권한, Cloudflare 계정 권한, 기존 Sites editor, Supabase 조직 Owner와 앱 내부 역할은 각각 다릅니다. 저장소 관리자는 설정된 파이프라인을 각자 실행할 수 있지만 이것이 앱 자료 접근이나 Cloudflare 로그인 공유를 뜻하지 않습니다. [설정 상태](SETUP-STATUS.md)에 실제 확인 범위를 기록합니다.
