-- Проверка миграции 048 (чеки без связи). Откатывается. Запускать после самой миграции.
\set ON_ERROR_STOP on
begin;

do $$
declare
  loc   uuid;
  katya uuid;
  olya  uuid;
  boss  uuid;
  own   uuid := gen_random_uuid();
  flo   uuid := gen_random_uuid();
  a     uuid;
  old   uuid;
  cur   uuid;
  sale  uuid;
  bq    uuid := gen_random_uuid();
  s     pos_sales%rowtype;
  t     timestamptz;
  n     integer;
  q     numeric;
  -- Чек на один цветок за 300 ₽ наличными.
  line  jsonb;
  cash  jsonb := '[{"method":"cash","amount":300}]';
begin
  insert into inv_locations (title) values ('ТЕСТ зал 048') returning id into loc;
  insert into hr_employees (full_name, short_name) values ('ТЕСТ Катя', 'Катя') returning id into katya;
  insert into hr_employees (full_name, short_name) values ('ТЕСТ Оля', 'Оля') returning id into olya;
  insert into hr_employees (full_name, short_name, can_approve) values ('ТЕСТ Инна', 'Инна', true) returning id into boss;
  insert into auth.users (id) values (own), (flo);
  insert into staff (id, full_name, role) values (own, 'ТЕСТ владелец', 'owner'), (flo, 'ТЕСТ магазин', 'florist');
  insert into inv_items (title, sale_price, is_tracked) values ('ТЕСТ роза 048', 300, false) returning id into a;
  line := jsonb_build_array(jsonb_build_object('kind', 'item', 'item_id', a, 'qty', 1));

  -- Вчерашняя смена 09:00–20:00 (насчитали 1300) и сегодняшняя, открыта 5 часов назад.
  old := pos_open_shift(null, loc, 1000, null, katya);
  perform pos_close_shift(old, 1300, null, katya);
  update pos_shifts set opened_at = now() - interval '30 hours', closed_at = now() - interval '19 hours' where id = old;
  cur := pos_open_shift(null, loc, 1300, null, olya);
  update pos_shifts set opened_at = now() - interval '5 hours' where id = cur;

  -- 1. Обычная продажа — как раньше: время сейчас, отметки о задержке нет.
  sale := gen_random_uuid();
  perform pos_record_sale(jsonb_build_object('id', sale, 'shift_id', cur), line, cash, null, olya);
  select * into s from pos_sales where id = sale;
  if s.created_at <> now() or s.received_at is not null or s.shift_id <> cur then raise exception 'ТЕСТ 1: обычный чек изменился'; end if;
  raise notice 'OK 1: обычная продажа — как раньше';

  -- 2. Чек без связи: продавец, время и смена — момента продажи.
  sale := gen_random_uuid();
  t := now() - interval '3 hours';
  perform pos_record_sale(jsonb_build_object('id', sale, 'shift_id', cur, 'location_id', loc, 'sold_at', t),
    line || jsonb_build_array(jsonb_build_object('kind', 'bouquet', 'id', bq, 'title', 'Букет', 'price', 500, 'items', '[]'::jsonb)),
    '[{"method":"cash","amount":800}]', null, katya);
  select * into s from pos_sales where id = sale;
  if s.created_at <> t then raise exception 'ТЕСТ 2: время чека % вместо %', s.created_at, t; end if;
  if s.received_at is distinct from now() then raise exception 'ТЕСТ 2: нет отметки, когда чек дошёл'; end if;
  if s.employee_id <> katya or s.shift_id <> cur then raise exception 'ТЕСТ 2: не тот продавец или смена'; end if;
  select count(*) into n from pos_bouquets where id = bq and assembled_at = t and closed_at = t and assembled_by = katya;
  if n <> 1 then raise exception 'ТЕСТ 2: букет из чека записан не тем временем'; end if;
  select count(*) into n from pos_sale_lines where sale_id = sale;
  if n <> 2 then raise exception 'ТЕСТ 2: строк чека % вместо 2', n; end if;
  raise notice 'OK 2: чек без связи получает продавца, время и смену продажи';

  -- 3. Повторная отправка ничего не задваивает.
  if not (pos_record_sale(jsonb_build_object('id', sale, 'shift_id', cur, 'location_id', loc, 'sold_at', t), line, cash, null, olya)->>'repeated')::boolean then
    raise exception 'ТЕСТ 3: повтор провёлся как новый чек';
  end if;
  raise notice 'OK 3: повтор безопасен';

  -- 4. Смену закрыли с другого айпада, чек дошёл потом: он в той смене, касса сошлась.
  if (select counted_cash - expected_cash from pos_shifts where id = old) <> 300 then raise exception 'ТЕСТ 4: подготовка'; end if;
  q := pos_shift_expected_cash(cur);
  sale := gen_random_uuid();
  t := now() - interval '25 hours';
  perform pos_record_sale(jsonb_build_object('id', sale, 'shift_id', old, 'location_id', loc, 'sold_at', t), line, cash, null, katya);
  if (select shift_id from pos_sales where id = sale) <> old then raise exception 'ТЕСТ 4: чек попал не в свою смену'; end if;
  if (select counted_cash - expected_cash from pos_shifts where id = old) <> 0 then raise exception 'ТЕСТ 4: касса закрытой смены не пересчитана'; end if;
  if (select status from pos_shifts where id = old) <> 'closed' then raise exception 'ТЕСТ 4: смена открылась'; end if;
  if pos_shift_expected_cash(cur) <> q then raise exception 'ТЕСТ 4: задета чужая смена'; end if;
  raise notice 'OK 4: чек дошёл в закрытую смену, излишек ушёл';

  -- 5. Айпад показывал старый экран: смена — по времени продажи.
  if pos_sale_shift(loc, old, now() - interval '1 hour') <> cur then raise exception 'ТЕСТ 5: взята старая смена'; end if;
  if pos_sale_shift(loc, null, now() - interval '20 hours') <> old then raise exception 'ТЕСТ 5: смена не найдена по времени'; end if;
  raise notice 'OK 5: смена находится по времени продажи';

  -- 6. Между сменами — в открытую, временем её открытия; из будущего — сейчас.
  sale := gen_random_uuid();
  perform pos_record_sale(jsonb_build_object('id', sale, 'shift_id', old, 'location_id', loc, 'sold_at', now() - interval '8 hours'), line, cash, null, katya);
  select * into s from pos_sales where id = sale;
  if s.shift_id <> cur or s.created_at <> now() - interval '5 hours' then raise exception 'ТЕСТ 6: между сменами: % %', s.shift_id = cur, s.created_at; end if;
  sale := gen_random_uuid();
  perform pos_record_sale(jsonb_build_object('id', sale, 'shift_id', cur, 'location_id', loc, 'sold_at', now() + interval '2 days'), line, cash, null, katya);
  if (select created_at from pos_sales where id = sale) <> now() then raise exception 'ТЕСТ 6: чек из будущего'; end if;
  raise notice 'OK 6: время чека не выходит за границы смены';

  -- 7. Закрытую смену открывает только чек без связи, обычный — нет.
  begin
    perform pos_record_sale(jsonb_build_object('id', gen_random_uuid(), 'shift_id', old), line, cash, null, katya);
    raise exception 'ТЕСТ 7: обычный чек прошёл в закрытую смену';
  exception when others then
    if sqlerrm not like 'Смена не открыта%' then raise; end if;
  end;
  begin
    perform pos_record_sale(jsonb_build_object('id', gen_random_uuid(), 'location_id', gen_random_uuid(), 'sold_at', now()), line, cash, null, katya);
    raise exception 'ТЕСТ 7: чек прошёл без смены';
  exception when others then
    if sqlerrm not like 'Смена не открыта%' then raise; end if;
  end;
  raise notice 'OK 7: без смены чек не проводится';

  -- 8. В дошедший чек нельзя потом дописать строку.
  sale := gen_random_uuid();
  insert into pos_sales (id, sale_no, location_id, shift_id, subtotal, total, created_at, received_at)
  values (sale, 'ТЕСТ-048', loc, cur, 100, 100, now() - interval '3 hours', now() - interval '1 hour');
  begin
    insert into pos_payments (sale_id, method, amount) values (sale, 'cash', 100);
    raise exception 'ТЕСТ 8: оплата дописана в старый чек';
  exception when others then
    if sqlerrm not like 'Чек уже оплачен%' then raise; end if;
  end;
  raise notice 'OK 8: дошедший чек не правится';

  -- 9. Убрать чек: только с PIN того, кому можно, или самим владельцем.
  sale := gen_random_uuid();
  begin
    perform pos_write_off_stuck(jsonb_build_object('id', sale, 'location_id', loc, 'amount', 2500), null, flo);
    raise exception 'ТЕСТ 9: флорист убрал чек без PIN';
  exception when others then
    if sqlerrm not like 'Убрать чек можно только%' then raise; end if;
  end;
  begin
    perform pos_write_off_stuck(jsonb_build_object('id', sale, 'location_id', loc, 'amount', 2500), katya, flo);
    raise exception 'ТЕСТ 9: подтвердил тот, кому нельзя';
  exception when others then
    if sqlerrm not like 'Этот сотрудник не может%' then raise; end if;
  end;
  if pos_write_off_stuck(jsonb_build_object('id', sale, 'location_id', loc, 'shift_id', cur, 'sold_at', now() - interval '1 hour', 'employee_id', katya,
       'amount', 2500, 'cash', 2500, 'title', 'Букет «Нежность»', 'reason', 'Букет уже продан', 'payload', '{"lines":[]}'::jsonb), boss, flo) then
    raise exception 'ТЕСТ 9: чек посчитан проведённым';
  end if;
  perform pos_write_off_stuck(jsonb_build_object('id', sale, 'location_id', loc, 'amount', 1), boss, flo);
  select count(*) into n from pos_stuck_sales
   where id = sale and shift_id = cur and employee_id = katya and approved_by = boss and amount = 2500 and sold_at = now() - interval '1 hour';
  if n <> 1 then raise exception 'ТЕСТ 9: запись о чеке не та'; end if;
  if pos_write_off_stuck(jsonb_build_object('id', gen_random_uuid(), 'location_id', loc, 'amount', 10), null, own) then raise exception 'ТЕСТ 9: владелец'; end if;
  raise notice 'OK 9: убрать чек можно только с подтверждением, запись остаётся';

  -- 10. Чек на самом деле прошёл: запись не нужна; прошёл позже — запись уходит.
  if not pos_write_off_stuck(jsonb_build_object('id', (select id from pos_sales where employee_id = olya and location_id = loc limit 1), 'location_id', loc, 'amount', 300), boss, flo) then
    raise exception 'ТЕСТ 10: проведённый чек записан как непрошедший';
  end if;
  perform pos_record_sale(jsonb_build_object('id', sale, 'shift_id', cur, 'location_id', loc, 'sold_at', now() - interval '1 hour'), line, cash, null, katya);
  if exists (select 1 from pos_stuck_sales where id = sale) then raise exception 'ТЕСТ 10: прошедший чек остался в непрошедших'; end if;
  raise notice 'OK 10: прошедшие и непрошедшие чеки не путаются';

  -- 11. Снаружи таблицу не прочитать.
  if has_table_privilege('anon', 'public.pos_stuck_sales', 'SELECT') or has_table_privilege('authenticated', 'public.pos_stuck_sales', 'SELECT')
     or has_function_privilege('authenticated', 'pos_write_off_stuck(jsonb, uuid, uuid)', 'EXECUTE') then
    raise exception 'ТЕСТ 11: лишние права';
  end if;
  raise notice 'OK 11: доступ только у сервера';

  raise notice '048: все 11 проверок прошли';
end $$;

rollback;
