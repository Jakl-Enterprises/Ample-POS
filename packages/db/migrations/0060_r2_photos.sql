-- Item photos uploaded in Ample POS can be kept in Cloudflare R2 (when it's
-- configured) instead of the database. storage_key is the object's name in
-- the bucket (the large copy is <key>.webp, the list's copy <key>-thumb.webp);
-- external_url is its public address. A photo moved to R2 may keep its bytes
-- here until they're cleared, so a photo now needs a link or bytes, or both.
alter table product_images
  add column storage_key text unique check (storage_key ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  drop constraint product_images_file_or_link,
  add constraint product_images_file_or_link check (external_url is not null or (bytes is not null and thumb is not null)),
  add constraint product_images_stored_has_url check (storage_key is null or external_url is not null);
