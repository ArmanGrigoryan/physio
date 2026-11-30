import "dotenv/config";
import pg from "pg";

const client = () => new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = client();
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Removes what an e2e run created (the seed's own sessions keep the `seed-` prefix or the demo token). */
export async function cleanup() {
  await withDb(async (c) => {
    await c.query(`delete from "Session" where token not like 'seed-%' and token <> 'demo-session-token'`);
    await c.query(`delete from "Patient" where email like '%@e2e.example'`);
    await c.query(`delete from "TimeOff" where reason like 'E2E%'`);
    await c.query(`delete from "Treatment" where "nameEn" like 'E2E%'`);
    await c.query(`delete from "Therapist" where name like 'E2E%'`);
    await c.query(`delete from "Message" where name like 'E2E%'`);
  });
}

/** The database stores UTC wall time without a zone: send it as a plain string so the machine's own time zone cannot shift it. */
const utc = (d: Date) => d.toISOString().replace("Z", "");

async function helper(c: pg.Client) {
  const found = (await c.query(`select id from "Therapist" where name = 'E2E Helper'`)).rows[0];
  if (found) return found.id as string;
  const id = "e2e-helper-therapist";
  await c.query(`insert into "Therapist" (id, slug, name, active) values ($1, 'e2e-helper', 'E2E Helper', false) on conflict do nothing`, [id]);
  return id;
}

/**
 * A confirmed 30-minute session of manual therapy with a hidden helper therapist, `offsetMin` minutes from now (negative = already started), on its own
 * prescription (9 sessions, 1 used, verified unless `status` says PENDING). Returns its token and prescription code.
 */
export async function insertSession(email: string, offsetMin: number, tag: string, status: "VERIFIED" | "PENDING" = "VERIFIED"): Promise<{ token: string; code: string }> {
  return withDb(async (c) => {
    const stamp = Date.now().toString(36);
    const token = `e2e-${tag}-${stamp}`;
    const code = `E2E-${tag.toUpperCase()}-${stamp.toUpperCase()}`;
    const therapist = await helper(c);
    const t = (await c.query(`select id, minutes, cents from "Treatment" where slug = 'manual'`)).rows[0];
    const patient = (await c.query(`insert into "Patient" (id, email, name) values ($1, $2, 'E2E Patient') on conflict (email) do update set name = excluded.name returning id`, [`e2e-${tag}-${stamp}`, email])).rows[0].id;
    const valid = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10);
    const rx = (await c.query(`insert into "Prescription" (id, "patientId", code, "totalSessions", used, "validUntil", status) values ($1, $2, $3, 9, 1, $4, $5) returning id`, [`rx-${token}`, patient, code, valid, status])).rows[0].id;
    const start = new Date(Date.now() + offsetMin * 60_000);
    start.setUTCSeconds(0, 0);
    const end = new Date(start.getTime() + t.minutes * 60_000);
    const blocked = new Date(end.getTime() + 5 * 60_000);
    await c.query(
      `insert into "Session" (id, token, "seriesId", "seriesIndex", "therapistId", "patientId", "prescriptionId", "treatmentId", "startsAt", "endsAt", "blockedUntil", minutes, cents, status) values ($1, $1, $2, 0, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'CONFIRMED')`,
      [token, `ser-${token}`, therapist, patient, rx, t.id, utc(start), utc(end), utc(blocked), t.minutes, t.cents],
    );
    return { token, code };
  });
}

const brussels = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(d);

/** The Brussels calendar day (YYYY-MM-DD) of a session token's start time. */
export async function sessionDay(token: string): Promise<string> {
  return withDb(async (c) => brussels(new Date((await c.query(`select to_char("startsAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as s from "Session" where token = $1`, [token])).rows[0].s)));
}

/** The Brussels day of the seeded time off (Noor is away then). */
export async function timeOffDay(): Promise<string> {
  return withDb(async (c) => brussels(new Date((await c.query(`select to_char("startsAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as s from "TimeOff" where reason = 'Course' limit 1`)).rows[0].s)));
}

/** A date `days` from today as YYYY-MM-DD (for the prescription's valid-until field). */
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
