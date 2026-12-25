-- Проверка миграции 055. Откатывается.
begin;

do $$
declare
  prod uuid;
  gone uuid := gen_random_uuid();
  r jsonb;
  o orders%rowtype;
  n int;
  body jsonb := jsonb_build_object(
    'customer_name', 'Проба', 'customer_phone', '+79990000055', 'customer_email', 'proba@example.com',
    'delivery_address', 'Киевская улица, 5', 'delivery_apartment', '10', 'delivery_lat', 44.95, 'delivery_lon', 34.1,
    'delivery_date', '2030-01-02', 'delivery_time_from', '10:00', 'delivery_time_to', '13:00',
    'items_total', 7000, 'delivery_price', 300, 'paid', false, 'admin_comment', 'Яндекс');
  items jsonb;
begin
  insert into products (posiflora_product_id, name, slug, price, is_active) values ('admin:test-055', 'Букет', 'test-055', 3500, true) returning id into prod;
  items := jsonb_build_array(jsonb_build_object('product_id', prod, 'name', 'Букет', 'price', 3500, 'quantity', 2));

  if yandex_order_place('test-055-нет', 'ya-0', 1, body, items)->>'result' <> 'missing' then raise exception 'ТЕСТ 1: заказ без черновика'; end if;

  insert into yandex_orders (session_id, order_number, draft) values ('test-055', 'YA-TEST055', '{"a":1}');
  r := yandex_order_place('test-055', 'ya-1', 1234, body, items);
  if r->>'result' <> 'created' then raise exception 'ТЕСТ 2: %', r; end if;
  select * into o from orders where id = (r->>'order_id')::uuid;
  if o.order_number <> 'YA-TEST055' or o.total_amount <> 7300 or o.payment_status <> 'pending' or o.paid_at is not null
     or not o.is_recipient_self or o.recipient_name <> 'Проба' or o.utm_source <> 'yandex_buy' or o.geo_quality <> 0 then
    raise exception 'ТЕСТ 2: заказ записан неверно: %', to_jsonb(o);
  end if;
  select count(*) into n from order_items where order_id = o.id and product_id = prod and total_price = 7000;
  if n <> 1 then raise exception 'ТЕСТ 2: состав'; end if;
  if (select draft is not null or status <> 'placed' or yandex_number <> 1234 from yandex_orders where session_id = 'test-055') then
    raise exception 'ТЕСТ 2: черновик не закрыт';
  end if;
  raise notice 'OK 2: черновик стал заказом, данные покупателя из черновика убраны';

  r := yandex_order_place('test-055', 'ya-1', 1234, body, items);
  if r->>'result' <> 'exists' or (r->>'order_id')::uuid <> o.id then raise exception 'ТЕСТ 3: %', r; end if;
  if yandex_order_place('test-055', 'ya-2', 1235, body, items)->>'result' <> 'conflict' then raise exception 'ТЕСТ 3: чужой заказ принят'; end if;
  select count(*) into n from orders where order_number = 'YA-TEST055';
  if n <> 1 then raise exception 'ТЕСТ 3: заказов %', n; end if;
  insert into yandex_orders (session_id, order_number, status) values ('test-055-о', 'YA-TEST059', 'cancelled');
  if yandex_order_place('test-055-о', 'ya-6', 1, body, items)->>'result' <> 'cancelled' then raise exception 'ТЕСТ 3: принят отменённый'; end if;
  raise notice 'OK 3: повтор не создаёт второй заказ';

  -- букет удалили из каталога, оплата онлайн, координат нет
  insert into yandex_orders (session_id, order_number) values ('test-055-б', 'YA-TEST056');
  r := yandex_order_place('test-055-б', 'ya-3', 1236, (body - 'delivery_lat') || '{"paid":true}',
    jsonb_build_array(jsonb_build_object('product_id', gone, 'name', 'Удалённый', 'price', 100, 'quantity', 1)));
  select * into o from orders where id = (r->>'order_id')::uuid;
  if o.payment_status <> 'paid' or o.paid_at is null or o.geo_quality is not null then raise exception 'ТЕСТ 4: %', to_jsonb(o); end if;
  if not exists (select 1 from order_items where order_id = o.id and product_id is null and product_name = 'Удалённый') then raise exception 'ТЕСТ 4: состав'; end if;
  raise notice 'OK 4: удалённый букет и оплата онлайн';

  begin
    insert into yandex_orders (session_id, order_number) values ('test-055-в', 'YA-TEST057');
    perform yandex_order_place('test-055-в', 'ya-4', 1, body, '[]');
    raise exception 'ТЕСТ 5: принят заказ без состава';
  exception when raise_exception then
    if sqlerrm like 'ТЕСТ%' then raise; end if;
  end;

  -- сбой в составе не оставляет заказа
  insert into yandex_orders (session_id, order_number) values ('test-055-г', 'YA-TEST058');
  begin
    perform yandex_order_place('test-055-г', 'ya-5', 1, body, jsonb_build_array(jsonb_build_object('product_id', prod, 'name', 'Букет', 'price', 100, 'quantity', 0)));
    raise exception 'ТЕСТ 6: принято нулевое количество';
  exception when check_violation then null;
  end;
  if exists (select 1 from orders where order_number = 'YA-TEST058') then raise exception 'ТЕСТ 6: заказ без состава остался'; end if;
  raise notice 'OK 6: заказ и состав появляются вместе';

  if has_table_privilege('anon', 'yandex_orders', 'select') or has_table_privilege('authenticated', 'yandex_orders', 'select')
     or has_function_privilege('anon', 'yandex_order_place(text, text, bigint, jsonb, jsonb)', 'execute')
     or not has_table_privilege('service_role', 'yandex_orders', 'insert') then
    raise exception 'ТЕСТ 7: права';
  end if;
  raise notice 'OK 7: читать и писать может только сервер';
end $$;

rollback;
