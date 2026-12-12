-- Customer directory and outgoing customer sales.
create table if not exists public.sales_customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  customer_key text not null,
  name text not null,
  phone text not null default '',
  address text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, customer_key)
);
create table if not exists public.sales_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  customer_id uuid references public.sales_customers(id) on delete set null,
  customer_key_snapshot text,
  customer_name_snapshot text not null default 'Walk-in',
  customer_phone_snapshot text not null default '',
  customer_address_snapshot text not null default '',
  sale_date date not null default current_date,
  payment_method text not null default 'Cash',
  subtotal_egp numeric(14,2) not null default 0 check (subtotal_egp >= 0),
  item_discount_egp numeric(14,2) not null default 0 check (item_discount_egp >= 0),
  order_discount_egp numeric(14,2) not null default 0 check (order_discount_egp >= 0),
  total_paid_egp numeric(14,2) not null default 0 check (total_paid_egp >= 0),
  profit_egp numeric(14,2) not null default 0,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.sales_order_items (
  id uuid primary key default gen_random_uuid(),
  sales_order_id uuid not null references public.sales_orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  stock_key text not null,
  item_type text not null check (item_type in ('Cigar','Accessory')),
  item_name_snapshot text not null,
  item_details_snapshot text not null default '',
  quantity integer not null check (quantity > 0),
  stock_multiplier integer not null default 1 check (stock_multiplier > 0),
  unit_price_egp numeric(14,2) not null check (unit_price_egp >= 0),
  item_discount_egp numeric(14,2) not null default 0 check (item_discount_egp >= 0),
  unit_cost_egp numeric(14,2) not null default 0 check (unit_cost_egp >= 0),
  created_at timestamptz not null default now()
);
create index if not exists sales_customers_user_key_idx on public.sales_customers(user_id, customer_key);
create index if not exists sales_orders_user_date_idx on public.sales_orders(user_id, sale_date desc, created_at desc);
create index if not exists sales_orders_customer_idx on public.sales_orders(user_id, customer_id, sale_date desc);
create index if not exists sales_order_items_user_order_idx on public.sales_order_items(user_id, sales_order_id);
create index if not exists sales_orders_customer_fk_idx on public.sales_orders(customer_id);
create index if not exists sales_order_items_parent_fk_idx on public.sales_order_items(sales_order_id);
alter table public.sales_customers enable row level security;
alter table public.sales_orders enable row level security;
alter table public.sales_order_items enable row level security;
revoke all on public.sales_customers from anon;
revoke all on public.sales_orders from anon;
revoke all on public.sales_order_items from anon;
grant select, insert, update, delete on public.sales_customers to authenticated;
grant select, insert, update, delete on public.sales_orders to authenticated;
grant select, insert, update, delete on public.sales_order_items to authenticated;
drop policy if exists "Sales customers owner access" on public.sales_customers;
create policy "Sales customers owner access" on public.sales_customers for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "Sales orders owner access" on public.sales_orders;
create policy "Sales orders owner access" on public.sales_orders for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and (customer_id is null or exists (select 1 from public.sales_customers c where c.id=customer_id and c.user_id=(select auth.uid()))));
drop policy if exists "Sales order items owner access" on public.sales_order_items;
create policy "Sales order items owner access" on public.sales_order_items for all to authenticated
  using ((select auth.uid()) = user_id and exists (select 1 from public.sales_orders o where o.id=sales_order_id and o.user_id=(select auth.uid())))
  with check ((select auth.uid()) = user_id and exists (select 1 from public.sales_orders o where o.id=sales_order_id and o.user_id=(select auth.uid())));
drop trigger if exists sales_customers_set_updated_at on public.sales_customers;
create trigger sales_customers_set_updated_at before update on public.sales_customers for each row execute function public.set_updated_at();
drop trigger if exists sales_orders_set_updated_at on public.sales_orders;
create trigger sales_orders_set_updated_at before update on public.sales_orders for each row execute function public.set_updated_at();
alter table public.sales_orders
  add column if not exists submission_token uuid not null default gen_random_uuid(),
  add column if not exists comment text not null default '';
