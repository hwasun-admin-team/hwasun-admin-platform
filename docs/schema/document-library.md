# 실제 문서 공동 보관함

교육일지 작업실은 사용자가 선택한 실제 HWP·HWPX·PDF 문서를 다룹니다. 운영 화면에 예시 문서·가상 수업을 자동 생성하지 않습니다. 실제 문서의 내용·파일·이름·개인정보를 소스, 테스트, 로그 또는 AI 프롬프트에 넣지 않습니다. 자동 검사는 격리된 소프트웨어 시험 자료만 사용합니다.

대상은 승인된 `hwasun-admin-dev` (`gbqmrsyjxdoyusfcjlna`)입니다. 실제 원격 ledger는 `20261106004951_actual_document_library.sql`이며 2026-11-06 00:49:51 UTC에 적용했습니다. 로컬 scaffold를 native ledger 타임스탬프로 이름만 맞췄고 SQL 바이트를 보존했습니다. SHA-256: `2b0ac4bcd17386014b7d16d6aab9fe85e9487c6fda62ae18c950132459627429`. 게시 완료 여부는 별도 Sites 게시 영수증으로 확인합니다.

## 저장 계약

- `portal_documents`: 현재 문서의 식별자, 원본 버전 ID, 현재 버전 ID, 서버 관리 revision과 메타데이터입니다.
- `portal_document_versions`: 저장된 원본·수정본의 버전 이력입니다. 기존 버전을 UPDATE/DELETE하는 앱 경로가 없습니다.
- `portal_document_uploads`: 업로드 예약과 `pending → committed` 또는 `pending → cancelled` 상태입니다. 파일을 전송하기 전에 서버가 권한·대상·예상 revision을 확인하고 UUID 경로를 정합니다.
- 비공개 Storage 버킷 `hwasun-documents`에 파일당 최대 20MB로 보관합니다. 경로는 `<project UUID>/<Auth actor UUID>/<document UUID>/<upload UUID>`입니다. 공개 버킷, 공개 URL, 장기 signed URL을 사용하지 않습니다.

`prepare → upload(upsert:false) → commit` 순서입니다. commit은 예약을 잠그고 실제 Storage 객체의 소유자·크기·MIME, 프로젝트 회원 역할과 문서 revision을 확인한 뒤 버전 추가와 현재 포인터 변경을 한 트랜잭션으로 처리합니다. 최초 저장본의 ID는 이후 저장에서도 유지합니다. 같은 upload ID의 commit 재전송은 저장된 영수증을 반환하며 revision을 추가하지 않습니다.

수정본 저장은 `expectedRevision`을 사용합니다. 두 사람이 같은 버전을 수정하면 먼저 저장한 버전만 다음 버전이 됩니다. 나중 저장은 충돌을 반환하고 기존 원본·상대방 버전을 덮어쓰지 않습니다. 클라이언트는 내 수정본을 유지하고 최신 문서와 비교하도록 안내합니다. 한글 파일을 PDF로 임의 변환하거나 원본 확장자만 바꾸어 저장하지 않습니다.

## 권한과 계정 경계

로그인과 선택 프로젝트의 `portal_memberships` 행을 서버에서 매번 확인합니다. coordinator·developer는 업로드·수정본 저장, reviewer는 보관함·이력·파일 조회만 가능합니다. GitHub Owner, ChatGPT 계정, 클라이언트에서 선택한 역할은 문서 접근 권한으로 사용하지 않습니다. 요청의 expected actor는 `auth.uid()`와 일치해야 하며 서버의 기록 작성자는 Auth UUID입니다.

비공개 함수를 실행하는 `portal_document_executor`는 NOLOGIN·NOINHERIT·NOBYPASSRLS이며 문서 테이블/Storage 객체 소유자가 아닙니다. 세 문서 테이블에 RLS를 적용하고 일반 클라이언트의 직접 테이블 DML 권한을 주지 않습니다. 공개 RPC는 invoker, 실제 명령/읽기는 고정 search_path와 row_security를 가진 비공개 definer입니다. 함수 owner로 전환한 뒤 ACL을 설정하고 PUBLIC·anon·service_role 차단 및 정확한 grantor/ACL 수를 마이그레이션 안에서 검증합니다. migration runner의 임시 SET/INHERIT 권한을 남기지 않습니다.

쓰기 명령은 회원 행에 `FOR SHARE` 잠금을 잡습니다. 회원 삭제 또는 reviewer로 역할을 내리는 UPDATE가 먼저 잠그면 쓰기는 기다린 뒤 거부됩니다. 쓰기가 먼저 회원 잠금을 잡으면 그 명령이 끝날 때까지 권한 회수가 기다립니다. 행 잠금에 필요한 `UPDATE(user_id)` 권한만 executor에 주며, RLS USING/WITH CHECK가 user_id를 현재 Auth actor로 고정합니다. 프로젝트/역할 열 수정과 회원 추가·삭제 권한은 없습니다.

