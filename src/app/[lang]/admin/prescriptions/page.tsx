import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { rejectRxAction, verifyRxAction } from "../actions";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function Prescriptions({ params, searchParams }: PageProps<"/[lang]/admin/prescriptions">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER", "STAFF"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.rx;
  const rows = await db.prescription.findMany({ include: { patient: { select: { name: true, email: true } } }, orderBy: [{ status: "asc" }, { createdAt: "desc" }] });
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  const n = typeof sp.n === "string" ? sp.n : null;
  return (
    <div>
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-muted">{t.lead}</p>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} extra={n ? t.cancelled.replace("{n}", n) : undefined} />
      {rows.length === 0 ? <p className="mt-6 text-muted">{t.none}</p> : (
        <table className="mt-6 w-full text-left" data-testid="prescriptions">
          <caption className="sr-only">{t.title}</caption>
          <thead><tr className="border-b-2 border-line"><th scope="col" className="py-2">{t.code}</th><th scope="col">{t.patient}</th><th scope="col">{t.sessions}</th><th scope="col">{t.valid}</th><th scope="col">{t.status}</th><th scope="col"><span className="sr-only">{d.admin.edit}</span></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line" data-testid="rx-row" data-code={r.code} data-status={r.status} data-used={r.used}>
                <th scope="row" className="py-2 font-bold">{r.code}</th>
                <td>{r.patient.name} <span className="byline">{r.patient.email}</span></td>
                <td>{r.used} / {r.totalSessions}</td>
                <td>{r.validUntil}</td>
                <td><span className="chip">{t[r.status]}</span></td>
                <td className="flex flex-wrap gap-2 py-2">
                  {r.status === "PENDING" && <form action={verifyRxAction.bind(null, lang, r.id)}><button className={btn} data-testid="rx-verify">{t.verify}</button></form>}
                  {r.status !== "REJECTED" && <form action={rejectRxAction.bind(null, lang, r.id)}><button className={btn} data-testid="rx-reject">{t.reject}</button></form>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
