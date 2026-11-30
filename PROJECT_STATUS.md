# PROJECT_STATUS – 047 Beweeg Physio (Physiotherapy Booking System)

**Status:** complete except the limitations below.

## Links
- Repo: https://github.com/ArmanGrigoryan/physio (branch `main`)
- Live demo: https://physio-livid-nu.vercel.app (Vercel Hobby + Neon free Postgres)
- Demo logins (fake, password `demo1234`): `owner@physio.demo`, `staff@physio.demo`; session page `/en/session/demo-session-token`

## Architecture
Treatment / Therapist + TherapistTreatment / WorkDay / TimeOff / Patient / Prescription (quota `used`, valid-until ISO date, status) / Session (series id and index, price and duration snapshot) plus the shell (User, Message, ActivityLog). Pure rules in `src/lib/rules.ts` (weekly course days, one therapist free at the same minute in every week, prescription check, 15-minute grid with break and 5-minute buffer, holidays with computed Easter, Brussels time with DST, 90-day window, 24-hour cancel window); `src/lib/physio.ts` is the service layer (course availability, all-or-nothing booking under ordered day locks, quota taken with one guarded UPDATE, quota release on early cancel, reject cascade, admin guards). Database: an exclusion constraint per therapist on the booked time plus buffer, and CHECKs (quota bounds, prescription code and date format).

## Verified (actually run)
- `npx vitest run`: 23 passed (9 rules; 14 integration: course availability and holidays, therapist choice, weekly wall time across the clock change and price snapshot, all-or-nothing booking, quota / validity / mismatch / rejection, 4 courses racing for 6 sessions → 1, 6 patients racing for one time → 1, validation and limits, cancel and course cancel with quota release, completed and no-show keep the quota, verify and reject cascade, admin guards).
- Playwright e2e locally: 6 passed (languages, SEO files, JSON-LD, noindex session pages; three-session course booked, one cancelled, the rest cancelled; quota enforced with values kept; three visitors one time; 24-hour cancel rule and staff closing; verify and reject prescriptions, roles and admin guards).
- Playwright e2e against the production URL: 6 passed.
- `npm run build`, `npx tsc --noEmit`, `npx eslint src prisma e2e` clean; `node scripts/check-i18n.mjs` ok (214 keys per language). axe-core: 0 violations on /en /nl /fr, treatments, team, book (English and Dutch), contact, login, privacy and the private session page.

## Known limitations
- No emails, payments or rescheduling; a course is weekly at the same time with one therapist; prescriptions are verified by hand; one location.
- Lighthouse not run. Demo and production share one Neon database; `npx prisma db seed` resets it.
