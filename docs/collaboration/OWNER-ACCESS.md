# 세 동업자의 최고 권한 설정 절차

사용자는 OHJOOHEE / qba36300@gmail.com, wwemy28-dev / wwemy28@gmail.com 두 사람에게 본인과 같은 수준의 최고 권한을 부여하도록 명시적으로 승인했습니다. 동일 권한에 대한 재승인은 필요하지 않습니다. 아래의 미적용 항목은 승인이 아니라 실제 계정·조직 구성과 지원 도구가 준비되지 않아 대기 중입니다.

## 현재 확인된 상태 — 2026-11-05

### 조직 생성 이후 사용자 화면으로 확인한 진행

사용자가 제공한 `hwasun-admin-team` People → Invitations 화면에는 `OHJOOHEE`, `wwemy28-dev` 두 사람이 각각 **Owner 초대 대기**로 표시됩니다. 조직 생성과 Owner 초대는 사용자 화면에서 완료됐으며, 활성 Owner가 된 것은 아닙니다. 두 사람의 수락은 각자 계정에서 해야 합니다.

기존 연결의 조직 조회는 여전히 빈 목록이며 새 조직 접근 허용 여부를 확인해야 합니다. 승인된 조직 대상 `hwasun-admin-team`으로 저장소 이전을 GitHub CLI로 요청했지만 `POST .../transfer: Forbidden`으로 거절되어 실행되지 않았습니다. 기존 개인 저장소가 여전히 조회되고 조직 저장소는 현재 연결에서 조회되지 않습니다.

사용자는 컴퓨터 사용도 승인했습니다. 그러나 실제 브라우저 제어 도구가 제공되지 않았고 Browser 연결은 미설치 상태로 조회됐습니다. 지원되는 대안 TinyFish의 설치를 제안했으며 아직 설치·연결 완료 응답은 없습니다. 사용자 승인과 제어 연결의 활성화는 구분합니다. 연결 전에는 화면을 조작하거나 이전·Owner 부여가 완료됐다고 보고하지 않습니다.

- 기존 저장소는 https://github.com/wngk1149-spec/hwasun-admin-platform 이며 소유자 유형은 개인 User입니다. 이 주소는 새 GitHub 조직 주소가 아닙니다.
- 연결된 GitHub 계정의 조직·조직 멤버십 조회는 모두 빈 목록입니다. 두 공동 개발자는 현재 저장소 쓰기 권한이 있습니다.
- Sites에는 두 이메일이 external viewer이며 editor가 아닙니다. Site Owner는 현재 사용자 한 명입니다.
- Supabase에는 행정망 전용 조직 hwasun-admin (`ajmdppkccesrtahnjbfu`, Free)이 있고, 대상 개발 DB는 `gbqmrsyjxdoyusfcjlna`입니다. 다른 조직·운영 DB에는 권한을 확대하지 않습니다.
- 앱 프로젝트는 `89dfa6ca-8ac7-4c87-a4ed-c09e608462fd` / 화순 공동제작 개발 검증입니다. 두 대상 계정은 최고 앱 역할을 부여할 수 있는 본인 가입·확인 상태가 아직 아닙니다.
- 현재 연결에는 조직 생성·Owner 초대·저장소 소유권 이전·ChatGPT workspace 회원 관리·Supabase 조직 초대 도구가 없습니다. 이 관리 기능을 기존 데이터 SQL로 대신하지 않습니다.

## 1. GitHub: 실제 공동 Owner

1. 조직 생성은 사용자 화면에서 완료됐습니다. 대상 조직은 `hwasun-admin-team`입니다.
2. 기존 개인 계정을 조직으로 전환하거나 새 조직을 중복 생성하지 않습니다.
3. Owner 초대 두 건도 사용자 화면에서 확인됐습니다. 중복 초대하지 않고 두 사람이 자신의 계정으로 수락하도록 합니다.
4. 세 사람 모두 조직 Owner인지 확인합니다. 사용자는 소유자로 계속 남습니다.
5. 기존 저장소 Settings → General → Danger Zone → Transfer에서 행정망 저장소만 새 조직으로 이전합니다. 대상 조직 URL을 정확히 확인한 뒤 진행합니다. 기존 다른 저장소를 이전하지 않습니다.
6. 새 조직에서 Codex/GitHub App 설치와 대상 저장소 허용을 확인하고, 각 개발자의 origin 주소를 새 조직의 주소로 바꿉니다. 커밋·PR·이슈가 보존됐는지 확인합니다. 이전 주소에는 새 저장소를 만들지 않습니다.
7. 준비된 develop/release/개인 브랜치 구성을 반영하고 검사 PR을 통합합니다. Free 조직의 복수 Owner와 비공개 저장소의 강제 브랜치 보호는 별개입니다. 후자는 Team 등 지원 요금제가 필요하며, 이번 작업에서는 결제·요금 변경을 하지 않았습니다.

