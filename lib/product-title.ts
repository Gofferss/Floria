/**
 * Название букета для корзины, заказа и чека.
 *
 * Одного «Букет из хризантемы бигуди и французской розы» мало: таких в
 * каталоге четыре, по разной цене. Без маленького названия флорист в заказе
 * не понимал, какой из них собирать. Размер добавляем, только если у букета
 * их несколько, — раньше он в заказ не попадал вовсе.
 */
export function orderTitle(
  product: { name: string; nickname?: string | null; sizes?: { label: string }[] },
  sizeLabel?: string
): string {
  const name = product.nickname ? `${product.name} «${product.nickname}»` : product.name;
  return sizeLabel && (product.sizes?.length ?? 0) > 1 ? `${name}, размер ${sizeLabel}` : name;
}
