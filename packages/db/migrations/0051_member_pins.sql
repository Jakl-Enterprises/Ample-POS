-- Team members added by hand, who sign in by picking their name and typing a PIN.
-- Additive: two new tables, a nullable column on auth_sessions, new functions.

-- A session can be limited to one business: PIN sign-in only opens the business
-- the PIN belongs to. Null (every existing session) means "all my businesses".
alter table auth_sessions add column tenant_id uuid references tenants (id) on delete cascade;

-- One PIN per member per business, stored as a slow hash.
create table member_pins (
  tenant_id uuid not null references tenants (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  pin_hash text not null,
  -- Set when an owner or manager chose the PIN: the person must pick their own before signing in.
  must_change boolean not null default true,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
alter table member_pins enable row level security;
create policy tenant_isolation on member_pins using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, update, delete on member_pins to pos_app;

-- The staff sign-in page for a location: a link with an unguessable code, which an
-- owner bookmarks on that location's computers. Only the code's hash is kept.
create table pin_signin_links (
  tenant_id uuid not null references tenants (id) on delete cascade,
  location_id uuid not null,
  code_hash text not null unique,
  created_by uuid references users (id),
  created_at timestamptz not null default now(),
  primary key (tenant_id, location_id),
  foreign key (tenant_id, location_id) references locations (tenant_id, id) on delete cascade
);
alter table pin_signin_links enable row level security;
create policy tenant_isolation on pin_signin_links using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, update, delete on pin_signin_links to pos_app;

-- Which business and location a sign-in link opens (public page; no business chosen yet).
create function app_pin_link(p_code_hash text)
  returns table (tenant_id uuid, location_id uuid)
  language sql stable security definer
  set search_path = public, pg_temp
  as $$ select tenant_id, location_id from pin_signin_links where code_hash = p_code_hash $$;

-- An account for someone added by hand: no email and no password, only the PIN
-- kept in member_pins. Callable only while acting for a business.
create function app_create_pin_user(p_name text)
  returns uuid
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
  declare
    v_user uuid;
  begin
    if app_current_tenant() is null then
      raise exception 'no business selected' using errcode = '42501';
    end if;
    insert into users (auth_subject, display_name) values ('pin|' || gen_random_uuid(), left(p_name, 100)) returning id into v_user;
    return v_user;
  end
  $$;

-- A session for one business (PIN sign-in), shorter-lived than a password session.
create function app_start_tenant_session(p_user uuid, p_tenant uuid, p_secret_hash text, p_user_agent text, p_hours integer)
  returns uuid
  language sql security definer
  set search_path = public, pg_temp
  as $$
    with touched as (update users set last_seen_at = now() where id = p_user)
    insert into auth_sessions (user_id, secret_hash, user_agent, expires_at, tenant_id)
    values (p_user, p_secret_hash, left(p_user_agent, 300), now() + make_interval(hours => p_hours), p_tenant)
    returning id
  $$;

-- The session's user and, for a PIN session, the one business it may open.
create function app_session_scope(p_session uuid, p_secret_hash text)
  returns table (user_id uuid, tenant_id uuid)
  language plpgsql security definer
  set search_path = public, pg_temp
  as $$
  declare
    v_user uuid;
    v_tenant uuid;
    v_last timestamptz;
  begin
    select s.user_id, s.tenant_id, s.last_used_at into v_user, v_tenant, v_last from auth_sessions s join users u on u.id = s.user_id
     where s.id = p_session and s.secret_hash = p_secret_hash and s.revoked_at is null and s.expires_at > now()
       and u.disabled_at is null;
    if v_user is not null and v_last < now() - interval '1 minute' then
      update auth_sessions set last_used_at = now() where id = p_session;
    end if;
    if v_user is not null then
      return query select v_user, v_tenant;
    end if;
  end
  $$;

-- Ends a member's PIN sessions in the current business (PIN reset, removal from the team).
create function app_end_tenant_sessions(p_user uuid)
  returns void
  language sql security definer
  set search_path = public, pg_temp
  as $$
    update auth_sessions set revoked_at = now()
     where user_id = p_user and tenant_id = app_current_tenant() and revoked_at is null
  $$;

revoke execute on function app_pin_link(text), app_create_pin_user(text), app_start_tenant_session(uuid, uuid, text, text, integer),
  app_session_scope(uuid, text), app_end_tenant_sessions(uuid) from public;
grant execute on function app_pin_link(text), app_create_pin_user(text), app_start_tenant_session(uuid, uuid, text, text, integer),
  app_session_scope(uuid, text), app_end_tenant_sessions(uuid) to pos_app;
