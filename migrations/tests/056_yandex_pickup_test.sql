-- Проверка миграции 056. Откатывается.
begin;

do $$
declare
  prod uuid;
  r jsonb;
  o orders%rowtype;
  body jsonb := jsonb_build_object(
    'customer_name', 'Проба', 'customer_phone', '+79990000056', 'delivery_date', '2030-01-02',
    'items_total', 3500, 'delivery_price', 0, 'paid', false, 'admin_comment', 'Яндекс');
  items jsonb;
begin
  insert into products (posiflora_product_id, name, slug, price, is_active) values ('admin:test-056', 'Букет', 'test-056', 3500, true) returning id into prod;
  items := jsonb_build_array(jsonb_build_object('product_id', prod, 'name', 'Букет', 'price', 3500, 'quantity', 1));

  insert into yandex_orders (session_id, order_number) values ('test-056-с', 'YA-TEST056С');
  r := yandex_order_place('test-056-с', 'ya-56-1', 1, body || '{"is_pickup":true}', items);
  select * into o from orders where id = (r->>'order_id')::uuid;
  if r->>'result' <> 'created' or not o.is_pickup or o.delivery_address is not null or o.delivery_price <> 0 or o.total_amount <> 3500 then
    raise exception 'ТЕСТ 1: самовывоз записан неверно: %', to_jsonb(o);
  end if;
  raise notice 'OK 1: самовывоз без адреса и без доставки';

  insert into yandex_orders (session_id, order_number) values ('test-056-д', 'YA-TEST056Д');
  r := yandex_order_place('test-056-д', 'ya-56-2', 2, body || '{"delivery_address":"Кирова, 1","delivery_price":350}', items);
  select * into o from orders where id = (r->>'order_id')::uuid;
  if o.is_pickup or o.delivery_address <> 'Кирова, 1' or o.total_amount <> 3850 then raise exception 'ТЕСТ 2: доставка: %', to_jsonb(o); end if;
  raise notice 'OK 2: доставка — как раньше';

  if has_function_privilege('anon', 'yandex_order_place(text,text,bigint,jsonb,jsonb)', 'execute')
     or not has_function_privilege('service_role', 'yandex_order_place(text,text,bigint,jsonb,jsonb)', 'execute') then
    raise exception 'ТЕСТ 3: права на функцию';
  end if;
  raise notice 'OK 3: права прежние';
end $$;

rollback;
