import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { therapists, treatments } from "@/lib/physio";
import { formatMinute } from "@/lib/common";
import { alternates, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/team">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.teamTitle, description: d.meta.teamDesc, alternates: alternates(lang, "/team") };
}

export default async function Team({ params }: PageProps<"/[lang]/team">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const t = d.tm;
  const [list, all] = await Promise.all([therapists(), treatments(true)]);
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <ul className="mt-8 grid gap-4" data-testid="therapists">
        {list.map((v) => (
          <li key={v.id} className="card" data-testid="therapist" data-name={v.name}>
            <h2 className="text-2xl">{v.name}</h2>
            <p className="mt-2"><strong>{t.treats}:</strong> {v.treatments.map((x) => all.find((a) => a.id === x.treatmentId)).filter(Boolean).map((a) => pick(a!, "name", lang)).join(", ")}</p>
            <p className="mt-1"><strong>{t.hours}:</strong> {[1, 2, 3, 4, 5, 6, 7].filter((w) => v.days.some((x) => x.weekday === w)).map((w) => { const r = v.days.find((x) => x.weekday === w)!; return `${d.day[String(w) as "1"]} ${formatMinute(r.startMin)}–${formatMinute(r.endMin)}`; }).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
