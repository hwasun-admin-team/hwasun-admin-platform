-- Only the scheduler can contact the allowlisted public data feeds.
-- No institution, employee, task or session data is sent to the providers.
do $install$
declare func regprocedure;
begin
  if not exists (select 1 from pg_extension where extname = 'http') then
    create extension http with schema extensions;
    for func in select p.oid::regprocedure
      from pg_proc p join pg_depend d on d.classid='pg_proc'::regclass and d.objid=p.oid
      join pg_extension e on e.oid=d.refobjid and d.refclassid='pg_extension'::regclass
      where d.deptype='e' and e.extname='http'
    loop
      execute format('revoke all on function %s from public, anon, authenticated, service_role',func);
    end loop;
  end if;
end;
$install$;

create table portal_private.calendar_holiday_years (
  year integer primary key check (year between 2025 and 2100),
  days jsonb not null default '{}'::jsonb check (jsonb_typeof(days)='object'),
  status text not null check (status in ('pending','ok','failed')),
  provider text not null default 'kasi-mirror',
  checked_at timestamptz not null default now(),
  updated_at timestamptz,
  error_code text
);
create table portal_private.calendar_holiday_corrections (
  project_id uuid not null,
  holiday_date date not null check (holiday_date between date '1900-01-01' and date '2100-12-31'),
  revision integer not null check (revision > 0),
  action text not null check (action in ('set','exclude','reset')),
  title text,
  actor_id uuid not null,
  changed_at timestamptz not null default now(),
  primary key (project_id,holiday_date,revision),
  check ((action='set') = (title is not null))
);
alter table portal_private.calendar_holiday_years enable row level security;
alter table portal_private.calendar_holiday_corrections enable row level security;
revoke all on portal_private.calendar_holiday_years, portal_private.calendar_holiday_corrections from public, anon, authenticated, service_role;

-- Fetch bodies are untrusted. The importer validates date keys and names
-- separately, and never exposes raw provider responses in the calendar API.
create function portal_private.holiday_public_year(p_year integer, p_provider text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog, extensions as $fetch$
declare
  endpoint text;
  reply record;
begin
  if p_year is null or p_year not between 2025 and 2100 then raise exception 'invalid_year'; end if;
  endpoint := case p_provider
    when 'kasi-mirror' then 'https://raw.githubusercontent.com/hyunbinseo/open-data/main/data/holidays/'
    when 'kasi-archive' then 'https://calendar.daehyeoni.dev/'
    else null end;
  if endpoint is null then raise exception 'unknown_feed'; end if;
  perform set_config('http.curlopt_timeout_ms','5500',true);
  perform set_config('http.curlopt_connecttimeout_ms','3000',true);
  select status, content into strict reply from extensions.http_get((endpoint || p_year || '.json')::varchar);
  if reply.status=404 then return null; end if;
  if reply.status<>200 or reply.content is null or octet_length(reply.content) not between 50 and 32000 then
    raise exception 'invalid_response';
  end if;
  return reply.content::jsonb;
end;
$fetch$;
revoke all on function portal_private.holiday_public_year(integer,text) from public,anon,authenticated,service_role;
