-- Verify two independently distributed copies of the KASI getRestDeInfo feed.
-- A missing future year is normal. Never replace a complete year on a failed read.
create function portal_private.holiday_valid_year(p_year integer, p_days jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $valid$
declare item record; label jsonb; total integer := 0; lunar integer := 0; harvest integer := 0; buddha integer := 0;
begin
  if p_days is null or jsonb_typeof(p_days) <> 'object' or p_year not between 2025 and 2100 then return false; end if;
  for item in select * from jsonb_each(p_days) loop
    if item.key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or left(item.key,4) <> p_year::text
      or item.key::date is null or jsonb_typeof(item.value)<>'array' or jsonb_array_length(item.value) not between 1 and 4
      then return false; end if;
    total := total+1;
    for label in select value from jsonb_array_elements(item.value) loop
      if jsonb_typeof(label)<>'string' or (label #>> '{}') !~ '^[가-힣0-9A-Za-z ·.ㆍ(),/-]{1,80}$'
        or btrim(label #>> '{}')='' then return false; end if;
      if label #>> '{}' in ('설날','설 연휴') then lunar:=lunar+1; end if;
      if label #>> '{}' in ('추석','추석 연휴') then harvest:=harvest+1; end if;
      if label #>> '{}' in ('부처님오신날','석가탄신일') then buddha:=buddha+1; end if;
    end loop;
  end loop;
  if total not between 14 and 48 or lunar<>3 or harvest<>3 or buddha<>1 then return false; end if;
  return not exists (
    select from unnest(array['01-01','03-01','05-05','06-06','08-15','10-03','10-09','12-25'] ||
      case when p_year>=2026 then array['05-01','07-17'] else '{}'::text[] end) as f(md)
    where not (p_days ? (p_year::text||'-'||md))
  );
exception when data_exception then return false;
end;
$valid$;

create function portal_private.holiday_refresh_year(p_year integer)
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
    elsif a is distinct from b then outcome:='failed'; failure:='disagree';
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

create function portal_private.holiday_refresh_weekly()
returns void language plpgsql security invoker set search_path='' as $weekly$
declare base integer := extract(year from now() at time zone 'Asia/Seoul'); y integer;
begin
  for y in base..least(base+2,2100) loop
    perform portal_private.holiday_refresh_year(y);
  end loop;
end;
$weekly$;
revoke all on function portal_private.holiday_valid_year(integer,jsonb), portal_private.holiday_refresh_year(integer),
  portal_private.holiday_refresh_weekly() from public,anon,authenticated,service_role;

-- Revisions are append-only, including resets. Do not return actor IDs to calendar viewers.
create function portal_private.holiday_calendar_data(p_project uuid,p_from date,p_to date)
returns jsonb language sql stable security invoker set search_path='' as $data$
  select jsonb_build_object(
    'years',coalesce((select jsonb_agg(jsonb_build_object('year',y.year,'days',y.days,'status',y.status,
      'provider',y.provider,'updatedAt',y.updated_at,'checkedAt',y.checked_at) order by y.year)
      from portal_private.calendar_holiday_years y where y.year between extract(year from p_from) and extract(year from p_to)),'[]'::jsonb),
    'overrides',coalesce((select jsonb_agg(jsonb_build_object('date',holiday_date,'revision',revision,'title',title,'active',action<>'reset') order by holiday_date)
      from (select distinct on (holiday_date) holiday_date,revision,title,action from portal_private.calendar_holiday_corrections
        where project_id=p_project and holiday_date between make_date(extract(year from p_from)::int,1,1)
        and make_date(extract(year from p_to)::int,12,31) order by holiday_date,revision desc) as latest),'[]'::jsonb)
  );
$data$;
revoke all on function portal_private.holiday_calendar_data(uuid,date,date) from public,anon,authenticated,service_role;

-- Extend the staff-scoped read after its existing session, project and range checks.
do $augment$
declare body text;
  anchor constant text := '''events'',entries);';
begin
  select pg_get_functiondef(p.oid) into strict body from pg_proc p
    where p.oid='public.portal_institution_calendar_read_v1(uuid,uuid,date,date)'::regprocedure
      and p.prosecdef and p.proowner='postgres'::regrole;
  if position(anchor in body)=0 or position('portal_private.institution_calendar_actor' in body)=0 then
    raise exception 'unexpected_calendar_read';
  end if;
  execute replace(body, anchor, '''events'',entries,''holidayData'',portal_private.holiday_calendar_data(p_project_id,p_from,p_to));');
end;
$augment$;

create function public.portal_institution_calendar_holiday_save_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_date date,p_action text,p_title text,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $save$
declare actor record; last_rev integer; clean text := btrim(p_title);
begin
  select * into strict actor from portal_private.institution_calendar_actor(p_project_id,p_expected_actor_id,true);
  if actor.can_manage is not true or auth.uid() is distinct from p_expected_actor_id or p_expected_actor_id is null then
    raise exception using errcode='42501',message='calendar_manager_required';
  end if;
  if p_date is null or p_date not between date '1900-01-01' and date '2100-12-31' or p_expected_revision is null
    or p_expected_revision<0 or p_action is null or p_action not in ('set','exclude','reset')
    or (p_action='set' and (clean is null or length(clean) not between 1 and 80 or clean ~ '[[:cntrl:]<>]'))
    or (p_action<>'set' and p_title is not null) then
    raise exception using errcode='22023',message='invalid_holiday_correction';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_project_id::text||':'||(p_date-date '1900-01-01')::text,7186));
  select coalesce(max(revision),0) into last_rev from portal_private.calendar_holiday_corrections
    where project_id=p_project_id and holiday_date=p_date;
  if last_rev<>p_expected_revision then raise exception using errcode='40001',message='holiday_conflict'; end if;
  insert into portal_private.calendar_holiday_corrections(project_id,holiday_date,revision,action,title,actor_id)
    values (p_project_id,p_date,last_rev+1,p_action,clean,p_expected_actor_id);
  return jsonb_build_object('date',p_date,'revision',last_rev+1,'title',clean,'active',p_action<>'reset');
end;
$save$;
revoke all on function public.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.portal_institution_calendar_holiday_save_v1(uuid,uuid,date,text,text,integer) to authenticated;

-- Supabase pg_cron runs in GMT. Sunday 20:15 UTC = Monday 05:15 in Korea.
select cron.schedule('calendar-holidays-korea-weekly', '15 20 * * 0', 'select portal_private.holiday_refresh_weekly()');
