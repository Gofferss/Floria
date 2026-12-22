-- ================================================================
-- Букет «под заказ, цена по запросу»: свадебные и оформление стола.
--
-- Их цена зависит от сезона, размера и количества цветов, поэтому точной
-- суммы на сайте нет. Нуля в price мало: ноль бывает и у недописанной
-- карточки, а такую показывать нельзя.
-- ================================================================

begin;

alter table products drop constraint if exists products_pricing_mode_check;
alter table products add constraint products_pricing_mode_check
  check (pricing_mode in ('bouquet', 'per_stem', 'on_request'));

comment on column products.pricing_mode is
  'bouquet — цена за готовый букет целиком; per_stem — за одну штуку, покупатель выбирает количество; on_request — цены на сайте нет, в корзину не кладётся, вместо неё заявка.';

commit;
