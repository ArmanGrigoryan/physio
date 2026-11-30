import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { statusAction } from "../actions";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Flash } from "@/components/Flash";
import { addDays, brusselsToUtc, dayString, parseDay, todayIn } from "@/lib/common";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { formatPrice, formatTime, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Sessions({ params, searchParams }: PageProps<"/[lang]/admin/sessions">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER", "STAFF"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.ap;
  const now = new Date();
  const day = parseDay(typeof sp.day === "string" ? sp.day : "") ?? todayIn(now);
  const ds = dayString(day);
  const rows = await db.session.findMany({
    where: { startsAt: { gte: brusselsToUtc(`${ds}T00:00`)!, lt: brusselsToUtc(`${dayString(addDays(day, 1))}T00:00`)! } },
    orderBy: { startsAt: "asc" },
    include: { therapist: { select: { name: true } }, patient: { select: { name: true, email: true } }, treatment: true, prescription: { select: { code: true, status: true } } },
  });
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  return (
    <div>
      <AutoRefresh seconds={20} />
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <form method="get" className="mt-4 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="day">{t.day}</label><input id="day" name="day" type="date" className="field" defaultValue={ds} data-testid="admin-day" /></div>
        <button className="btn" data-testid="admin-show">{t.show}</button>
      </form>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      {rows.length === 0 ? <p className="mt-6 text-muted" data-testid="none">{t.none}</p> : (
        <ul className="mt-6 grid gap-3" data-testid="sessions">
          {rows.map((s) => (
            <li key={s.id} className="card flex flex-wrap items-center justify-between gap-3 !py-3" data-testid="session-row" data-status={s.status} data-patient={s.patient.email}>
              <div>
                <p><strong>{formatTime(s.startsAt, lang)}</strong> · {s.patient.name} · {pick(s.treatment, "name", lang)}</p>
                <p className="byline">{t.with.replace("{therapist}", s.therapist.name).replace("{i}", String(s.seriesIndex + 1))} · {s.patient.email} · {s.prescription.code} · {formatPrice(s.cents, lang)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="chip">{d.bm.status[s.status]}</span>
                {s.status === "CONFIRMED" && s.startsAt <= now && <form action={statusAction.bind(null, lang, s.id, "COMPLETED", ds)}><button className={btn} data-testid="complete">{t.complete}</button></form>}
                {s.status === "CONFIRMED" && s.startsAt <= now && <form action={statusAction.bind(null, lang, s.id, "NO_SHOW", ds)}><button className={btn} data-testid="noshow">{t.noShow}</button></form>}
                {s.status === "CONFIRMED" && <form action={statusAction.bind(null, lang, s.id, "CANCELLED", ds)}><button className={btn} data-testid="cancel">{t.cancel}</button></form>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
