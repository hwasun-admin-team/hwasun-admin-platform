# 교육 공동 저장 DEV 기반

이 작업은 교육일지의 공동 저장을 준비하는 좁은 데이터 계약입니다. 현재 사이트의 교육일지 작업실은 계속 브라우저 가상 저장을 사용합니다. 새 저장소를 `main.ts`나 UI에 연결하지 않았고, migration을 원격 Supabase에 적용하지 않았습니다. 실제 계정·학생·강사·사진·기관 결재자료·인증키를 만들거나 사용하지 않습니다.

## 원본과 기존 동작

- 기준: `supabase/migrations/20261103025346_collaboration_portal.sql`의 기존 프로젝트·membership·세 역할. 기존 9개 테이블과 작업/의견 정책은 보존합니다.
- 새 migration: 공식 Supabase CLI 3.0.0의 `migration new education_shared_dev`로 생성한 `20261105124832_education_shared_dev.sql`. CLI의 `SUPABASE_HOME`은 시험용 `/tmp` 경로였으며 기존 계정 프로필을 사용하지 않았습니다.
- `docs/schema/*-proposal.sql`은 개발 제출물용 미적용 초안입니다. 이 migration이 그 초안을 배포하거나 기존 task 권한을 좁히지 않습니다.
- 프런트 계약: `src/education-cloud-repository.ts`. 기존의 승인된 프로젝트용 authenticated Supabase client를 주입합니다. 별도 키·계정·service role·브라우저 자동 업로드가 없습니다.

## 역할의 의미

| 기존 프로젝트 역할 | 이 DEV 계약에서 가능한 동작 |
| --- | --- |
| coordinator | 조회와 모든 교육 DEV 동작 |
| developer | 조회, 회차 생성·휴강/복원, 초안 저장·제출 |
| reviewer | 조회, 현재 제출본 반려·모의 확정 |
| 비회원·비로그인 | 조회·쓰기 거절 |

이 표는 개발 자료를 함께 확인하는 권한입니다. 기관의 법적 서명·최종 결재·지급 권한을 뜻하지 않습니다. GitHub Owner나 클라이언트 역할 선택으로 자동 부여하지 않습니다. 세 공동개발자의 실제 Auth UUID와 프로젝트 역할을 확인한 뒤 필요한 기존 역할을 명시적으로 배정해야 합니다. 분야 담당자는 수정 영역의 독점 권한이 아니며, `created_by`도 본인 전용 수정 제한으로 사용하지 않습니다.

## 명령과 영수증

`portal_education_command(p_project_id, p_request_id, p_expected_actor_id, p_command)`는 다음 6개 동작만 받습니다.

| type | 입력 경계 |
| --- | --- |
| createSession | 프로그램·학년도·날짜·교시·가상 강사 별칭·예정/휴강. 서버가 회차 UUID 발급 |
| setSessionStatus | 회차 UUID, 기대 회차 revision, 예정/휴강 |
| saveJournal | 회차 UUID와 기대 회차 revision, 기대 일지 revision 또는 최초 `null`, 활동·다음 계획·실제 진행 분 |
| submitJournal | 회차·일지의 기대 revision과 정확한 내용 버전 |
| returnJournal | 같은 기대값과 필수 반려 사유 |
| finalizeJournal | 같은 기대값과 검토 사유 문자열. 빈 문자열 가능 |

알 수 없는 필드·로컬 ID·체험 역할·클라이언트가 지정한 행위자와 시간은 거절합니다. 프런트가 명령을 인증 대기 전에 복제하므로 이후 폼 편집이 이미 시작한 요청을 바꾸지 않습니다.

서버가 행위자·시간·payload hash를 기록합니다. 요청 키 범위는 프로젝트·행위자·동작·요청 UUID입니다. 동일 키와 동일 내용은 최초 영수증을 반환하고, 같은 키로 다른 내용을 보내면 충돌합니다. 영수증은 원래 처리 결과이며 현재 head를 뜻하지 않습니다. 최신 상태는 읽기 RPC로 다시 확인합니다. 응답 유실 뒤 새 요청 UUID를 생성하거나 성공으로 표시하지 않습니다.

## 기록과 정합성

- 회차, 일지 head, 불변 내용 버전, 처리 이벤트, 명령 영수증을 분리합니다. 모든 참조는 같은 프로젝트를 포함합니다.
- 일지 최초 저장도 head·첫 내용·이벤트·영수증이 함께 성공하거나 함께 실패해야 합니다.
- 제출은 저장된 완성 초안만 가능하고, 반려 뒤에는 새 내용 버전을 저장한 뒤 다시 제출합니다. 검토는 현재 검토 대기인 정확한 제출 버전에만 적용합니다.
- 확정본은 덮어쓰거나 삭제하지 않습니다. 이 계약에는 확정 후 정정 기능이 없습니다. 추후 명시적인 정정 관계를 설계해야 합니다.
- 회차와 일지를 일정한 순서로 잠가 휴강과 제출의 경쟁을 처리합니다. 다른 브라우저의 Web Locks에 의존하지 않습니다.
- `actualMinutes`는 실제 진행 분입니다. 지급 인정시간·강사료·세금·수당 계산을 하지 않습니다.
- 현재 가상 모델의 보관 한도는 200회차·100내용 버전·400처리 이벤트입니다. 한도 초과 때 실패해야 하며 이력을 잘라내면 안 됩니다.
- 회차 중복 판정은 서버가 정규화한 프로그램·학년도·날짜·교시·가상 강사 별칭을 기준으로 합니다. 이 문자열을 실제 프로그램 명부나 강사 식별자로 해석하지 않습니다. PostgreSQL의 collation과 JavaScript의 locale casing은 다를 수 있으므로 DTO는 서버 UUID 중복·회차별 상태를 검증하며 브라우저 시연의 문자열 중복 판정으로 전체 공동 자료를 거절하지 않습니다. Unicode/locale 정규화의 실제 입력 기준은 운영 자료 도입 전에 별도 검증해야 합니다.

