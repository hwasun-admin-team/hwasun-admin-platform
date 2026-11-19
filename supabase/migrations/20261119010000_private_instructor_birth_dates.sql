begin;
grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema portal_private to portal_foundation_executor;

do $migration$
declare migration_role text := current_user;
begin
  set local role portal_foundation_executor;

  create or replace function portal_private.people_read(p_project_id uuid, p_expected_actor_id uuid)
  returns jsonb language plpgsql volatile security definer set search_path='' set row_security=on as $read$
  declare
    actor uuid := portal_private.foundation_actor();
    read_learners boolean;
    read_instructors boolean;
    edit_instructors boolean;
    read_programs boolean;
  begin
    if actor is null or actor is distinct from p_expected_actor_id then
      raise exception using errcode='42501', message='people authentication changed';
    end if;
    perform portal_private.access_lock(p_project_id, false);
    if not portal_private.access_operator(p_project_id) and not portal_private.access_staff_active(p_project_id) then
      raise exception using errcode='42501', message='staff directory access required';
    end if;

    read_learners := portal_private.access_can(p_project_id, 'learners', 'read');
    read_instructors := portal_private.access_can(p_project_id, 'instructors', 'read');
    edit_instructors := portal_private.access_can(p_project_id, 'instructors', 'write');
    read_programs := portal_private.access_can(p_project_id, 'programs', 'read');

    if (select count(*) from public.portal_people_records where project_id=p_project_id) +
       (select count(*) from public.portal_operations_records b
        where b.project_id=p_project_id and b.entity='learner' and read_learners and not exists (
          select 1 from public.portal_people_records p where p.project_id=p_project_id and p.id=b.id
        )) > 10000 then
      raise exception using errcode='54000', message='people snapshot limit';
    end if;

    return jsonb_build_object(
      'contractVersion', 'people-directory-1', 'projectId', p_project_id,
      'people', coalesce((
        select jsonb_agg(v order by v->'data'->>'name', v->>'id') from (
          select case when p.kind='instructor' and edit_instructors is not true
            then jsonb_set(portal_private.people_person(p,b), '{data,birthDate}', '""'::jsonb)
            else portal_private.people_person(p,b)
          end as v
          from public.portal_people_records p left join public.portal_operations_records b
            on b.project_id=p.project_id and p.kind='learner' and b.entity='learner' and b.id=p.id
          where p.project_id=p_project_id and case p.kind when 'instructor' then read_instructors else read_learners end
          union all
          select portal_private.people_person(null::public.portal_people_records,b)
          from public.portal_operations_records b
          where b.project_id=p_project_id and b.entity='learner' and read_learners and not exists (
            select 1 from public.portal_people_records p where p.project_id=p_project_id and p.id=b.id
          )
        ) people
      ), '[]'::jsonb),
      'fields', coalesce((
        select jsonb_agg(jsonb_build_object('id',id,'revision',revision,'data',data) order by data->>'kind',data->>'label',id)
        from public.portal_people_fields
        where project_id=p_project_id and case data->>'kind' when 'instructor' then read_instructors else read_learners end
      ), '[]'::jsonb),
      'assignments', coalesce((
        select jsonb_agg(jsonb_build_object('programId',program_id,'instructorId',instructor_id,'revision',revision,'notes',notes) order by program_id)
        from public.portal_people_assignments where project_id=p_project_id and read_instructors and read_programs
      ), '[]'::jsonb),
      'imports', coalesce((
        select jsonb_agg(summary order by created_at desc,request_id) from (
          select summary,created_at,request_id from public.portal_people_imports
          where project_id=p_project_id and read_instructors and read_learners
          order by created_at desc,request_id limit 100
        ) recent_imports
      ), '[]'::jsonb)
    );
  end;
  $read$;

  execute format('set local role %I', migration_role);
end;
$migration$;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
commit;
