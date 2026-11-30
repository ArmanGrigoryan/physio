"use server";

import { redirect } from "next/navigation";
import { createCourse } from "@/lib/physio";
import { AppError } from "@/lib/svc";

export type BookState = { error?: string; values?: { rxCode: string; rxSessions: string; rxValid: string; name: string; email: string; phone: string } } | null;

export async function bookAction(lang: string, _p: BookState, fd: FormData): Promise<BookState> {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  let token = "";
  try {
    const r = await createCourse({ treatmentId: s("treatment"), day: s("day"), startMin: s("startMin"), sessions: s("sessions"), rxCode: s("rxCode"), rxSessions: s("rxSessions"), rxValidUntil: s("rxValid"), name: s("name"), email: s("email"), phone: s("phone"), website: String(fd.get("website") ?? "") });
    token = r.first.token;
  } catch (e) {
    if (e instanceof AppError) return { error: e.code, values: { rxCode: s("rxCode"), rxSessions: s("rxSessions"), rxValid: s("rxValid"), name: s("name"), email: s("email"), phone: s("phone") } }; // keep what was typed
    throw e;
  }
  redirect(`/${lang}/session/${token}?new=1`);
}
