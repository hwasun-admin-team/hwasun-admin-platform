begin;

create table portal_private.staff_calendar_stickers (
  project_id uuid not null references public.portal_projects(id),
  actor_id uuid not null references auth.users(id),
  id uuid not null,
  body text not null check (char_length(body) between 0 and 1000),
  content jsonb,
  color text not null check (color in ('yellow','green','blue','pink')),
  created_at timestamptz not null default statement_timestamp(),
  revision integer not null default 1,
  primary key (project_id,actor_id,id)
);
alter table portal_private.staff_calendar_stickers enable row level security;
revoke all on portal_private.staff_calendar_stickers from public,anon,authenticated,service_role;
grant select,insert,delete,update(body,color,revision,content) on portal_private.staff_calendar_stickers to portal_foundation_executor;
create policy sticker_owner on portal_private.staff_calendar_stickers to portal_foundation_executor
  using (actor_id = (select portal_private.foundation_actor()))
  with check (actor_id = (select portal_private.foundation_actor()));

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public,portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create or replace function portal_private.staff_duty_memo_read(p_project uuid,p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,false);
  return jsonb_build_object('memos',(
    select coalesce(jsonb_agg(jsonb_build_object('date',m.memo_date,'text',m.body) order by m.memo_date),'[]'::jsonb)
    from portal_private.staff_duty_day_memos m where m.project_id=p_project and m.actor_id=p_actor
  ),'stickers',(
    select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'text',s.body,'content',s.content,'color',s.color,
      'createdAt',s.created_at,'revision',s.revision) order by s.created_at desc,s.id),'[]'::jsonb)
    from portal_private.staff_calendar_stickers s where s.project_id=p_project and s.actor_id=p_actor
  ));
end;
$fn$;

create function portal_private.staff_calendar_sticker_set(
  p_project uuid,p_actor uuid,p_id uuid,p_text text,p_color text,p_revision integer,p_content jsonb default null)
returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $fn$
declare
  saved portal_private.staff_calendar_stickers%rowtype;
begin
  perform portal_private.staff_duty_actor(p_project,p_actor,true);
  if p_id is null or p_revision is null or p_revision < 0 or p_color is null
    or p_color not in ('yellow','green','blue','pink')
    or (p_text is null and p_revision=0)
    or (p_text is not null and portal_private.ops_text(to_jsonb(p_text),1000,false) is not true)
    or (p_content is not null and (octet_length(p_content::text)>900000
      or jsonb_typeof(p_content->'blocks') is distinct from 'array'
      or jsonb_typeof(p_content->'images') is distinct from 'array')) then
    raise exception using errcode='22023',message='invalid_sticker';
  end if;
  if jsonb_array_length(p_content->'images')>4
    or (p_text !~ '[^[:space:]]' and coalesce(jsonb_array_length(p_content->'images'),0)=0)
    or exists (select from jsonb_array_elements_text(p_content->'images') img
      where img is null or length(img)>200000 or img !~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$') then
    raise exception using errcode='22023',message='invalid_sticker';
  end if;
  if p_text is null then
    delete from portal_private.staff_calendar_stickers
      where project_id=p_project and actor_id=p_actor and id=p_id and revision=p_revision;
    if exists(select from portal_private.staff_calendar_stickers
      where project_id=p_project and actor_id=p_actor and id=p_id) then
      raise exception using errcode='40001',message='sticker_conflict';
    end if;
    return jsonb_build_object('id',p_id,'deleted',true);
  end if;

  if p_revision=0 then
    insert into portal_private.staff_calendar_stickers(project_id,actor_id,id,body,color,content)
      values(p_project,p_actor,p_id,p_text,p_color,p_content) on conflict do nothing returning * into saved;
  else
    update portal_private.staff_calendar_stickers set body=p_text,color=p_color,content=p_content,revision=revision+1
      where project_id=p_project and actor_id=p_actor and id=p_id and revision=p_revision returning * into saved;
  end if;
  -- Repeating the same request after losing a response must not create a second note.
  if not found then
    select * into saved from portal_private.staff_calendar_stickers
      where project_id=p_project and actor_id=p_actor and id=p_id and body=p_text and color=p_color and content is not distinct from p_content;
    if not found then raise exception using errcode='40001',message='sticker_conflict'; end if;
  end if;
  return jsonb_build_object('id',saved.id,'text',saved.body,'content',saved.content,'color',saved.color,
    'createdAt',saved.created_at,'revision',saved.revision);
end;
$fn$;

create function public.portal_staff_duty_sticker_set_v1(
  p_project_id uuid,p_expected_actor_id uuid,p_id uuid,p_text text,p_color text,p_revision integer,p_content jsonb default null)
returns jsonb language sql volatile security invoker set search_path='' as $fn$
  select portal_private.staff_calendar_sticker_set(p_project_id,p_expected_actor_id,p_id,p_text,p_color,p_revision,p_content)
$fn$;
revoke all on function portal_private.staff_calendar_sticker_set(uuid,uuid,uuid,text,text,integer,jsonb),
  public.portal_staff_duty_sticker_set_v1(uuid,uuid,uuid,text,text,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function portal_private.staff_calendar_sticker_set(uuid,uuid,uuid,text,text,integer,jsonb),
  public.portal_staff_duty_sticker_set_v1(uuid,uuid,uuid,text,text,integer,jsonb) to authenticated;
reset role;
revoke create on schema public,portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst,'reload schema';
commit;
