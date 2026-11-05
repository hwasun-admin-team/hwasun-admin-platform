-- 대상: hwasun-admin-dev / gbqmrsyjxdoyusfcjlna 전용 관리자 SQL 연결.
-- 2026-11-05 사용자가 아래 두 동업자의 최고 프로젝트 역할을 명시 승인했습니다.
-- 이 파일은 Auth 계정·조직 Owner·Sites 권한·RLS를 생성하거나 변경하지 않습니다.
-- 실행 전에 연결의 project ref를 확인하세요. 아래 UUID/이름 검사는 추가 대상 확인입니다.
-- 기본은 검증 후 ROLLBACK입니다. 두 본인 계정이 가입·이메일 확인을 마친 뒤
-- 실제 적용 시 마지막 rollback만 commit으로 바꾸세요. 추가 권한 승인은 필요하지 않습니다.
-- 모든 문장을 같은 세션에서 실행합니다. 오류가 발생하면 그 세션에서 ROLLBACK합니다.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

-- 짧은 관리자 작업 동안 이메일 식별 대상과 회원권한의 동시 변경을 막습니다.
lock table auth.users in share mode;
lock table public.portal_memberships in share row exclusive mode;

do $$
declare
  approved_project constant uuid := '89dfa6ca-8ac7-4c87-a4ed-c09e608462fd';
  approved_project_name constant text := '화순 공동제작 개발 검증';
  approved_emails constant text[] := array['qba36300@gmail.com', 'wwemy28@gmail.com'];
  approved_users uuid[] := array[]::uuid[];
  approved_email text;
  matching_identities bigint;
  account record;
begin
  perform p.id from public.portal_projects p
    where p.id = approved_project and p.name = approved_project_name
    for share;
  if not found then
    raise exception 'Approved project ID/name mismatch';
  end if;

  -- 두 사람을 모두 검증한 후에만 회원권한을 변경합니다.
  for approved_email in select unnest(approved_emails) order by 1 loop
    select count(*) into matching_identities
      from auth.users u where lower(u.email) = approved_email;
    if matching_identities <> 1 then
      raise exception 'Exactly one registered Auth identity is required for each approved email';
    end if;
    select u.id, u.email_confirmed_at, u.banned_until, u.deleted_at, u.is_anonymous
      into account from auth.users u where lower(u.email) = approved_email
      for update;
    if account.email_confirmed_at is null or account.deleted_at is not null
       or account.banned_until > clock_timestamp()
       or account.is_anonymous is distinct from false then
      raise exception 'Confirmed active nonanonymous users are required';
    end if;
    approved_users := array_append(approved_users, account.id);
  end loop;

  if cardinality(approved_users) <> 2 or approved_users[1] = approved_users[2] then
    raise exception 'Two distinct approved Auth users are required';
  end if;

  insert into public.portal_memberships as existing(project_id, user_id, role)
    select approved_project, id, 'coordinator' from unnest(approved_users) as target(id)
    on conflict(project_id, user_id) do update set role = excluded.role
    where existing.role is distinct from excluded.role;

  if (select count(*) from public.portal_memberships m
      where m.project_id = approved_project and m.user_id = any(approved_users)
        and m.role = 'coordinator') <> 2 then
    raise exception 'Both approved coordinator memberships must be present';
  end if;
end;
$$;

-- 최소 결과만 출력합니다. 기본 ROLLBACK에서는 아래 역할이 영구 적용되지 않습니다.
select m.project_id, m.user_id, m.role from public.portal_memberships m
  join auth.users u on u.id = m.user_id
  where m.project_id = '89dfa6ca-8ac7-4c87-a4ed-c09e608462fd'
    and lower(u.email) in ('qba36300@gmail.com', 'wwemy28@gmail.com')
  order by m.user_id;

rollback; -- 실제 적용 시 이 마지막 문장만 COMMIT으로 변경하고 재조회합니다.
