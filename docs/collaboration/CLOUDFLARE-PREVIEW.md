# 각자의 AI에서 화면을 고치고 같은 프로젝트에 반영하기

## 현재 구현과 아직 필요한 연결

2026-11-08 사용자는 Cloudflare를 활용하고 계정 연결은 마지막에 하도록 선택했습니다. 이전의 Sites 게시 인계 흐름을 없애거나 기존 사이트를 이전하지 않고, **각자 Codex에서 직접 화면 주석 → 코드 수정 → 개인 브랜치 → 보호 미리보기 → PR 통합**하는 별도 개발 경로를 추가합니다. Cloudflare는 호스팅·Git 배포·접근 보호를 맡으며 Sites의 `Can edit` 권한이나 AI 모델을 제공하지 않습니다.

2026-11-09 사용자가 확인한 실제 Access 팀 도메인과 단일 앱 AUD를 아래 설정에 반영했습니다. 동일 앱의 기본·wildcard 호스트와 승인된 세 이메일 정책이 저장됐다는 확인을 받았지만, 이 코드 작업에서 실제 두 참여자의 로그인·주석·배포나 모든 호스트의 보호를 검증한 것은 아닙니다. 현재 프로젝트는 exit 1 상태이고 자동 배포는 중지된 것으로 전달받았습니다. 실제 보호 검증 전에는 빌드 잠금·자동 배포를 해제하지 않습니다.

## 참여자가 실제 사용하는 순서

1. 본인 계정의 Codex 데스크톱 앱에서 이 저장소를 엽니다. 최신 `develop`에서 개인 worktree와 `collab/<본인 GitHub계정>/<작업명>` 브랜치를 사용합니다. 기존 `team:worktree`·`team:hooks`를 그대로 사용합니다.
2. 최초 한 번 `npm ci`, 실행은 **`npm run dev:collab`**입니다. localhost에만 열리고 `.env`와 `VITE_*` 연결 값을 무시합니다. 다른 작업이 4173 포트를 쓰면 다음 사용 가능한 포트를 출력합니다. 창마다 출력된 주소를 사용합니다.
3. Codex 데스크톱의 **Browser**에서 출력된 localhost 주소를 엽니다. **Annotate**로 바꿀 요소나 영역을 짚고 댓글을 남긴 뒤 채팅에서 수정해 달라고 요청합니다. AI가 같은 작업 폴더의 코드를 수정하고 Vite가 화면을 갱신하므로 소유자에게 프롬프트를 복사해 전달하지 않습니다.
4. `npm run typecheck`, `npm test`, `npm run test:team`, `npm run test:cloudflare`, 관련 브라우저 검사를 수행하고 개인 브랜치를 push합니다. Cloudflare Git 연결을 완료한 뒤에는 해당 브랜치의 별도 preview 주소가 생성·갱신됩니다. Access 로그인 후 다른 참여자가 같은 변경 결과를 확인합니다.
5. `develop` 대상 PR에서 변경·검사·미검증 사항을 검토합니다. 승인된 통합 후 Cloudflare의 공통 개발 주소가 갱신됩니다. 이것은 **기존 Sites 운영 주소의 자동 변경이나 실제 업무 DB 배포가 아닙니다.** 기존 Sites의 릴리스 절차는 유지합니다.

Browser·Annotate는 Codex 데스크톱 기능입니다. CLI/IDE 확장이나 웹에서 같은 내장 Browser가 있다고 보장하지 않습니다. 계정 플랜·순차 적용에 따라 실제 이용 가능 여부를 확인합니다. 앱의 Local environment에서 Run action으로 위 npm 명령을 등록할 수 있지만 공식 문서에 없는 `.codex` 스키마를 추측하여 만들지 않습니다.

## 현재 연결값과 배포 전 보호 확인

새 계정·GitHub OAuth·지속 접근 권한은 별도 승인 범위입니다. 비밀번호·API 토큰·쿠키를 코드나 채팅에 넣지 않습니다. 이 구성에는 GitHub Secrets나 공유 배포 토큰을 미리 넣지 않습니다.

