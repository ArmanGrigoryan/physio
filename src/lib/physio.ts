// The practice's service layer: free times for a whole course of weekly sessions with one therapist, a course that is booked all-or-nothing against a
// doctor's prescription (session quota and validity, guarded in one SQL statement), private cancel links and the admin changes.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { addDays, brusselsToUtc, dayString, formatMinute, isSpam, parseDay, slugify, todayIn, validEmail, validName, validPhone, weekdayOf } from "@/lib/common";
import { AppError, inTx, isUnique, lock, log, text, type Tx } from "@/lib/svc";
import {
  BUFFER_MIN, MAX_OPEN, canCancel, candidateStarts, freeStarts, inWindow, isHoliday, pickForSeries, rxCheck, seriesDays, validDayRule, validIsoDay, validRxCode,
  type Busy, type DayRule, type Free,
} from "@/lib/rules";

export const treatments = (all = false) => db.treatment.findMany({ where: all ? {} : { active: true }, orderBy: { position: "asc" } });
export const therapists = (all = false) => db.therapist.findMany({ where: all ? {} : { active: true }, orderBy: { name: "asc" }, include: { treatments: true, days: true } });

const dayBounds = (day: Date) => ({ from: brusselsToUtc(`${dayString(day)}T00:00`)!, to: brusselsToUtc(`${dayString(addDays(day, 1))}T00:00`)! });
const active = ["CONFIRMED", "COMPLETED"] as const;

export type Course = { treatmentId: string; day: string; sessions: number };

async function treatmentOf(tx: Tx | typeof db, id: string) {
  const t = await tx.treatment.findFirst({ where: { id, active: true } });
  if (!t) throw new AppError("NOT_FOUND");
  return t;
}

type Slot = { minute: number; therapistId: string };
/**
 * Start minutes (and the therapist) at which the WHOLE course can be done: the same time on every weekly day with the same therapist.
 * Pass `tx` to read inside a transaction.
 */
export async function availability(o: Course & { now?: Date; therapistIds?: string[] }, tx: Tx | typeof db = db): Promise<Slot[]> {
  const now = o.now ?? new Date();
  const first = parseDay(o.day);
  const t = await treatmentOf(tx, o.treatmentId);
  if (!first) throw new AppError("INVALID");
  const days = seriesDays(first, o.sessions);
  if (days.length === 0) throw new AppError("INVALID");
  const today = todayIn(now);
  if (days.some((d) => !inWindow(d, today) || isHoliday(d))) return [];
  const perDay = await Promise.all(
    days.map(async (day) => {
      const { from, to } = dayBounds(day);
      const list = await tx.therapist.findMany({
        where: { active: true, treatments: { some: { treatmentId: t.id } }, ...(o.therapistIds ? { id: { in: o.therapistIds } } : {}) }, orderBy: { name: "asc" },
        include: { days: { where: { weekday: weekdayOf(day) } }, timeOff: { where: { startsAt: { lt: to }, endsAt: { gt: from } } }, sessions: { where: { status: { in: [...active] }, startsAt: { lt: to }, blockedUntil: { gt: from } } } },
      });
      return list.map((x) => {
        const d = x.days[0];
        const rule: DayRule | null = d ? { startMin: d.startMin, endMin: d.endMin, breakStart: d.breakStart, breakEnd: d.breakEnd } : null;
        const busy: Busy[] = [...x.sessions.map((b) => ({ start: b.startsAt.getTime(), end: b.blockedUntil.getTime() })), ...x.timeOff.map((b) => ({ start: b.startsAt.getTime(), end: b.endsAt.getTime() }))];
        return { id: x.id, name: x.name, load: x.sessions.length, starts: new Set(freeStarts({ day, rule, minutes: t.minutes, busy, now })) };
      });
    }),
  );
  const byId = new Map<string, Free>();
  perDay.forEach((list, i) => {
    for (const x of list) {
      const c = byId.get(x.id) ?? { id: x.id, name: x.name, load: 0, starts: [] as Set<number>[] };
      c.load += x.load;
      c.starts[i] = x.starts;
      byId.set(x.id, c);
    }
  });
  const candidates = [...byId.values()].filter((c) => c.starts.length === days.length && c.starts.every(Boolean));
  const minutes = candidateStarts({ startMin: 0, endMin: 1440, breakStart: null, breakEnd: null }, t.minutes);
  const out: Slot[] = [];
  for (const m of minutes) {
    const id = pickForSeries(candidates, m);
    if (id) out.push({ minute: m, therapistId: id });
  }
  return out;
}

