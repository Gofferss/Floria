"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { goodsAdded } from "@/lib/metrika";

export type CartItem = {
  id: string; // `${productSlug}__${sizeId}`
  productSlug: string;
  name: string;
  size: string; // подпись размера, для отображения
  price: number; // цена за единицу с учётом размера
  quantity: number;
  /** Обложка товара — необязательна, старые записи в localStorage её не содержат */
  image?: string;
  /**
   * Нужен форме оформления, чтобы сдвинуть минимальную дату для букетов
   * «под заказ». Необязательное по той же причине, что и image: в
   * localStorage могли остаться корзины, собранные до появления поля.
   * Итоговая проверка всё равно на сервере (/api/orders), так что
   * отсутствие значения тут — вопрос подсказки, а не безопасности.
   */
  availabilityMode?: "in_stock" | "made_to_order";
  /** Дополнение к букету: одно, без букета, его не привозим. */
  isAddon?: boolean;
};

type CartContextValue = {
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  /** В корзине остались одни дополнения — оформить такой заказ нельзя. */
  needsBouquet: boolean;
  isDrawerOpen: boolean;
  addItem: (item: Omit<CartItem, "quantity">, quantity?: number, options?: { openDrawer?: boolean }) => void;
  updateQuantity: (id: string, quantity: number) => void;
  /** Обновить название, цену и наличие по каталогу; null — букета больше нет. */
  syncItems: (fresh: Map<string, Partial<CartItem> | null>) => void;
  removeItem: (id: string) => void;
  clear: () => void;
  openDrawer: () => void;
  closeDrawer: () => void;
};

const CartContext = createContext<CartContextValue | null>(null);

const STORAGE_KEY = "floria_cart_v1";

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const [isDrawerOpen, setDrawerOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Загрузка из localStorage при монтировании (только на клиенте)
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setItems(JSON.parse(raw));
    } catch {
      // повреждённые данные в localStorage — просто начинаем с пустой корзины
    }
    setHydrated(true);
  }, []);

  // Сохранение при каждом изменении (после гидратации, чтобы не затереть данные пустым массивом)
  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  }, [items, hydrated]);

  const addItem = useCallback((item: Omit<CartItem, "quantity">, quantity = 1, options?: { openDrawer?: boolean }) => {
    setItems((prev) => {
      const existing = prev.find((i) => i.id === item.id);
      if (existing) {
        return prev.map((i) =>
          i.id === item.id ? { ...i, quantity: i.quantity + quantity } : i
        );
      }
      return [...prev, { ...item, quantity }];
    });
    // Здесь, а не у кнопок: сюда сходятся карточка, страница букета и дополнения.
    goodsAdded({ id: item.productSlug, name: item.name, price: item.price, quantity, variant: item.size || undefined });
    if (options?.openDrawer !== false) setDrawerOpen(true);
  }, []);

  const updateQuantity = useCallback((id: string, quantity: number) => {
    setItems((prev) => {
      if (quantity <= 0) return prev.filter((i) => i.id !== id);
      return prev.map((i) => (i.id === id ? { ...i, quantity } : i));
    });
  }, []);

  const syncItems = useCallback((fresh: Map<string, Partial<CartItem> | null>) => {
    setItems((prev) =>
      prev.flatMap((i) => {
        const f = fresh.get(i.id);
        return f === null ? [] : f ? [{ ...i, ...f }] : [i];
      })
    );
  }, []);

  const removeItem = useCallback((id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  }, []);

  const clear = useCallback(() => setItems([]), []);
  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const itemCount = useMemo(
    () => items.reduce((sum, i) => sum + i.quantity, 0),
    [items]
  );
  const subtotal = useMemo(
    () => items.reduce((sum, i) => sum + i.quantity * i.price, 0),
    [items]
  );
  const needsBouquet = useMemo(() => items.length > 0 && items.every((i) => i.isAddon), [items]);

  const value: CartContextValue = {
    items,
    itemCount,
    subtotal,
    needsBouquet,
    isDrawerOpen,
    addItem,
    updateQuantity,
    syncItems,
    removeItem,
    clear,
    openDrawer,
    closeDrawer,
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart должен использоваться внутри <CartProvider>");
  return ctx;
}
