begin;

-- The deletion actor owns the trash entry. Restoring another employee's task
-- also requires that the deleter still manages the institution.
alter policy staff_trash_read on portal_private.staff_duty_trash
  using (deleted_by = (select portal_private.foundation_actor())
    and (owner_id = deleted_by or portal_private.access_admin(project_id)));

alter policy staff_trash_restore on portal_private.staff_duty_trash
  using (deleted_by = (select portal_private.foundation_actor())
    and (owner_id = deleted_by or portal_private.access_admin(project_id)))
  with check (deleted_by = (select portal_private.foundation_actor())
    and (owner_id = deleted_by or portal_private.access_admin(project_id)));

commit;