const input = z.object({
  treatmentId: z.string().min(1), day: z.string(), startMin: z.coerce.number().int(), sessions: z.coerce.number().int(),
  rxCode: z.string().trim(), rxSessions: z.coerce.number().int(), rxValidUntil: z.string().trim(),
  name: z.string().trim(), email: z.string().trim(), phone: z.string().trim().optional(), website: z.string().optional(), therapistIds: z.array(z.string()).optional(),
});
const isOverlap = (e: unknown) => JSON.stringify(e).includes("23P01") || String(e).includes("no_overlap");

/**
 * Books a whole course (1 to 6 weekly sessions, same time, same therapist) in one transaction: every day is locked in a fixed order, the free time is
 * re-checked for ALL weeks, the prescription quota is taken with one guarded UPDATE, and the database exclusion constraint is the last guard.
 * If anything fails nothing is booked and the quota is untouched.
 */
export async function createCourse(raw: unknown, now = new Date()) {
  const p = input.safeParse(raw);
  if (!p.success) throw new AppError("INVALID");
  const i = p.data;
  if (isSpam(i.website)) throw new AppError("SPAM");
  if (!validName(i.name) || !validEmail(i.email) || !validPhone(i.phone ?? "")) throw new AppError("INVALID");
  if (!validRxCode(i.rxCode) || i.rxSessions < 1 || i.rxSessions > 30 || !validIsoDay(i.rxValidUntil)) throw new AppError("INVALID");
  const first = parseDay(i.day);
  const days = first ? seriesDays(first, i.sessions) : [];
  if (!first || days.length === 0 || i.startMin < 0 || i.startMin >= 1440) throw new AppError("INVALID");
  const today = todayIn(now);
  if (days.some((d) => !inWindow(d, today))) throw new AppError("OUT_OF_WINDOW");
  if (days.some(isHoliday)) throw new AppError("CLOSED");
  const email = i.email.toLowerCase();
  const known = await db.patient.findUnique({ where: { email }, include: { sessions: { select: { status: true, startsAt: true } } } });
  if (known && known.sessions.filter((s) => s.status === "CONFIRMED" && s.startsAt > now).length + days.length > MAX_OPEN) throw new AppError("TOO_MANY");
  const code = i.rxCode.trim().toUpperCase();
  const last = dayString(days[days.length - 1]);
  try {
    return await inTx(async (tx) => {
      for (const d of days.map(dayString).sort()) await lock(tx, `day:${d}`);
      const t = await treatmentOf(tx, i.treatmentId);
      const slot = (await availability({ treatmentId: i.treatmentId, day: i.day, sessions: i.sessions, now, therapistIds: i.therapistIds }, tx)).find((x) => x.minute === i.startMin);
      if (!slot) throw new AppError("SLOT_TAKEN");
      const patient = await tx.patient.upsert({ where: { email }, update: { name: i.name, phone: i.phone || null }, create: { email, name: i.name, phone: i.phone || null } });
      await tx.prescription.createMany({ data: [{ patientId: patient.id, code, totalSessions: i.rxSessions, validUntil: i.rxValidUntil }], skipDuplicates: true });
      const rx = await tx.prescription.findUniqueOrThrow({ where: { patientId_code: { patientId: patient.id, code } } });
      if (rx.totalSessions !== i.rxSessions || rx.validUntil !== i.rxValidUntil) throw new AppError("RX_MISMATCH");
      const n = days.length;
      const took = await tx.$executeRaw`UPDATE "Prescription" SET "used" = "used" + ${n} WHERE "id" = ${rx.id} AND "status" <> 'REJECTED' AND "used" + ${n} <= "totalSessions" AND "validUntil" >= ${last}`;
      if (took === 0) {
        const fresh = await tx.prescription.findUniqueOrThrow({ where: { id: rx.id } });
        const why = rxCheck(fresh, n, last);
        throw new AppError(why === "REJECTED" ? "RX_REJECTED" : why === "EXPIRED" ? "RX_EXPIRED" : "RX_FULL");
      }
      const seriesId = randomBytes(9).toString("base64url");
      const made = [];
      for (const [idx, d] of days.entries()) {
        const start = brusselsToUtc(`${dayString(d)}T${formatMinute(i.startMin)}`);
        if (!start) throw new AppError("SLOT_TAKEN");
        const end = new Date(start.getTime() + t.minutes * 60_000);
        made.push(await tx.session.create({
          data: { token: randomBytes(18).toString("base64url"), seriesId, seriesIndex: idx, therapistId: slot.therapistId, patientId: patient.id, prescriptionId: rx.id, treatmentId: t.id, startsAt: start, endsAt: end, blockedUntil: new Date(end.getTime() + BUFFER_MIN * 60_000), minutes: t.minutes, cents: t.cents },
        }));
      }
      await log(tx, "patient", "course.created", "Prescription", rx.id, `${t.slug} x${n} from ${i.day}`);
      return { first: made[0], sessions: made };
    });
  } catch (e) {
    if (isOverlap(e)) throw new AppError("SLOT_TAKEN");
    throw e;
  }
}

