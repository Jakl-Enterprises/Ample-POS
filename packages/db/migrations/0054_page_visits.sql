-- How often each person opens each page, per day, so the dashboard can rank their
-- quick actions. Only the page and a count are kept, and rows older than 30 days
-- are deleted daily (app_prune_page_visits).
create table member_page_visits (
  tenant_id uuid not null references tenants (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  path text not null check (char_length(path) between 1 and 100),
  day date not null default current_date,
  visits integer not null default 1 check (visits > 0),
  primary key (tenant_id, user_id, path, day)
);
create index member_page_visits_day on member_page_visits (day);

alter table member_page_visits enable row level security;
create policy tenant_isolation on member_page_visits using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, update, delete on member_page_visits to pos_app;

create function app_prune_page_visits()
  returns integer
  language sql security definer
  set search_path = public, pg_temp
  as $$
    with gone as (delete from member_page_visits where day < current_date - 30 returning 1)
    select count(*)::integer from gone
  $$;
revoke execute on function app_prune_page_visits() from public;
grant execute on function app_prune_page_visits() to pos_app;
