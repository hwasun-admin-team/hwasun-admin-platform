# 공용 개발 DB 연결 준비 — 2026-11-03

## 대상과 승인

- 유일한 대상: `hwasun-admin-dev`, project ref `gbqmrsyjxdoyusfcjlna`, organization `ajmdppkccesrtahnjbfu`, 서울 `ap-northeast-2`.
- 새 연결 라우팅 ID: `link_6ae9482c931481919bfc52d4bfddbe18`. 인증 비밀값이 아닙니다.
- 사용자 승인: 위 새 프로젝트의 공동제작 테이블·RLS·앱 연결 및 가상자료 시험.
- 기존 함께배움/Primary 연결, 실제 사용자 초대·메일·비밀키 생성·토큰 전달·운영 전환·삭제는 범위 밖입니다.

## 실제 접근 결과와 적용 상태

자식 환경에 노출된 Supabase get_project/list_tables 스키마에는 link_id가 없습니다. 정확한 새 project ref로 두 읽기 호출을 했으나 모두 `MCP error -32600: You do not have permission to perform this action`을 반환했습니다. 도구 부재나 네트워크 실패가 아닌 연결 권한 거절입니다. 재시도/다른 연결 우회는 하지 않았습니다. 부모는 새 연결에서 ACTIVE_HEALTHY 및 public 빈 테이블을 확인했다고 전달했지만 자식에서 독립 확인하지 못했습니다.

**이 작업에서 원격 DB 적용/쿼리/Advisory 실행은 0건**입니다. 원격 public에 테이블을 만들었다거나 권한 검증을 완료했다고 보고해서는 안 됩니다. 이후 부모가 승인된 새 연결에서 조회한 프로젝트 URL/활성 publishable 키를 전달하여, git 제외 대상 `.env.local`에 공용 개발 모드를 구성했습니다. 자식은 키를 새로 생성하거나 비밀키를 조회하지 않았습니다. 인증 세션은 없으므로 아직 공용 자료를 조회할 수 없습니다.

## 검토 가능한 마이그레이션

`supabase/migrations/20261103024014_collaboration_portal.sql`.
Supabase CLI 2.81.3의 `migration new --help`를 확인한 후 `migration new collaboration_portal`로 생성한 파일입니다. CLI 3.0.0은 읽기 전용 사용자 홈 캐시 생성 실패로 사용하지 못했습니다. 2.81.3 npm 설치는 다운로드에서 직접 DNS 오류가 발생해, 기존 HTTPS 프록시를 사용하는 curl로 공식 릴리스 바이너리를 받아 파일 생성에만 사용했습니다. CLI 로그인/원격 DB 연결은 하지 않았습니다. CLI를 앱 의존성에 남기지 않았습니다.

9개 테이블: portal_projects, portal_memberships, portal_phases, portal_tasks, portal_preview_targets, portal_feedback, portal_reviews, portal_replies, portal_decisions.

- 모든 테이블 RLS 활성화. PUBLIC/anon/authenticated 권한을 먼저 제거하고 필요한 SELECT, 제한된 컬럼 INSERT/UPDATE만 부여합니다. DELETE/TRUNCATE 권한 없음.
- 회원은 본인 membership만 조회. 클라이언트에 membership 작성/수정 권한 없음. 총괄도 자기승격/다른 회원 초대 불가.
- 총괄/개발자: 작업·의견 처리 상태 변경. 총괄만 결정 완료 변경.
- 모든 프로젝트 회원: 의견·답변·검수 기록 추가. 작성자 ID/작성일은 서버 기본값. 수정 가능한 user_metadata는 사용하지 않음.
- 검수는 추가형 기록. 검수 결과만으로 workflow 상태를 몰래 바꾸지 않음. 총괄/개발자가 별도로 상태를 처리합니다.
- 요청 UUID PK로 재시도 중복 처리. 의견은 작성자·버전·위치·종류·정규화 본문 해시의 unique 인덱스도 사용합니다.
- 작업/상태/결정 변경은 앱에서 id+project_id+expected revision 조건으로 갱신하고 0행을 충돌 또는 권한 부족으로 표시합니다. 서버 trigger가 revision 증가를 담당합니다.
- SECURITY DEFINER 함수와 뷰 없음. private 함수는 SECURITY INVOKER와 고정 빈 search_path 사용. 기본 PUBLIC EXECUTE 제거. 회원 확인 함수만 authenticated EXECUTE 허용.
- 앱 API의 권한은 DB 정책이 최종 판단합니다. UI 버튼 비활성화는 보조 수단입니다.

