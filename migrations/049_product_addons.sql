-- ================================================================
-- 049. Дополнения к букету: игрушка, ваза, сладости.
--
-- Их предлагают в корзине и при оформлении. Хранятся там же, где букеты:
-- цена в заказе, чек, «повторить заказ» и история работают одинаково. Но
-- это не букет, поэтому в каталог, поиск, карту сайта и Яндекс Карты
-- дополнение не попадает, а отдельно от букета его не заказать.
--
-- Категории у дополнения нет: иначе раздел каталога считался бы непустым
-- и висел на главной без единого букета.
--
-- Повторный запуск ничего не меняет.
-- ================================================================

begin;

alter table products add column if not exists is_addon boolean not null default false;

alter table products drop constraint if exists products_addon_without_category;
alter table products add constraint products_addon_without_category
  check (not is_addon or category_id is null);

comment on column products.is_addon is
  'Дополнение к букету (игрушка, ваза, сладости): предлагается в корзине, в каталоге и Яндекс Картах не показывается.';

notify pgrst, 'reload schema';

commit;