`portal_education_read(p_project_id, p_expected_actor_id)`는 계약 버전·프로젝트·실제 프로젝트 역할·회차·일지를 한 일관된 JSON 결과로 반환합니다. typed parser는 메타데이터와 이벤트를 재검사하고, 기존 순수 모델로 상태·제출 버전·이력 순서가 일치하는지 재생합니다. 형식 오류를 초기 가상자료로 바꾸지 않습니다.

## 보안과 실패 처리

클라이언트는 테이블을 직접 변경하지 않고 두 공개 RPC만 호출합니다. 원자 쓰기를 위한 private helper는 별도 NOLOGIN·NOBYPASSRLS 최소 실행 역할, 빈 search path, 완전한 객체 이름, 명시적 GRANT/REVOKE와 RLS를 사용해야 합니다. 일반 authenticated 회원의 기존 membership 쓰기 권한은 추가하지 않습니다. 현재 회원·역할 검사는 재시도 영수증을 반환할 때도 적용합니다.

실행 역할의 `auth` schema 접근을 새로 부여하지 않습니다. migration 실행자가 SQL-standard `BEGIN ATOMIC` 본문으로 실제 `auth.uid()`의 OID를 생성 시 바인딩한 `education_actor()`를 만들며, 현재 PUBLIC 함수 실행 권한으로 호출합니다. 함수 소유권 이전에 필요한 자기 소유 schema CREATE와 생성자의 SET만 트랜잭션 안에서 잠시 허용한 뒤 CREATE·SET·INHERIT를 false로 복원합니다. executor는 기존 authenticated 역할을 상속하지 않습니다.

승인 DEV의 읽기 전용 메타데이터 검사에서 migration 실행 역할 `postgres`는 superuser가 아니며 CREATEROLE을 보유하고, `createrole_self_grant`는 빈 값이었습니다. `auth` schema의 USAGE와 `auth.users`의 REFERENCES를 보유하지만 다시 GRANT할 권한은 없습니다. `auth.uid()` 실행은 PUBLIC에 허용되며, 실행 역할에는 함수 권한 재부여 권한이 없습니다. `public`·`portal_private`의 CREATE 재부여는 가능합니다. 이 경계를 로컬 fixture로 재현하며, 실제 `auth` schema나 그 함수의 권한을 변경해 해결하지 않습니다. 원격 DDL은 실행하지 않았습니다.

저장소는 매 요청에서 `getUser`를 확인합니다. 그 결과의 UUID를 `p_expected_actor_id` 인증 전환 조건으로 보내고 서버가 실제 `auth.uid()`와 다르면 거절합니다. 이는 행위자를 지정하는 입력이 아니며 서버 기록은 계속 실제 `auth.uid()`입니다. SDK가 RPC 전송 중 다른 계정의 토큰을 취득하는 경우에도 새 계정 명의로 옛 편집을 저장하지 못하게 합니다.

계정·프로젝트 변경과 로그아웃은 진행 중 응답을 무효화하고 선택 프로젝트를 비웁니다. 같은 계정의 토큰 갱신은 선택을 유지합니다. 네트워크 오류, 권한 실패, 충돌과 잘못된 계약을 구분하고 저장 결과가 불명확한 오류에는 요청 UUID와 `mayHaveCommitted`를 유지합니다. raw 서버 오류·토큰·이메일을 사용자 메시지나 기록에 넣지 않습니다.

권한 회수 후 새 명령 차단과 이미 진행 중인 명령의 즉시 중단은 다릅니다. 이 계약이 제공하는 검사와 실제 다중 세션 검증 결과를 기준으로만 설명합니다. 프로젝트의 모든 특권 SQL 경로를 통제하는 즉시 회수 보장을 주장하지 않습니다.

## 로컬 자료 이동과 후속 연결

기존 `hwasun-education-dev-v1` 데이터·`SESSION-A/B/C`·revision·체험 검토 이력은 서버 기준이 아닙니다. 이 기반에는 import 기능이 없으며 자동 업로드·자동 승인 승계·서버 초기화가 없습니다. 향후 가상자료 import도 원본을 보존하고 명시적인 서버 ID 매핑·충돌 비교·초안 staging을 거쳐야 합니다.

실제 UI 연결 전에 다음을 완료해야 합니다.

