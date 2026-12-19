import type { Metadata } from "next";
import { requireStaffUser } from "@/lib/auth/server";
import { canUseUchetWork } from "@/lib/auth/roles";
import { getDefaultLocation } from "@/lib/uchet/queries";
import { getOpenShift, getPosSettings, listKassaAssortment, listPaymentMethods, listVitrine } from "@/lib/uchet/pos-queries";
import { listApprovers } from "@/lib/uchet/people";
import { getCurrentEmployee, issueSeller, needsEmployee } from "@/lib/uchet/employee";
import { getShopOrder } from "@/lib/uchet/order-queries";
import { Kassa } from "@/components/uchet/kassa/Kassa";
import { listKassaRecipes } from "@/lib/uchet/recipes";

export const metadata: Metadata = {
  title: "Касса",
};

export const dynamic = "force-dynamic";

export default async function KassaPage({ searchParams }: { searchParams: Promise<{ mode?: string; vitrine?: string; order?: string; recipe?: string }> }) {
  const staff = await requireStaffUser("/uchet/kassa", canUseUchetWork);
  const params = await searchParams;
  const location = await getDefaultLocation();

  // Сборка к заказу: только пока заказ не отдан. Что он того же места, проверит база.
  const order = params.mode === "assembly" && params.order && /^[0-9a-f-]{36}$/i.test(params.order) ? await getShopOrder(params.order) : null;
  const forOrder = order && ["new", "assembling", "ready"].includes(order.status) ? { id: order.id, number: order.number, wishes: order.wishes, photos: order.samplePhotos } : null;

  const [employee, shift, assortment, vitrine, methods, settings, approvers, recipes] = await Promise.all([
    getCurrentEmployee(staff),
    getOpenShift(location.id),
    listKassaAssortment(location.id),
    // Себестоимость кассе не нужна — флорист её не видит.
    listVitrine(location.id, false),
    listPaymentMethods(),
    getPosSettings(),
    listApprovers(),
    listKassaRecipes(),
  ]);

  // Человек за общим айпадом не выбран — подписывать некого: спросим при отправке.
  const seller = (await needsEmployee(staff, employee)) ? null : { token: issueSeller(employee?.id ?? null, staff.id), name: employee?.shortName ?? staff.fullName };

  return (
    <Kassa
      mode={params.mode === "assembly" ? "assembly" : "sale"}
      addVitrineId={params.vitrine ?? null}
      addRecipeId={params.recipe && /^[0-9a-f-]{36}$/i.test(params.recipe) ? params.recipe : null}
      recipes={recipes}
      forOrder={forOrder}
      shiftId={shift?.id ?? null}
      seller={seller}
      items={assortment.items}
      groups={assortment.groups}
      frequent={assortment.frequent}
      vitrine={vitrine}
      methods={methods}
      settings={settings}
      isTraining={location.isTraining}
      approvers={approvers}
    />
  );
}
