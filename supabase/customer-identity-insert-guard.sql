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
