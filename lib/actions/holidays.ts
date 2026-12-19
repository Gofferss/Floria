"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireStaffAction } from "@/lib/auth/server";
import { holidayByKey } from "@/lib/holidays";
import { LOOK_COOKIE, PLAIN_LOOK } from "@/lib/holiday-now";

/** Показать сайт в чужой праздник — только себе, на час. */
export async function previewLook(formData: FormData): Promise<void> {
  await requireStaffAction();
  const key = String(formData.get("look") ?? "");
  if (key !== PLAIN_LOOK && !holidayByKey(key)) throw new Error("Такого праздника нет");
  (await cookies()).set(LOOK_COOKIE, key, { path: "/", maxAge: 60 * 60, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  redirect("/");
}

/** Закончить предпросмотр. Проверять некого: действие лишь убирает метку из своего же браузера. */
export async function stopPreviewLook(): Promise<void> {
  (await cookies()).delete(LOOK_COOKIE);
  redirect("/admin/holidays");
}
