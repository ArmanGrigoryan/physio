import { afterAll, describe, expect, it } from "vitest";
import { brusselsToUtc } from "./common";
import { db } from "./db";
import { addTimeOff, availability, cancelByToken, cancelSeries, createCourse, createTherapist, rejectRx, saveTreatment, saveWorkDay, setSkills, setStatus, setTherapistActive, stats, verifyRx } from "./physio";
import { codeOf } from "./svc";

const stamp = Date.now().toString(36);
let n = 0;
const mail = () => `c${++n}-${stamp}@it.example`;
const now = new Date("2040-03-15T10:00:00Z"); // a Thursday, 11:00 in Brussels
const TUE = "2040-03-20";
const HOUR = 3_600_000;
const at = (day: string, hhmm: string) => brusselsToUtc(`${day}T${hhmm}`)!;

const treatment = (label: string, minutes: number, cents = 5000) =>
  db.treatment.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, nameEn: `IT ${label}`, nameNl: `IT ${label}`, nameFr: `IT ${label}`, minutes, cents } });
async function therapist(label: string, treatmentIds: string[], from = 9 * 60, to = 17 * 60) {
  const t = await db.therapist.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, name: `IT ${label} ${stamp}`, treatments: { create: treatmentIds.map((treatmentId) => ({ treatmentId })) } } });
  await db.workDay.createMany({ data: [1, 2, 3, 4, 5, 6].map((weekday) => ({ therapistId: t.id, weekday, startMin: from, endMin: to, breakStart: 12 * 60, breakEnd: 13 * 60 })) });
  return t;
}
type Own = { therapistIds: string[] };
const course = (treatmentId: string, own: Own, over: Record<string, unknown> = {}) => ({
  treatmentId, day: TUE, startMin: 10 * 60, sessions: 1, rxCode: `RX${++n}${stamp}`, rxSessions: 9, rxValidUntil: "2040-12-31", name: "IT Patient", email: mail(), ...own, ...over,
});
const book = (treatmentId: string, own: Own, over: Record<string, unknown> = {}, at2 = now) => createCourse(course(treatmentId, own, over), at2);
const avail = (treatmentId: string, own: Own, over: Record<string, unknown> = {}) => availability({ treatmentId, day: TUE, sessions: 1, now, ...own, ...over });
const rxUsed = async (code: string, email: string) => {
  const p = await db.patient.findUnique({ where: { email } });
  return p ? (await db.prescription.findUnique({ where: { patientId_code: { patientId: p.id, code: code.toUpperCase() } } }))?.used ?? null : null;
};
/** A session written straight into the database (for the past or to occupy a time). */
async function raw(therapistId: string, treatmentId: string, email: string, startsAt: Date, minutes = 30, status: "CONFIRMED" | "COMPLETED" = "CONFIRMED") {
  const p = await db.patient.upsert({ where: { email }, update: {}, create: { email, name: "IT Patient" } });
  const rx = await db.prescription.upsert({ where: { patientId_code: { patientId: p.id, code: "RAW000" } }, update: {}, create: { patientId: p.id, code: "RAW000", totalSessions: 30, validUntil: "2040-12-31" } });
  const end = new Date(startsAt.getTime() + minutes * 60_000);
  return db.session.create({ data: { token: `it-${++n}-${stamp}`, seriesId: `it-s-${n}-${stamp}`, seriesIndex: 0, therapistId, patientId: p.id, prescriptionId: rx.id, treatmentId, startsAt, endsAt: end, blockedUntil: new Date(end.getTime() + 5 * 60_000), minutes, cents: 5000, status } });
}

afterAll(async () => {
  await db.session.deleteMany({ where: { patient: { email: { endsWith: "@it.example" } } } });
  await db.patient.deleteMany({ where: { email: { endsWith: "@it.example" } } });
  await db.therapist.deleteMany({ where: { name: { startsWith: "IT " } } });
  await db.treatment.deleteMany({ where: { slug: { startsWith: "it-" } } });
  await db.activityLog.deleteMany({ where: { actor: "it-admin" } });
});

