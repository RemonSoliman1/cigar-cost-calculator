-- Guard customer identity and customer-sale submissions without changing existing order/customer records.
create unique index if not exists sales_customers_user_phone_unique_idx
  on public.sales_customers (user_id, (regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')))
  where regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') <> '';

create unique index if not exists sales_customers_user_name_address_no_phone_unique_idx
  on public.sales_customers (
    user_id,
    lower(regexp_replace(trim(name), '[[:space:]]+', ' ', 'g')),
    lower(regexp_replace(trim(address), '[[:space:]]+', ' ', 'g'))
  )
  where regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = ''
    and trim(coalesce(name, '')) <> ''
    and trim(coalesce(address, '')) <> '';

alter table public.sales_orders
  add column if not exists submission_token uuid not null default gen_random_uuid(),
  add column if not exists comment text not null default '';

create unique index if not exists sales_orders_user_submission_token_unique_idx
  on public.sales_orders (user_id, submission_token);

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
