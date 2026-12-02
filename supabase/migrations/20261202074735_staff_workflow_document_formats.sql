begin;

-- The workflow intake accepts the same original documents as the institutional
-- document store. Keep the extension/MIME pair enforced on the actual record.
alter table portal_private.staff_workflow_files
  drop constraint staff_workflow_files_check,
  add constraint staff_workflow_files_mime_check check (mime <> '' and mime =
    case lower(substring(filename from '[.]([[:alnum:]]+)$'))
      when 'hwp' then 'application/x-hwp'
      when 'hwpx' then 'application/vnd.hancom.hwpx'
      when 'xls' then 'application/vnd.ms-excel'
      when 'xlsx' then 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      when 'pdf' then 'application/pdf' when 'txt' then 'text/plain' when 'csv' then 'text/csv'
      when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
      when 'png' then 'image/png' when 'webp' then 'image/webp' when 'heic' then 'image/heic'
      else '' end);

update storage.buckets b set allowed_mime_types = array(
  select distinct mime from unnest(b.allowed_mime_types || array[
    'application/x-hwp','application/vnd.hancom.hwpx','application/vnd.ms-excel','image/heic'
  ]) mime order by mime
) where b.id='hwasun-staff-workflow';

commit;