describe("availability of a whole course", () => {
  it("needs the same time free every week with one therapist who has the skill", async () => {
    const t = await treatment("Manual", 30);
    const other = await treatment("Other", 30);
    const a = await therapist("Anna", [t.id]);
    const own = { therapistIds: [a.id] };
    expect((await avail(t.id, own, { sessions: 3 })).map((x) => x.minute)).toContain(10 * 60);
    await raw(a.id, t.id, mail(), at("2040-03-27", "10:00")); // week two at 10:00 is taken
    expect((await avail(t.id, own, { sessions: 1 })).map((x) => x.minute)).toContain(10 * 60);
    const three = (await avail(t.id, own, { sessions: 3 })).map((x) => x.minute);
    expect(three).not.toContain(10 * 60);
    expect(three).not.toContain(10 * 60 + 15); // 10:15 would run into the 10:00 session of week two
    expect(three).toContain(11 * 60);
    expect(await avail(other.id, own, { sessions: 3 })).toEqual([]); // she does not do this treatment
    expect(await codeOf(avail(t.id, own, { sessions: 0 }))).toBe("INVALID");
    expect(await codeOf(avail(t.id, own, { sessions: 7 }))).toBe("INVALID");
    expect(await codeOf(avail("nope", own))).toBe("NOT_FOUND");
  });

  it("picks the therapist who is free every week; a holiday or the end of the window removes the course", async () => {
    const t = await treatment("Pick", 30);
    const a = await therapist("Bea", [t.id]), b = await therapist("Cor", [t.id]);
    await raw(a.id, t.id, mail(), at("2040-04-03", "10:00")); // Bea is busy in week three
    const slots = await avail(t.id, { therapistIds: [a.id, b.id] }, { sessions: 3 });
    expect(slots.find((x) => x.minute === 10 * 60)?.therapistId).toBe(b.id);
    expect(slots.find((x) => x.minute === 11 * 60)?.therapistId).toBe(b.id); // both are free: Cor is the less busy one (Bea already has a session)
  });

  it("is empty when one week is a holiday or beyond 90 days", async () => {
    const t = await treatment("Hol", 30);
    const own = { therapistIds: [(await therapist("Dirk", [t.id])).id] };
    expect(await avail(t.id, own, { day: "2040-04-24", sessions: 2 })).toEqual([]); // the second Tuesday is 1 May
    expect((await avail(t.id, own, { day: "2040-04-24", sessions: 1 })).length).toBeGreaterThan(0);
    expect(await avail(t.id, own, { day: "2040-06-12", sessions: 2 })).toEqual([]); // 19 June is past the window
    expect(await codeOf(book(t.id, own, { day: "2040-04-24", sessions: 2 }))).toBe("CLOSED");
    expect(await codeOf(book(t.id, own, { day: "2040-06-12", sessions: 2 }))).toBe("OUT_OF_WINDOW");
  });
});

