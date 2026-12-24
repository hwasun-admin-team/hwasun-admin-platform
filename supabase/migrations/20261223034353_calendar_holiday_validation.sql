-- Keep fixed holidays when a lunar date and a fixed date coincide.
-- Provider order within a day is not significant. Require both names.
alter function portal_private.holiday_valid_year(integer,jsonb) rename to holiday_valid_shape;
create function portal_private.holiday_valid_year(p_year integer, p_days jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $validate$
begin
  if not portal_private.holiday_valid_shape(p_year,p_days) then return false; end if;
  return not exists (
    select 1 from (values
      ('01-01',array['1월1일','1월 1일','신정']),('03-01',array['삼일절','3·1절','3.1절']),
      ('05-01',array['노동절','근로자의 날']),('05-05',array['어린이날']),
      ('06-06',array['현충일']),('07-17',array['제헌절']),('08-15',array['광복절']),
      ('10-03',array['개천절']),('10-09',array['한글날']),('12-25',array['성탄절','기독탄신일','크리스마스'])
    ) as required(md, names)
    where (p_year>=2026 or required.md not in ('05-01','07-17'))
      and not coalesce((p_days -> (p_year::text || '-' || required.md)) ?| required.names,false)
  );
end;
$validate$;
revoke all on function portal_private.holiday_valid_year(integer,jsonb) from public,anon,authenticated,service_role;

create or replace function portal_private.holiday_refresh_year(p_year integer)
returns text language plpgsql security invoker set search_path='' as $refresh$
declare a jsonb; b jsonb; outcome text; failure text;
begin
  if p_year not between 2025 and 2100 then raise exception 'year_out_of_range'; end if;
  if not pg_try_advisory_xact_lock(234918,p_year) then return 'busy'; end if;
  begin
    a := portal_private.holiday_public_year(p_year,'kasi-mirror');
    b := portal_private.holiday_public_year(p_year,'kasi-archive');
    if a is null and b is null and p_year > extract(year from now() at time zone 'Asia/Seoul')
       and not exists(select from portal_private.calendar_holiday_years where year=p_year and updated_at is not null)
      then outcome:='pending';
    elsif a is null or b is null or not (a @> b and b @> a) then outcome:='failed'; failure:='disagree';
    elsif not portal_private.holiday_valid_year(p_year,a) then outcome:='failed'; failure:='invalid';
    else outcome:='ok'; end if;
  exception when others then
    outcome:='failed'; failure:='provider';
  end;
  insert into portal_private.calendar_holiday_years as prev(year,days,status,checked_at,updated_at,error_code)
    values(p_year,case when outcome='ok' then a else '{}'::jsonb end,outcome,now(),case when outcome='ok' then now() end,failure)
    on conflict(year) do update set
      days=case when outcome='ok' then excluded.days else prev.days end,
      updated_at=case when outcome='ok' and excluded.days is distinct from prev.days then now() else prev.updated_at end,
      checked_at=now(),status=outcome,error_code=failure;
  return outcome;
end;
$refresh$;

-- Default-deny private tables. Only postgres-owned functions perform access.
create policy holiday_private_only on portal_private.calendar_holiday_years
  as restrictive for all to anon, authenticated using(false) with check(false);
create policy corrections_private_only on portal_private.calendar_holiday_corrections
  as restrictive for all to anon, authenticated using(false) with check(false);

-- The Data API wrapper is an invoker. The private implementation verifies
-- the session, active project, staff permissions, write locks and revision.
alter function public.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer) set schema portal_private;
create function public.portal_institution_calendar_holiday_save_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_date date,p_action text,p_title text,p_expected_revision integer)
returns jsonb language sql volatile security invoker set search_path='' as $wrapper$
  select portal_private.portal_institution_calendar_holiday_save_v1(
    p_project_id,p_expected_actor_id,p_date,p_action,p_title,p_expected_revision);
$wrapper$;
revoke all on function public.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer),
  portal_private.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer),
  portal_private.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer) to authenticated;
