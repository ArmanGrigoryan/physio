import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createTherapistAction, removeTimeOffAction, skillsAction, therapistActiveAction, timeOffAction, workDaysAction } from "../actions";
import { Flash } from "@/components/Flash";
import { brusselsInput, formatMinute } from "@/lib/common";
import { db } from "@/lib/db";
import { treatments } from "@/lib/physio";
import { requireUser } from "@/lib/session";
import { formatWhen, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Team({ params, searchParams }: PageProps<"/[lang]/admin/team">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.tm;
  const now = new Date();
  const [list, all] = await Promise.all([
    db.therapist.findMany({ orderBy: { name: "asc" }, include: { treatments: true, days: true, timeOff: { where: { endsAt: { gt: now } }, orderBy: { startsAt: "asc" } } } }),
    treatments(true),
  ]);
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  const boxes = (have: string[]) => all.map((x) => <label key={x.id} className="check-row"><input type="checkbox" name="skill" value={x.id} defaultChecked={have.includes(x.id)} data-slug={x.slug} /><span>{pick(x, "name", lang)}</span></label>);
  return (
    <div>
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      <ul className="mt-6 grid gap-6" data-testid="therapists-admin">
        {list.map((v) => (
          <li key={v.id} className="card" data-testid="therapist-row" data-name={v.name} data-active={v.active ? "1" : "0"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl">{v.name}</h2>
              <form action={therapistActiveAction.bind(null, lang, v.id, !v.active)}><button className={btn} data-testid="toggle-therapist">{v.active ? t.hide : t.show}</button></form>
            </div>
            <form action={skillsAction.bind(null, lang, v.id)} className="mt-4 grid gap-2">
              <p className="font-bold">{t.skills}</p>
              <div className="grid gap-2 sm:grid-cols-2">{boxes(v.treatments.map((x) => x.treatmentId))}</div>
              <button className="btn btn-ghost w-fit !min-h-[38px]" data-testid="save-skills">{t.saveSkills}</button>
            </form>
            <form action={workDaysAction.bind(null, lang, v.id)} className="mt-6 grid gap-2">
              <p className="font-bold">{t.hours}</p>
              <p className="text-sm text-muted">{t.hint}</p>
              {[1, 2, 3, 4, 5, 6, 7].map((w) => {
                const r = v.days.find((x) => x.weekday === w);
                const f = (k: string, val: number | null | undefined, label: string) => <div key={k}><label className="sr-only" htmlFor={`${v.slug}-${k}${w}`}>{d.day[String(w) as "1"]} {label}</label><input id={`${v.slug}-${k}${w}`} name={`${k}${w}`} className="field" placeholder={label} defaultValue={val == null ? "" : formatMinute(val)} maxLength={5} data-testid={`${k}${w}`} /></div>;
                return <div key={w} className="grid grid-cols-[6rem_repeat(4,minmax(0,1fr))] items-center gap-2"><span className="font-bold">{d.day[String(w) as "1"]}</span>{f("s", r?.startMin, t.start)}{f("e", r?.endMin, t.end)}{f("bs", r?.breakStart, t.breakFrom)}{f("be", r?.breakEnd, t.breakTo)}</div>;
              })}
              <button className="btn w-fit" data-testid="save-hours">{d.admin.save}</button>
            </form>
            <h3 className="mt-6 text-xl">{t.timeOff}</h3>
            <ul className="mt-2 grid gap-2">{v.timeOff.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="timeoff-row"><span>{formatWhen(o.startsAt, lang)} → {formatWhen(o.endsAt, lang)}{o.reason ? ` · ${o.reason}` : ""}</span><form action={removeTimeOffAction.bind(null, lang, o.id)}><button className={btn}>{t.remove}</button></form></li>
            ))}</ul>
            <form action={timeOffAction.bind(null, lang, v.id)} className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
              <div><label className="label" htmlFor={`${v.slug}-from`}>{t.from}</label><input id={`${v.slug}-from`} name="from" type="datetime-local" className="field" required defaultValue={brusselsInput(now).slice(0, 11) + "09:00"} data-testid="off-from" /></div>
              <div><label className="label" htmlFor={`${v.slug}-to`}>{t.to}</label><input id={`${v.slug}-to`} name="to" type="datetime-local" className="field" required defaultValue={brusselsInput(now).slice(0, 11) + "18:00"} data-testid="off-to" /></div>
              <div><label className="label" htmlFor={`${v.slug}-reason`}>{t.reason}</label><input id={`${v.slug}-reason`} name="reason" className="field" maxLength={80} /></div>
              <button className="btn" data-testid="add-off">{t.addOff}</button>
            </form>
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-2xl">{t.add}</h2>
      <form action={createTherapistAction.bind(null, lang)} className="card mt-3 grid gap-3">
        <div><label className="label" htmlFor="new-therapist">{t.name}</label><input id="new-therapist" name="name" className="field" required minLength={2} maxLength={80} /></div>
        <div className="grid gap-2 sm:grid-cols-2">{boxes([])}</div>
        <button className="btn w-fit" data-testid="create-therapist">{t.add}</button>
      </form>
    </div>
  );
}
