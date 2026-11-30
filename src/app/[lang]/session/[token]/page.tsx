import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { cancelAction, cancelCourseAction } from "./actions";
import { dur } from "@/lib/format";
import { canCancel } from "@/lib/rules";
import { seriesOf, sessionByToken } from "@/lib/physio";
import { formatPrice, formatWhen, pick } from "@/lib/site";

export const dynamic = "force-dynamic";
// Private link: never indexed.
export const metadata: Metadata = { title: "Session", robots: { index: false, follow: false } };

export default async function SessionPage({ params, searchParams }: PageProps<"/[lang]/session/[token]">) {
  const { lang, token } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const s = await sessionByToken(token);
  if (!s) notFound();
  const d = await getDictionary(lang);
  const t = d.bm;
  const series = await seriesOf(s.seriesId);
  const now = new Date();
  const open = s.status === "CONFIRMED";
  const err = typeof sp.err === "string" ? sp.err : null;
  const cancellable = open && canCancel(s.startsAt, now);
  const anyCancellable = series.some((x) => x.status === "CONFIRMED" && canCancel(x.startsAt, now));
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      {sp.new && <p className="card mt-4" role="status" data-testid="new-note">{t.newNote}</p>}
      {sp.cancelled && <p className="mt-4 font-bold text-ok" role="status" data-testid="cancelled-note">{t.cancelled}</p>}
      {typeof sp.cn === "string" && <p className="mt-4 font-bold text-ok" role="status" data-testid="cancelled-course-note">{t.cancelledCourse.replace("{n}", sp.cn)}</p>}
      {err && <p className="err mt-4" role="alert" data-testid="session-error">{(t.err as Record<string, string>)[err] ?? t.err.BAD_STATE}</p>}
      <p className="mt-4"><span className="chip" data-testid="session-status" data-status={s.status}>{t.status[s.status]}</span></p>
      <dl className="card mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="text-muted">{t.when}</dt><dd data-testid="session-when">{formatWhen(s.startsAt, lang)}</dd>
        <dt className="text-muted">{t.treatment}</dt><dd data-testid="session-treatment">{pick(s.treatment, "name", lang)}</dd>
        <dt className="text-muted">{t.therapist}</dt><dd>{s.therapist.name}</dd>
        <dt className="text-muted">{t.duration}</dt><dd>{dur(s.minutes, d.fmt)}</dd>
        <dt className="text-muted">{t.price}</dt><dd>{formatPrice(s.cents, lang)}</dd>
        <dt className="text-muted">{t.rx}</dt><dd data-testid="session-rx">{s.prescription.code} · {t.rxLeft.replace("{used}", String(s.prescription.used)).replace("{total}", String(s.prescription.totalSessions))}</dd>
      </dl>
      <h2 className="mt-6 text-2xl">{t.course}</h2>
      <ol className="mt-2 grid gap-1" data-testid="course-list">
        {series.map((x) => <li key={x.id} data-status={x.status}>{formatWhen(x.startsAt, lang)} · <span className="byline">{t.status[x.status]}</span></li>)}
      </ol>
      <div className="mt-6 flex flex-wrap gap-3">
        {open && (cancellable ? (
          <form action={cancelAction.bind(null, lang, token)}><button className="btn btn-ghost" data-testid="cancel-session">{t.cancel}</button></form>
        ) : <p className="text-muted" data-testid="too-late">{t.late}</p>)}
        {anyCancellable && series.length > 1 && <form action={cancelCourseAction.bind(null, lang, token)}><button className="btn btn-ghost" data-testid="cancel-course">{t.cancelCourse}</button></form>}
      </div>
    </div>
  );
}