- Cloudflare **Pages Git integration**에서 `hwasun-admin-team/hwasun-admin-platform` 저장소 한 곳만 연결합니다.
- 확정 프로젝트명: `hwasun-admin-platform` (2026-11-09 사용자 확인). `wrangler.jsonc`의 `name`도 동일하게 유지합니다. Framework preset 없음, root `/`, build **`npm run cloudflare:build`**, output **`dist`**, Node **24.22.1** (`.node-version`), production branch **`develop`**.
- 설정 대상 기본 호스트는 `hwasun-admin-platform.pages.dev`, preview 호스트 범위는 `*.hwasun-admin-platform.pages.dev`입니다. 이는 확정 프로젝트명에 맞춘 설정값이며, 실제 배포 성공·주소 접근·Access 보호 검증을 대신하지 않습니다.
- Preview branch는 `collab/*`만 포함하고 과거 브랜치·fork 자동 게시를 열지 않습니다. 무료 빌드 횟수·파일 제한을 확인하며 유료 요금제로 자동 전환하지 않습니다.
- 첫 Git 연결 때 자동 빌드가 시작돼도 `CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED`가 없으면 산출물을 만들기 전에 실패하도록 잠갔습니다. 프로젝트 설정은 이 실패 뒤 진행합니다. 계정 없는 로컬·CI 검사는 `npm run cloudflare:check`로 `.cache/cloudflare-preview`에만 만들고 Pages 배포 폴더 `dist`와 분리합니다. 이 확인 변수는 검사 도구가 아니라 실제 설정 확인을 기록하는 운영자 표시입니다.
- 첫 성공 빌드에도 보호 Worker가 포함돼야 합니다. 일반 `npm run build` 결과를 이 프로젝트에 배포하지 않습니다. 설정이 비어 있으면 503이며 HTML·JS·CSS·WASM·편집기 경로 모두 막습니다.
- 현재는 **동일 Access 앱**에 `hwasun-admin-platform.pages.dev`와 `*.hwasun-admin-platform.pages.dev` 두 Public hostname을 연결한 구성입니다. 기본 호스트와 preview를 위해 별도 앱을 추가 생성하지 않습니다. 사용자가 승인된 세 이메일의 정책 저장을 확인했습니다. 실제 이메일 목록은 코드·문서에 복사하지 않으며, 실제 점검에서는 승인된 참여자만 Allow이고 Everyone·Bypass·공개 허용이 없는지 재확인합니다. custom domain은 필요하지 않습니다.
- 실제 `ACCESS_TEAM_DOMAIN`은 `hwasun-admin-platform-pages.cloudflareaccess.com`, 단일 앱 `ACCESS_AUD`는 `caaf66db263b42e56f5f1a78b4232215481cadc58e7ba63a408a5f2ef08d6d22`입니다. 둘은 비밀키·배포 토큰이 아닌 Access 발급자/대상 식별 설정입니다. 같은 앱이 두 호스트를 포함하므로 `wrangler.jsonc`의 기본 `vars`(production)와 `env.preview.vars`에 동일한 값을 적용합니다. 나중에 앱을 분리하면 각 앱의 실제 AUD로 따로 바꾸고 다시 검증해야 합니다. 파일에 선언한 값과 Dashboard 값의 우선순위를 혼동하지 않습니다. 이 값 입력은 JWT나 배포 활성화 권한을 제공하지 않습니다.
- Pages Functions quota 동작은 **Workers & Pages → 해당 Pages 프로젝트 → Settings → Runtime → Fail open / closed → Fail closed**에서 저장·재조회합니다. API로 확인할 때도 `deployment_configs.production.fail_open=false`, `deployment_configs.preview.fail_open=false`를 각각 확인합니다. 기본값을 추정하지 않습니다. 플랫폼이 보호 코드를 건너뛰고 정적 파일을 공개하는 fallback을 허용해서는 안 됩니다. 해당 설정과 모든 호스트의 Access 보호가 확인되기 전에는 참여자를 연결하거나 사용 준비 완료로 표시하지 않습니다. 두 환경 설정과 Access 정책 확인 후에만 양쪽 빌드 환경에 `CLOUDFLARE_PREVIEW_PROTECTION_CONFIRMED=true`를 넣고 빌드를 재실행합니다. 공개 자산 없는 첫 실패 배포 상태에서 정책을 준비하는 순서입니다. Fail closed 문서는 quota 소진 동작의 근거이며 모든 런타임 오류 동작을 보장하는 주장은 아닙니다.
- 개발자 GitHub 권한, Cloudflare 프로젝트 접근, Access 통과, 앱의 Supabase membership은 각각 별도입니다. 이 preview는 DB 설정을 제거하므로 실제 공동 자료 저장을 제공하지 않습니다. 실제 DB 연결이나 개인정보 입력을 추가하려면 별도 검토합니다.

