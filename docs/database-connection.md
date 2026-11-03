# 공용 개발 DB와 로그인 상태 — 2026-11-03

## 현재 결과와 확인 주체

대상은 오직 `hwasun-admin-dev`, project ref `gbqmrsyjxdoyusfcjlna`, organization `ajmdppkccesrtahnjbfu`, 서울 `ap-northeast-2`입니다. 부모가 사용자 승인된 새 연결 `link_6ae9482c931481919bfc52d4bfddbe18`에서 아래 원격 적용·조회 결과를 전달했습니다. 자식 작업은 해당 결과에 맞춘 로컬 코드/문서 정합화이며 새 원격 작업을 수행하지 않았습니다.

초기 자식 도구에는 link_id 인수가 없어 get_project/list_tables가 권한 거절됐습니다. 그 연결을 재시도하거나 우회하지 않았습니다. 이후 부모의 올바른 새 연결에서 작업이 완료됐으므로 **현재 원격 스키마 미적용 상태가 아닙니다.**

실제 두 사용자의 브라우저 로그인·의견 교환·재접속 시험은 아직 미실시입니다. 이후 개발 브랜치 push와 소유자 비공개 게시가 완료됐습니다. 최신 원본/배포 대응은 [배포 기록](test-deployment.md)을 확인하세요. PR은 만들지 않았습니다.

## 원격 마이그레이션 ledger와 로컬 기록

| 실제 원격 version | name                                 | 로컬 파일                                                                   |
| ----------------- | ------------------------------------ | --------------------------------------------------------------------------- |
| 20261103025346    | collaboration_portal                 | supabase/migrations/20261103025346_collaboration_portal.sql                 |
| 20261103025600    | restrict_auto_rls_function_execution | supabase/migrations/20261103025600_restrict_auto_rls_function_execution.sql |

첫 SQL은 부모에게 전달한 전문과 동일합니다. 기존 미게시 로컬 version `20261103024014`를 실제 원격 version으로 이름만 변경했으며 구버전 파일을 중복으로 남기지 않았습니다. 원격 ledger는 수정하지 않았습니다. 첫 SQL의 SHA-256은 `e60e6c083ac4dcda97c3898cf1e63b37356de6fb69277cb39337d7496b2c020d`입니다.

두 번째 원격에 실제 적용된 SQL 전문은 다음과 같으며 로컬 파일에도 그대로 보존합니다.

```sql
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
```

`public.rls_auto_enable()`은 프로젝트 생성 설정의 automatic RLS가 만든 **플랫폼 event-trigger 함수**입니다. SECURITY DEFINER이며 search_path는 pg_catalog로 고정돼 있습니다. public 테이블의 RLS를 켜는 `ensure_rls` 이벤트 트리거에 연결돼 있습니다. 최초 security advisor WARN 2개를 보고 불필요한 클라이언트 EXECUTE를 제거했습니다. 일반 RPC에서 실제 악용 가능함을 입증한 취약점이라고 해석하지 않습니다. 적용 후 트리거는 계속 enabled `O`입니다.

### 깨끗한 로컬 DB 재현 전제

일반 PostgreSQL/PGlite에는 플랫폼 함수가 없을 수 있습니다. 먼저 `scripts/auto-rls-preflight.sql`로 존재·형식·트리거를 확인하세요. 함수가 없으면 두 번째 원격 ledger SQL을 무조건 실행하지 않습니다. 로컬 스키마 재현에는 첫 migration을 적용하고, 플랫폼 함수 ACL 시험은 **시험 전용 event-trigger fixture를 만든 로컬 테스트**로 분리합니다. 테스트 fixture는 플랫폼 자동 RLS 동작의 복제품이 아닙니다.

