-- ================================================================
-- 046. Заказ магазина: фото, откуда написали, ссылка на клиента.
--
-- Просьба владельца (18.12.2026). К заказу, оформленному в Учёте, можно:
--   - приложить фото — пример, который прислал клиент;
--   - отметить, откуда он пришёл: в зале, звонок, Telegram, WhatsApp, MAX,
--     ВКонтакте, прочее. Прежнее «мессенджер» остаётся у старых заказов;
--   - записать ссылку на профиль или телефон, чтобы ответить там же.
--
-- Если клиент из мессенджера забирает букет сам, телефон не обязателен —
-- хватит ссылки. Для доставки телефон нужен по-прежнему: курьеру звонить.
--
-- Функции pos_create_order и pos_update_order взяты из 029 и дополнены.
-- Старый код с ними работает: новых полей он просто не присылает, поэтому
-- миграцию применяем ДО выкладки сайта.
-- ================================================================
begin;

alter table public.pos_orders add column if not exists contact text;
alter table public.pos_orders add column if not exists photo_urls text[] not null default '{}';

comment on column public.pos_orders.contact is 'Ссылка на профиль, ник или телефон — где отвечать клиенту';
comment on column public.pos_orders.photo_urls is 'Фото к заказу: пример от клиента. Фото готового букета — в pos_bouquets';

alter table public.pos_orders drop constraint if exists pos_orders_channel_check;
alter table public.pos_orders add constraint pos_orders_channel_check
  check (channel in ('shop', 'phone', 'telegram', 'whatsapp', 'max', 'vk', 'messenger', 'other'));

-- Список ссылок из JSON: пустые пропускаем, не больше десяти, порядок тот же.
create or replace function pos_order_photos(p_list jsonb)
returns text[]
language sql
immutable
as $$
  select coalesce(array_agg(url order by n), '{}')
    from (select url, n
            from jsonb_array_elements_text(case when jsonb_typeof(p_list) = 'array' then p_list else '[]'::jsonb end)
                 with ordinality as e(url, n)
           where nullif(trim(url), '') is not null
           order by n
           limit 10) t;
$$;

create or replace function pos_create_order(
  p_order jsonb, p_prepay jsonb, p_location uuid, p_staff uuid, p_employee uuid)
returns jsonb
language plpgsql
as $$
declare
  v_id      uuid := nullif(p_order->>'id', '')::uuid;
  v_no      text;
  v_total   numeric := nullif(p_order->>'total', '')::numeric;
  v_pickup  boolean := coalesce((p_order->>'is_pickup')::boolean, false);
  v_amount  numeric;
  v_sale    jsonb := null;
begin
  if v_id is null then
    raise exception 'У заказа нет идентификатора';
  end if;
  if exists (select 1 from pos_orders where id = v_id) then
    return (select jsonb_build_object('id', id, 'order_no', order_no, 'repeated', true) from pos_orders where id = v_id);
  end if;

  if nullif(p_order->>'delivery_date', '') is null then
    raise exception 'Укажите дату заказа';
  end if;
  if v_total is null or v_total < 0 then
    raise exception 'Укажите сумму заказа';
  end if;
  if nullif(trim(coalesce(p_order->>'customer_phone', '')), '') is null
     and nullif(trim(coalesce(p_order->>'recipient_phone', '')), '') is null then
    if not v_pickup then
      raise exception 'Для доставки нужен телефон — заказчика или получателя';
    elsif nullif(trim(coalesce(p_order->>'contact', '')), '') is null then
      raise exception 'Нужен телефон или ссылка на профиль клиента';
    end if;
  end if;
  if not v_pickup and nullif(trim(coalesce(p_order->>'delivery_address', '')), '') is null then
    raise exception 'Укажите адрес доставки или выберите самовывоз';
  end if;
  if nullif(p_order->>'time_from', '') is not null and nullif(p_order->>'time_to', '') is not null
     and (p_order->>'time_to')::time <= (p_order->>'time_from')::time then
    raise exception 'Время «до» должно быть позже «с»';
  end if;

  v_no := inv_next_doc_no('order');

  insert into pos_orders
    (id, order_no, location_id, channel, customer_id, customer_name, customer_phone, recipient_name, recipient_phone,
     is_pickup, delivery_address, delivery_details, delivery_date, time_from, time_to, card_text, wishes,
     courier_comment, total, created_by, created_staff, device_id, contact, photo_urls)
  values
    (v_id, v_no, p_location, coalesce(nullif(p_order->>'channel', ''), 'shop'),
     nullif(p_order->>'customer_id', '')::uuid,
     nullif(trim(coalesce(p_order->>'customer_name', '')), ''), nullif(trim(coalesce(p_order->>'customer_phone', '')), ''),
     nullif(trim(coalesce(p_order->>'recipient_name', '')), ''), nullif(trim(coalesce(p_order->>'recipient_phone', '')), ''),
     v_pickup, nullif(trim(coalesce(p_order->>'delivery_address', '')), ''),
     nullif(trim(coalesce(p_order->>'delivery_details', '')), ''),
     (p_order->>'delivery_date')::date, nullif(p_order->>'time_from', '')::time, nullif(p_order->>'time_to', '')::time,
     nullif(trim(coalesce(p_order->>'card_text', '')), ''), nullif(trim(coalesce(p_order->>'wishes', '')), ''),
     nullif(trim(coalesce(p_order->>'courier_comment', '')), ''), round(v_total, 2), p_employee, p_staff,
     nullif(p_order->>'device_id', ''), nullif(trim(coalesce(p_order->>'contact', '')), ''),
     pos_order_photos(p_order->'photo_urls'));

  if p_prepay is not null and jsonb_typeof(p_prepay) = 'object' then
    select coalesce(sum((e->>'amount')::numeric), 0) into v_amount
      from jsonb_array_elements(coalesce(p_prepay->'payments', '[]'::jsonb)) e;
    if v_amount > 0 then
      v_sale := pos_record_sale(
        jsonb_build_object('id', p_prepay->>'sale_id', 'shift_id', p_prepay->>'shift_id',
                           'customer_id', p_order->>'customer_id', 'comment', 'Предоплата при оформлении'),
        jsonb_build_array(jsonb_build_object('kind', 'order', 'order_id', v_id, 'amount', v_amount)),
        p_prepay->'payments', p_staff, p_employee);
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'order_no', v_no, 'repeated', false, 'sale_no', v_sale->>'sale_no');
end;
$$;

