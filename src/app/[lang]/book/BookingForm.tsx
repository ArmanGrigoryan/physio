"use client";

import { useActionState } from "react";
import { bookAction, type BookState } from "./actions";

type D = Record<string, string>;
const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Times that work in every week of the course, plus the prescription and the patient's details. The server re-checks everything and keeps the typed values on an error. */
export function BookingForm({ lang, treatmentId, day, sessions, slots, t, errors }: { lang: string; treatmentId: string; day: string; sessions: number; slots: number[]; t: D; errors: D }) {
  const [state, action, pending] = useActionState<BookState, FormData>(bookAction.bind(null, lang), null);
  const msg = state?.error ? (errors[state.error] ?? errors.generic) : null;
  const v = state?.values;
  return (
    <form action={action} className="mt-4 grid gap-5">
      <input type="hidden" name="treatment" value={treatmentId} />
      <input type="hidden" name="day" value={day} />
      <input type="hidden" name="sessions" value={sessions} />
      <fieldset>
        <legend className="sr-only">{t.times.replace("{day}", day)}</legend>
        <div className="flex flex-wrap gap-2" data-testid="slots">
          {slots.map((m, i) => <label key={m} className="contents"><input type="radio" name="startMin" value={m} className="slot-input sr-only" required defaultChecked={i === 0} data-testid="slot" /><span className="slot">{fmt(m)}</span></label>)}
        </div>
      </fieldset>
      <h3 className="text-xl">{t.rxTitle}</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="rxCode">{t.rxCode}</label><input id="rxCode" name="rxCode" className="field" required minLength={4} maxLength={30} defaultValue={v?.rxCode} /></div>
        <div><label className="label" htmlFor="rxSessions">{t.rxSessions}</label><input id="rxSessions" name="rxSessions" type="number" min={1} max={30} className="field" required defaultValue={v?.rxSessions ?? "9"} /></div>
        <div><label className="label" htmlFor="rxValid">{t.rxValid}</label><input id="rxValid" name="rxValid" type="date" className="field" required defaultValue={v?.rxValid} /></div>
      </div>
      <h3 className="text-xl">{t.details}</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="name">{t.name}</label><input id="name" name="name" autoComplete="name" className="field" required minLength={2} maxLength={80} defaultValue={v?.name} /></div>
        <div><label className="label" htmlFor="email">{t.email}</label><input id="email" name="email" type="email" autoComplete="email" className="field" required maxLength={120} defaultValue={v?.email} /></div>
        <div><label className="label" htmlFor="phone">{t.phone}</label><input id="phone" name="phone" type="tel" autoComplete="tel" className="field" maxLength={20} defaultValue={v?.phone} /></div>
      </div>
      <div className="hp" aria-hidden><label htmlFor="website">{t.hp}</label><input id="website" name="website" tabIndex={-1} autoComplete="off" /></div>
      {msg && <p className="err" role="alert" data-testid="book-error">{msg}</p>}
      <button className="btn w-fit" disabled={pending} data-testid="book-submit">{pending ? t.submitting : t.submit}</button>
    </form>
  );
}
