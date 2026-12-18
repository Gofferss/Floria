import type { Metadata } from "next";
import { requireStaffUser } from "@/lib/auth/server";
import { isOwnerRole } from "@/lib/auth/roles";
import { listCustomers } from "@/lib/uchet/customers";
import { CustomersView } from "@/components/uchet/klienty/CustomersView";

export const metadata: Metadata = {
  title: "Клиенты",
};

export const dynamic = "force-dynamic";

/** Клиенты — только владельцам: это личные данные покупателей. */
export default async function CustomersPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireStaffUser("/uchet/klienty", isOwnerRole);
  const query = ((await searchParams).q ?? "").slice(0, 60);
  return <CustomersView customers={await listCustomers(query)} query={query} />;
}