export const sessionByToken = (token: string) =>
  db.session.findUnique({ where: { token }, include: { therapist: true, patient: true, treatment: true, prescription: true } });
export const seriesOf = (seriesId: string) => db.session.findMany({ where: { seriesId }, orderBy: { seriesIndex: "asc" }, select: { id: true, seriesIndex: true, startsAt: true, status: true } });

const release = (tx: Tx, prescriptionId: string, n: number) => tx.$executeRaw`UPDATE "Prescription" SET "used" = GREATEST("used" - ${n}, 0) WHERE "id" = ${prescriptionId}`;

/** Cancelling one session through the private link needs 24 hours; the session goes back to the prescription. */
export async function cancelByToken(token: string, now = new Date()) {
  const s = await db.session.findUnique({ where: { token } });
  if (!s) throw new AppError("NOT_FOUND");
  if (s.status !== "CONFIRMED") throw new AppError("BAD_STATE");
  if (!canCancel(s.startsAt, now)) throw new AppError("LATE");
  await inTx(async (tx) => {
    const r = await tx.session.updateMany({ where: { id: s.id, status: "CONFIRMED" }, data: { status: "CANCELLED", cancelledAt: now } });
    if (r.count === 0) throw new AppError("BAD_STATE");
    await release(tx, s.prescriptionId, 1);
    await log(tx, "patient", "session.cancelled", "Session", s.id);
  });
}
/** Cancels every session of the course that is still at least 24 hours away; the ones nearer stay. Returns how many were cancelled. */
export async function cancelSeries(token: string, now = new Date()) {
  const s = await db.session.findUnique({ where: { token } });
  if (!s) throw new AppError("NOT_FOUND");
  const n = await inTx(async (tx) => {
    const open = await tx.session.findMany({ where: { seriesId: s.seriesId, status: "CONFIRMED" }, select: { id: true, startsAt: true } });
    const ids = open.filter((x) => canCancel(x.startsAt, now)).map((x) => x.id);
    if (open.length === 0) throw new AppError("BAD_STATE");
    if (ids.length === 0) throw new AppError("LATE");
    const r = await tx.session.updateMany({ where: { id: { in: ids }, status: "CONFIRMED" }, data: { status: "CANCELLED", cancelledAt: now } });
    await release(tx, s.prescriptionId, r.count);
    await log(tx, "patient", "series.cancelled", "Prescription", s.prescriptionId, `${r.count}`);
    return r.count;
  });
  return n;
}
/** Staff close a session: completed or no-show only after the start (both keep the prescription session used); cancelling gives it back. One change wins. */
export async function setStatus(id: string, to: "COMPLETED" | "NO_SHOW" | "CANCELLED", actor: string, now = new Date()) {
  const s = await db.session.findUnique({ where: { id } });
  if (!s) throw new AppError("NOT_FOUND");
  if (s.status !== "CONFIRMED") throw new AppError("BAD_STATE");
  if (to !== "CANCELLED" && s.startsAt > now) throw new AppError("TOO_EARLY");
  await inTx(async (tx) => {
    const r = await tx.session.updateMany({ where: { id, status: "CONFIRMED" }, data: { status: to, ...(to === "CANCELLED" ? { cancelledAt: now } : {}) } });
    if (r.count === 0) throw new AppError("BAD_STATE");
    if (to === "CANCELLED") await release(tx, s.prescriptionId, 1);
    await log(tx, actor, `session.${to.toLowerCase()}`, "Session", id);
  });
}

