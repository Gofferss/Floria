import SiteLayout from "./(site)/layout";
import SiteNotFound from "./(site)/not-found";

/**
 * Адреса, которых на сайте нет вовсе. Next.js берёт для них только этот файл
 * из корня, без обвязки магазина, — поэтому шапку и подвал добавляем сами.
 * Без него показывалась английская страница «404: This page could not be found».
 */
export { metadata } from "./(site)/not-found";

export default function NotFound() {
  return (
    <SiteLayout>
      <SiteNotFound />
    </SiteLayout>
  );
}