## 첫 빌드의 보호 잠금 오류 진단

2026-11-09 첫 수동 빌드는 typecheck를 통과한 뒤 보호 잠금에서 exit 1로 중단됐습니다. 로그의 Node 22.23.4는 당시 Pages 기본 버전과 같았습니다. 이는 그 빌드에 Node 재정의도 적용되지 않았다는 단서이며, 사용자 저장 실패나 Retry가 반드시 이전 스냅샷을 쓴다는 증거는 아닙니다. 실제 배포는 아직 별도 검증 대상입니다.

- Node는 저장소 루트 `.node-version`에 **24.22.1**로 고정하고 GitHub CI도 같은 파일을 사용합니다. dashboard `NODE_VERSION`을 함께 유지하면 같은 값이어야 합니다. 이 버전 고정만으로 보호 확인값이 전달되지는 않습니다.
- Pages의 dashboard 환경변수는 빌드와 Functions에 쓰일 수 있고, Wrangler의 문자열 `vars`도 빌드 입력으로 추출됩니다. Wrangler 설정은 해당 필드의 기준이므로 dashboard 표시만 보고 실제 빌드에 값이 들어갔다고 단정하지 않습니다. JSON boolean `true`는 문자열 `"true"`가 아닙니다. 보호 확인을 통과시키려고 `wrangler.jsonc`나 npm 명령에 활성화값을 하드코딩하지 않습니다.
- `cloudflare:build`와 `cloudflare:check`는 첫 단계에서 비밀값 없는 `cloudflare-preview-preflight` 한 줄을 출력합니다. `protectionConfirmation`은 `missing`, `empty`, `invalid`, `confirmed` 중 하나이며, 실제 잘못 입력된 값은 로그에 노출하지 않습니다. Node 실버전·저장소 요구버전·검증된 커밋 SHA와 분류된 브랜치/환경만 남깁니다. 전체 `env`/토큰/쿠키 출력은 금지합니다.
- 배포 없이 환경 전달만 확인해야 하면 담당자가 빌드 명령을 일시적으로 **`npm run cloudflare:diagnose`**로 설정할 수 있습니다. 이 명령은 자산을 생성하지 않고 확인값이 `true`여도 항상 **exit 1**로 끝납니다. 따라서 실패 표시가 정상이며 기존 dist를 성공 산출물로 업로드하지 않습니다. 진단 종료 후에도 자동 배포는 켜지 않습니다.
- 재시도 전 기존 실패 배포의 **생성 시각·environment·commit hash·build command·필요한 두 환경변수만** 현재 프로젝트 설정과 대조합니다. 공식 Pages API의 프로젝트 조회와 해당 deployment 조회에는 이 비교에 필요한 `deployment_configs`, `env_vars`, `deployment_trigger.metadata.commit_hash`, `build_config`가 있습니다. 인증 쿠키/토큰이나 응답 전체를 복사하지 않습니다. Pages Retry의 설정 재사용 방식은 공식 문서에서 확정되지 않아 추정하지 않습니다.
- 원인이 확인되고 양 환경 Fail closed·두 호스트의 Access 정책을 다시 확인한 뒤에만 담당자가 해당 빌드 환경의 보호 확인값을 저장합니다. 새 배포의 정확한 SHA와 preflight를 확인하고, 성공 후 실제 비로그인 HTML/JS/CSS/WASM 차단을 검사합니다. 진단 통과나 빌드 성공만을 보호 검증 완료로 표시하지 않습니다.

## 보호 구조와 검사

`cloudflare/worker.mjs`를 `dist/_worker.js`로 넣는 Pages Advanced Mode입니다. `_routes.json`은 모든 경로 `/*`를 포함하고 제외 경로가 없습니다. 설정·인증 누락·서명 실패·JWKS 장애는 static ASSETS까지 도달하지 않습니다. Access의 RS256 서명, 발급자, audience, 만료·발행·사용 가능 시각을 검사합니다. 이메일 헤더·역할 쿠키만으로 허용하지 않습니다.

