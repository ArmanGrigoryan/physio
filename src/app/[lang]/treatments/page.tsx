import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { dur } from "@/lib/format";
import { treatments } from "@/lib/physio";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/treatments">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.treatmentsTitle, description: d.meta.treatmentsDesc, alternates: alternates(lang, "/treatments") };
}

export default async function Treatments({ params }: PageProps<"/[lang]/treatments">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const t = d.tr;
  const list = await treatments();
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <ul className="mt-8 grid gap-4" data-testid="treatments">
        {list.map((s) => (
          <li key={s.id} className="card" data-testid="treatment" data-slug={s.slug}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl">{pick(s, "name", lang)}</h2>
              <Link className="btn btn-ghost !min-h-[38px] !px-4" href={`/${lang}/book?t=${s.id}`}>{t.book}</Link>
            </div>
            <p className="mt-2">{t.duration} {dur(s.minutes, d.fmt)} · {t.price} {formatPrice(s.cents, lang)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
