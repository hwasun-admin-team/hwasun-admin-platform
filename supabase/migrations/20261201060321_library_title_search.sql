begin;

grant portal_foundation_executor to current_user with inherit false, set true;
grant create on schema public, portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

create function portal_private.library_title_search(project uuid, actor uuid, search text, page_offset integer, page_size integer)
returns jsonb language plpgsql volatile security definer set search_path = '' set row_security = on as $search$
declare
  term text := lower(normalize(btrim(search), NFC));
  number_term text := case when term ~ '^[0-9]{1,10}$' then ltrim(term, '0') else term end;
  -- Decomposing syllables exposes the 19 initial consonants. Accept both keyboard forms.
  leading_jamo constant text := 'ᄀᄁᄂᄃᄄᄅᄆᄇᄈᄉᄊᄋᄌᄍᄎᄏᄐᄑᄒ';
  consonants constant text := 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  initials text := regexp_replace(translate(term, leading_jamo, consonants), '[[:space:]]+', '', 'g');
  result jsonb;
begin
  perform portal_private.inventory_lock(project, actor, false);
  if term is null or length(term) not between 1 and 300 or page_offset is null or page_offset < 0
     or page_size is null or page_size not between 1 and 100 then
    raise exception using errcode='22023', message='library_invalid_catalog_query';
  end if;
  if translate(initials, consonants, '') <> '' or initials = '' then initials := null; end if;

  with matches as materialized (
    select c.id, c.serial, c."bookNumber", c.title, c.author, c.publisher, c.verified, c.loaned, c."condition",
           display.number = number_term as exact_number,
           split_part(display.number, '-', 1)::integer as base,
           coalesce(nullif(split_part(display.number, '-', 2), ''), '0')::integer as copy_index
      from portal_private.library_catalog c
      cross join lateral (values (coalesce(c."bookNumber", c.serial::text))) display(number)
     where c.project_id = project and (
       display.number = number_term or strpos(lower(normalize(c.title, NFC)), term) > 0
       or case when initials is not null then strpos(
         regexp_replace(translate(normalize(c.title, NFD), leading_jamo, consonants), '[ᅡ-ᇿ[:space:]]+', '', 'g'),
         initials) > 0 else false end
     )
  ), page as (
    select * from matches order by exact_number desc, base, copy_index, id limit page_size offset page_offset
  )
  select jsonb_build_object('total', (select count(*) from matches), 'books', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'serial', serial, 'bookNumber', "bookNumber", 'title', title,
      'author', author, 'publisher', publisher, 'verified', verified, 'loaned', loaned, 'condition', "condition")
      order by exact_number desc, base, copy_index, id) from page), '[]'::jsonb)) into result;
  return result;
end;
$search$;

create function public.portal_library_title_search_v1(p_project_id uuid, p_expected_actor_id uuid,
  p_search text, p_offset integer, p_limit integer)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select portal_private.library_title_search(p_project_id, p_expected_actor_id, p_search, p_offset, p_limit)
$$;
revoke all on function portal_private.library_title_search(uuid,uuid,text,integer,integer),
  public.portal_library_title_search_v1(uuid,uuid,text,integer,integer) from public, anon, authenticated, service_role;
grant execute on function portal_private.library_title_search(uuid,uuid,text,integer,integer),
  public.portal_library_title_search_v1(uuid,uuid,text,integer,integer) to authenticated;

reset role;
revoke create on schema public, portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false, set false;
notify pgrst, 'reload schema';
commit;