describe("booking a course", () => {
  it("creates weekly sessions at the same wall time, takes the quota, and fixes price and duration", async () => {
    const t = await treatment("Series", 45, 6500);
    const own = { therapistIds: [(await therapist("Eva", [t.id])).id] };
    const email = mail();
    const c = course(t.id, own, { sessions: 3, email, startMin: 10 * 60 });
    const r = await createCourse(c, now);
    expect(r.sessions).toHaveLength(3);
    expect(r.sessions.map((s) => s.seriesIndex)).toEqual([0, 1, 2]);
    expect(new Set(r.sessions.map((s) => s.seriesId)).size).toBe(1);
    expect(r.sessions[2].startsAt.getTime()).toBe(at("2040-04-03", "10:00").getTime()); // after the clock change the wall time stays 10:00
    expect(r.sessions[1].startsAt.getTime() - r.sessions[0].startsAt.getTime()).toBe(7 * 24 * HOUR - HOUR); // one hour shorter: summer time began on 25 March
    expect(r.sessions[2].startsAt.getTime() - r.sessions[1].startsAt.getTime()).toBe(7 * 24 * HOUR); // both in summer time
    expect([r.first.minutes, r.first.cents]).toEqual([45, 6500]);
    expect(r.first.blockedUntil.getTime() - r.first.endsAt.getTime()).toBe(5 * 60_000);
    expect(await rxUsed(c.rxCode, email)).toBe(3);
    await db.treatment.update({ where: { id: t.id }, data: { cents: 99_000 } });
    expect((await db.session.findUniqueOrThrow({ where: { id: r.first.id } })).cents).toBe(6500); // history keeps its price
  });

  it("is all or nothing: one taken week refuses the course and leaves no trace", async () => {
    const t = await treatment("Atomic", 30);
    const a = await therapist("Fay", [t.id]);
    const own = { therapistIds: [a.id] };
    await raw(a.id, t.id, mail(), at("2040-04-03", "10:00")); // week three is taken
    const email = mail();
    const c = course(t.id, own, { sessions: 4, email });
    expect(await codeOf(createCourse(c, now))).toBe("SLOT_TAKEN");
    expect(await db.session.count({ where: { patient: { email } } })).toBe(0);
    expect(await db.prescription.count({ where: { patient: { email } } })).toBe(0); // nothing, not even the prescription record
    expect(await codeOf(createCourse({ ...c, sessions: 2 }, now))).toBe("OK"); // the first two weeks are fine
    expect(await rxUsed(c.rxCode, email)).toBe(2);
  });

  it("guards the prescription: quota, validity, mismatch, rejection", async () => {
    const t = await treatment("Quota", 30);
    const own = { therapistIds: [(await therapist("Gus", [t.id])).id] };
    const email = mail(), rxCode = `QUOTA${stamp}`;
    const base = { email, rxCode, rxSessions: 9 };
    await book(t.id, own, { ...base, sessions: 6, startMin: 9 * 60 });
    expect(await rxUsed(rxCode, email)).toBe(6);
    expect(await codeOf(book(t.id, own, { ...base, sessions: 4, startMin: 10 * 60 }))).toBe("RX_FULL"); // 6 + 4 > 9
    expect(await rxUsed(rxCode, email)).toBe(6);
    expect(await codeOf(book(t.id, own, { ...base, rxSessions: 12, sessions: 1, startMin: 10 * 60 }))).toBe("RX_MISMATCH");
    expect(await codeOf(book(t.id, own, { ...base, sessions: 3, startMin: 10 * 60 }))).toBe("OK"); // exactly the last three
    expect(await rxUsed(rxCode, email)).toBe(9);
    expect(await codeOf(book(t.id, own, { ...base, sessions: 1, startMin: 11 * 60 }))).toBe("RX_FULL");
    // validity: the last session must fall on or before the valid-until day
    expect(await codeOf(book(t.id, own, { rxValidUntil: "2040-03-26", sessions: 2, startMin: 15 * 60 }))).toBe("RX_EXPIRED"); // second session is 27 March
    expect(await codeOf(book(t.id, own, { rxValidUntil: "2040-03-27", sessions: 2, startMin: 15 * 60 }))).toBe("OK"); // exactly the last valid day
    // the practice rejects a prescription: no more bookings with it
    const rx = await db.prescription.findFirstOrThrow({ where: { code: rxCode.toUpperCase() } });
    await rejectRx(rx.id, "it-admin", now);
    expect(await codeOf(book(t.id, own, { ...base, sessions: 1, startMin: 14 * 60 }))).toBe("RX_REJECTED");
  });

  it("4 sessions racing for 6 left on one prescription: exactly one gets them", async () => {
    const t = await treatment("Race", 30);
    const own = { therapistIds: [(await therapist("Hal", [t.id])).id] };
    const email = mail(), rxCode = `RACE${stamp}`;
    const r = await Promise.all([9, 10, 11, 14].map((h) => book(t.id, own, { email, rxCode, rxSessions: 6, sessions: 4, startMin: h * 60 }).then(() => "ok", (e) => e.code)));
    expect(r.filter((x) => x === "ok")).toHaveLength(1);
    expect(r.filter((x) => x === "RX_FULL")).toHaveLength(3);
    expect(await rxUsed(rxCode, email)).toBe(4);
    expect(await db.session.count({ where: { patient: { email } } })).toBe(4);
  });

  it("6 patients racing for one time with the only therapist: exactly one wins", async () => {
    const t = await treatment("Time", 30);
    const own = { therapistIds: [(await therapist("Ivo", [t.id])).id] };
    const r = await Promise.all(Array.from({ length: 6 }, () => book(t.id, own, { startMin: 15 * 60 }).then(() => "ok", (e) => e.code)));
    expect(r.filter((x) => x === "ok")).toHaveLength(1);
    expect(r.filter((x) => x === "SLOT_TAKEN")).toHaveLength(5);
  });

  it("refuses spam, bad input and too many open sessions", async () => {
    const t = await treatment("Rules", 30);
    const own = { therapistIds: [(await therapist("Jan", [t.id])).id] };
    expect(await codeOf(book(t.id, own, { website: "http://x.example" }))).toBe("SPAM");
    expect(await codeOf(book(t.id, own, { email: "nope" }))).toBe("INVALID");
    expect(await codeOf(book(t.id, own, { rxCode: "ab" }))).toBe("INVALID");
    expect(await codeOf(book(t.id, own, { rxSessions: 0 }))).toBe("INVALID");
    expect(await codeOf(book(t.id, own, { rxSessions: 31 }))).toBe("INVALID");
    expect(await codeOf(book(t.id, own, { rxValidUntil: "2040-02-30" }))).toBe("INVALID");
    expect(await codeOf(book(t.id, own, { sessions: 7 }))).toBe("INVALID");
    expect(await codeOf(book(t.id, own, { day: "2040-02-30" }))).toBe("INVALID");
    expect(await codeOf(book("nope", own))).toBe("NOT_FOUND");
    expect(await codeOf(book(t.id, own, { startMin: 3 * 60 }))).toBe("SLOT_TAKEN");
    const email = mail();
    await book(t.id, own, { email, sessions: 6, startMin: 9 * 60 });
    await book(t.id, own, { email, sessions: 6, startMin: 10 * 60 });
    expect(await codeOf(book(t.id, own, { email, sessions: 1, startMin: 11 * 60 }))).toBe("TOO_MANY"); // 13 open sessions
  });
});