// ---- Prescriptions (admin) ----
export async function verifyRx(id: string, actor: string) {
  const r = await db.prescription.updateMany({ where: { id, status: "PENDING" }, data: { status: "VERIFIED" } });
  if (r.count === 0) throw new AppError((await db.prescription.findUnique({ where: { id } })) ? "BAD_STATE" : "NOT_FOUND");
  await log(db, actor, "rx.verified", "Prescription", id);
}
/** Rejecting a prescription cancels its future sessions and gives their quota back; sessions already done stay. Returns how many were cancelled. */
export async function rejectRx(id: string, actor: string, now = new Date()) {
  return inTx(async (tx) => {
    const r = await tx.prescription.updateMany({ where: { id, status: { in: ["PENDING", "VERIFIED"] } }, data: { status: "REJECTED" } });
    if (r.count === 0) throw new AppError((await tx.prescription.findUnique({ where: { id } })) ? "BAD_STATE" : "NOT_FOUND");
    const c = await tx.session.updateMany({ where: { prescriptionId: id, status: "CONFIRMED", startsAt: { gte: now } }, data: { status: "CANCELLED", cancelledAt: now } });
    await release(tx, id, c.count);
    await log(tx, actor, "rx.rejected", "Prescription", id, `${c.count}`);
    return c.count;
  });
}