새 Supabase DB에 전체 ledger를 재생하려면 automatic RLS 함수가 실제 존재하고 대상 정의가 맞는지 먼저 확인해야 합니다. 없으면 관리 설정/부트스트랩 정책을 먼저 결정해야 하며, 이 파일을 조건부 SQL로 바꾸거나 원격 ledger를 조작하거나 임의 플랫폼 함수를 운영 DB에 만들지 않습니다. 기존 대상에는 이미 두 migration이 적용돼 있으므로 재적용하지 않습니다.

## 실제 원격 검사 결과(부모 제공)

- public `portal_*` 9개 모두 RLS true.
- 원격 메타데이터 boolean 13개 모두 true: 9개 테이블 RLS, anon 의견 SELECT 차단, authenticated membership INSERT/UPDATE 차단, 의견 author INSERT 지정·project UPDATE·revision UPDATE·DELETE 차단, anon private helper EXECUTE 차단, private SECURITY DEFINER 함수 없음, 자동 RLS 함수 anon/authenticated EXECUTE 차단, 자동 RLS trigger enabled O.
- authenticated 모의 UUID와 `user_metadata.role=coordinator` 위조값을 설정한 트랜잭션에서 비회원 projects/tasks SELECT 0행, tasks UPDATE 0행. anon feedback SELECT는 insufficient_privilege.
- 위 모의 검사 트랜잭션은 모두 ROLLBACK. 사용자·회원·영구 시험자료를 추가하지 않았습니다.
- 최종 **security advisor `lints=[]`**. performance advisor 결과는 이번 전달 내역에 없으므로 통과했다고 주장하지 않습니다.

이는 **원격 SQL/JWT 모의 권한검사**입니다. 실제 인증 세션 두 개에서 성공한 시험과 구분합니다. Data API 설정 화면의 세부 토글 값을 이 결과만으로 별도 추정하지 않습니다. 실제 테이블 GRANT/RLS는 명시적으로 확인됐습니다.

## 실제 보관 자료

| 테이블                 | 행 수 |
| ---------------------- | ----: |
| portal_projects        |     1 |
| portal_phases          |     4 |
| portal_tasks           |     2 |
| portal_decisions       |     1 |
| portal_preview_targets |     6 |
| portal_memberships     |     0 |
| portal_feedback        |     0 |
| portal_replies         |     0 |
| portal_reviews         |     0 |

모두 가상 시드입니다. 새 사용자나 실제 교육생/강사 자료를 만들지 않았습니다. 시험자료 삭제도 수행하지 않았습니다.

## 저장과 권한 구조

`PortalRepository.load/execute(Command)`가 데이터 경계입니다. SupabaseRepository는 개별 행/컬럼만 변경합니다. 작업·상태·결정은 project_id/id/expected revision 조건으로 갱신하고 0행은 충돌 또는 권한 부족으로 처리합니다. revision 증가는 DB trigger가 담당합니다. 전체 JSON 스냅샷을 공용 DB에 덮어쓰지 않습니다.

의견/답변/검수는 요청 UUID를 유지해 재시도하고, 동일 UUID의 동일 내용만 이미 성공한 요청으로 인정합니다. 의견 본문 중복도 DB unique 인덱스로 제한합니다. 검수 기록은 추가형이며 업무 상태는 별도 담당자가 변경합니다.

모든 테이블 RLS와 최소 컬럼 GRANT를 사용합니다. 총괄/개발자는 작업·의견 상태를 변경하고 결정은 총괄만 변경합니다. 모든 회원은 의견·답변·검수를 추가할 수 있습니다. membership은 본인 조회만 가능하고 클라이언트 쓰기 권한이 없습니다. user_metadata로 권한을 판단하지 않습니다. 개발 참여 권한과 실제 교육원 업무자료 접근권한은 별개입니다.

## 로그인과 화면

