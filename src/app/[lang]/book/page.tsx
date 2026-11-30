import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { BookingForm } from "./BookingForm";
import { addDays, dayString, parseDay, todayIn } from "@/lib/common";
import { dur } from "@/lib/format";
import { MAX_DAYS, MAX_SERIES } from "@/lib/rules";
import { availability, treatments } from "@/lib/physio";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/book">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.bookTitle, description: d.meta.bookDesc, alternates: alternates(lang, "/book") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function Book({ params, searchParams }: PageProps<"/[lang]/book">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.bk;
  const list = await treatments();
  const now = new Date();
  const today = todayIn(now);
  const chosen = list.find((x) => x.id === one(sp.t));
  const n = Number(one(sp.n) || "1");
  const sessions = Number.isInteger(n) && n >= 1 && n <= MAX_SERIES ? n : 0;
  const day = parseDay(one(sp.day));
  const slots = chosen && day && sessions ? await availability({ treatmentId: chosen.id, day: dayString(day), sessions, now }) : null;
  const heading = day ? new Intl.DateTimeFormat(`${lang}-BE`, { dateStyle: "full", timeZone: "UTC" }).format(day) : "";
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <form method="get" className="card mt-8 grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="t">{t.treatment}</label>
          <select id="t" name="t" className="field" defaultValue={chosen?.id ?? ""} required data-testid="pick-treatment"><option value="" disabled>—</option>{list.map((x) => <option key={x.id} value={x.id}>{pick(x, "name", lang)}</option>)}</select></div>
        <div><label className="label" htmlFor="day">{t.day}</label><input id="day" name="day" type="date" className="field" min={dayString(today)} max={dayString(addDays(today, MAX_DAYS))} defaultValue={day ? dayString(day) : ""} required data-testid="pick-day" /></div>
        <div><label className="label" htmlFor="n">{t.sessions}</label><input id="n" name="n" type="number" min={1} max={MAX_SERIES} className="field" defaultValue={String(sessions || 1)} required data-testid="pick-sessions" /></div>
        <div className="sm:col-span-3"><button className="btn w-fit" data-testid="show-times">{t.show}</button></div>
      </form>
      {day && (!chosen || !sessions) && <p className="err mt-4" role="alert" data-testid="pick-error">{t.pickOne}</p>}
      {chosen && sessions > 0 && <p className="mt-4 font-bold" data-testid="course-total">{t.summary.replace("{n}", String(sessions)).replace("{time}", dur(chosen.minutes, d.fmt)).replace("{price}", formatPrice(chosen.cents, lang)).replace("{total}", formatPrice(chosen.cents * sessions, lang))}</p>}
      {slots && day && chosen && (
        <section className="mt-6" aria-labelledby="times" data-testid="times">
          <h2 id="times" className="text-2xl">{t.times.replace("{day}", heading)}</h2>
          {slots.length === 0 ? <p className="mt-3 text-muted" data-testid="no-slots">{t.noSlots}</p> : <BookingForm lang={lang} treatmentId={chosen.id} day={dayString(day)} sessions={sessions} slots={slots.map((x) => x.minute)} t={t} errors={d.bkerr} />}
        </section>
      )}
    </div>
  );
}
