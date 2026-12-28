-- Carts parked at the register ("hold this sale") to serve the next customer.
-- Any register at the same location can resume one; resuming deletes it.
-- Lines are the cart as the register will send it to POST /sales; the server
-- prices everything again when the sale is made.
create table held_sales (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  location_id uuid not null,
  label text check (char_length(label) <= 60),
  customer_id uuid,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  item_count integer not null check (item_count >= 0),
  held_by uuid not null references users (id),
  created_at timestamptz not null default now()
);

create index held_sales_location on held_sales (tenant_id, location_id, created_at);

alter table held_sales enable row level security;
create policy tenant_isolation on held_sales using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());

grant select, insert, delete on held_sales to pos_app;