기존 Supabase Auth 사용자의 이메일·비밀번호 `signInWithPassword`만 구현했습니다. 비밀번호는 SDK 인증 요청에만 사용하고 입력 필드를 즉시 비웁니다. 비밀번호/세션 토큰을 앱 로그·분석·보고에 남기지 않습니다. 세션 저장·갱신은 SDK가 관리합니다. 가입·초대·메일 발송·비밀번호 재설정·계정 생성은 구현하거나 실행하지 않았습니다.

본인 membership에 속하고 RLS로 조회 가능한 프로젝트만 선택합니다. 한 개면 자동 선택하고 여러 개면 직접 선택합니다. 미회원 계정은 자료 없이 권한 없음과 로그아웃을 표시합니다. 인증 실패/연결 실패를 성공으로 표시하지 않습니다.

로그아웃(`scope: local`), 다른 탭 세션 종료, 계정 변경 시 자료·프로젝트·요청 ID를 즉시 비웁니다. 이전 사용자/프로젝트의 늦은 응답은 generation 검사로 폐기합니다. 로그아웃 요청 실패 시 자료를 비운 채 재시도를 제공합니다. 모든 기기의 액세스 토큰을 즉시 폐기했다고 주장하지 않습니다.

부모가 승인된 연결에서 조회한 공개 클라이언트 설정은 git 제외 `.env.local`에 보관합니다. `.env.example` 키는 빈 값입니다. 새 비밀키를 만들지 않았습니다. 현재 개발 환경은 DB 모드 로그인 화면이며 계정·회원 미준비 때문에 실제 공용자료 화면은 검증하지 않았습니다. 새 체크아웃의 기본은 demo이고 demo 자료를 자동 업로드하지 않습니다.

## 실행한 로컬 검사

- `npm run build`: 타입 검사 및 정적 빌드 통과.
- `npm test`: 모델 5개, SDK transport 모의시험 8개, 로컬 PostgreSQL SQL 시험 10개. 23개 통과.
- `npm run test:e2e`: 기존 데스크톱/모바일 화면 10개 통과.
- `npm run test:cloud-ui`: DB 구성 누락 시 자료/쓰기 차단 1개 통과.
- `npm run test:auth-ui`: 로그인 HTTP 모의시험 5개 통과. 인증 실패, 미회원, 프로젝트 전환, A→로그아웃→B 자료 격리, 늦은 응답 폐기, 로그아웃 실패, 다른 탭 로그아웃을 확인했습니다.
- 로그인 시험은 Auth/Data API를 브라우저에서 가로채 가상 응답으로 대체합니다. 실제 계정·비밀번호·유효 토큰을 사용하지 않으며 trace/video/screenshot을 끕니다.
- 로컬 SQL 시험의 모의 사용자 UUID/회원 fixture는 메모리 DB에만 존재합니다. 플랫폼 자동 RLS fixture 시험은 ACL 제한과 트리거 활성 상태를 확인하며 플랫폼 구현 자체의 검증은 아닙니다.

## 다음 실제 로그인 검증

별도 승인된 기존 계정 A(검수자), B(개발자), 비회원 계정 및 총괄 역할 확인 방법이 필요합니다. 실제 계정 생성·초대·회원 배정은 아직 하지 않았습니다. 사용자 접근 가능한 미리보기 환경도 필요하며 공개/비공개 호스팅은 별도 승인 범위입니다.

준비 후 독립 브라우저 세션에서 A 의견 등록 → B 조회/답변/상태 변경 → A 새로고침/재접속 → 비회원/비로그인 차단 → 역할 상승/중복/동시수정/네트워크 실패를 확인합니다. 시험 자료 ID와 결과를 기록하고 임의 삭제하지 않습니다. 그 전에는 실제 두 사용자 연동 검증 완료로 표시하지 않습니다.

공식 참고: [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [기존 사용자 로그인](https://supabase.com/docs/reference/javascript/auth-signinwithpassword), [인증 변경 이벤트](https://supabase.com/docs/reference/javascript/auth-onauthstatechange). SDK 2.118.0, PGlite 0.5.14를 잠금파일로 고정했습니다.
