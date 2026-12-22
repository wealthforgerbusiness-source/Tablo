create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name text not null check (char_length(name) between 2 and 80),
  owner_id uuid not null references auth.users(id) on delete cascade,
  logo_url text check (logo_url is null or char_length(logo_url) <= 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  price_usd numeric(10,2) not null default 10.00 check (price_usd >= 0 and price_usd <= 100000),
  paid_until timestamptz,
  grace_days integer not null default 2 check (grace_days between 0 and 30),
  blocked_manually boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.members (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','waiter','kitchen')),
  display_name text not null check (char_length(display_name) between 1 and 80),
  email text not null check (char_length(email) <= 254),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists members_one_owner_per_restaurant
  on public.members (restaurant_id) where role = 'owner';
create index if not exists members_restaurant_idx on public.members (restaurant_id);

create table if not exists public.menus (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 400000),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists public.restaurant_tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  number integer not null check (number between 1 and 999),
  label text check (label is null or char_length(label) <= 40),
  token text not null check (char_length(token) >= 32),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (restaurant_id, number)
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  table_number integer not null check (table_number between 1 and 999),
  status text not null default 'new' check (status in ('new','preparing','delivered')),
  paid boolean not null default false,
  paid_at timestamptz,
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 50),
  total numeric(14,2) not null check (total > 0 and total < 100000000),
  note text check (note is null or char_length(note) <= 300),
  tracking_hash text not null,
  day date not null default ((now() at time zone 'Africa/Kinshasa')::date),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists orders_restaurant_day_idx on public.orders (restaurant_id, day, status);
create index if not exists orders_table_recent_idx on public.orders (restaurant_id, table_number, created_at desc);

create table if not exists public.daily_stats (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  day date not null,
  orders_count integer not null default 0,
  total_amount numeric(14,2) not null default 0,
  paid_amount numeric(14,2) not null default 0,
  updated_at timestamptz not null default now(),
  primary key (restaurant_id, day)
);

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  code_hash text not null unique,
  role text not null check (role in ('waiter','kitchen')),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists invitations_restaurant_idx on public.invitations (restaurant_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  source text not null check (source in ('saspay','manual')),
  saspay_payment_id text unique,
  checkout_id text unique,
  idempotency_key text unique,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null check (currency in ('USD','CDF')),
  net_amount numeric(14,2),
  charged_amount numeric(14,2),
  status text not null default 'PENDING' check (status in ('PENDING','SUCCESS','FAILED')),
  period_days integer not null default 30 check (period_days between 1 and 366),
  applied boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  verified_at timestamptz
);

create index if not exists payments_restaurant_idx on public.payments (restaurant_id, created_at desc);
alter table public.payments add column if not exists checkout_id text unique;

create table if not exists public.webhook_events (
  event_key text primary key check (char_length(event_key) <= 200),
  event_type text not null check (char_length(event_type) <= 100),
  payload jsonb not null,
  received_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  actor_email text,
  action text not null check (char_length(action) <= 100),
  restaurant_id uuid references public.restaurants(id) on delete set null,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_created_idx on public.audit_log (created_at desc);

create table if not exists public.superadmins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  totp_secret text,
  totp_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists restaurants_status_idx on public.restaurants (status);
create index if not exists restaurants_paid_until_idx on public.restaurants (paid_until);

-- Mise à jour de la contrainte existante owner_id pour permettre la suppression en cascade
alter table public.restaurants drop constraint if exists restaurants_owner_id_fkey;
alter table public.restaurants
  add constraint restaurants_owner_id_fkey
  foreign key (owner_id) references auth.users(id) on delete cascade;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists restaurants_set_updated_at on public.restaurants;
create trigger restaurants_set_updated_at before update on public.restaurants
  for each row execute function public.set_updated_at();

drop trigger if exists members_set_updated_at on public.members;
create trigger members_set_updated_at before update on public.members
  for each row execute function public.set_updated_at();

drop trigger if exists menus_set_updated_at on public.menus;
create trigger menus_set_updated_at before update on public.menus
  for each row execute function public.set_updated_at();

drop trigger if exists orders_set_updated_at on public.orders;
create trigger orders_set_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

create or replace function public.has_role(p_restaurant uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.members m
    where m.restaurant_id = p_restaurant
      and m.user_id = (select auth.uid())
      and m.active
      and m.role = any (p_roles)
  );
$$;

create or replace function public.subscription_state(
  p_status text,
  p_paid_until timestamptz,
  p_grace_days integer,
  p_blocked boolean
)
returns text
language sql
stable
set search_path = public
as $$
  select case
    when p_status <> 'approved' then p_status
    when p_blocked then 'blocked'
    when p_paid_until is null then 'blocked'
    when now() <= p_paid_until then 'active'
    when now() <= p_paid_until + make_interval(days => p_grace_days) then 'grace'
    else 'blocked'
  end;
$$;

create or replace function public.get_public_menu(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id,
    'slug', r.slug,
    'name', r.name,
    'logo_url', r.logo_url,
    'ordering_open', public.subscription_state(r.status, r.paid_until, r.grace_days, r.blocked_manually) in ('active','grace'),
    'menu', coalesce(m.data, '{}'::jsonb)
  )
  from public.restaurants r
  left join public.menus m on m.restaurant_id = r.id
  where r.slug = lower(left(coalesce(p_slug, ''), 40))
    and r.status = 'approved'
  limit 1;
$$;

create or replace function public.create_order(
  p_restaurant uuid,
  p_table integer,
  p_items jsonb,
  p_total numeric,
  p_note text,
  p_tracking_hash text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_day date;
begin
  insert into public.orders (restaurant_id, table_number, items, total, note, tracking_hash)
  values (p_restaurant, p_table, p_items, p_total, p_note, p_tracking_hash)
  returning id, day into v_id, v_day;

  insert into public.daily_stats (restaurant_id, day, orders_count, total_amount)
  values (p_restaurant, v_day, 1, p_total)
  on conflict (restaurant_id, day) do update
    set orders_count = public.daily_stats.orders_count + 1,
        total_amount = public.daily_stats.total_amount + excluded.total_amount,
        updated_at = now();

  return v_id;
end;
$$;

create or replace function public.mark_table_paid(p_restaurant uuid, p_table integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  with updated as (
    update public.orders
       set paid = true, paid_at = now()
     where restaurant_id = p_restaurant
       and table_number = p_table
       and paid = false
    returning day, total
  ),
  grouped as (
    select day, sum(total) as amount from updated group by day
  )
  insert into public.daily_stats (restaurant_id, day, paid_amount)
  select p_restaurant, day, amount from grouped
  on conflict (restaurant_id, day) do update
    set paid_amount = public.daily_stats.paid_amount + excluded.paid_amount,
        updated_at = now();
end;
$$;

create or replace function public.extend_subscription(p_restaurant uuid, p_days integer)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paid_until timestamptz;
begin
  if p_days < 1 or p_days > 366 then
    raise exception 'invalid_days';
  end if;
  update public.restaurants
     set paid_until = greatest(coalesce(paid_until, now()), now()) + make_interval(days => p_days)
   where id = p_restaurant
  returning paid_until into v_paid_until;
  return v_paid_until;
end;
$$;

alter table public.restaurants enable row level security;
alter table public.members enable row level security;
alter table public.menus enable row level security;
alter table public.restaurant_tables enable row level security;
alter table public.orders enable row level security;
alter table public.daily_stats enable row level security;
alter table public.invitations enable row level security;
alter table public.payments enable row level security;
alter table public.webhook_events enable row level security;
alter table public.audit_log enable row level security;
alter table public.superadmins enable row level security;

drop policy if exists restaurants_select on public.restaurants;
create policy restaurants_select on public.restaurants
  for select to authenticated
  using (public.has_role(id, array['owner','waiter','kitchen']));

drop policy if exists members_select on public.members;
create policy members_select on public.members
  for select to authenticated
  using (user_id = (select auth.uid()) or public.has_role(restaurant_id, array['owner']));

drop policy if exists menus_select on public.menus;
create policy menus_select on public.menus
  for select to authenticated
  using (public.has_role(restaurant_id, array['owner','waiter','kitchen']));

drop policy if exists tables_select on public.restaurant_tables;
create policy tables_select on public.restaurant_tables
  for select to authenticated
  using (public.has_role(restaurant_id, array['owner','waiter','kitchen']));

drop policy if exists orders_select on public.orders;
create policy orders_select on public.orders
  for select to authenticated
  using (public.has_role(restaurant_id, array['owner','waiter','kitchen']));

drop policy if exists daily_stats_select on public.daily_stats;
create policy daily_stats_select on public.daily_stats
  for select to authenticated
  using (public.has_role(restaurant_id, array['owner']));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'daily_stats'
  ) then
    alter publication supabase_realtime add table public.daily_stats;
  end if;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-images', 'menu-images', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;

grant select on public.restaurants, public.members, public.menus, public.orders, public.daily_stats to authenticated;
grant select (id, restaurant_id, number, label, active, created_at) on public.restaurant_tables to authenticated;

grant execute on function public.has_role(uuid, text[]) to authenticated;
grant execute on function public.subscription_state(text, timestamptz, integer, boolean) to authenticated;
grant execute on function public.get_public_menu(text) to anon, authenticated;
grant execute on function public.extend_subscription(uuid, integer) to service_role;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
