-- ================================================================
-- 050. Игра на сайте: найти 5 снежинок и получить бонусы.
--
-- Бонусы — это деньги студии, поэтому правила держит база, а не страница:
--   * сумма подарка берётся отсюда, из браузера её не присылают;
--   * один подарок за игру на карточку клиента, на вход и на номер
--     телефона — три уникальных ключа. Сменил номер или карточку —
--     второй раз всё равно не дадут;
--   * подарков не больше max_gifts. Строка игры запирается на время
--     выдачи, поэтому два нажатия одновременно лимит не обойдут;
--   * подарок и запись о нём — одна транзакция.
--
-- Номер хранится отпечатком: он нужен только для сравнения.
--
-- mode: off — игры нет, test — видит только сотрудник, on — все.
-- Повторный запуск ничего не меняет.
-- ================================================================

begin;

create table if not exists site_games (
  key         text primary key check (key ~ '^[a-z0-9-]{3,60}$'),
  mode        text not null default 'off' check (mode in ('off', 'test', 'on')),
  gift        integer not null default 200 check (gift between 10 and 1000),
  max_gifts   integer not null default 100 check (max_gifts between 1 and 1000),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references staff(id) on delete set null
);

create table if not exists site_game_gifts (
  id            uuid primary key default gen_random_uuid(),
  game          text not null references site_games(key),
  customer_id   uuid references customers(id) on delete set null,
  auth_user_id  uuid not null,
  phone_hash    text not null,
  amount        integer not null check (amount > 0),
  is_test       boolean not null default false,
  created_at    timestamptz not null default now(),
  constraint site_game_gifts_one_per_customer unique (game, customer_id),
  constraint site_game_gifts_one_per_login unique (game, auth_user_id),
  constraint site_game_gifts_one_per_phone unique (game, phone_hash)
);

comment on table site_games is 'Игры сайта: выключена, проверка, включена; размер и число подарков. Ключ — праздник и год.';
comment on table site_game_gifts is 'Кому подарили бонусы за игру. Один подарок на карточку, вход и номер.';

-- Подарок — отдельный вид движения, чтобы не путать его с начислением за покупку.
alter table customer_bonus_moves drop constraint if exists customer_bonus_moves_kind_check;
alter table customer_bonus_moves add constraint customer_bonus_moves_kind_check
  check (kind in ('earn', 'spend', 'reverse', 'return', 'manual', 'import', 'gift'));

-- ----------------------------------------------------------------
-- Выдать подарок. status: ok, already (уже дарили), over (подарки
-- закончились), closed (игра выключена), no_customer (нет карточки или
-- номера). p_staff — сотрудник: только он играет в режиме проверки.
-- ----------------------------------------------------------------
create or replace function site_game_claim(p_game text, p_auth_user uuid, p_staff boolean default false)
returns jsonb
language plpgsql
as $$
declare
  v_game   site_games%rowtype;
  v_cust   customers%rowtype;
  v_phone  text;
  v_hash   text;
  v_given  integer;
begin
  select * into v_game from site_games where key = p_game for update;
  if not found or v_game.mode = 'off' or (v_game.mode = 'test' and not coalesce(p_staff, false)) then
    return jsonb_build_object('status', 'closed');
  end if;

  select * into v_cust from customers where auth_user_id = p_auth_user for update;
  if not found then
    return jsonb_build_object('status', 'no_customer');
  end if;
  v_phone := right(regexp_replace(coalesce(v_cust.phone, ''), '\D', '', 'g'), 10);
  -- Сотрудник входит по почте, номера в его карточке нет: в проверке он не нужен.
  if v_phone = '' and v_game.mode <> 'test' then
    return jsonb_build_object('status', 'no_customer');
  end if;
  if v_cust.is_blocked then
    return jsonb_build_object('status', 'closed');
  end if;
  -- Последние 10 цифр: «+7…» и «8…» — один и тот же номер.
  v_hash := encode(sha256(convert_to(case when v_phone = '' then p_auth_user::text else v_phone end, 'UTF8')), 'hex');

  if exists (
    select 1 from site_game_gifts
     where game = p_game and (customer_id = v_cust.id or auth_user_id = p_auth_user or phone_hash = v_hash)
  ) then
    return jsonb_build_object('status', 'already', 'balance', v_cust.bonus_balance);
  end if;

  select count(*) into v_given from site_game_gifts where game = p_game and not is_test;
  if v_game.mode = 'on' and v_given >= v_game.max_gifts then
    return jsonb_build_object('status', 'over');
  end if;

  insert into site_game_gifts (game, customer_id, auth_user_id, phone_hash, amount, is_test)
  values (p_game, v_cust.id, p_auth_user, v_hash, v_game.gift, v_game.mode = 'test');
  perform bonus_move(v_cust.id, v_game.gift, 'gift', null, null, null,
    case when v_game.mode = 'test' then 'Игра на сайте (проверка)' else 'Игра на сайте' end);

  return jsonb_build_object(
    'status', 'ok',
    'gift', v_game.gift,
    'balance', (select bonus_balance from customers where id = v_cust.id),
    'left', case when v_game.mode = 'on' then v_game.max_gifts - v_given - 1 end
  );
end;
$$;

-- ----------------------------------------------------------------
-- Пройти проверку заново: снять свой пробный подарок. Только в режиме
-- проверки и только пробный — настоящие подарки так не обнулить.
-- ----------------------------------------------------------------
create or replace function site_game_reset_test(p_game text, p_auth_user uuid)
returns integer
language plpgsql
as $$
declare
  v_game  site_games%rowtype;
  v_gift  site_game_gifts%rowtype;
begin
  select * into v_game from site_games where key = p_game for update;
  if not found or v_game.mode <> 'test' then
    return 0;
  end if;
  delete from site_game_gifts where game = p_game and auth_user_id = p_auth_user and is_test returning * into v_gift;
  if not found then
    return 0;
  end if;
  if v_gift.customer_id is not null then
    perform bonus_move(v_gift.customer_id, -v_gift.amount, 'reverse', null, null, null, 'Игра на сайте: проверка заново', true);
  end if;
  return v_gift.amount;
end;
$$;

-- Как у остальных закрытых таблиц: снаружи не видно и не вызвать.
alter table site_games enable row level security;
alter table site_game_gifts enable row level security;
revoke all on site_games, site_game_gifts from anon, authenticated;
grant select, insert, update, delete on site_games, site_game_gifts to service_role;
revoke all on function site_game_claim(text, uuid, boolean) from public, anon, authenticated;
revoke all on function site_game_reset_test(text, uuid) from public, anon, authenticated;
grant execute on function site_game_claim(text, uuid, boolean) to service_role;
grant execute on function site_game_reset_test(text, uuid) to service_role;

notify pgrst, 'reload schema';

commit;
