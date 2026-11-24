-- Recipient cards and internal copy/item labels belong to their own scanners.
-- Keep those reusable identifiers out of the shared book barcode field.
alter table portal_private.library_books
  add constraint library_supplier_barcode_scope
  check (barcode is null or btrim(barcode) !~* '^(hwasun:|HWI1-)');
