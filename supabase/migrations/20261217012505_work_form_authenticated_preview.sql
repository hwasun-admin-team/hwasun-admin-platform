-- The Storage gateway checks GET /object/info before downloading a private
-- object. Both reads must pass the same account, folder and version checks.
alter policy form_read_guard on storage.objects using (
  bucket_id <> 'hwasun-work-forms' or case
    when storage.allow_only_operation('storage.object.get_authenticated')
      or storage.allow_only_operation('object.get_authenticated_info')
      then portal_private.work_form_object(bucket_id, name, 'download')
    when storage.allow_only_operation('storage.object.upload')
      then portal_private.work_form_object(bucket_id, name, 'upload')
    when storage.allow_only_operation('storage.object.delete_many')
      then portal_private.work_form_object(bucket_id, name, 'remove')
    else false
  end
);