참고: [복수 Owner](https://docs.github.com/en/organizations/managing-peoples-access-to-your-organization-with-roles/maintaining-ownership-continuity-for-your-organization), [저장소 이전](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository).

## 2. Supabase: 행정망 조직 Owner

[행정망 조직 Team](https://supabase.com/dashboard/org/ajmdppkccesrtahnjbfu/team) → Invite에서 두 이메일을 각각 조직 **Owner**로 초대합니다. 두 사람이 각자 수락한 뒤 세 사람의 Owner 상태를 조회합니다. 초대 유효기간은 실제 이메일 안내를 따릅니다.

조직 Owner는 행정망 조직의 전체 프로젝트·설정·회원 관리를 담당합니다. 다른 서비스의 최고 권한과 별개이며, 현재 조직에 있는 행정망 개발 프로젝트만 대상으로 확인했습니다. Supabase 로그인 초대가 웹앱 내부 계정을 자동으로 만들어 주지는 않습니다.

참고: [Supabase 역할](https://supabase.com/docs/guides/platform/access-control).

## 3. ChatGPT와 Sites: workspace Owner + Site editor

이미 공동 ChatGPT workspace가 있다면 https://chatgpt.com/admin 의 Workspace settings → Members에서 두 이메일을 **Owner**로 초대하거나 기존 회원 역할을 변경합니다. 두 사람이 수락해 활성 회원이 된 뒤, 같은 workspace의 Site에서 두 사람에게 **Can edit**를 부여합니다. 새 구독이나 좌석 결제는 금액·대상 확인 없이 실행하지 않습니다.

Site editor는 최초 게시 후 같은 사이트 URL로 수정·후속 게시할 수 있습니다. Site Owner는 한 명이며 secrets·도메인 설정은 Owner 전용입니다. 따라서 여러 사람을 동일 Site의 복수 Owner로 지정하는 역할은 확인되지 않았습니다. Workspace Owner와 Site Owner도 서로 다른 역할입니다.

현재 Site는 개인 소유입니다. 개인 Site를 공동 workspace로 옮기면서 기존 Site ID·URL까지 유지할 수 있는지는 확인되지 않았으므로 이전 가능 여부를 먼저 확인합니다. 새 사이트를 만들어 대체하거나 공개 범위를 바꾸지 않습니다. 외부 방문자 grant ID를 workspace account user ID로 사용하지 않습니다.

참고: [workspace 역할](https://help.openai.com/en/articles/8542216-managing-members-seat-types-and-roles-in-chatgpt-business), [Sites 권한](https://help.openai.com/en/articles/20001338-managing-chatgpt-sites-for-your-workspace).

## 4. 웹앱: 두 사람 모두 coordinator

두 사람이 공개 사이트에서 본인 이메일로 가입하고 이메일 확인을 끝내면, 승인된 DB 연결에서 본인 Auth UUID와 위 프로젝트 UUID를 확인합니다. 앱의 최고 프로젝트 역할 coordinator를 두 사람에게 부여합니다. 실제 DB 변경은 `scripts/grant-team-coordinators.sql`의 검증이 모두 통과한 경우에만 실행합니다. 관리자 표시만 바꾸거나 RLS를 끄지 않습니다. Supabase 조직 Owner, GitHub Owner와 앱의 coordinator는 각각 별도입니다.

## 충돌 방지 유지

최고 권한을 가진 세 사람도 동일하게 작업별 개인 브랜치·별도 디렉터리·다른 사람의 검토·검사를 따릅니다. 공동 소유권은 상대방의 미커밋 변경이나 배포를 덮어쓸 이유가 아닙니다. 로컬 훅은 우회할 수 있고 서버 보호는 별도 적용이 필요합니다.
