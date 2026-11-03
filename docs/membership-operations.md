# 최초 관리자·참여자 역할 지정과 취소 — 미실행 제안

이 문서는 관리자용이며 승인 UI가 구현됐다는 뜻이 아닙니다. 원격 계정·membership·정책·RPC는 변경하지 않았습니다. 적용 전에 **대상 프로젝트 + 정확한 Auth UUID + 역할 + 수행자**에 대한 승인이 필요합니다. 원장 이메일이나 사용자 metadata는 자동 권한 근거가 아닙니다.

## 적용 전 읽기 확인

지원되는 연결로 `hwasun-admin-dev / gbqmrsyjxdoyusfcjlna`를 확인합니다. 함께배움 또는 다른 프로젝트이면 중단합니다. 현재 호출이 거절되면 다른 연결로 우회하지 않습니다.

Auth 대시보드에서 원장/참여자 본인과 UUID를 확인하고, `portal_projects`에서 정확한 프로젝트 UUID와 이름을 확인합니다. 필요한 칼럼만 조회하고 `auth.users.*`, 비밀번호 해시·확인 토큰·세션은 조회/출력하지 않습니다.

```sql
select column_name, data_type from information_schema.columns
where table_schema='auth' and table_name='users'
and column_name in ('id','email_confirmed_at','banned_until','deleted_at','is_anonymous');
select id, name from public.portal_projects;
```

`email_confirmed_at`, `banned_until`, `deleted_at`, `is_anonymous`는 [공식 Auth user 모델](https://github.com/supabase/auth/blob/master/internal/models/user.go)에서 확인한 필드입니다. 실제 대상 스키마는 아직 조회하지 않았습니다. 누락/형식 차이가 있으면 이 템플릿을 실행하지 말고 재검토합니다.

## 검토용 부여 SQL

승인된 운영자만 지원되는 관리 SQL 경로에서 수행합니다. **기본은 ROLLBACK**이며 NULL 입력도 거절합니다. 실제 적용 승인 후에만 같은 트랜잭션의 최종 ROLLBACK을 COMMIT으로 바꿉니다. 프로젝트명은 UUID 선택 오류를 잡는 추가 확인이며 권한 근거가 아닙니다.

```sql
begin;
set local lock_timeout = '5s';
lock table public.portal_memberships in share row exclusive mode;
do $$
declare
  approved_user uuid := null;
  approved_project uuid := null;
  approved_project_name text := null;
  approved_role text := 'reviewer'; -- 최초 원장 coordinator는 별도 명시 승인
  account record;
  project_name text;
begin
  if approved_user is null or approved_project is null
     or approved_project_name is null then
    raise exception 'Exact approved user/project UUID and project name required';
  end if;
  if approved_role not in ('coordinator','developer','reviewer') then
    raise exception 'Invalid role';
  end if;
  select id, email_confirmed_at, banned_until, deleted_at, is_anonymous
    into account from auth.users where id=approved_user for update;
  if not found then raise exception 'Auth user missing'; end if;
  if account.email_confirmed_at is null or account.deleted_at is not null
     or account.banned_until > clock_timestamp()
     or account.is_anonymous is distinct from false then
    raise exception 'Confirmed active nonanonymous user required';
  end if;
  select name into project_name from public.portal_projects
    where id=approved_project for share;
  if not found or project_name is distinct from approved_project_name then
    raise exception 'Approved project mismatch';
  end if;
  if approved_role = 'coordinator' and exists (
    select 1 from public.portal_memberships
    where project_id=approved_project and role='coordinator'
  ) then raise exception 'Initial coordinator already assigned'; end if;
  if exists (select 1 from public.portal_memberships
             where project_id=approved_project and user_id=approved_user) then
    raise exception 'Membership already exists; do not overwrite';
  end if;
  insert into public.portal_memberships(project_id,user_id,role)
    values(approved_project,approved_user,approved_role);
end $$;
rollback; -- COMMIT 변경은 실제 부여 승인 후에만
```

동일 계정 행을 잠가 삭제/정지와의 경합을 줄이고 최신 상태를 확인합니다. membership의 복합 기본키도 중복 삽입을 거절합니다. 기존 membership은 INSERT로 덮어쓰지 않습니다. 역할 변경은 별도 승인·설계 대상입니다. 첫 coordinator 지정은 이미 coordinator가 없는지 별도 사전 확인하고, 존재하면 최초 지정 절차를 중단합니다.

## 정확한 적용 검증과 취소

- 실행 전: 해당 (project_id,user_id) 행이 0건인지 확인하고 승인 대상·역할·시각을 남깁니다. 결과에 인증값이나 불필요한 개인정보를 넣지 않습니다.
- 트랜잭션 중 오류/대상 불일치: **ROLLBACK**, 전체 부여 취소. 불확실하면 반복 INSERT 전에 해당 membership을 조회합니다.
- COMMIT 후: 정확한 (project_id,user_id)로 SELECT한 행이 1건이며 role이 승인값인지 확인합니다. 사용자 앱의 다시 불러오기/재로그인 및 허용·거부 동작은 별도 실제 시험입니다.
- 부여 취소: 반드시 별도 취소 승인을 받고, 최초 부여 전 0건이었다는 기록과 현재 role이 당시 부여값인지 확인합니다. 다르면 임의 삭제하지 않습니다. 현재 스키마에는 membership revision이 없으므로 중간 변경이 없었음을 관리 기록으로 확인할 수 없으면 중단합니다.
- 취소 트랜잭션에서 `portal_memberships`를 `SHARE ROW EXCLUSIVE`로 잠그고 정확한 project/user 행을 `FOR UPDATE`로 확인합니다. 해당 프로젝트의 마지막 coordinator이면 삭제하지 말고 대체 책임자 계획을 승인받습니다. **해당 한 행만** `DELETE ... WHERE project_id=승인UUID AND user_id=승인UUID AND role=승인역할 RETURNING project_id,user_id,role`로 삭제하고 1행인지 확인합니다. 0행/다른 결과면 ROLLBACK합니다. COMMIT은 취소 승인 후에만 합니다.
- 취소 후: 해당 행 0건 확인, 새 DB 요청의 RLS 차단 및 앱 다시 불러오기/저장 시 자료 제거를 실제로 검사합니다. Auth 계정·기존 의견·검수·다른 프로젝트 회원권한은 삭제하지 않습니다. 사용자가 이미 보거나 따로 저장한 자료까지 회수되는 것은 아닙니다.

위 SQL과 취소 절차는 **원격 미실행**입니다. 아래 시험은 추후 승인 UI/서버를 만들 때 필요한 계획이며 통과했다고 표시하지 않습니다.

## 추후 승인 UI 시험 계획

확인되지 않은/삭제된/정지된/익명 계정 거절, 잘못된 프로젝트 거절, 자기승격·다른 프로젝트 승인 거절, 같은 요청 중복 승인, 승인과 정지의 동시 실행, 마지막 coordinator 취소 방지, 승인 감사기록과 트랜잭션 원자성, 네트워크 응답 유실 후 조회 확인을 검증합니다. 본인 요청·coordinator 검토의 RLS와 서버 인증을 먼저 설계하고 별도 승인 후 적용해야 합니다. 현재는 이 UI/RPC/요청 테이블이 없습니다.
