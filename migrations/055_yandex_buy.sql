-- ================================================================
-- 055. Кнопка «Купить» в Яндексе: заказы, оформленные не на сайте.
--
-- Покупатель оформляет заказ на странице Яндекса, а Яндекс передаёт его
-- нам в два шага: сначала черновик (сессия), потом «заказ оформлен» или
-- «покупатель передумал». Черновик в orders не кладём: флорист увидел бы
-- заказ, которого ещё нет.
--
--   * заказ, состав и связь с сессией появляются одной операцией: заказ
--     без состава собрать нельзя;
--   * Яндекс повторяет запрос, если не дождался ответа, — второго заказа
--     от этого не будет;
--   * данные покупателя живут в черновике, только пока он не стал заказом.
--     Брошенные черновики сайт удаляет через двое суток.
--
-- Повторный запуск ничего не меняет.
-- ================================================================
begin;

create table if not exists public.yandex_orders (
  session_id       text primary key check (char_length(session_id) between 1 and 100),
  status           text not null default 'open' check (status in ('open', 'placed', 'cancelled')),
  -- Наш номер: Яндекс показывает его покупателю ещё до оформления.
  order_number     text not null unique,
  draft            jsonb,
  yandex_order_id  text unique,
  yandex_number    bigint,
  order_id         uuid unique references public.orders(id) on delete set null,
  -- Что Яндекс уже знает от нас или сам: доставлен, отменён.
  closed           text check (closed in ('delivered', 'cancelled')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint yandex_orders_placed_has_number check (status <> 'placed' or yandex_order_id is not null)
);

create index if not exists idx_yandex_orders_stale on public.yandex_orders (updated_at) where status <> 'placed';

comment on table public.yandex_orders is 'Заказы по кнопке «Купить» в Яндексе: черновик до оформления и связь с orders после (lib/yandex-buy)';
comment on column public.yandex_orders.draft is 'Данные заказа до оформления. После оформления пусто: всё уже в orders.';

drop trigger if exists yandex_orders_updated_at on public.yandex_orders;
create trigger yandex_orders_updated_at before update on public.yandex_orders
  for each row execute function set_updated_at();

-- ----------------------------------------------------------------
-- Черновик стал заказом. result:
--   created — заказ создан сейчас; exists — этот же заказ уже был;
--   missing — такой сессии нет; cancelled — сессию успели отменить;
--   conflict — по сессии оформлен другой заказ.
-- ----------------------------------------------------------------
create or replace function public.yandex_order_place(
  p_session text, p_yandex_order text, p_yandex_number bigint, p_order jsonb, p_items jsonb
) returns jsonb
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_row   yandex_orders%rowtype;
  v_order uuid;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Заказ без состава';
  end if;

  -- Замок на сессию: два одинаковых запроса подряд не создадут два заказа.
  select * into v_row from yandex_orders where session_id = p_session for update;
  if not found then
    return jsonb_build_object('result', 'missing');
  end if;
  if v_row.status = 'cancelled' then
    return jsonb_build_object('result', 'cancelled');
  end if;
  if v_row.status = 'placed' then
    return jsonb_build_object(
      'result', case when v_row.yandex_order_id = p_yandex_order then 'exists' else 'conflict' end,
      'order_id', v_row.order_id);
  end if;

  insert into orders (
    order_number, customer_id, customer_name, customer_phone, customer_email, contact_via,
    recipient_name, recipient_phone, is_recipient_self, is_pickup,
    delivery_address, delivery_apartment, delivery_entrance, delivery_floor, delivery_intercom_code,
    delivery_lat, delivery_lon, geo_quality,
    delivery_date, delivery_time_from, delivery_time_to, courier_comment,
    items_total, delivery_price, total_amount, status, payment_status, paid_at,
    utm_source, admin_comment, staff_notify_details
  )
  select
    v_row.order_number, o.customer_id, o.customer_name, o.customer_phone, o.customer_email, 'call',
    -- Кому букет, Яндекс не спрашивает: пока это сам покупатель, флорист уточнит.
    o.customer_name, o.customer_phone, true, false,
    o.delivery_address, o.delivery_apartment, o.delivery_entrance, o.delivery_floor, o.delivery_intercom_code,
    o.delivery_lat, o.delivery_lon, case when o.delivery_lat is not null and o.delivery_lon is not null then 0 end,
    o.delivery_date, o.delivery_time_from, o.delivery_time_to, o.courier_comment,
    o.items_total, o.delivery_price, o.items_total + o.delivery_price, 'new',
    (case when o.paid then 'paid' else 'pending' end)::payment_status, case when o.paid then now() end,
    'yandex_buy', o.admin_comment, o.staff_notify_details
  from jsonb_to_record(p_order) as o(
    customer_id uuid, customer_name text, customer_phone text, customer_email text,
    delivery_address text, delivery_apartment text, delivery_entrance text, delivery_floor text, delivery_intercom_code text,
    delivery_lat numeric, delivery_lon numeric,
    delivery_date date, delivery_time_from time, delivery_time_to time, courier_comment text,
    items_total numeric, delivery_price numeric, paid boolean, admin_comment text, staff_notify_details text
  )
  returning id into v_order;

  insert into order_items (order_id, product_id, product_name, unit_price, quantity, total_price)
  -- Букет могли удалить из каталога, пока покупатель оформлял заказ: название и цена остаются.
  select v_order, (select id from products where id = i.product_id), i.name, i.price, i.quantity, i.price * i.quantity
  from jsonb_to_recordset(p_items) as i(product_id uuid, name text, price numeric, quantity int);

  update yandex_orders
     set status = 'placed', yandex_order_id = p_yandex_order, yandex_number = p_yandex_number, order_id = v_order, draft = null
   where session_id = p_session;

  return jsonb_build_object('result', 'created', 'order_id', v_order);
end $$;

alter table public.yandex_orders enable row level security;
revoke all on public.yandex_orders from anon, authenticated;
grant select, insert, update, delete on public.yandex_orders to service_role;

revoke all on function public.yandex_order_place(text, text, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.yandex_order_place(text, text, bigint, jsonb, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
