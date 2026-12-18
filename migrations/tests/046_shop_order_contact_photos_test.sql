-- ================================================================
-- Проверка миграции 046 (фото, откуда заказ, ссылка на клиента).
-- Транзакция откатывается. Всё — на отдельном тестовом месте.
-- ================================================================

\set ON_ERROR_STOP on

begin;

do $$
declare
  loc uuid;
  emp uuid;
  o1  uuid := 'c0000000-0000-4000-8000-000000000461';
  o2  uuid := 'c0000000-0000-4000-8000-000000000462';
  o3  uuid := 'c0000000-0000-4000-8000-000000000463';
  r   pos_orders%rowtype;
begin
  insert into inv_locations (title) values ('ТЕСТ 046') returning id into loc;
  insert into hr_employees (full_name, short_name) values ('ТЕСТ Таня', 'Таня') returning id into emp;

  -- 1. Новые поля сохраняются; пустые ссылки отброшены, порядок тот же.
  perform pos_create_order(jsonb_build_object('id', o1, 'delivery_date', current_date, 'total', 3000,
    'channel', 'telegram', 'contact', '  @olga_flowers ', 'photo_urls', jsonb_build_array('https://x/2.jpg', '', 'https://x/1.jpg'),
    'customer_phone', '+79780000001', 'delivery_address', 'ул. Гоголя, 7'), null, loc, null, emp);
  select * into r from pos_orders where id = o1;
  if r.channel <> 'telegram' or r.contact <> '@olga_flowers' or r.photo_urls <> array['https://x/2.jpg', 'https://x/1.jpg'] then
    raise exception 'ТЕСТ 1: канал %, контакт %, фото %', r.channel, r.contact, r.photo_urls;
  end if;
  raise notice 'OK 1: канал, ссылка и фото сохранены';

  -- 2. Прежний код новых полей не присылает — заказ оформляется как раньше.
  perform pos_create_order(jsonb_build_object('id', o2, 'delivery_date', current_date, 'total', 1000, 'channel', 'phone',
    'is_pickup', true, 'customer_phone', '+79780000002'), null, loc, null, emp);
  select * into r from pos_orders where id = o2;
  if r.contact is not null or r.photo_urls <> '{}' then raise exception 'ТЕСТ 2: у заказа без новых полей что-то появилось'; end if;
  raise notice 'OK 2: старый вид запроса работает';

  -- 3. Телефон: самовывозу хватит ссылки, доставке — нет, без обоих нельзя.
  perform pos_create_order(jsonb_build_object('id', o3, 'delivery_date', current_date, 'total', 1000, 'channel', 'vk',
    'is_pickup', true, 'contact', 'vk.com/olga'), null, loc, null, emp);
  begin
    perform pos_create_order(jsonb_build_object('id', gen_random_uuid(), 'delivery_date', current_date, 'total', 1000,
      'contact', '@olga', 'delivery_address', 'ул. Гоголя, 7'), null, loc, null, emp);
    raise exception 'ТЕСТ 3: доставка без телефона прошла';
  exception when others then
    if sqlerrm not like 'Для доставки нужен телефон%' then raise; end if;
  end;
  begin
    perform pos_create_order(jsonb_build_object('id', gen_random_uuid(), 'delivery_date', current_date, 'total', 1000,
      'is_pickup', true), null, loc, null, emp);
    raise exception 'ТЕСТ 3: заказ без телефона и ссылки прошёл';
  exception when others then
    if sqlerrm not like 'Нужен телефон или ссылка%' then raise; end if;
  end;
  raise notice 'OK 3: телефон обязателен для доставки, самовывозу хватает ссылки';

  -- 4. Правка меняет канал, ссылку и фото; чего не прислали — не трогает.
  perform pos_update_order(o1, jsonb_build_object('channel', 'whatsapp', 'contact', '+79780000001'));
  select * into r from pos_orders where id = o1;
  if r.channel <> 'whatsapp' or r.contact <> '+79780000001' or cardinality(r.photo_urls) <> 2 or r.total <> 3000 then
    raise exception 'ТЕСТ 4: канал %, контакт %, фото %, сумма %', r.channel, r.contact, r.photo_urls, r.total;
  end if;
  perform pos_update_order(o1, jsonb_build_object('photo_urls', '[]'::jsonb, 'contact', ''));
  select * into r from pos_orders where id = o1;
  if r.photo_urls <> '{}' or r.contact is not null or r.channel <> 'whatsapp' then raise exception 'ТЕСТ 4: фото или ссылка не очистились'; end if;
  raise notice 'OK 4: правка меняет только присланное';

  -- 5. Неизвестный канал и одиннадцатое фото не проходят.
  begin
    perform pos_update_order(o1, jsonb_build_object('channel', 'pigeon'));
    raise exception 'ТЕСТ 5: неизвестный канал записался';
  exception when check_violation then null;
  end;
  perform pos_update_order(o1, jsonb_build_object('photo_urls', (select jsonb_agg('https://x/' || g) from generate_series(1, 12) g)));
  if (select cardinality(photo_urls) from pos_orders where id = o1) <> 10 then raise exception 'ТЕСТ 5: фото больше десяти'; end if;
  raise notice 'OK 5: канал из списка, фото не больше десяти';

  -- 6. Закрытый заказ не правится и через новые поля.
  perform pos_set_order_status(o2, 'ready', null, emp);
  perform pos_set_order_status(o2, 'completed', null, emp);
  begin
    perform pos_update_order(o2, jsonb_build_object('contact', '@new'));
    raise exception 'ТЕСТ 6: закрытый заказ изменился';
  exception when others then
    if sqlerrm like 'ТЕСТ 6%' then raise; end if;
  end;
  raise notice 'OK 6: закрытый заказ не правится';

  -- 7. Снаружи недоступно ничего.
  if has_function_privilege('anon', 'public.pos_order_photos(jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.pos_create_order(jsonb, jsonb, uuid, uuid, uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.pos_update_order(uuid, jsonb)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.pos_order_photos(jsonb)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.pos_create_order(jsonb, jsonb, uuid, uuid, uuid)', 'EXECUTE') then
    raise exception 'ТЕСТ 7: права функций не те';
  end if;
  raise notice 'OK 7: функции доступны только серверу';

  raise notice '046: все 7 проверок прошли';
end $$;

rollback;
