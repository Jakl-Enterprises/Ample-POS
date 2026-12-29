-- Item photos. Kept in the database, private to the business (served only to
-- its members through the API). Uploads are checked by their own bytes and
-- re-encoded as WebP on the server, which also drops camera metadata such as
-- location: a large copy for the item panel and a small one for lists.
-- The lowest position is the item's main photo.
create table product_images (
  tenant_id uuid not null references tenants (id) on delete cascade,
  id uuid not null default gen_random_uuid() primary key,
  product_id uuid not null,
  position integer not null check (position >= 0),
  content_type text not null default 'image/webp' check (content_type = 'image/webp'),
  bytes bytea not null check (octet_length(bytes) between 1 and 2097152),
  thumb bytea not null check (octet_length(thumb) between 1 and 262144),
  width integer not null check (width between 1 and 4000),
  height integer not null check (height between 1 and 4000),
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, product_id) references products (tenant_id, id) on delete cascade
);
create index product_images_product on product_images (tenant_id, product_id, position);

alter table product_images enable row level security;
create policy tenant_isolation on product_images using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, delete on product_images to pos_app;
grant update (position) on product_images to pos_app;
