"use server";

import { redirect } from "next/navigation";
import { cancelByToken, cancelSeries } from "@/lib/physio";
import { AppError } from "@/lib/svc";

export async function cancelAction(lang: string, token: string) {
  try {
    await cancelByToken(token);
  } catch (e) {
    if (e instanceof AppError) redirect(`/${lang}/session/${token}?err=${e.code}`);
    throw e;
  }
  redirect(`/${lang}/session/${token}?cancelled=1`);
}
export async function cancelCourseAction(lang: string, token: string) {
  let n = 0;
  try {
    n = await cancelSeries(token);
  } catch (e) {
    if (e instanceof AppError) redirect(`/${lang}/session/${token}?err=${e.code}`);
    throw e;
  }
  redirect(`/${lang}/session/${token}?cn=${n}`);
}
