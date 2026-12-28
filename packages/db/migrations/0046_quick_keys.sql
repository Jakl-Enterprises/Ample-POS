-- Products shown as tappable buttons on the register's Favourites tab.
-- Additive: existing products default to off. pos_app already has update on products.
alter table products add column quick_key boolean not null default false;

create index products_quick_key on products (tenant_id) where quick_key and status = 'active';
