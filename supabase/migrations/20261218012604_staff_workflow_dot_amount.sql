begin;

-- The timeline and dated overrides share this validator. Omitted amounts
-- remain valid for existing DOTs. An explicit zero is a whole-won amount.
do $validation$
declare
  body text := pg_get_functiondef('portal_private.staff_workflow_timeline_valid(jsonb,boolean)'::regprocedure);
  anchor constant text := $old$(c->'expense')-array['budgetSource','paymentMethod','subject']='{}'::jsonb$old$;
begin
  if cardinality(string_to_array(body,anchor)) <> 2 then
    raise exception 'Unexpected workflow DOT expense validator';
  end if;
  execute replace(body,anchor,$new$(c->'expense')-array['budgetSource','paymentMethod','subject','amount']='{}'::jsonb
        and (not ((c->'expense') ? 'amount') or c->'expense'->'amount'='null'::jsonb
          or portal_private.ops_integer(c->'expense'->'amount',0,9007199254740991))$new$);
end;
$validation$;

-- The calendar summary is a list of distinct payment classifications only.
-- Amounts follow the existing subject visibility in the case and DOT readers.
grant portal_foundation_executor to current_user with inherit false,set true;
grant create on schema portal_private to portal_foundation_executor;
set local role portal_foundation_executor;

do $projection$
declare
  body text := pg_get_functiondef('portal_private.staff_duty_list(uuid,uuid,text)'::regprocedure);
  anchor constant text := $old$jsonb_agg(distinct (dot.item->'expense') - 'subject' order by (dot.item->'expense') - 'subject')$old$;
begin
  if cardinality(string_to_array(body,anchor)) <> 2 then
    raise exception 'Unexpected calendar DOT classification projection';
  end if;
  execute replace(body,anchor,$new$jsonb_agg(distinct (dot.item->'expense') - array['subject','amount']
          order by (dot.item->'expense') - array['subject','amount'])$new$);
end;
$projection$;

reset role;
revoke create on schema portal_private from portal_foundation_executor;
grant portal_foundation_executor to current_user with inherit false,set false;
commit;
