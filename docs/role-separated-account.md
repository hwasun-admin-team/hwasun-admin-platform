# 계정 화면과 프로젝트 권한 안내 분리 — 2026-11-04

## 변경 결과

- `?view=account`: 이메일을 아이디로 사용하는 기존 Supabase 로그인, 계정 정보, 프로젝트 선택, 로그아웃을 한 화면에 모았습니다.
- `?view=signup`: 기존 signUp 요청과 입력 검증을 유지하는 독립 계정 생성 화면입니다. 권한 선택 입력은 없으며 가입 성공 응답 뒤 로그인 주소로 전환합니다. SMTP 설정과 실제 수신이 미검증임을 표시합니다.
- 업무 탭 상단의 반복 계정 drawer/form을 제거했습니다. 헤더의 계정 메뉴로 이동하며, 업무 화면은 공유 자료 상태와 업무 내용에 집중합니다.
- 방문자의 시작 화면에 소개와 참여 경로를 제공합니다. 로그인한 비회원은 계정 화면에서 참여 승인/프로젝트 상태를 확인합니다. 회원은 기존 역할에 따른 작업을 사용합니다.
- `?view=permissions`는 **프로젝트 권한 안내**입니다. 현재 선택한 프로젝트의 검증된 coordinator만 안내 내용을 볼 수 있습니다. 비회원·비로그인·개발 담당자·검토 참여자와 로컬 역할 체험은 직접 주소로 접근해도 관리자 전용 안내만 표시됩니다.
- 이 화면은 조직 전체 권한관리 기능이 아닙니다. 회원 목록과 권한 변경 입력/버튼을 만들지 않았고, 실제 권한 부여·취소 API가 없다는 상태를 명시했습니다. 기존 코드가 coordinator를 ‘전체 관리자’로 표시하는 곳도 선택한 프로젝트 범위라는 설명을 유지합니다.

## 보안 및 범위

SupabaseRepository, migration, RLS, membership 및 실제 사용자 데이터를 변경하지 않았습니다. 기존 getUser → 본인 membership → 프로젝트 자료 조회 경계를 보존했습니다. UI 접근 조건은 안내 화면 노출에만 사용하며 서버 권한을 대체하지 않습니다. anon 권한을 늘리거나 user_metadata로 권한을 판단하지 않습니다.

조직 전체 관리자와 실제 회원 권한관리 기능에는 별도 서버 모델/검증된 관리자 식별, 대상 계정 및 프로젝트 검증, 마지막 관리자 보호, 감사기록과 트랜잭션 등이 필요합니다. 이 작업에서 해당 API/RPC/마이그레이션을 구현 또는 적용하지 않았습니다. 실제 사용자 계정 생성·초대·메일 발송·역할 부여 시험은 하지 않았습니다.

## 소스와 배포

`main` 대신 원격 `codex/admin-foundation`의 `1cabc7e`에서 새 `codex/role-separated-auth` 브랜치를 만들었습니다. 기존 DEV 작업과 start.md를 보존했습니다. PR #2 head `f2bb50b6c4c315d10d6edf9f8c98cfcb28cc50dc`의 기존 배포 기능을 후속 커밋에서 보존 통합했습니다. `src/development-start.ts`, 원본 단위시험과 검증 문서는 동일하게 복원하고 메뉴/주소/렌더링 및 CSS를 통합했습니다. main/base 브랜치는 merge하거나 변경하지 않았습니다. 최신 Site source `cfa16c35`와 직접 소스 비교는 Sites 인증 제한으로 하지 못했으므로, PR #2가 그 배포에 포함되었다는 부모 스레드의 확인과 GitHub 원본을 기준으로 통합했습니다.

기존 Site ID `appgprj_6ae94f0251048191b9645ccf5f5eca2d` 및 `.openai/hosting.json`은 그대로입니다. get_site로 현재 audience가 public인 것을 확인했고 바꾸지 않았습니다.

**배포 미반영:** Sites source credential 응답은 `http_extra_header` 방식입니다. AGENTS.md의 “Sites 소스 인증은 token 없는 work_proxy만 허용하며 token-bearing 응답은 전달/사용하지 말고 해당 배포를 중단” 규칙에 따라 사용/전송하지 않고 중단했습니다. 현재 환경에는 Sites workflow helper도 없습니다. 새 Site나 우회 배포를 만들지 않았습니다. 로컬 빌드는 DB 설정 없이 fail-closed 동작을 검사한 산출물이며 곧바로 공개 배포하면 안 됩니다.

기존 공개 URL: https://hwasun-admin-review-20261103.parkjuha.chatgpt.site

GitHub `gh pr list`는 `Post https://api.github.com/graphql: Forbidden`으로 실패했습니다. API 접근 제한을 우회하지 않았습니다. PR 생성이 완료됐다고 주장하지 않습니다.

## 검증 범위

타입 검사, 단위/PGlite 검사, 빌드 및 Chromium 모의 브라우저 검사를 실행했습니다. 최종 결과는 verification.md의 2026-11-04 기록을 따릅니다. 실제 공개 사이트의 새 배포나 실제 Supabase Auth/SMTP/RLS 다중 계정 왕복을 검증한 결과가 아닙니다.

브라우저 검사에 남아 있던 이전 UI 가정도 정리했습니다: 로그인 drawer 대신 계정 주소, 모바일의 숨겨진 데스크톱 메뉴 대신 선택 메뉴, 연결 설정 누락 시 비활성 입력, 중복 ‘처리 상태’ 중 실제 편집 selector, 권한 재확인 실패 때 기존 자료 숨김. 기존 실패·격리·초안 보존 검사의 의도는 유지했습니다.


## 후속 검증 검토

초기 관리자 fixture는 한 membership만 반환하면서 프로젝트는 두 개를 반환했습니다. 2dc14b0에서는 두 번째 membership을 추가해 정합성을 맞췄으나, 후속 통합에서는 실제 어댑터의 `portal_projects.id in (membership IDs)` 요청 필터를 mock이 적용하도록 수정했습니다. 관리자 membership은 a-one 하나이며 a-two가 선택지에 없음을 추가 검증합니다. 실제 서버의 프로젝트 SELECT도 membership 기반 RLS입니다. 이것은 원격 RLS 검증을 대체하지 않습니다.

검증을 무조건 삭제하거나 모두 완화한 것은 아닙니다. 기존 UI에 의존하던 selector를 새 전용 화면으로 이동했습니다. 권한 재확인 네트워크 실패 후 자료 유지 기대값은 기존 `hideAfterReadFailure`의 격리 동작에 맞춰 자료가 숨겨지는지 검사하도록 강화했습니다. 설정 누락 시험은 비활성 입력 확인에 더해 DOM에서 비활성화를 풀고 submit을 발생시켜도 ‘저장 불가’와 localStorage 미기록을 검증합니다. 일반 필터 대신 실제 처리 상태 편집 selector를 지정했고, 숨겨진 데스크톱 메뉴 대신 모바일 선택 메뉴에서 키보드 Enter를 시험합니다. PKCE 시험은 인증 URL 제거와 일반 query/hash 보존을 그대로 검사하며, 폼이 모든 페이지에 있다는 가정만 헤더 계정 진입 존재로 바꿨습니다.