describe("cancelling and closing", () => {
  it("cancelling a session needs 24 hours and gives the session back to the prescription", async () => {
    const t = await treatment("Cancel", 30);
    const own = { therapistIds: [(await therapist("Kim", [t.id])).id] };
    const email = mail(), rxCode = `CAN${stamp}`;
    const r = await createCourse(course(t.id, own, { email, rxCode, sessions: 3 }), now);
    expect(await rxUsed(rxCode, email)).toBe(3);
    const first = r.sessions[0];
    const exactly = new Date(first.startsAt.getTime() - 24 * HOUR);
    await cancelByToken(r.sessions[1].token, now);
    expect(await rxUsed(rxCode, email)).toBe(2);
    expect(await codeOf(cancelByToken(r.sessions[1].token, now))).toBe("BAD_STATE");
    expect(await codeOf(cancelByToken(first.token, new Date(exactly.getTime() + 60_000)))).toBe("LATE");
    await cancelByToken(first.token, exactly); // exactly 24 hours is allowed
    expect(await rxUsed(rxCode, email)).toBe(1);
    expect(await codeOf(cancelByToken("nope", now))).toBe("NOT_FOUND");
  });

  it("cancelling the course cancels every session at least 24 hours away and leaves the nearer ones", async () => {
    const t = await treatment("Series2", 30);
    const own = { therapistIds: [(await therapist("Lea", [t.id])).id] };
    const email = mail(), rxCode = `SER${stamp}`;
    const r = await createCourse(course(t.id, own, { email, rxCode, sessions: 3 }), now);
    const near = new Date(r.sessions[0].startsAt.getTime() - 21 * HOUR); // the first session is only 21 hours away
    expect(await cancelSeries(r.sessions[2].token, near)).toBe(2);
    expect(await rxUsed(rxCode, email)).toBe(1);
    expect((await db.session.findUniqueOrThrow({ where: { id: r.sessions[0].id } })).status).toBe("CONFIRMED");
    expect(await codeOf(cancelSeries(r.sessions[0].token, near))).toBe("LATE");
    await setStatus(r.sessions[0].id, "CANCELLED", "it-admin", near); // staff can cancel at any time
    expect(await rxUsed(rxCode, email)).toBe(0);
    expect(await codeOf(cancelSeries(r.sessions[0].token, near))).toBe("BAD_STATE");
    expect(await codeOf(cancelSeries("nope", near))).toBe("NOT_FOUND");
  });

  it("completed and no-show sessions keep the quota used; nothing closes before it starts; two clicks, one winner", async () => {
    const t = await treatment("Close", 30);
    const a = await therapist("Mia", [t.id]);
    const done = await raw(a.id, t.id, mail(), new Date("2040-03-12T09:00:00Z"));
    const miss = await raw(a.id, t.id, mail(), new Date("2040-03-12T10:00:00Z"));
    await db.prescription.updateMany({ where: { id: { in: [done.prescriptionId, miss.prescriptionId] } }, data: { used: 1 } });
    await setStatus(done.id, "COMPLETED", "it-admin", now);
    await setStatus(miss.id, "NO_SHOW", "it-admin", now);
    expect((await db.prescription.findUniqueOrThrow({ where: { id: done.prescriptionId } })).used).toBe(1);
    expect((await db.prescription.findUniqueOrThrow({ where: { id: miss.prescriptionId } })).used).toBe(1); // a missed session still counts
    const dbl = await raw(a.id, t.id, mail(), new Date("2040-03-12T11:00:00Z"));
    const res = await Promise.all([setStatus(dbl.id, "COMPLETED", "it-admin", now), setStatus(dbl.id, "NO_SHOW", "it-admin", now)].map((p) => p.then(() => "ok", (e) => e.code)));
    expect(res.filter((x) => x === "ok")).toHaveLength(1);
    const future = await raw(a.id, t.id, mail(), new Date(now.getTime() + 5 * HOUR));
    expect(await codeOf(setStatus(future.id, "COMPLETED", "it-admin", now))).toBe("TOO_EARLY");
  });
});