alter table public.sales_order_items add column if not exists components_snapshot jsonb not null default '[]'::jsonb;
create unique index if not exists sales_orders_user_submission_token_unique_idx on public.sales_orders(user_id, submission_token);
create unique index if not exists sales_customers_user_phone_unique_idx
  on public.sales_customers (user_id, (regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')))
  where regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') <> '';
create unique index if not exists sales_customers_user_name_address_no_phone_unique_idx
  on public.sales_customers (user_id, lower(regexp_replace(trim(name), '[[:space:]]+', ' ', 'g')), lower(regexp_replace(trim(address), '[[:space:]]+', ' ', 'g')))
  where regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = ''
    and trim(coalesce(name, '')) <> '' and trim(coalesce(address, '')) <> '';
create or replace function public.create_customer_sale(p_order jsonb, p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  v_user_id uuid := auth.uid();
  v_customer_id uuid := nullif(p_order->>'customer_id', '')::uuid;
  v_token uuid := nullif(p_order->>'submission_token', '')::uuid;
  v_order_id uuid;
begin
  if v_user_id is null then
    raise exception 'Sign in to save customer orders.' using errcode = '42501';
  end if;
  if v_token is null then
    raise exception 'Order submission token is required.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item to the order.' using errcode = '22023';
  end if;
  if v_customer_id is not null and not exists (
    select 1 from public.sales_customers customer
    where customer.id = v_customer_id and customer.user_id = v_user_id
  ) then
    raise exception 'Customer does not belong to the signed-in account.' using errcode = '42501';
  end if;

  insert into public.sales_orders (
    user_id, customer_id, customer_key_snapshot, customer_name_snapshot,
    customer_phone_snapshot, customer_address_snapshot, sale_date, payment_method,
    subtotal_egp, item_discount_egp, order_discount_egp, total_paid_egp,
    profit_egp, notes, comment, submission_token
  ) values (
    v_user_id, v_customer_id, p_order->>'customer_key_snapshot',
    coalesce(nullif(p_order->>'customer_name_snapshot', ''), 'Walk-in'),
    coalesce(p_order->>'customer_phone_snapshot', ''), coalesce(p_order->>'customer_address_snapshot', ''),
    coalesce(nullif(p_order->>'sale_date', '')::date, current_date),
    coalesce(nullif(p_order->>'payment_method', ''), 'Cash'),
    coalesce(nullif(p_order->>'subtotal_egp', '')::numeric, 0),
    coalesce(nullif(p_order->>'item_discount_egp', '')::numeric, 0),
    coalesce(nullif(p_order->>'order_discount_egp', '')::numeric, 0),
    coalesce(nullif(p_order->>'total_paid_egp', '')::numeric, 0),
    coalesce(nullif(p_order->>'profit_egp', '')::numeric, 0),
    coalesce(p_order->>'notes', ''), coalesce(p_order->>'comment', ''), v_token
  )
  on conflict (user_id, submission_token) do nothing
  returning id into v_order_id;

  if v_order_id is null then
    select sale.id into v_order_id
    from public.sales_orders as sale
    where sale.user_id = v_user_id and sale.submission_token = v_token;
    return jsonb_build_object('id', v_order_id, 'created', false);
  end if;

  insert into public.sales_order_items (
    sales_order_id, user_id, stock_key, item_type, item_name_snapshot,
    item_details_snapshot, quantity, stock_multiplier, unit_price_egp,
    item_discount_egp, unit_cost_egp, components_snapshot
  )
  select
    v_order_id, v_user_id, item.stock_key, item.item_type,
    item.item_name_snapshot, coalesce(item.item_details_snapshot, ''),
    item.quantity, coalesce(item.stock_multiplier, 1),
    coalesce(item.unit_price_egp, 0), coalesce(item.item_discount_egp, 0),
    coalesce(item.unit_cost_egp, 0), coalesce(item.components_snapshot, '[]'::jsonb)
  from jsonb_to_recordset(p_items) as item(
    stock_key text,
    item_type text,
    item_name_snapshot text,
    item_details_snapshot text,
    quantity integer,
    stock_multiplier integer,
    unit_price_egp numeric,
    item_discount_egp numeric,
    unit_cost_egp numeric,
    components_snapshot jsonb
  );

  return jsonb_build_object('id', v_order_id, 'created', true);
end;
$function$;
revoke all on function public.create_customer_sale(jsonb, jsonb) from public, anon;
grant execute on function public.create_customer_sale(jsonb, jsonb) to authenticated;

-- Reject repeated customer inserts while allowing the client to reuse the saved record.
create or replace function public.reject_duplicate_sales_customer_insert()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  new_phone text := regexp_replace(coalesce(new.phone, ''), '[^0-9]', '', 'g');
  new_name text := lower(regexp_replace(trim(coalesce(new.name, '')), '[[:space:]]+', ' ', 'g'));
  new_address text := lower(regexp_replace(trim(coalesce(new.address, '')), '[[:space:]]+', ' ', 'g'));
begin
  if new_name <> '' and new_address <> '' then
    perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || '|identity|' || new_name || '|' || new_address, 0));
  end if;
  if new_phone <> '' then
    perform pg_advisory_xact_lock(hashtextextended(new.user_id::text || '|phone|' || new_phone, 0));
  end if;
  if exists (
    select 1
    from public.sales_customers as customer
    where customer.user_id = new.user_id
      and (
        (new_phone <> '' and regexp_replace(coalesce(customer.phone, ''), '[^0-9]', '', 'g') = new_phone)
        or (
          new_name <> '' and new_address <> ''
          and lower(regexp_replace(trim(coalesce(customer.name, '')), '[[:space:]]+', ' ', 'g')) = new_name
          and lower(regexp_replace(trim(coalesce(customer.address, '')), '[[:space:]]+', ' ', 'g')) = new_address
          and (
            regexp_replace(coalesce(customer.phone, ''), '[^0-9]', '', 'g') = ''
            or new_phone = ''
            or regexp_replace(coalesce(customer.phone, ''), '[^0-9]', '', 'g') = new_phone
          )
        )
      )
  ) then
    raise exception 'A customer with these details already exists. Select the saved customer.'
      using errcode = '23505', constraint = 'sales_customers_identity_guard';
  end if;
  return new;
end;
$function$;

revoke all on function public.reject_duplicate_sales_customer_insert() from public, anon, authenticated;
grant execute on function public.reject_duplicate_sales_customer_insert() to authenticated;
drop trigger if exists sales_customers_identity_insert_guard on public.sales_customers;
create trigger sales_customers_identity_insert_guard
  before insert on public.sales_customers
  for each row execute function public.reject_duplicate_sales_customer_insert();
