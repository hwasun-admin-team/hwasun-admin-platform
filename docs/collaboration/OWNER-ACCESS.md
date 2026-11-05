# 세 동업자의 최고 권한과 남은 설정

사용자는 OHJOOHEE / qba36300@gmail.com, wwemy28-dev / wwemy28@gmail.com 두 사람에게 본인과 같은 수준의 최고 권한을 부여하도록 명시적으로 승인했습니다. 동일 권한의 재승인은 필요하지 않습니다. 미완료 항목은 실제 서비스의 계정·초대·접근 범위를 확인해야 하는 작업입니다.

## 현재 상태 — 2026-11-05

| 서비스 | 확인된 상태 | 남은 확인 |
| --- | --- | --- |
| GitHub 저장소 | 비공개 조직 이전·API·Git 접근 복구 완료. 원격 `develop`, `release/production` 생성·검증. 협업 코드와 [초안 PR #4](https://github.com/hwasun-admin-team/hwasun-admin-platform/pull/4) 게시 | 전체 CI 결과·검토·`develop` 통합, 개인 시작 브랜치·기본 브랜치 확인 |
| `wwemy28-dev` | 현재 조직 저장소의 `admin` 권한 확인 | 조직 전체 Owner 역할은 별도 미검증 |
| `OHJOOHEE` | 현재 조직 저장소의 `admin` 권한 확인 | 조직 전체 Owner 역할은 별도 미검증 |
| Supabase | 행정망 전용 조직·개발 DB 확인 | 두 사람의 조직 Owner 초대·수락 미검증 |
| ChatGPT / Sites | 두 이메일은 외부 viewer, 기존 Site Owner 한 명 | 같은 workspace 회원·편집자 구성. 외부 방문자는 수정·배포 불가 |
| 웹앱 | 마지막 조회에서 두 계정 모두 coordinator 부여 조건 미충족 | 실제 가입·확인 후 프로젝트 역할 부여 |

TinyFish 프로필 저장과 `wngk1149-spec` GitHub 로그인은 확인됐으며 이 세션으로 저장소 이전 완료를 검증했습니다. 초기 $10 크레딧을 사용하고 자동 충전·요금제 변경은 하지 않았습니다. 이전 전 실제 원격 브랜치 7개는 `/workspace/artifacts/hwasun-before-transfer.bundle`로 백업·검증했습니다.

## 1. GitHub: 조직 Owner와 Codex 접근

현재 저장소는 [hwasun-admin-team/hwasun-admin-platform](https://github.com/hwasun-admin-team/hwasun-admin-platform)입니다. 기존 개인 주소는 이전 주소입니다. 조직 생성이나 저장소 이전을 다시 할 필요는 없으며 로컬 `origin`도 새 주소로 변경했습니다.

두 사람 모두 현재 조직 저장소의 **admin** 권한을 다시 확인했습니다. 이는 저장소 관리 권한이며 조직 전체 **Owner** 역할과는 구분합니다. 정확한 조직 역할은 [조직](https://github.com/hwasun-admin-team) People에서 확인합니다. 본인에게 Owner 초대가 남아 있다면 이메일 링크 또는 GitHub의 초대에서 **Join organization**을 선택해 본인 계정으로 수락하고 역할을 확인합니다. 중복 초대하지 않으며 수락을 기다리는 동안 독립적인 준비는 계속 진행합니다.

사용자가 공식 GitHub App을 조직에 직접 설치한 뒤 현재 연결의 접근이 복구됐습니다. 저장소 API에서 소유자 유형 `Organization`, 동일 저장소 ID `1443655041`, 현재 연결의 admin·push·pull 권한을 확인했고 새 `origin`의 `git ls-remote`도 성공했습니다. 초기 자동 설치 오류와 404·403은 이전 기록이며 현재 차단 상태가 아닙니다. 이 확인은 각 개발자의 개인 Codex 계정 연결·Cloud 환경까지 자동 검증한 것은 아닙니다.

각자 다음을 확인합니다.

1. 본인 GPT 계정으로 Codex에 로그인하고 공식 GitHub 연결을 시작합니다. TinyFish 로그인이나 일반 GitHub 조회용 플러그인은 Codex 저장소 연결을 대신하지 않습니다.
2. GitHub의 공식 OpenAI/Codex App 설치 설정에서 `hwasun-admin-team`과 이 비공개 저장소의 허용 범위를 확인합니다. 조직 Owner와 App 설치 범위는 별도입니다.
3. Codex에서 조직 저장소가 표시되고 Cloud 작업 clone·fetch가 성공하는지 확인합니다. ChatGPT 프로젝트 공유만으로 같은 코드 디렉터리나 Codex Cloud 환경이 자동 생성되지는 않습니다.
4. 원격 `develop` 정상 게시 후 별도 환경과 `collab/<본인 GitHub계정>/<작업명>` 브랜치로 시작합니다. [공동개발 안내](README.md)를 따릅니다.

공동 Owner는 GitHub Free 조직에서도 가능합니다. 비공개 조직 저장소의 필수 PR·검사 등 서버 보호는 Team 등 지원 요금제와 별도 확인이 필요합니다. 준비한 ruleset은 아직 미적용이며 이번 작업에서는 결제·공개 범위를 변경하지 않았습니다.

참고: [복수 Owner](https://docs.github.com/en/organizations/managing-peoples-access-to-your-organization-with-roles/maintaining-ownership-continuity-for-your-organization), [저장소 이전](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository), [보호 브랜치 지원 범위](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).

## 2. Supabase: 행정망 조직 Owner

대상은 `hwasun-admin` 조직 (`ajmdppkccesrtahnjbfu`, Free)과 개발 DB `gbqmrsyjxdoyusfcjlna`입니다. [조직 Team](https://supabase.com/dashboard/org/ajmdppkccesrtahnjbfu/team) → Invite에서 두 이메일을 조직 **Owner**로 초대하고 각자 수락 후 세 사람의 Owner 상태를 조회합니다. 다른 조직·운영 DB에는 권한을 확대하지 않습니다.

Supabase 조직 Owner는 조직의 프로젝트·설정·회원 관리 권한입니다. 웹앱 내부 계정·프로젝트 역할은 자동 생성되지 않습니다. 조직 관리 기능을 데이터 SQL로 대신하지 않습니다.

참고: [Supabase 역할](https://supabase.com/docs/guides/platform/access-control).

## 3. ChatGPT와 Sites: workspace Owner와 Site editor

공동 ChatGPT workspace가 있다면 [관리 화면](https://chatgpt.com/admin)의 Workspace settings → Members에서 두 이메일을 **Owner**로 초대하거나 기존 회원 역할을 변경합니다. 활성 회원 확인 후 같은 workspace의 Site에서 **Can edit**를 부여합니다. 구독·좌석 비용은 변경하지 않았습니다.

현재 두 이메일의 Sites 권한은 외부 `viewer`입니다. 편집자 API에는 같은 workspace의 실제 account user ID가 필요하며 외부 방문자 grant ID로 대체할 수 없습니다. Site editor는 최초 게시 후 같은 사이트를 수정·후속 게시할 수 있지만 secrets·도메인 설정은 Site Owner 전용입니다. 동일 Site의 복수 Owner 역할은 확인되지 않았으며 workspace Owner와 Site Owner도 다릅니다.

현재 Site는 개인 소유입니다. 공동 workspace로 옮기면서 기존 Site ID·URL을 유지할 수 있는지는 미확인입니다. 확인 전 새 사이트로 대체하거나 공개 범위를 바꾸지 않습니다. GitHub 권한만으로 기존 Site의 수정·배포가 가능하다고 안내하지 않습니다.

참고: [workspace 역할](https://help.openai.com/en/articles/8542216-managing-members-seat-types-and-roles-in-chatgpt-business), [Sites 권한](https://help.openai.com/en/articles/20001338-managing-chatgpt-sites-for-your-workspace).

## 4. 웹앱: 두 사람 모두 coordinator

대상은 `89dfa6ca-8ac7-4c87-a4ed-c09e608462fd` / `화순 공동제작 개발 검증` 프로젝트입니다. 두 사람이 본인 이메일로 실제 가입·확인을 마친 뒤 승인된 DB 연결에서 Auth UUID와 이 프로젝트를 확인합니다.

`scripts/grant-team-coordinators.sql`은 두 계정과 정확한 프로젝트를 검증하고 둘 모두에게 최고 프로젝트 역할 `coordinator`를 부여하도록 준비했습니다. 미가입·미확인·정지·삭제·익명 계정을 차단하며 기본 `ROLLBACK`입니다. 마지막 자격 조회에서 두 계정은 조건을 충족하지 못했고 역할은 `[]`였으므로 실제 원격 SQL은 미실행입니다. 신규 PGlite 4개와 타입 검사는 통과했습니다.

실제 계정 자격이 갖춰지면 다시 검증해 적용하고 서로 다른 세션으로 자료·권한을 확인합니다. 관리자 표시만 바꾸거나 RLS를 끄지 않습니다. Supabase Owner, GitHub Owner와 앱 coordinator는 각각 별도 권한입니다.

## 충돌 방지

최고 권한과 별개로 작업별 개인 브랜치·별도 디렉터리·다른 사람의 검토·검사를 따릅니다. 공유 브랜치 직접 push·공유 이력 강제 변경을 피하고 한 번에 하나의 릴리스만 게시합니다. 로컬 훅은 우회할 수 있고 서버 보호는 미적용입니다. 실제 준비·검사·원격 적용 범위는 [설정 상태](SETUP-STATUS.md)를 기준으로 판단합니다.