describe("prescriptions and admin guards", () => {
  it("the practice verifies a prescription once; rejecting it cancels the future sessions, gives the quota back and keeps the past", async () => {
    const t = await treatment("Rx", 30);
    const a = await therapist("Noa", [t.id]);
    const own = { therapistIds: [a.id] };
    const email = mail(), rxCode = `REJ${stamp}`;
    await createCourse(course(t.id, own, { email, rxCode, sessions: 3 }), now);
    const rx = await db.prescription.findFirstOrThrow({ where: { code: rxCode.toUpperCase() } });
    const past = await db.session.create({ data: { token: `it-p-${stamp}`, seriesId: `it-ps-${stamp}`, seriesIndex: 0, therapistId: a.id, patientId: rx.patientId, prescriptionId: rx.id, treatmentId: t.id, startsAt: new Date("2040-03-10T09:00:00Z"), endsAt: new Date("2040-03-10T09:30:00Z"), blockedUntil: new Date("2040-03-10T09:35:00Z"), minutes: 30, cents: 5000, status: "COMPLETED" } });
    await db.prescription.update({ where: { id: rx.id }, data: { used: { increment: 1 } } });
    await verifyRx(rx.id, "it-admin");
    expect(await codeOf(verifyRx(rx.id, "it-admin"))).toBe("BAD_STATE");
    expect(await rejectRx(rx.id, "it-admin", now)).toBe(3);
    expect((await db.session.findUniqueOrThrow({ where: { id: past.id } })).status).toBe("COMPLETED");
    expect(await rxUsed(rxCode, email)).toBe(1); // only the completed one is left
    expect(await codeOf(rejectRx(rx.id, "it-admin", now))).toBe("BAD_STATE");
    expect(await codeOf(verifyRx("nope", "it-admin"))).toBe("NOT_FOUND");
    expect(await codeOf(rejectRx("nope", "it-admin", now))).toBe("NOT_FOUND");
  });

  it("treatments are validated; a therapist with upcoming sessions keeps skills, hours and visibility", async () => {
    expect(await codeOf(saveTreatment(null, { nameEn: "IT Bad", nameNl: "IT Bad", nameFr: "IT Bad", minutes: 20, cents: 100 }, "it-admin"))).toBe("INVALID"); // not a multiple of 15
    await saveTreatment(null, { nameEn: "IT Good", nameNl: "IT Good", nameFr: "IT Good", minutes: 45, cents: 6000 }, "it-admin");
    expect((await db.treatment.findFirstOrThrow({ where: { nameEn: "IT Good" } })).minutes).toBe(45);

    const t1 = await treatment("Guard1", 30), t2 = await treatment("Guard2", 30);
    const a = await therapist("Oda", [t1.id, t2.id]);
    await raw(a.id, t1.id, mail(), at("2040-03-21", "10:00")); // a Wednesday
    expect(await codeOf(setTherapistActive(a.id, false, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(setSkills(a.id, [t2.id], "it-admin", now))).toBe("HAS_BOOKINGS"); // treatment 1 is booked with her
    await setSkills(a.id, [t1.id], "it-admin", now); // treatment 2 has nothing booked
    expect(await codeOf(setSkills(a.id, [], "it-admin", now))).toBe("INVALID");
    expect(await codeOf(saveWorkDay(a.id, 3, { startMin: 11 * 60, endMin: 17 * 60, breakStart: null, breakEnd: null }, "it-admin", now))).toBe("HAS_BOOKINGS");
    await saveWorkDay(a.id, 3, { startMin: 9 * 60, endMin: 17 * 60, breakStart: 12 * 60, breakEnd: 13 * 60 }, "it-admin", now);
    expect(await codeOf(saveWorkDay(a.id, 3, { startMin: 18 * 60, endMin: 9 * 60, breakStart: null, breakEnd: null }, "it-admin", now))).toBe("INVALID");
    expect(await codeOf(addTimeOff(a.id, "2040-03-21T09:00", "2040-03-21T11:00", "x", "it-admin"))).toBe("HAS_BOOKINGS");
    await addTimeOff(a.id, "2040-03-21T14:00", "2040-03-21T16:00", "x", "it-admin");
    expect(await codeOf(createTherapist("IT Bad Therapist", [], "it-admin"))).toBe("INVALID");
    expect(await codeOf(createTherapist("IT Bad Therapist", [t1.id, t1.id], "it-admin"))).toBe("INVALID");
    expect((await createTherapist("IT New Therapist", [t1.id], "it-admin")).name).toBe("IT New Therapist");
    expect((await stats(now)).upcoming).toBeGreaterThanOrEqual(1);
  });
});
