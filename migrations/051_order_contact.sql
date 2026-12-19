-- ================================================================
-- 051. Как связаться с покупателем.
--
-- Не у всех есть наш Telegram-бот. Человек сам выбирает, куда звонить или
-- писать, и может попросить связаться, чтобы уточнить букет.
--
-- Пусто — старый заказ или вкладка, открытая до выкладки: звоним.
-- Повторный запуск ничего не меняет.
-- ================================================================

begin;

alter table orders add column if not exists contact_via text;
alter table orders add column if not exists contact_request boolean not null default false;

alter table orders drop constraint if exists orders_contact_via_check;
alter table orders add constraint orders_contact_via_check
  check (contact_via is null or contact_via in ('call', 'telegram', 'whatsapp', 'max'));

comment on column orders.contact_via is 'Куда удобнее звонить или писать: call, telegram, whatsapp, max.';
comment on column orders.contact_request is 'Покупатель просит связаться, чтобы уточнить букет.';

notify pgrst, 'reload schema';

commit;