인증한 정적 응답도 `private, no-store`이며 검색 색인을 차단합니다. ASSETS에 로그인 쿠키·Bearer·Access 신원 헤더를 넘기지 않습니다. 네트워크의 모든 응답 로그에 토큰이나 사용자 정보를 남기지 않습니다. 편집기의 동일 출처 iframe은 허용하며 브라우저에서 연 문서를 자동 전송하지 않습니다.

`cloudflare:build`는 모든 `VITE_*` 환경값을 제거하고 `.env` 로드를 끕니다. production의 DB 누락 차단 로직도 그대로 유지합니다. `public`에는 잠금 버전 소스에서 생성한 문서 편집기만 허용하고 배포 폴더의 비밀 파일·source map·심볼릭 링크, 25 MiB 초과 파일·20,000개 초과를 거절합니다.

계정 연결 후 실검증 항목:

1. 미로그인·잘못된 사용자로 기본/브랜치/불변 URL 및 JS·CSS·WASM 직접 주소를 요청해 로그인 또는 차단을 확인합니다.
2. 승인된 각 참여자가 자기 계정으로 통과하고 GitHub 개인 브랜치의 서로 다른 변경을 서로 다른 preview에서 봅니다.
3. 각자 Codex Browser에서 주석 하나로 실제 코드 수정, 검사, push까지 진행합니다. 직접 앱 채팅에서 AI가 실행되는 기능으로 설명하지 않습니다.
4. PR 통합 전에는 공통 개발 주소가 바뀌지 않고, 검토 후 통합하면 정확한 커밋의 배포가 성공하는지 확인합니다. 실패 시 이전 성공 배포를 보존합니다.
5. DB 네트워크 요청·개인정보·비밀값이 preview에 없고, 기존 Sites 주소·DB·공개 범위가 그대로인지 확인합니다.

## 공식 근거

- Codex Browser·주석: https://learn.chatgpt.com/docs/browser
- Codex Local environment: https://learn.chatgpt.com/docs/environments/local-environment
- Worktree: https://learn.chatgpt.com/docs/environments/git-worktrees
- 플랜 조건: https://learn.chatgpt.com/docs/pricing
- Pages Git integration: https://developers.cloudflare.com/pages/get-started/git-integration/
- Pages Advanced Mode: https://developers.cloudflare.com/pages/functions/advanced-mode/
- Pages apex 보호 공식 절차: https://developers.cloudflare.com/pages/platform/known-issues/#enable-access-on-your-pagesdev-domain
- Pages routing·Fail closed: https://developers.cloudflare.com/pages/functions/routing/#fail-open--closed
- Pages project의 환경별 fail_open: https://developers.cloudflare.com/api/resources/pages/subresources/projects/methods/edit/
- Access JWT 검증: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/
- Pages 빌드 변수: https://developers.cloudflare.com/pages/configuration/build-configuration/#environment-variables
- Pages Node 버전 고정: https://developers.cloudflare.com/pages/configuration/build-image/#override-default-versions
- Pages Wrangler 설정 기준: https://developers.cloudflare.com/pages/functions/wrangler-configuration/#source-of-truth
- Wrangler Pages 빌드 변수 추출: https://github.com/cloudflare/workers-sdk/blob/main/packages/wrangler/src/pages/build-env.ts
- Pages 제한: https://developers.cloudflare.com/pages/platform/limits/

## 2026-11-08 초기 준비 검증 기록