클라이언트는 기존 단일 Supabase client를 재사용합니다. 각 읽기/저장은 `{userId,projectId}`와 generation에 묶고 계정·프로젝트 변경 이후 늦게 도착한 응답을 폐기합니다. 파일 다운로드 전후 Auth를 확인하며 저장된 SHA-256과 받은 파일의 해시를 비교합니다. 해시는 업로더가 선언한 무결성 값이며 서버가 파일 본문을 파싱·안전성 심사했다는 뜻은 아닙니다. 파일 편집기 역시 형식·크기·압축 해제 제한과 안전한 DOM 사용이 필요합니다.

## 실패와 파일 정리

CAS 충돌 등 명확한 실패에서는 서버의 cancel 응답을 받은 뒤에만 해당 미사용 객체를 삭제합니다. cancel과 commit은 같은 예약 행을 잠그므로 commit된 원본·수정본은 정리 경로에서 삭제할 수 없습니다. Storage UPDATE 정책이 없어 파일 교체/upsert도 허용하지 않습니다.

commit의 네트워크 응답이 사라지거나 영수증을 검증하지 못하면 저장이 이미 되었을 수 있습니다. 클라이언트는 자동으로 파일을 지우거나 덮어쓰지 않고 보관함 새로고침과 수정본 다운로드를 안내합니다. 계정 전환·권한 회수·정리 통신 실패 시 비공개 pending/cancelled 객체가 남을 수 있습니다. 관리자는 예약 상태와 실제 버전 참조를 확인한 뒤 Storage API로 정리해야 합니다. 브라우저가 임의로 모든 orphan 파일을 일괄 삭제하지 않습니다. 자동 보존기간/삭제 cron은 설정하지 않습니다.

## 검증과 남은 실제 확인

`tests/document-cloud-db.test.ts`는 NONsuperuser migration runner, RLS, 정확한 함수 ACL, 원본 보존, 영수증 재생, CAS, 경로/메타데이터 위조, 취소 후 정리, 권한 회수를 검증합니다. `tests/document-cloud-repository.test.ts`는 형식·해시, expected actor, private download, upsert 금지, 응답 불확실성, 계정 변경 후 지연 응답 폐기를 검증합니다.

`HWASUN_DOCUMENT_PG_TEST=1 node --test tests/document-cloud-postgres.test.mjs`는 PostgreSQL 17의 독립된 실제 세션에서 NONsuperuser LOGIN으로 마이그레이션하고 CAS·회원 삭제·역할 변경의 잠금 경합을 관측합니다. 테스트 컨테이너는 `hwasun-document-pg`, label `hwasun.task=actual-document-editor`, network none·포트 없음·PGDATA tmpfs여야 합니다. 테스트는 자기 실행의 가상 DB·역할만 만들고 지웁니다. 일반 PostgreSQL에는 Supabase의 Storage 정책 관리 권한 확장이 없어 fixture Storage 테이블은 migration runner가 소유합니다. 원격 Storage 정책의 실제 소유자/동작과 정책 OR 결합은 별도 확인해야 합니다.

실제 Supabase 적용 전 원격 점검에서 기존 Storage buckets와 objects policies가 모두 비어 있음을 확인했습니다. native 적용 직후 원격 카탈로그에서 버킷 private/20MB/3개 MIME, 세 테이블 RLS 활성·owner postgres, executor가 소유한 9개 함수의 정확한 ACL(인증 사용자 실행 5개, PUBLIC·anon·service_role 실행 및 grant option 없음), migration creator의 SET 권한 0개, Storage 정책 4개·UPDATE 정책 없음, 문서 테이블 각 0행·저장 객체 0개를 확인했습니다. 실제 사용자 문서를 검증용으로 올리거나 가상 문서를 시드하지 않았습니다. 실제 두 회원 계정의 로그인·공동 업로드·다른 기기 조회·동시 수정과 실제 한글 양식의 편집/저장 호환성은 별도 실무 인수 확인입니다. 소프트웨어 fixture 검사를 실제 사용자 검증으로 설명하지 않습니다.

## 확인한 문서

- [Supabase Storage 비공개 버킷과 다운로드](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Storage RLS 및 upsert 권한](https://supabase.com/docs/guides/storage/security/access-control)
- [관리 서비스 소유 객체의 권한과 postgres의 Storage 정책 관리](https://supabase.com/kb/troubleshooting/revoking-privileges-on-storage-pg_cron-vault-and-extension-objects-has-no-effect-916576)
- [Supabase 변경 이력](https://supabase.com/changelog): CLI v3의 local 기본값과 hosted 변경 확인 규칙을 확인했습니다. 이 작업의 CLI 사용은 로컬 migration scaffold에 한정하고 원격 적용은 승인된 연결의 native migration 도구로 수행합니다.
