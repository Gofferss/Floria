-- Проверка 050: всё внутри транзакции, в конце откат.
begin;

do $$
declare
  a uuid; b uuid; c uuid;
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); uc uuid := gen_random_uuid();
  r jsonb; n numeric; i int;
begin
  insert into customers (phone, full_name) values ('+79990000501', 'Тест А') returning id into a;
  insert into customers (phone, full_name) values ('+79990000502', 'Тест Б') returning id into b;
  insert into customers (phone, full_name) values ('+79990000503', 'Тест В') returning id into c;
  -- Вход без настоящего пользователя: проверяем правила игры, а не вход.
  alter table customers drop constraint if exists customers_auth_user_id_fkey;
  update customers set auth_user_id = ua where id = a;
  update customers set auth_user_id = ub where id = b;
  update customers set auth_user_id = uc where id = c;

  r := site_game_claim('test-050', ua); if r->>'status' <> 'closed' then raise exception 'ТЕСТ 1: игры нет, а подарок %', r; end if;
  insert into site_games (key, mode, gift, max_gifts) values ('test-050', 'off', 200, 2);
  r := site_game_claim('test-050', ua, true); if r->>'status' <> 'closed' then raise exception 'ТЕСТ 1: игра выключена, а подарок %', r; end if;
  raise notice 'OK 1: выключенная игра ничего не дарит';

  update site_games set mode = 'test' where key = 'test-050';
  r := site_game_claim('test-050', ua); if r->>'status' <> 'closed' then raise exception 'ТЕСТ 2: проверка открыта всем %', r; end if;
  r := site_game_claim('test-050', ua, true); if r->>'status' <> 'ok' then raise exception 'ТЕСТ 2: %', r; end if;
  r := site_game_claim('test-050', ua, true); if r->>'status' <> 'already' then raise exception 'ТЕСТ 2: второй подарок %', r; end if;
  if site_game_reset_test('test-050', ua) <> 200 then raise exception 'ТЕСТ 2: проверка не сбросилась'; end if;
  select bonus_balance into n from customers where id = a; if n <> 0 then raise exception 'ТЕСТ 2: после сброса осталось %', n; end if;
  update customers set phone = null where id = a;
  r := site_game_claim('test-050', ua, true); if r->>'status' <> 'ok' then raise exception 'ТЕСТ 2: сотрудник без номера %', r; end if;
  r := site_game_claim('test-050', ua, true); if r->>'status' <> 'already' then raise exception 'ТЕСТ 2: второй подарок без номера %', r; end if;
  if site_game_reset_test('test-050', ua) <> 200 then raise exception 'ТЕСТ 2: без номера не сбросилось'; end if;
  update site_games set mode = 'on' where key = 'test-050';
  r := site_game_claim('test-050', ua, true); if r->>'status' <> 'no_customer' then raise exception 'ТЕСТ 2: подарок без номера в открытой игре %', r; end if;
  update customers set phone = '+79990000501' where id = a;
  raise notice 'OK 2: в проверке играет только сотрудник, номер ему не нужен, сброс снимает пробный подарок';

  update site_games set mode = 'on' where key = 'test-050';
  for i in 1..60 loop r := site_game_claim('test-050', ua); end loop;
  select bonus_balance into n from customers where id = a;
  if n <> 200 then raise exception 'ТЕСТ 3: за 60 нажатий %', n; end if;
  if site_game_reset_test('test-050', ua) <> 0 then raise exception 'ТЕСТ 3: настоящий подарок сбросился'; end if;
  raise notice 'OK 3: 60 нажатий — один подарок, сбросить его нельзя';

  -- Тот же вход на чужой карточке и тот же номер на новой.
  update customers set auth_user_id = null where id in (a, b);
  update customers set auth_user_id = ua where id = b;
  r := site_game_claim('test-050', ua); if r->>'status' <> 'already' then raise exception 'ТЕСТ 4: вход сменил карточку %', r; end if;
  update customers set phone = '+79990000599' where id = a;
  update customers set phone = '+79990000501', auth_user_id = ub where id = b;
  r := site_game_claim('test-050', ub); if r->>'status' <> 'already' then raise exception 'ТЕСТ 4: тот же номер %', r; end if;
  raise notice 'OK 4: смена карточки, входа или номера второй подарок не даёт';

  update customers set phone = '+79990000502' where id = b;
  r := site_game_claim('test-050', ub); if r->>'status' <> 'ok' or (r->>'left')::int <> 0 then raise exception 'ТЕСТ 5: %', r; end if;
  r := site_game_claim('test-050', uc); if r->>'status' <> 'over' then raise exception 'ТЕСТ 5: подарков больше лимита %', r; end if;
  raise notice 'OK 5: подарков не больше, чем задано';

  begin
    update site_games set gift = 10000 where key = 'test-050';
    raise exception 'ТЕСТ 6: подарок 10 000 прошёл';
  exception when check_violation then null;
  end;
  if has_table_privilege('anon', 'public.site_games', 'SELECT') or has_table_privilege('authenticated', 'public.site_game_gifts', 'INSERT')
     or has_function_privilege('anon', 'site_game_claim(text, uuid, boolean)', 'EXECUTE')
     or has_function_privilege('authenticated', 'site_game_claim(text, uuid, boolean)', 'EXECUTE') then
    raise exception 'ТЕСТ 6: игра доступна снаружи';
  end if;
  raise notice 'OK 6: больше 1000 за игру не поставить, снаружи функции закрыты';

  if (select count(*) from customer_bonus_moves where customer_id in (a, b, c) and kind = 'gift') <> 4 then raise exception 'ТЕСТ 7: журнал не сходится'; end if;
  raise notice 'OK 7: каждый подарок записан в журнал бонусов';
end $$;

select 'ВСЕ ПРОВЕРКИ 050 ПРОШЛИ' as result;

rollback;