- 기준: develop `a87163c94a3609b0e7848d2ce4ef1a605f576f33`. 새 개인 브랜치에서만 수정했습니다.
- Node 24.22.1, 잠금 의존성 설치, typecheck, 단위/로컬 SQL 286개, 기존 팀·배포 도구 60개, 새 보호/패키징 시험 11개, Cloudflare 빌드 통과.
- 빌드 315개 파일, 최대 `rhwp_bg` WASM 11,821,756 bytes로 25 MiB·20,000개 제한 안입니다.
- 초기 코드 커밋 `ac1826a01d883c2b664a4cfd39701fe330313727`의 원격 CI에서는 새 공동개발 UI 4개, 기존 UI 112개, 인증 HTTP 모의 42개, 개발/production 설정누락 차단 4개 및 별도 실제 PostgreSQL 격리 시험 2개가 통과했습니다. 이후 첫 배포 잠금 보완 커밋은 해당 PR의 최신 CI에서 별도로 확인합니다.
- 이 실행 환경에서는 Chromium 소켓 생성이 `Operation not permitted`로 막혔습니다. 브라우저 UI 검사와 native Codex Annotate 실사용을 완료했다고 주장하지 않습니다. 새 desktop/mobile 회귀검사를 CI에 추가했으며 원격 결과는 PR의 정확한 커밋에서 확인해야 합니다.
- 초기 코드 준비 작업에서는 실제 Cloudflare 계정·Access·Git 연결, 플랫폼 Fail closed 설정, 두 참여자 로그인·branch 배포를 실행하지 않았습니다. 이후 전달받은 연결 설정은 위 2026-11-09 상태로 구분하며, 실제 보호·배포 검증 결과를 대신하지 않습니다. 기존 Sites/DB/공개 범위는 변경하지 않았습니다.

## 인증 실패 진단 (일시적 선택 설정)

정상 Access 로그인 뒤 Worker가 일반 401을 반환하면 해당 환경의 런타임 Secret `ACCESS_DIAGNOSTICS`를 문자열 `true`로, `ACCESS_DIAGNOSTICS_UNTIL`을 짧은 진단 종료의 고정 UTC 시각으로 임시 설정하고 동일 요청을 재현합니다. 종료 시각은 `YYYY-MM-DDTHH:mm:ss.sssZ` 형식(밀리초 3자리 포함)만 허용합니다. 기본값은 비활성화이며 wrangler 기본 설정에는 추가하지 않습니다. Dashboard Text 변수는 Wrangler vars에 의해 덮어써질 수 있으므로 임시 Secret을 사용하고 진단 후 두 설정을 제거합니다. 이 PR 자체는 설정을 활성화하거나 배포하지 않습니다.

Worker 로그에는 `access_verification_failed`와 정해진 실패 코드 하나만 남습니다. 요청 URL·헤더·쿠키·토큰·claims·이메일·subject·key ID·예외 내용은 기록하지 않습니다. 클라이언트 응답은 기존의 일반 401과 no-store를 유지합니다. 코드의 판정은 첫 실패 단계이며 원인 확정이나 사용자 식별 정보가 아닙니다.

- `assertion_missing`, `token_format`, `header_invalid`: assertion 누락, 토큰 구조/claims 디코딩, 헤더 디코딩/규칙
- `issuer_mismatch`, `subject_invalid`, `audience_mismatch`, `expiry_invalid`, `issued_at_invalid`, `not_before_invalid`: 기존 claim 검사
- `jwks_fetch`: 요청/상태/본문 읽기/크기 제한, `jwks_parse`: JSON·UTF-8·키 집합 형식
- `signing_key_missing`, `key_import`, `signature_invalid`: 키 선택·가져오기·서명 검증
- `verification_exception`: 나머지 검증 예외

진단 로그 자체가 실패해도 인증 거부를 유지합니다. 공개 오류에 상세 원인을 노출하거나 쿠키 fallback, 인증 우회, 추가 네트워크 요청을 도입하지 않습니다. 항상 기록하는 방식 대신 명시적 임시 설정을 선택해 평상시 비인증 요청의 로그량을 늘리지 않습니다.

각 Pages 배포는 설정 snapshot을 보존하므로 프로젝트 Secret 제거만으로 과거 immutable 배포의 진단이 꺼지지는 않습니다. 이 Worker는 매 실패 요청의 실제 `Date.now()`를 고정 종료 시각과 비교해, 그 시각부터 과거 배포에서도 자동으로 로그를 중단합니다. 종료값 누락·형식 오류·유효하지 않은 날짜·만료는 모두 무로그이며 인증 판정에는 영향을 주지 않습니다. 종료 시각을 요청마다 연장하거나 상대 시간으로 계산하지 마세요. 이 만료 검사가 포함되기 전 Worker에는 소급 적용되지 않으므로 진단 배포는 반드시 이 변경을 포함한 커밋으로 진행합니다.
