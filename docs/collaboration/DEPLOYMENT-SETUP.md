# 배포 최초 연결과 이후 한 번의 실행

2026-11-05 기준입니다. 장기 배포 경로는 **GitHub Actions → Cloudflare Pages Direct Upload**입니다. 세 동업자는 각자의 GitHub 계정으로 같은 저장소의 배포 작업을 확인·실행하며 Cloudflare 로그인이나 토큰을 서로 공유하지 않습니다.

현재는 자동화 소스를 준비하는 단계입니다. 사용자는 아직 Cloudflare 계정이 없다고 확인했습니다. 계정 연결, 첫 원격 게시, 실제 계정 로그인·공유, 복구 검증은 완료되지 않았습니다. 기존 [Sites 공개 주소](https://hwasun-admin-review-20261103.parkjuha.chatgpt.site)는 버전 7 그대로 보존합니다. Cloudflare의 새 시험 주소를 확인하기 전에는 주소 전환이나 배포 완료로 설명하지 않습니다. 기존 `chatgpt.site` 주소를 Cloudflare에 그대로 가져갈 수는 없습니다.

## 왜 한 번의 초기 설정이 필요한가

기존 방식은 개인 실행 환경의 Sites 도우미와 세션 인증에 의존했습니다. 앞으로는 배포 도구·버전·대상·검사·직렬 실행을 저장소에 고정하고 인증은 GitHub Secrets에서 제공합니다. 현재 Cloudflare 플러그인 연결이 없고 계정도 없으므로 계정 소유자가 최초 가입·로그인과 값 등록을 한 번 진행해야 합니다. 이 단계는 배포 권한의 재승인 요청이 아닙니다.

무료 계정과 Pages 무료 범위로 시작합니다. 유료 요금제, 카드 등록, 도메인 구매·이전은 이번 설정에 포함하지 않습니다. 무료 사용량 한도는 서비스와 저장소의 실제 사용량을 확인하며, 초과 시 자동으로 유료 전환하지 않습니다.

## 1. Cloudflare 무료 계정 만들기

1. [Cloudflare 가입](https://dash.cloudflare.com/sign-up)에서 본인 이메일로 가입하고 이메일 확인·로그인을 완료합니다.
2. Cloudflare 대시보드에서 사용할 **계정의 Account ID**를 확인합니다. Zone ID나 Pages 프로젝트 ID와 다릅니다.
3. Pages 프로젝트 이름을 정합니다. 예: `hwasun-admin-platform-trial`. 소문자·숫자·하이픈만 사용하며, 실제 새 주소는 프로젝트 생성 응답에서 확인합니다. 이름 사용 충돌 시 다른 이름을 정하고 아래 GitHub Variable만 갱신합니다.

이 단계에서 Cloudflare의 **Git 저장소 연결**이나 Pages 프로젝트를 수동 생성하지 않습니다. 최초 `setup` 실행이 지정한 계정에서 프로젝트를 조회하고, 정확히 404일 때만 Direct Upload 프로젝트를 만듭니다. 이미 같은 이름의 프로젝트가 있으면 대상과 `release/production` 기준을 확인해 재사용하며, 다른 대상이나 Git 자동 배포 프로젝트를 덮어쓰지 않습니다.

## 2. 계정 하나에 한정한 Pages 토큰 만들기

Cloudflare의 프로필 → **API Tokens → Create Token → Custom token**에서 다음 범위로 만듭니다.

- Permission: **Account → Cloudflare Pages → Edit**.
- Account Resources: **Include → Specific account → 이번 배포 계정**.
- 다른 계정·DNS·도메인·결제 권한은 추가하지 않습니다.

Pages 편집 권한은 선택한 계정 범위입니다. 실제 게시 프로젝트와 브랜치는 저장소의 배포 설정과 실행 스크립트가 다시 확인합니다. 토큰의 만료·폐기는 계정 소유자가 관리하며 만료되면 GitHub의 동일 Secret 값만 갱신합니다. Global API Key를 사용하지 않습니다.

**토큰·비밀값을 채팅, 코드, 문서, 명령 인자, 스크린샷에 보내지 않습니다.** 생성 화면에서 바로 GitHub Secret에 등록하고 안전하게 관리합니다. 토큰 값을 개발자끼리 복사할 필요는 없습니다.

## 3. GitHub에 Secret 1개와 연결 Variables 4개 등록

저장소 [Actions secrets](https://github.com/hwasun-admin-team/hwasun-admin-platform/settings/secrets/actions)와 [Actions variables](https://github.com/hwasun-admin-team/hwasun-admin-platform/settings/variables/actions)에서 **Repository** 범위로 등록합니다. 경로는 **Settings → Secrets and variables → Actions**입니다.

비공개 Free 저장소에서 지원 여부가 다른 Environment 승인 게이트에 의존하지 않습니다. 배포용 값은 Repository Secrets/Variables를 사용합니다.

| 종류 | 이름 | 등록할 값 |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | 위에서 만든 해당 계정의 Pages 편집 토큰 |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | 해당 Cloudflare 계정의 32자리 Account ID |
| Variable | `CLOUDFLARE_PAGES_PROJECT` | 정한 Direct Upload 프로젝트 이름, 예: `hwasun-admin-platform-trial` |
| Variable | `VITE_SUPABASE_URL` | `https://gbqmrsyjxdoyusfcjlna.supabase.co` |
| Variable | `VITE_SUPABASE_PUBLISHABLE_KEY` | 이 프로젝트의 공개 publishable 키 또는 기존 공개 anon JWT |
| Variable · 마지막 활성화 | `DEPLOYMENT_ENABLED` | 처음에는 미등록 또는 `false`. 최초 게시·로그인 점검 후 `true` |

연결에 필요한 Variables는 네 개이며, 마지막 자동 배포 스위치까지 등록하면 총 다섯 개입니다. `DEPLOYMENT_ENABLED`를 아직 켜지 않은 동안 릴리스 push는 **연결 대기**를 기록하고 검사·네트워크 접근·게시를 시작하지 않습니다. 준비 전 실패를 반복하지 않기 위한 정상 대기 상태이며 사이트 게시 성공은 아닙니다. 수동 `check/setup/deploy/rollback`은 이 스위치와 관계없이 선택한 작업을 실행합니다.

Supabase 공개 키는 해당 프로젝트의 **Settings → API Keys**에서 확인합니다. `sb_publishable_…` 공개 키나 이 프로젝트의 `anon` 키만 사용하며 `service_role`, secret 키, 다른 프로젝트 키를 등록하지 않습니다. 공개 클라이언트 키도 채팅으로 전달할 필요 없이 GitHub Variable에 직접 입력합니다. 공개 키는 브라우저 빌드에 포함되는 값이며 실제 자료 접근은 인증·RLS·프로젝트 역할로 제한합니다.

`VITE_` 값은 **빌드 시점**에 주입해야 합니다. 설정 없는 검사용 빌드를 게시하거나 배포 후 runtime 변수만 넣어 해결하지 않습니다. 자동화는 누락된 설정을 먼저 한 번에 보고하고 승인된 개발 DB의 공개 Auth 연결을 확인합니다.

## 4. 최초 한 번 setup 실행

자동화 변경이 `develop`과 `release/production`에 통합된 다음 실행합니다. 이때 `DEPLOYMENT_ENABLED`는 미등록 또는 `false`로 두며 최초 push의 작업은 **연결 대기**만 기록합니다. 사이트를 게시한 것이 아닙니다. 계정과 위 연결 설정을 준비한 뒤 아래 `setup`을 수동으로 실행합니다.

1. 저장소 **Actions → Publish website → Run workflow**를 엽니다.
2. 브랜치는 반드시 **`release/production`**을 선택합니다.
3. `operation`은 **`setup`**, `deployment_id`는 비워 둡니다.
4. **Run workflow**를 한 번 누르고 결과를 확인합니다.

이 실행은 설정·토큰·대상 계정을 확인하고 프로젝트가 없을 때만 Direct Upload 프로젝트를 생성합니다. `production_branch`는 `release/production`입니다. 이어 같은 커밋의 검사, 승인된 공개 DB 설정을 포함한 빌드, 단일 배포, 실제 주소의 `release.json` 확인과 기록을 진행합니다.

화면에 보이는 성공 메시지만으로 운영 준비를 판단하지 않습니다. 작업 Summary에서 게시 주소·source SHA·deployment ID·asset hash를 확인하고, Actions의 `deployment-record-…` 산출물에 기록이 있는지 봅니다. 처음 실제로 생성된 `https://<프로젝트>.pages.dev` 주소가 시험 주소입니다. 소스 준비나 로컬 모의검사를 최초 게시 성공으로 설명하면 안 됩니다.

## 5. 새 주소의 로그인과 공유 확인

새 주소를 확인한 뒤 승인된 개발 DB 프로젝트의 **Authentication → URL Configuration → Redirect URLs**에 새 주소의 정확한 root URL을 추가해야 합니다. 예를 들어 주소가 `https://hwasun-admin-platform-trial.pages.dev`이면 등록할 값은 `https://hwasun-admin-platform-trial.pages.dev/`입니다. 앱이 사용하는 `new URL('/', origin).href`와 같아야 합니다.

- 기존 Sites의 Site URL과 Redirect URL은 시험 기간에 유지합니다. 실제 운영 전환 판단 전에 기존 Site URL을 새 주소로 바꾸지 않습니다.
- `*.pages.dev` 같은 전체 허용이나 임의 미리보기 주소를 한꺼번에 추가하지 않습니다.
- 이 저장소 변경만으로 원격 Auth 설정이 바뀌지 않습니다. 이번 자동화 구현에서 외부 DB·Auth 설정을 변경하지 않았습니다.
- 실제 가입 이메일·확인 링크·로그인·프로젝트 참여와 독립된 두 계정의 저장·재조회를 확인합니다. 공용 Auth 설정 API의 성공이나 인증 모의시험은 이 검증을 대신하지 않습니다.

교육일지·예산 운영 백엔드가 완성된 것은 아닙니다. 먼저 가상자료의 공동개발 흐름을 시험하고 권한·보관·복구 준비 후 실제 운영 전환을 판단합니다. 새 주소 검증과 기존 링크를 사용하는 사람의 전환 안내가 끝나기 전에는 기존 Sites를 삭제하거나 공개 범위를 바꾸지 않습니다.

## 6. 자동 배포를 한 번 활성화

첫 시험 게시의 버전·주소와 로그인 흐름을 확인한 뒤 GitHub Repository Variable **`DEPLOYMENT_ENABLED`를 정확히 `true`로 등록**합니다. 이때부터 향후 `release/production` push가 자동 배포를 실행합니다. 아직 연결이나 로그인 점검이 남았다면 `false` 또는 미등록 상태를 유지하고 필요한 수동 작업만 실행합니다.

활성화 값 자체는 실제 게시·로그인·공동 자료 검증의 성공 증거가 아닙니다. 각 실행 결과와 남은 미검증 사항을 별도로 확인합니다. 일시적으로 자동 시작을 멈추려면 이 Variable을 `false`로 바꿉니다. 진행 중인 게시·복구 실행은 별도로 상태를 확인하며 강제 취소하지 않습니다.

## 이후 평소 배포: 릴리스 PR 병합

최초 연결·시험 게시와 로그인 점검을 마치고 자동 배포 스위치를 켠 뒤의 경로는 다음과 같습니다.

**개인 작업 브랜치 → `develop` PR·검사·상호 검토 → `release/production` PR 병합 → 자동 검사·빌드·게시·버전 확인**

교육·행정 담당자는 실제 주소에서 결과를 확인하고 전체관리자는 운영 준비를 종합합니다. 게시와 복구는 같은 실행 잠금을 사용하며 진행 중인 업로드를 취소해 새 업로드를 시작하지 않습니다. 대기 중인 실행은 업로드 직전 릴리스 HEAD를 다시 확인해 오래된 커밋을 게시하지 않습니다. Cloudflare Git 자동 배포와 별도 개인 배포 명령을 동시에 게시자로 사용하지 않습니다.

수동 실행도 같은 **Publish website**에서 `release/production`을 선택합니다.

| operation | 용도 |
| --- | --- |
| `check` | 누락 설정·인증·대상·공개 DB 연결 확인. 빌드·게시하지 않음 |
| `setup` | 최초 한 번 프로젝트 생성 또는 재사용 확인 후 검사·게시 |
| `deploy` | 현재 릴리스 커밋을 같은 절차로 다시 검사·게시 |
| `rollback` | 이전에 성공·검증한 production deployment ID로 복구 |

## 문제가 있을 때와 복구

설정 오류는 로그가 지목한 Secret/Variable 이름과 대상 계정을 고친 뒤 같은 작업을 다시 실행합니다. 다른 계정·프로젝트·DB로 우회하지 않습니다. 토큰 만료는 해당 Secret을 갱신하면 되며 동일 게시 승인을 다시 받는 절차가 아닙니다. 비용·도메인·공개 범위·다른 운영 DB 변경은 별도 범위입니다.

복구는 성공한 배포 Summary와 `deployment-record-…` 기록에서 **이전 성공 deployment ID**를 확인한 뒤 실행합니다. **Run workflow → `release/production` → `operation: rollback` → `deployment_id`에 해당 ID 입력**입니다. 동일 계정·프로젝트의 성공한 production 배포와 공개 버전 표식을 확인한 후 복구하고, 결과를 `rollback-record-…` 산출물에 남깁니다. 최초 게시 이전에는 복구할 Cloudflare 버전이 없습니다.

프런트엔드 복구는 DB 자료·스키마 복구가 아닙니다. 최초 실제 게시와 복구 시험을 마치기 전에는 자동 배포·복구가 운영 검증을 완료했다고 표시하지 않습니다. 자세한 운영 기준은 [OPERATIONS.md](OPERATIONS.md), 실제 적용 상태는 [SETUP-STATUS.md](SETUP-STATUS.md)를 따릅니다.
