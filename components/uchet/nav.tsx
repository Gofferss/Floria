import type { ComponentType } from "react";
import {
  BanknoteIcon,
  BouquetIcon,
  CardIcon,
  ChartBarIcon,
  ClockIcon,
  EditIcon,
  LeafIcon,
  PackageIcon,
  PinIcon,
  StarIcon,
  TagIcon,
  TruckIcon,
  UserIcon,
} from "@/components/ui/Icons";

// ================================================================
// Разделы приложения учёта.
//
// Две группы, как на рабочем месте: «Работа» — то, чем флорист пользуется
// весь день, «Управление» — то, что нужно владельцу. Уровень один, а виды
// документов — фильтром внутри раздела, а не отдельными пунктами меню.
//
// «Каталог» открывает каталог в админке сайта: букеты, цены и фото правят
// в одном месте, второй такой же раздел в Учёте только запутал бы.
// ================================================================

export type NavItem = {
  href: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Страница админки, а не Учёта: без связи её не сохраняем. */
  inAdmin?: boolean;
  ownerOnly?: boolean;
};

export const WORK_NAV: NavItem[] = [
  { href: "/uchet/kassa", label: "Касса", icon: BanknoteIcon },
  { href: "/uchet/zakazy", label: "Заказы", icon: TruckIcon },
  { href: "/uchet/dostavki", label: "Доставки", icon: PinIcon },
  { href: "/uchet/vitrina", label: "Витрина", icon: BouquetIcon },
  { href: "/uchet/recepty", label: "Рецепты", icon: LeafIcon },
  { href: "/uchet/sklad", label: "Склад", icon: PackageIcon },
  { href: "/uchet/smena", label: "Смена", icon: ClockIcon },
];

export const OWNER_NAV: NavItem[] = [
  { href: "/uchet/svodka", label: "Сводка", icon: ChartBarIcon, ownerOnly: true },
  { href: "/admin/catalog", label: "Каталог\u00a0↗", icon: TagIcon, inAdmin: true, ownerOnly: true },
  { href: "/uchet/dengi", label: "Деньги", icon: CardIcon, ownerOnly: true },
  { href: "/uchet/klienty", label: "Клиенты", icon: UserIcon, ownerOnly: true },
  { href: "/uchet/lyudi", label: "Сотрудники", icon: StarIcon, ownerOnly: true },
  { href: "/uchet/nastroiki", label: "Настройки", icon: EditIcon, ownerOnly: true },
];

/** Курьеру — только его раздел: доставки, адреса, статусы. */
export const COURIER_NAV: NavItem[] = [{ href: "/uchet/dostavki", label: "Доставки", icon: PinIcon }];
