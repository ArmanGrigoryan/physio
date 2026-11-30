import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { addDays, brusselsToUtc, dayString, todayIn, weekdayOf } from "../src/lib/common";
import { BUFFER_MIN, isHoliday } from "../src/lib/rules";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL }) });
const at = (day: Date, minute: number) => brusselsToUtc(`${dayString(day)}T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`)!;

// [slug, EN, NL, FR, minutes, cents]
const T: [string, string, string, string, number, number][] = [
  ["manual", "Manual therapy", "Manuele therapie", "Thérapie manuelle", 30, 5000],
  ["sports", "Sports rehab", "Sportrevalidatie", "Rééducation sportive", 45, 6500],
  ["needling", "Dry needling", "Dry needling", "Dry needling", 30, 5500],
  ["pelvic", "Pelvic floor therapy", "Bekkenbodemtherapie", "Périnéologie", 45, 7000],
];

async function main() {
  await db.activityLog.deleteMany();
  await db.message.deleteMany();
  await db.session.deleteMany();
  await db.prescription.deleteMany();
  await db.patient.deleteMany();
  await db.timeOff.deleteMany();
  await db.workDay.deleteMany();
  await db.therapist.deleteMany();
  await db.treatment.deleteMany();
  await db.user.deleteMany();

  const hash = await bcrypt.hash("demo1234", 10);
  await db.user.create({ data: { email: "owner@physio.demo", name: "Demo Owner", passwordHash: hash, role: "OWNER" } });
  await db.user.create({ data: { email: "staff@physio.demo", name: "Demo Receptionist", passwordHash: hash, role: "STAFF" } });

  const today = todayIn(new Date());
  const tuesdays: Date[] = [];
  for (let d = 3; tuesdays.length < 3 && d < 60; d++) {
    const day = addDays(today, d);
    if (weekdayOf(day) === 2 && !isHoliday(day)) tuesdays.push(day);
  }
  const tr: Record<string, { id: string; minutes: number; cents: number }> = {};
  for (const [i, [slug, en, nl, fr, minutes, cents]] of T.entries()) {
    const t = await db.treatment.create({ data: { slug, nameEn: en, nameNl: nl, nameFr: fr, minutes, cents, position: i * 10 } });
    tr[slug] = { id: t.id, minutes, cents };
  }
  const sam = await db.therapist.create({ data: { slug: "sam", name: "Sam Verhoeven", treatments: { create: [tr.manual, tr.sports, tr.needling].map((t) => ({ treatmentId: t.id })) } } });
  const noor = await db.therapist.create({ data: { slug: "noor", name: "Noor Haddad", treatments: { create: [tr.manual, tr.sports, tr.pelvic].map((t) => ({ treatmentId: t.id })) } } });
  await db.workDay.createMany({ data: [1, 2, 3, 4, 5].map((weekday) => ({ therapistId: sam.id, weekday, startMin: 8 * 60, endMin: 17 * 60, breakStart: 12 * 60, breakEnd: 13 * 60 })) });
  await db.workDay.createMany({ data: [2, 3, 4, 5, 6].map((weekday) => ({ therapistId: noor.id, weekday, startMin: 9 * 60, endMin: 18 * 60, breakStart: 13 * 60, breakEnd: 14 * 60 })) });

  const valid = dayString(addDays(today, 120));
  const patient = (name: string, email: string) => db.patient.create({ data: { name, email } });
  const sess = async (o: { token: string; seriesId: string; i: number; therapistId: string; patientId: string; rxId: string; slug: string; start: Date; status: "CONFIRMED" | "COMPLETED" }) => {
    const t = tr[o.slug];
    const end = new Date(o.start.getTime() + t.minutes * 60_000);
    await db.session.create({ data: { token: o.token, seriesId: o.seriesId, seriesIndex: o.i, therapistId: o.therapistId, patientId: o.patientId, prescriptionId: o.rxId, treatmentId: t.id, startsAt: o.start, endsAt: end, blockedUntil: new Date(end.getTime() + BUFFER_MIN * 60_000), minutes: t.minutes, cents: t.cents, status: o.status } });
  };
  const demo = await patient("Demo Patient", "demo@example.com");
  const rxDemo = await db.prescription.create({ data: { patientId: demo.id, code: "DEMO-001", totalSessions: 9, used: 3, validUntil: valid, status: "VERIFIED" } });
  for (let i = 0; i < 3; i++) await sess({ token: i === 0 ? "demo-session-token" : `seed-demo-${i + 1}`, seriesId: "seed-series-demo", i, therapistId: sam.id, patientId: demo.id, rxId: rxDemo.id, slug: "manual", start: at(addDays(tuesdays[0], i * 7), 10 * 60), status: "CONFIRMED" });
  const rik = await patient("Rik Rx", "rik@example.com");
  await db.prescription.create({ data: { patientId: rik.id, code: "NEW-002", totalSessions: 6, used: 0, validUntil: valid, status: "PENDING" } });
  const pieter = await patient("Past Pieter", "pieter@example.com");
  const rxPast = await db.prescription.create({ data: { patientId: pieter.id, code: "PAST-003", totalSessions: 9, used: 2, validUntil: valid, status: "VERIFIED" } });
  for (let i = 0; i < 2; i++) await sess({ token: i === 0 ? "seed-past" : "seed-past-2", seriesId: "seed-series-past", i, therapistId: noor.id, patientId: pieter.id, rxId: rxPast.id, slug: "sports", start: at(addDays(today, -14 + i * 7), 10 * 60), status: "COMPLETED" });
  await db.timeOff.create({ data: { therapistId: noor.id, startsAt: at(tuesdays[2], 9 * 60), endsAt: at(tuesdays[2], 18 * 60), reason: "Course" } });
  console.log("Seeded.");
}

main().then(() => db.$disconnect()).catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
