-- Rewards replace loyalty points. Members (customers who joined) build up
-- spending toward a threshold; each time they reach it they earn a reward: an
-- amount off ($) or a percentage off the sale it's used on. A reward is used
-- whole on one sale, by the cashier, and can expire.
--
-- Existing point balances become open dollar rewards at each business's old
-- rate (reward_points points = reward_value_minor off), so nobody loses value.
-- The old points ledger stays as history, closed out with an adjustment.

-- Program settings live on the existing per-business row.
alter table loyalty_programs
  add column enabled boolean not null default false,
  -- Spending (after discounts, before tax) that earns one reward.
  add column threshold_minor bigint not null default 10000 check (threshold_minor between 100 and 100000000),
  add column reward_kind text not null default 'amount' check (reward_kind in ('amount', 'percent')),
  add column reward_amount_minor bigint not null default 500 check (reward_amount_minor between 1 and 100000000),
  -- Basis points: 1000 = 10% off.
  add column reward_percent_bps integer not null default 1000 check (reward_percent_bps between 1 and 10000),
  -- Days from earning until a reward expires; null never expires.
  add column expiry_days integer default 60 check (expiry_days is null or expiry_days between 1 and 3650),
  -- Purchases count toward the threshold from this day, until the end day (inclusive) if there is one.
  add column tracking_starts_on date not null default current_date,
  add column tracking_ends_on date,
  -- Spending past the threshold: 'carry' earns every reward reached and carries the rest; 'one_carry'
  -- earns at most one reward per sale and carries the rest; 'reset' earns one and starts again from 0.
  add column overflow text not null default 'carry' check (overflow in ('carry', 'one_carry', 'reset')),
  add column auto_enroll boolean not null default false,
  add column prompt_enroll boolean not null default true,
  add column notify_earned boolean not null default true,
  -- Days a new reward waits before it can be used; 0 is right away.
  add column hold_days integer not null default 1 check (hold_days between 0 and 365),
  add constraint loyalty_programs_tracking check (tracking_ends_on is null or tracking_ends_on >= tracking_starts_on);

-- Businesses already using Loyalty rewards keep earning at the same rate: their program starts on,
-- and the spending that earned a reward (reward_points at points_per_dollar) becomes the threshold.
insert into loyalty_programs (tenant_id)
  select tenant_id from tenant_modules where module_id = 'loyalty' and enabled
  on conflict (tenant_id) do nothing;
update loyalty_programs p set
    enabled = true,
    tracking_starts_on = least(current_date, p.updated_at::date),
    threshold_minor = least(100000000, greatest(100, ceil(p.reward_points * 100.0 / p.points_per_dollar)::bigint)),
    reward_amount_minor = p.reward_value_minor
  where exists (select 1 from tenant_modules m where m.tenant_id = p.tenant_id and m.module_id = 'loyalty' and m.enabled);

-- Customers in the program, and their spending toward the next reward.
create table reward_members (
  tenant_id uuid not null references tenants (id) on delete cascade,
  customer_id uuid not null,
  -- Can go below 0 after a refund, so the refunded spending has to be made up again.
  progress_minor bigint not null default 0,
  enrolled_at timestamptz not null default now(),
  enrolled_by uuid references users (id),
  primary key (tenant_id, customer_id),
  foreign key (tenant_id, customer_id) references customers (tenant_id, id) on delete cascade
);

create table rewards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  customer_id uuid not null,
  kind text not null check (kind in ('amount', 'percent')),
  amount_minor bigint check (amount_minor > 0),
  percent_bps integer check (percent_bps between 1 and 10000),
  -- earned: reached the threshold on a sale; converted: from old points; manual: issued by a manager.
  source text not null check (source in ('earned', 'converted', 'manual')),
  earned_sale_id uuid,
  note text,
  issued_at timestamptz not null default now(),
  available_at timestamptz not null default now(),
  expires_at timestamptz,
  status text not null default 'open' check (status in ('open', 'redeemed', 'void')),
  redeemed_sale_id uuid,
  redeemed_at timestamptz,
  -- What it actually took off the sale it was used on.
  redeemed_minor bigint check (redeemed_minor >= 0),
  voided_at timestamptz,
  created_by uuid references users (id),
  foreign key (tenant_id, customer_id) references customers (tenant_id, id) on delete cascade,
  foreign key (tenant_id, earned_sale_id) references sales (tenant_id, id),
  foreign key (tenant_id, redeemed_sale_id) references sales (tenant_id, id),
  unique (tenant_id, id),
  check ((kind = 'amount') = (amount_minor is not null)),
  check ((kind = 'percent') = (percent_bps is not null)),
  check ((source = 'earned') = (earned_sale_id is not null)),
  check ((status = 'redeemed') = (redeemed_sale_id is not null and redeemed_at is not null and redeemed_minor is not null)),
  check ((status = 'void') = (voided_at is not null))
);
create index rewards_customer on rewards (tenant_id, customer_id, status);
create index rewards_redeemed on rewards (tenant_id, redeemed_at) where status = 'redeemed';

-- How much of each sale counted toward a member's threshold. Append-only: a refund or a change
-- of customer writes the difference, so a sale's credits always add up to what it counts for now.
create table reward_credits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants (id) on delete cascade,
  customer_id uuid not null,
  sale_id uuid not null,
  amount_minor bigint not null check (amount_minor <> 0),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references customers (tenant_id, id) on delete cascade,
  foreign key (tenant_id, sale_id) references sales (tenant_id, id)
);
create index reward_credits_sale on reward_credits (tenant_id, sale_id);

-- The reward used on a sale (sales.reward_minor is what it took off).
alter table sales add column reward_id uuid;
alter table sales add constraint sales_reward_fk foreign key (tenant_id, reward_id) references rewards (tenant_id, id);

alter table reward_members enable row level security;
alter table rewards enable row level security;
alter table reward_credits enable row level security;
create policy tenant_isolation on reward_members using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
create policy tenant_isolation on rewards using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
create policy tenant_isolation on reward_credits using (tenant_id = app_current_tenant()) with check (tenant_id = app_current_tenant());
grant select, insert, delete on reward_members to pos_app;
grant update (progress_minor) on reward_members to pos_app;
grant select, insert on rewards to pos_app;
-- A reward's identity and value never change; only whether and where it was used, or voided.
grant update (status, redeemed_sale_id, redeemed_at, redeemed_minor, voided_at) on rewards to pos_app;
grant select, insert on reward_credits to pos_app;
grant update (reward_id) on sales to pos_app;

-- Existing points become open rewards that never expire, and their holders become members.
create temporary table converted_points on commit drop as
  select e.tenant_id, e.customer_id, sum(e.points)::bigint as points,
         (sum(e.points)::bigint * coalesce(p.reward_value_minor, 500)) / coalesce(p.reward_points, 100) as amount_minor
  from loyalty_entries e
  left join loyalty_programs p on p.tenant_id = e.tenant_id
  group by e.tenant_id, e.customer_id, p.reward_value_minor, p.reward_points
  having sum(e.points) > 0;

insert into rewards (tenant_id, customer_id, kind, amount_minor, source, note)
  select tenant_id, customer_id, 'amount', amount_minor, 'converted', points || ' loyalty points'
  from converted_points where amount_minor > 0;

insert into reward_members (tenant_id, customer_id)
  select tenant_id, customer_id from converted_points
  on conflict do nothing;

insert into loyalty_entries (tenant_id, customer_id, kind, points, note)
  select tenant_id, customer_id, 'adjust', -points, 'Converted to a reward'
  from converted_points;
