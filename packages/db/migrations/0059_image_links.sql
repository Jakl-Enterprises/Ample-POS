-- Item photos can be links to an image host (for example one pushed by a
-- connected hub) instead of files kept here. A linked photo has external_url
-- and no bytes; Ample's server never fetches it, browsers load it straight
-- from the host. Uploaded photos are unchanged.
alter table product_images
  alter column bytes drop not null,
  alter column thumb drop not null,
  alter column width drop not null,
  alter column height drop not null,
  add column external_url text check (char_length(external_url) <= 2048 and external_url ~ '^https://'),
  add constraint product_images_file_or_link check ((external_url is null) = (bytes is not null and thumb is not null));
