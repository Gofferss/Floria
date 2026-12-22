"use client";

import { useEffect } from "react";
import { trackEvent } from "@/lib/analytics/track";
import { goodsViewed } from "@/lib/metrika";

/** Ничего не рендерит — только фиксирует просмотр карточки товара при монтировании. */
export function ProductViewTracker({ slug, productName, price }: { slug: string; productName: string; price: number }) {
  useEffect(() => {
    trackEvent("product_view", productName);
    goodsViewed({ id: slug, name: productName, ...(price > 0 && { price }) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  return null;
}
