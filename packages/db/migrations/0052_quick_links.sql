-- Each person's own sidebar links in each business, so their choice follows them to any computer.
-- Additive: one new table.
create table member_quick_links (
  tenant_id uuid not null references tenants (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  -- Page paths within the business, in the person's order (e.g. '/catalog'). Checked against the menu when saved.
  paths text[] not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
alter table member_quick_links enable row level security;
create policy tenant_isolation on member_quick_links using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, update, delete on member_quick_links to pos_app;
