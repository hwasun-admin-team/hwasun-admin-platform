-- Private downloads may make an authenticated object-info request before GET.
-- Both paths require the same live assignment and attached lesson photo.
alter policy journal_photo_read_guard on storage.objects using (
  bucket_id <> 'portal-journal-photos' or case
    when storage.allow_only_operation('storage.object.get_authenticated')
      or storage.allow_only_operation('storage.object.get_authenticated_info')
      then portal_private.journal_photo(bucket_id, name, false)
    when storage.allow_only_operation('storage.object.upload')
      then owner_id = (select auth.uid())::text and portal_private.journal_photo(bucket_id, name, true)
    else false
  end
);