create or replace function pos_update_order(p_order uuid, p_patch jsonb)
returns void
language plpgsql
as $$
declare
  v_o    pos_orders%rowtype;
  v_paid numeric;
begin
  select * into v_o from pos_orders where id = p_order for update;
  if not found then
    raise exception 'Заказ не найден';
  end if;
  if v_o.status in ('completed', 'cancelled') then
    raise exception 'Заказ % закрыт — менять его нельзя', v_o.order_no;
  end if;
  v_paid := pos_order_paid(p_order);
  if p_patch ? 'total' and (p_patch->>'total')::numeric < v_paid then
    raise exception 'По заказу уже оплачено % ₽ — сумма не может быть меньше', v_paid;
  end if;
  if p_patch ? 'is_pickup' and not (p_patch->>'is_pickup')::boolean
     and nullif(trim(coalesce(p_patch->>'delivery_address', v_o.delivery_address, '')), '') is null then
    raise exception 'Укажите адрес доставки';
  end if;

  update pos_orders set
    -- В 029 канал при правке терялся: форма его присылала, а функция не записывала.
    channel          = case when p_patch ? 'channel'          then coalesce(nullif(p_patch->>'channel', ''), channel) else channel end,
    contact          = case when p_patch ? 'contact'          then nullif(trim(p_patch->>'contact'), '')          else contact end,
    photo_urls       = case when p_patch ? 'photo_urls'       then pos_order_photos(p_patch->'photo_urls')        else photo_urls end,
    customer_name    = case when p_patch ? 'customer_name'    then nullif(trim(p_patch->>'customer_name'), '')    else customer_name end,
    customer_phone   = case when p_patch ? 'customer_phone'   then nullif(trim(p_patch->>'customer_phone'), '')   else customer_phone end,
    recipient_name   = case when p_patch ? 'recipient_name'   then nullif(trim(p_patch->>'recipient_name'), '')   else recipient_name end,
    recipient_phone  = case when p_patch ? 'recipient_phone'  then nullif(trim(p_patch->>'recipient_phone'), '')  else recipient_phone end,
    is_pickup        = case when p_patch ? 'is_pickup'        then (p_patch->>'is_pickup')::boolean               else is_pickup end,
    delivery_address = case when p_patch ? 'delivery_address' then nullif(trim(p_patch->>'delivery_address'), '') else delivery_address end,
    delivery_details = case when p_patch ? 'delivery_details' then nullif(trim(p_patch->>'delivery_details'), '') else delivery_details end,
    delivery_date    = case when p_patch ? 'delivery_date'    then (p_patch->>'delivery_date')::date              else delivery_date end,
    time_from        = case when p_patch ? 'time_from'        then nullif(p_patch->>'time_from', '')::time        else time_from end,
    time_to          = case when p_patch ? 'time_to'          then nullif(p_patch->>'time_to', '')::time          else time_to end,
    card_text        = case when p_patch ? 'card_text'        then nullif(trim(p_patch->>'card_text'), '')        else card_text end,
    wishes           = case when p_patch ? 'wishes'           then nullif(trim(p_patch->>'wishes'), '')           else wishes end,
    courier_comment  = case when p_patch ? 'courier_comment'  then nullif(trim(p_patch->>'courier_comment'), '')  else courier_comment end,
    total            = case when p_patch ? 'total'            then round((p_patch->>'total')::numeric, 2)         else total end
  where id = p_order;
end;
$$;

-- Права новых функций — только серверу (см. 035). У заменённых они сохраняются.
revoke execute on function pos_order_photos(jsonb) from public, anon, authenticated;
grant execute on function pos_order_photos(jsonb) to service_role;

commit;
