alter table public.restaurants add column if not exists address text check (address is null or char_length(address) <= 200);
alter table public.restaurants add column if not exists phone text check (phone is null or char_length(phone) <= 60);
alter table public.restaurants add column if not exists contact_email text check (contact_email is null or char_length(contact_email) <= 254);
alter table public.restaurants add column if not exists receipt_footer text check (receipt_footer is null or char_length(receipt_footer) <= 160);

create or replace function public.remove_order(p_restaurant uuid, p_order uuid, p_index integer, p_count integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.orders%rowtype;
  v_items jsonb;
  v_total numeric(14,2);
begin
  select * into v from public.orders where id = p_order and restaurant_id = p_restaurant for update;
  if not found then
    raise exception 'order_not_found';
  end if;
  if p_count is distinct from jsonb_array_length(v.items) then
    raise exception 'order_changed';
  end if;
  perform 1 from public.daily_stats where restaurant_id = p_restaurant and day = v.day for update;
  if p_index is null or (p_count = 1 and p_index = 0) then
    delete from public.orders where id = v.id;
  else
    if p_index < 0 or p_index >= p_count then
      raise exception 'order_changed';
    end if;
    v_items := v.items - p_index;
    select sum((e->>'price')::numeric * (e->>'qty')::integer) into v_total from jsonb_array_elements(v_items) e;
    update public.orders set items = v_items, total = v_total where id = v.id;
  end if;
  update public.daily_stats d
     set orders_count = s.n, total_amount = s.t, paid_amount = s.p, updated_at = now()
    from (
      select count(*)::integer as n,
             coalesce(sum(total), 0) as t,
             coalesce(sum(total) filter (where paid), 0) as p
        from public.orders
       where restaurant_id = p_restaurant and day = v.day
    ) s
   where d.restaurant_id = p_restaurant and d.day = v.day;
end;
$$;

revoke all on function public.remove_order(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.remove_order(uuid, uuid, integer, integer) to service_role;
