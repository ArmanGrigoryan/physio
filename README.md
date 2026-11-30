# Beweeg Physio – physiotherapy booking (Ghent)

A demo physiotherapy practice in three languages. Patients book a whole course of weekly sessions (same therapist, same time, every week) in one go, and every session is counted against the doctor's prescription.

The practice, prices and people are fictional. No emails are sent and no medical data is stored.

## Features

**Public site (EN / NL / FR)**
- Home, treatments with duration and price, therapists with their treatments and weekly hours, contact form, privacy page (placeholder).
- **Booking a course:** pick a treatment, a first day and one to six weekly sessions. Only times that work in **every** week are offered: the same therapist must be free at that minute on every day of the course (working hours, break, time off, other sessions, a 5-minute break after each session). At least two hours of notice; the whole course must fall within 90 days; closed on Belgian public holidays.
- **Prescription:** the patient enters the reference, the number of sessions and the valid-until date. A course can only be booked when enough sessions are left and the last session is on or before the valid-until date. New prescriptions are "to check" until the practice verifies them; a rejected prescription cannot be used.
- **Private session page** (noindex): the session, the whole course with each session's status, the prescription usage ("3 of 9 sessions used"), cancel one session (up to 24 hours before) or the whole course (every session that is still at least 24 hours away).
- The sitemap lists public pages only; session links, admin and login are noindex and excluded.

**Admin (`/{lang}/admin`, roles OWNER and STAFF)**
- Dashboard (patients today, upcoming sessions, prescriptions to check, takings this month), sessions per day with Completed / No-show / Cancel, prescriptions with verify and reject, messages inbox.
- Owner only: therapists (treatments, weekly hours with break, time off), treatments (three languages, minutes in steps of 15, price), activity log.

## Rules (tested)
- **A course is all or nothing:** every day of the course is locked in a fixed order, the free time is re-checked for all weeks inside the transaction, the prescription quota is taken, and all sessions are created together. If any week is taken, nothing is booked and the quota is untouched. A database exclusion constraint per therapist is the last guard.
- **The quota is one guarded SQL statement** (`used + n <= totalSessions` and valid until the last day, not rejected): four courses racing for the last six sessions give exactly one winner. Check constraints keep `used` between 0 and the total.
- A session that is cancelled in time (by the patient or by staff) goes back to the prescription; a completed or missed session stays used. Rejecting a prescription cancels its future sessions and gives their quota back; sessions already done stay.
- The wall-clock time stays the same across the spring and autumn clock changes (10:00 is 10:00 every week). Six patients racing for one time with the only therapist: exactly one wins.
- A therapist with upcoming sessions cannot be hidden or lose a treatment that is booked with them; working days cannot shrink and time off cannot cover sessions.
- Price and duration are fixed from the treatment on the server and stored on the session. At most 12 upcoming sessions per patient; honeypot against bots.

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 7 · Auth.js v5 · Zod · Vitest · Playwright. Domain code: `src/lib/rules.ts` (pure) and `src/lib/physio.ts` (service). Dictionaries are generated from `scripts/dictionary.py`.

## Run locally
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed          # demo data; also resets it (dates relative to today)
npm run dev
```
Demo logins (fake, password `demo1234`): `owner@physio.demo`, `staff@physio.demo`. Demo session page: `/en/session/demo-session-token`.

## Tests
```bash
npx vitest run              # 9 rule unit tests + 14 integration tests (use the configured database)
npm run build && npx playwright test
BASE_URL=https://your-deployment.vercel.app npx playwright test
node scripts/check-i18n.mjs
```

## Deploy
Vercel (Hobby) + Neon (free Postgres). Set `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `NEXT_PUBLIC_SITE_URL`.

## Limitations
No emails or payments, no rescheduling (cancel and book again), a course is always weekly at the same time with one therapist, the practice checks prescriptions by hand (nothing is verified automatically), one location.
