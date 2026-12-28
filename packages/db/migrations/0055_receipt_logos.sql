-- A separate logo for receipts (often a black-and-white version for thermal
-- printers). Receipts use it when there is one, otherwise the business logo.
-- Same rules as tenant_logos: private to the business, type from the bytes, 1 MB cap.
create table tenant_receipt_logos (
  tenant_id uuid primary key references tenants (id) on delete cascade,
  content_type text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp')),
  bytes bytea not null check (octet_length(bytes) between 1 and 1048576),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table tenant_receipt_logos enable row level security;
create policy tenant_isolation on tenant_receipt_logos using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, update, delete on tenant_receipt_logos to pos_app;
