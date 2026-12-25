-- ================================================================
-- 056. Самовывоз в заказах из Яндекса (кнопка «Купить»)
--
-- Функция из 055 писала любой заказ как доставку. Теперь самовывоз
-- приходит из заказа (is_pickup); нет его — доставка, как раньше.
-- Права на функцию остаются прежними: подпись не меняется.
-- Повторный запуск безопасен.
-- ================================================================
begin;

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
    o.customer_name, o.customer_phone, true, coalesce(o.is_pickup, false),
    o.delivery_address, o.delivery_apartment, o.delivery_entrance, o.delivery_floor, o.delivery_intercom_code,
    o.delivery_lat, o.delivery_lon, case when o.delivery_lat is not null and o.delivery_lon is not null then 0 end,
    o.delivery_date, o.delivery_time_from, o.delivery_time_to, o.courier_comment,
    o.items_total, o.delivery_price, o.items_total + o.delivery_price, 'new',
    (case when o.paid then 'paid' else 'pending' end)::payment_status, case when o.paid then now() end,
    'yandex_buy', o.admin_comment, o.staff_notify_details
  from jsonb_to_record(p_order) as o(
    customer_id uuid, customer_name text, customer_phone text, customer_email text, is_pickup boolean,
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

notify pgrst, 'reload schema';

commit;