## 적용 시 생성될 자료(아직 원격 생성 안 됨)

프로젝트 1행, 단계 4행, 가상 작업 2행, 결정 1행, 샘플 위치/버전 6행. 회원·사용자·의견·검수·답변 0행. ID는 DB에서 생성하고 이후 조회하여 사용합니다. 실제 교육생/강사 데이터는 없습니다. 삭제 SQL은 포함하지 않습니다.

## 앱 경계

`PortalRepository.load/execute(Command)`를 사용합니다. `save(State)`는 BrowserRepository의 로컬 시제품 구현 내부에만 남아 있습니다. SupabaseRepository는 개별 테이블의 컬럼 변경만 전송하며 전체 JSON 스냅샷을 덮어쓰지 않습니다.

`VITE_DATA_MODE=demo`가 기본. `.env.example`에는 승인된 URL과 빈 publishable 키 자리만 있습니다. `supabase` 모드는 정확한 승인 URL과 `sb_publishable_` 접두 키만 허용합니다. 연결 실패 시 가상 seed나 임시저장으로 조용히 대체하지 않고 자료를 비우고 쓰기를 차단합니다. 자동 demo 자료 업로드 없음.

기존 Supabase Auth 사용자는 이메일·비밀번호로 로그인할 수 있습니다. 앱의 `signInWithPassword` 호출만 사용하며 비밀번호는 인증 서버로 직접 전송하고 앱 로그·분석·보고·별도 저장소에 남기지 않습니다. 입력 필드는 요청 직후 비웁니다. 세션의 보관·갱신은 Supabase SDK가 처리합니다. 가입, 초대, 이메일 발송, 재설정, OAuth 생성 기능은 없습니다.

본인 membership과 RLS로 읽을 수 있는 프로젝트만 목록에 표시합니다. 여러 프로젝트가 있으면 직접 선택하고 한 개면 자동 선택합니다. 미회원 로그인은 자료를 비운 채 권한 없음과 로그아웃을 표시합니다. 조회 실패 시 demo 자료로 대체하지 않습니다.

로그아웃은 현재 브라우저 세션 범위(`scope: local`)이며 화면자료·프로젝트·요청 ID를 즉시 비웁니다. 다른 탭의 인증 변경도 반영합니다. 늦게 끝난 이전 사용자/프로젝트 조회는 generation 검사로 폐기합니다. 로그아웃 요청 실패 시 자료는 계속 비운 채 재시도를 제공합니다. 모든 기기의 액세스 토큰을 즉시 폐기했다고 주장하지 않습니다. 체험 역할 선택은 demo에서만 허용됩니다.

이메일/비밀번호 로그인 UI는 구현됐으나 실제 시험 계정·회원 할당·원격 스키마 적용은 이 작업에서 수행하지 않았습니다. 실인증/공용 DB 시험은 여전히 미실시입니다.

## 부모 측 지원되는 새 연결에서 진행할 순서