1. 이 migration의 실제 대상/role 생성 권한/기존 정책·기본 GRANT를 재확인하고 별도 검토합니다. 로컬 PostgreSQL 관리자 실행이 Supabase의 migration 실행 역할을 증명하지는 않습니다. 원격 역할의 superuser/createrole·새 역할 membership·schema CREATE·함수 소유권 이전 가능 여부를 따로 확인해야 합니다. executor를 authenticated에 상속시키는 방식으로 해결하지 않습니다. 현재 원격에는 적용하지 않습니다.
2. SQL·Supabase/PostgREST 계약, 공개 RPC의 실행 권한, 익명·비회원·다른 프로젝트 직접 요청, 실제 Auth 두 세션을 검증합니다. SQL의 가상 JWT 시험을 실제 가입·로그인 시험으로 표시하지 않습니다.
3. UI 초안을 계정·프로젝트·회차별로 분리하고, 충돌 비교·응답 유실 재확인·권한 실패·미저장 입력 보존을 연결합니다. 서버 연결 실패 때 로컬 성공으로 대체하지 않습니다.
4. 승인 DEV에 호환 클라이언트와 검토된 additive migration을 배포한 뒤 가상자료로 확인합니다. RLS·GRANT·advisors 검사와 실제 두 계정 공동 흐름 성공 전에는 공동 저장 완료 표시를 바꾸지 않습니다.

예산 공동 저장은 별도 후속 범위입니다. 집행/취소가 동일 품의를 잠근 뒤 승인 원본과 유효 합계를 검사하는 원자 계약이 필요하며, 교육 저장 성공만으로 예산 정합성이나 실운영 권한이 검증되지는 않습니다.

## 검증 기록

2026-11-05 로컬 최종 검사에서 `npm test`는 38파일·244개가 통과했습니다. 새 범위는 DTO/transport 21개와 PGlite DB 12개입니다. 타입 검사를 포함한 `npm run build`, `npm run test:team` 29개, `git diff --check`도 통과했습니다. 협업 검사는 기본 실행 프로필의 자식 프로세스 `spawnSync EPERM`을 확인한 뒤, 관리 환경의 허용된 실행 프로필에서 같은 코드로 통과했습니다.

별도 실제 PostgreSQL 17.11 harness는 다음 명령으로 실행합니다. 기본 로컬 Vitest·협업 도구 검사에는 Docker 요구조건을 추가하지 않았고, 명시적 opt-in이 없으면 성공이나 skip으로 표시하지 않습니다. GitHub CI의 별도 `education-postgres-check` job은 고정된 공식 이미지로 자신의 격리 컨테이너를 준비해 같은 비 superuser·다중 세션 검사를 실행하고 정리합니다. 원격 DB나 배포용 Secret을 사용하지 않으며 실제 CI 결과는 최종 커밋에서 확인합니다.

```sh
HWASUN_EDUCATION_PG_TEST=1 node --test tests/education-cloud-postgres.test.mjs
```

이 harness는 로컬 socket의 `hwasun-education-pg`만 사용하고 task label·network none·공개 포트 없음·tmpfs를 확인합니다. 자신의 run에서 만든 가상 DB와 역할만 정리하며, 기존 executor가 있으면 임의 수정하지 않고 실패합니다. 다른 Docker나 원격 DB를 정리하지 않습니다. managed 환경에서는 해당 socket·프로세스 실행을 허용한 실행 프로필을 사용합니다.

최신 실행은 약 9.15초에 통과했습니다. 비 superuser·CREATEROLE·빈 `createrole_self_grant` 실행자의 migration 적용과 auth 권한 재부여 불가 조건을 재현했습니다. executor auth USAGE=false, 기존 PUBLIC auth.uid EXECUTE=true, 종료 후 schema CREATE=false·생성자 SET/INHERIT=false를 검사했습니다. 서로 다른 PostgreSQL 연결의 실제 Lock 대기를 확인한 뒤 다음 6개 경쟁을 검증했습니다.

- 최초 일지 저장 경쟁: 한 개만 저장되고 다른 명령은 revision 충돌
- 동일 요청 ID·동일 내용: 원래 영수증 재현과 이력 중복 없음
- 동일 요청 ID·다른 내용: 충돌, 원본 보존
- 휴강 선행 후 제출: 제출 거절
- 제출 선행 후 휴강: 휴강 거절
- 회차 잠금 대기 중 회원 삭제 commit: 대기 해제 뒤 권한 거절, 새 일지·영수증 없음

실제 reviewer 확정과 DB/JavaScript의 Greek sigma casing 차이도 확인했습니다. 이는 프로젝트의 특권 SQL 경로 전체에 대한 즉시 권한 회수 증명은 아닙니다. 원격 Supabase/PostgREST, 실제 Auth 두 계정, 운영 자료와 UI 연결은 미실시입니다.

공식 근거: [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Database Functions](https://supabase.com/docs/guides/database/functions), [Supabase CLI](https://supabase.com/docs/reference/cli/introduction), [PostgreSQL 명시적 잠금](https://www.postgresql.org/docs/current/explicit-locking.html).