// ---- Admin: treatments, therapists, hours ----
const treatmentInput = z.object({ nameEn: text(2, 60), nameNl: text(2, 60), nameFr: text(2, 60), minutes: z.coerce.number().int().min(15).max(90), cents: z.coerce.number().int().min(0).max(50_000) });
export async function saveTreatment(id: string | null, raw: unknown, actor: string) {
  const p = treatmentInput.safeParse(raw);
  if (!p.success || p.data.minutes % 15 !== 0) throw new AppError("INVALID");
  if (id) {
    if (!(await db.treatment.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
    await db.treatment.update({ where: { id }, data: p.data });
    await log(db, actor, "treatment.updated", "Treatment", id);
    return;
  }
  const base = slugify(p.data.nameEn) || "treatment";
  for (let n = 0; n < 5; n++) {
    try {
      const x = await db.treatment.create({ data: { ...p.data, slug: n === 0 ? base : `${base}-${n + 1}`, position: (await db.treatment.count()) * 10 } });
      await log(db, actor, "treatment.created", "Treatment", x.id);
      return;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
export async function setTreatmentActive(id: string, on: boolean, actor: string) {
  const r = await db.treatment.updateMany({ where: { id }, data: { active: on } });
  if (r.count === 0) throw new AppError("NOT_FOUND");
  await log(db, actor, on ? "treatment.shown" : "treatment.hidden", "Treatment", id);
}

const upcoming = (where: Record<string, unknown>, now: Date) => db.session.count({ where: { ...where, status: "CONFIRMED", startsAt: { gte: now } } });

export async function createTherapist(name: string, treatmentIds: string[], actor: string) {
  const n = name.trim();
  if (!validName(n) || treatmentIds.length === 0 || new Set(treatmentIds).size !== treatmentIds.length) throw new AppError("INVALID");
  if ((await db.treatment.count({ where: { id: { in: treatmentIds } } })) !== treatmentIds.length) throw new AppError("NOT_FOUND");
  const base = slugify(n) || "therapist";
  for (let k = 0; k < 5; k++) {
    try {
      const x = await db.therapist.create({ data: { name: n, slug: k === 0 ? base : `${base}-${k + 1}`, treatments: { create: treatmentIds.map((treatmentId) => ({ treatmentId })) } } });
      await log(db, actor, "therapist.created", "Therapist", x.id);
      return x;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
/** A therapist with upcoming sessions cannot be hidden. */
export async function setTherapistActive(id: string, on: boolean, actor: string, now = new Date()) {
  if (!(await db.therapist.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
  if (!on && (await upcoming({ therapistId: id }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  await db.therapist.update({ where: { id }, data: { active: on } });
  await log(db, actor, on ? "therapist.shown" : "therapist.hidden", "Therapist", id);
}
/** A skill cannot be removed while a confirmed future session of that treatment is booked with the therapist. */
export async function setSkills(id: string, treatmentIds: string[], actor: string, now = new Date()) {
  if (treatmentIds.length === 0 || new Set(treatmentIds).size !== treatmentIds.length) throw new AppError("INVALID");
  if (!(await db.therapist.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
  const all = await db.treatment.findMany({ select: { id: true } });
  if (!treatmentIds.every((t) => all.some((a) => a.id === t))) throw new AppError("NOT_FOUND");
  for (const t of all.filter((a) => !treatmentIds.includes(a.id))) {
    if ((await upcoming({ therapistId: id, treatmentId: t.id }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  }
  await inTx(async (tx) => {
    await tx.therapistTreatment.deleteMany({ where: { therapistId: id, treatmentId: { notIn: treatmentIds } } });
    await tx.therapistTreatment.createMany({ data: treatmentIds.map((treatmentId) => ({ therapistId: id, treatmentId })), skipDuplicates: true });
    await log(tx, actor, "therapist.skills", "Therapist", id);
  });
}
function brusselsLocal(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute };
}
/** Sets or clears (null) a therapist's working day. Shortening a day over confirmed sessions is refused. */
export async function saveWorkDay(therapistId: string, weekday: number, rule: DayRule | null, actor: string, now = new Date()) {
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new AppError("INVALID");
  if (!(await db.therapist.findUnique({ where: { id: therapistId } }))) throw new AppError("NOT_FOUND");
  if (rule && !validDayRule(rule)) throw new AppError("INVALID");
  const future = await db.session.findMany({ where: { therapistId, status: "CONFIRMED", startsAt: { gte: now } }, select: { startsAt: true, endsAt: true } });
  for (const b of future) {
    const ds = brusselsLocal(b.startsAt);
    if (weekdayOf(parseDay(ds.day)!) !== weekday) continue;
    const endMin = ds.minute + Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000);
    const fits = rule && ds.minute >= rule.startMin && endMin <= rule.endMin && !(rule.breakStart != null && rule.breakEnd != null && ds.minute < rule.breakEnd && rule.breakStart < endMin);
    if (!fits) throw new AppError("HAS_BOOKINGS");
  }
  if (!rule) await db.workDay.deleteMany({ where: { therapistId, weekday } });
  else await db.workDay.upsert({ where: { therapistId_weekday: { therapistId, weekday } }, update: rule, create: { therapistId, weekday, ...rule } });
  await log(db, actor, "workday.saved", "Therapist", therapistId, `${weekday}`);
}
export async function addTimeOff(therapistId: string, from: string, to: string, reason: string, actor: string) {
  const a = brusselsToUtc(from), b = brusselsToUtc(to);
  if (!a || !b || b <= a || reason.length > 80) throw new AppError("INVALID");
  if (!(await db.therapist.findUnique({ where: { id: therapistId } }))) throw new AppError("NOT_FOUND");
  return inTx(async (tx) => {
    await lock(tx, `therapist:${therapistId}`);
    if ((await tx.session.count({ where: { therapistId, status: "CONFIRMED", startsAt: { lt: b }, endsAt: { gt: a } } })) > 0) throw new AppError("HAS_BOOKINGS");
    const t = await tx.timeOff.create({ data: { therapistId, startsAt: a, endsAt: b, reason: reason.trim() || null } });
    await log(tx, actor, "timeoff.added", "Therapist", therapistId);
    return t;
  });
}
export async function removeTimeOff(id: string, actor: string) {
  const t = await db.timeOff.findUnique({ where: { id } });
  if (!t) throw new AppError("NOT_FOUND");
  await db.timeOff.delete({ where: { id } });
  await log(db, actor, "timeoff.removed", "Therapist", t.therapistId);
}

export async function stats(now = new Date()) {
  const { from, to } = dayBounds(todayIn(now));
  const monthStart = brusselsToUtc(`${dayString(todayIn(now)).slice(0, 8)}01T00:00`)!;
  const [today, upcomingN, pending, month] = await Promise.all([
    db.session.count({ where: { status: { in: [...active] }, startsAt: { gte: from, lt: to } } }),
    db.session.count({ where: { status: "CONFIRMED", startsAt: { gte: now } } }),
    db.prescription.count({ where: { status: "PENDING" } }),
    db.session.aggregate({ where: { status: "COMPLETED", startsAt: { gte: monthStart } }, _sum: { cents: true } }),
  ]);
  return { today, upcoming: upcomingN, pending, monthCents: month._sum.cents ?? 0 };
}
