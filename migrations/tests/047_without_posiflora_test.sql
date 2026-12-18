-- Проверка миграции 047. Откатывается. Запускать после самой миграции.
begin;

do $$
declare
  v_c   uuid;
  v_n   integer;
  v_bal numeric;
begin
  -- 1. Бонусы ведёт наш журнал, и он сходится с балансами.
  if not (select bonuses_enabled from pos_settings where id) then raise exception 'ТЕСТ 1: бонусы не включены'; end if;
  select count(*) into v_n from customers c
   where coalesce(c.bonus_balance, 0) <> coalesce((select sum(delta) from customer_bonus_moves m where m.customer_id = c.id), 0);
  if v_n > 0 then raise exception 'ТЕСТ 1: у % клиентов баланс не сходится с журналом', v_n; end if;
  raise notice 'OK 1: бонусы включены, балансы сходятся с журналом';

  -- 2. Повторное включение ничего не добавляет.
  select count(*) into v_n from customer_bonus_moves;
  if bonus_enable(null) <> 0 or (select count(*) from customer_bonus_moves) <> v_n then
    raise exception 'ТЕСТ 2: повторный запуск изменил журнал';
  end if;
  raise notice 'OK 2: повторный запуск безопасен';

  -- 3. Одни и те же бонусы нельзя потратить дважды.
  insert into customers (phone, full_name, bonus_balance) values ('+79990000047', 'Проверка 047', 0) returning id into v_c;
  perform bonus_move(v_c, 500, 'manual', null, null, null, 'проверка');
  if bonus_move(v_c, -400, 'spend', null, null, null, 'заказ 1', true) <> -400 then raise exception 'ТЕСТ 3: первое списание'; end if;
  if bonus_move(v_c, -400, 'spend', null, null, null, 'заказ 2', true) <> -100 then raise exception 'ТЕСТ 3: второй раз списали больше остатка'; end if;
  select bonus_balance into v_bal from customers where id = v_c;
  if v_bal <> 0 then raise exception 'ТЕСТ 3: баланс % вместо 0', v_bal; end if;
  raise notice 'OK 3: потратить дважды нельзя';

  -- 4. Наличие — только вручную; способ переноса на месте и назван по-нашему.
  if exists (select 1 from products where availability_source <> 'manual') then raise exception 'ТЕСТ 4: остались букеты «по составу»'; end if;
  if not exists (select 1 from pos_payment_methods where code = 'posiflora' and not is_cash and title not ilike '%posiflora%') then
    raise exception 'ТЕСТ 4: способ переноса пропал или назван по-старому';
  end if;
  raise notice 'OK 4: наличие ручное, способ переноса переименован';

  raise notice '047: все 4 проверки прошли';
end $$;

rollback;