1. 정확한 link_id가 지원되는 도구로 get_project의 ID·조직·리전·이름 확인. list_tables(public) 확인.
2. `scripts/db-preflight.sql` 실행: 현재 테이블, 함수, default grants, RLS 이벤트 트리거 등 조회. Data API on/off 및 노출 스키마가 SQL에 보이지 않으면 설정 UI/API에서 확인합니다. NULL을 활성화 증거로 보지 않습니다.
3. 위 migration 전문을 새 프로젝트에 한 번 적용. 동일 이름/테이블이 이미 있으면 재적용하지 않고 이력·내용부터 비교합니다. 명시적 GRANT/RLS가 있으므로 자동 노출/자동 RLS 기본값에 의존하지 않습니다.
4. `scripts/db-postflight.sql`로 실제 RLS/정책/컬럼권한/함수 EXECUTE/행 수 확인. security 및 performance Advisory 조회; 원래 프로젝트 경고와 신규 경고를 구분해 기록.
5. 지원되는 도구에서 URL/publishable key만 조회하고 지정 환경에 구성. secret/service_role/DB password를 요청하거나 가져오지 않습니다.
6. 승인된 별도 시험 사용자 A(검수자), B(개발자), 비회원 C와 총괄 역할 확인 방식이 필요합니다. 실제 계정 생성·초대 및 membership 할당은 별도 승인 범위 확인 후 진행. 계정/비밀번호/장기토큰을 임의로 만들지 않습니다.
7. 독립 브라우저 컨텍스트에서 실제 로그인: A 의견 → B 다시 불러오기·답변·상태변경 → A 새로고침 확인 → 재접속 보존 → 비회원/비로그인 차단 → 역할 상승·작성자 위조·충돌·중복·네트워크 실패 확인. 사용자 화면과 DB행을 함께 확인합니다. 자동 실시간 구독은 없으며 새로 불러오기로 갱신합니다.
8. 시험 데이터 ID/종류를 기록하고 삭제하지 않습니다. 실제 브라우저 로그인 시험이 끝나기 전 완료로 표시하지 않습니다.

## 검증 구분

- `npm test`: 모델 5개 + SDK 어댑터 모의 transport 8개 + PGlite PostgreSQL SQL 권한 시험 9개 = 22개 통과.
- SQL 시험은 로컬 메모리 DB에 모의 auth 스키마·가상 사용자 UUID 4개 및 회원 3개를 만든 시험입니다. 독립된 JWT sub/DB role 설정으로 A 작성/B 조회·답변, 상태 권한, revision, 중복, 비회원/anon, 자기승격 및 user_metadata 위조, 추가형 검수 검증. 실제 Supabase 로그인 시험이 아닙니다.
- 실제 원격 데이터/설정/Advisory, 실제 두 사용자 인증·동기화·재접속은 접근 거절로 **미실시**입니다.
- `npm run test:e2e`: 기존 demo 브라우저 시험 10개 통과. `npm run test:cloud-ui`: 잘못된 DB 구성에서 쓰기를 차단하고 demo 자료를 공용 자료처럼 표시하지 않는 시험 1개 통과. 모두 로컬 화면 동작 검증이며 공용 DB 연동 성공의 증거가 아닙니다.
- `npm ci --cache /tmp/hwasun-npm-cache`, `npm run build`(타입검사 포함), `git diff --check` 통과.

공식 확인 자료: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [변경사항](https://supabase.com/changelog), [구형 TLS 암호 지원 변경](https://supabase.com/changelog/cbc-tls-ciphers-deprecated). 현대 Chromium/Node의 TLS 검증을 유지합니다. SDK `@supabase/supabase-js` 2.118.0과 시험 엔진 `@electric-sql/pglite` 0.5.14를 잠금파일로 고정했습니다.

## 기존 사용자 로그인 추가 검사

`npm run test:auth-ui`의 Chromium HTTP 모의시험 5개 통과. 기존 사용자 로그인 성공/실패, 미회원 거부, 회원 프로젝트 선택과 전환, A→로그아웃→B 자료 격리, 늦은 조회 응답 폐기, 로그아웃 실패 시 자료 제거/재시도, 다른 탭 로그아웃 전파를 확인했습니다. 모든 Auth/Data API 응답을 브라우저에서 가로채 가상 응답으로 대체했으며 실제 계정/이메일/비밀번호/세션 토큰은 사용하지 않았습니다. 테스트 trace/video/screenshot은 비활성화합니다. 실로그인 성공으로 보고해서는 안 됩니다.

필요한 SQL 차이: 없음. 기존 portal_memberships 본인 조회 정책과 portal_projects 회원 조회 정책을 그대로 사용합니다.
