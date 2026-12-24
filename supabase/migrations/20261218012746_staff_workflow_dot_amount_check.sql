begin;

-- Keep the timeline constraint usable by restoration and validation sessions
-- without granting access to the operations ledger's private functions.
do $validation$
declare
  body text := pg_get_functiondef('portal_private.staff_workflow_timeline_valid(jsonb,boolean)'::regprocedure);
  anchor constant text := $old$portal_private.ops_integer(c->'expense'->'amount',0,9007199254740991)$old$;
begin
  if cardinality(string_to_array(body,anchor)) <> 2 then
    raise exception 'Unexpected workflow DOT amount validator';
  end if;
  execute replace(body,anchor,$new$case when jsonb_typeof(c->'expense'->'amount')='number' then
              (c->'expense'->>'amount')::numeric between 0 and 9007199254740991
              and (c->'expense'->>'amount')::numeric=trunc((c->'expense'->>'amount')::numeric)
            else false end$new$);
end;
$validation$;

commit;
