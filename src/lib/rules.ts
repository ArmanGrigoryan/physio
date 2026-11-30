// Pure rules for the physiotherapy practice (no database): a course of weekly sessions with one therapist, free times with a short break after each
// session, the doctor's prescription (session quota and validity) and the cancel window.
import { addDays, brusselsToUtc, dayString, formatMinute } from "@/lib/common";

export const STEP_MIN = 15;
export const LEAD_MIN = 120;
export const MAX_DAYS = 90; // a course of six weekly sessions must fit
export const CANCEL_HOURS = 24;
export const BUFFER_MIN = 5; // the therapist tidies up after each session
export const MAX_SERIES = 6; // sessions in one course booked at once
export const MAX_OPEN = 12; // upcoming sessions per patient
export const MAX_RX_SESSIONS = 30;

// ---- Belgian public holidays (closed) ----
export function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(Date.UTC(year, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
}
export function isHoliday(day: Date): boolean {
  const fixed = [[1, 1], [5, 1], [7, 21], [8, 15], [11, 1], [11, 11], [12, 25]];
  if (fixed.some(([m, d]) => day.getUTCMonth() + 1 === m && day.getUTCDate() === d)) return true;
  const e = easter(day.getUTCFullYear());
  return [1, 39, 50].some((n) => addDays(e, n).getTime() === day.getTime());
}
export const inWindow = (day: Date, today: Date) => day.getTime() >= today.getTime() && day.getTime() <= addDays(today, MAX_DAYS).getTime();

// ---- A course of weekly sessions ----
/** The days of a course: the first day and then every 7 days. One to MAX_SERIES sessions, otherwise an empty list. */
export function seriesDays(first: Date, sessions: number): Date[] {
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > MAX_SERIES) return [];
  return Array.from({ length: sessions }, (_, i) => addDays(first, i * 7));
}
export type Free = { id: string; name: string; load: number; starts: Set<number>[] }; // one start-minute set per day of the course
/**
 * The therapist for a course at one start minute: one who is free at that minute on EVERY day of the course. The least busy one wins (then by name).
 * Null when nobody can do the whole course at that time: a course is booked as a whole or not at all.
 */
export function pickForSeries(candidates: Free[], minute: number): string | null {
  const ok = candidates.filter((c) => c.starts.length > 0 && c.starts.every((s) => s.has(minute))).sort((a, b) => a.load - b.load || a.name.localeCompare(b.name));
  return ok[0]?.id ?? null;
}

// ---- Prescription ----
export type RxState = "OK" | "REJECTED" | "EXPIRED" | "FULL";
/** Can `n` more sessions, the last one on `lastDay` (ISO date), be booked against this prescription? */
export function rxCheck(rx: { status: string; totalSessions: number; used: number; validUntil: string }, n: number, lastDay: string): RxState {
  if (rx.status === "REJECTED") return "REJECTED";
  if (lastDay > rx.validUntil) return "EXPIRED";
  if (rx.used + n > rx.totalSessions) return "FULL";
  return "OK";
}
export const rxRemaining = (rx: { totalSessions: number; used: number }) => rx.totalSessions - rx.used;
export const validRxCode = (s: string) => /^[A-Za-z0-9][A-Za-z0-9 ./-]{1,28}[A-Za-z0-9]$/.test(s.trim());
export const validIsoDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// ---- Working day and free times ----
export type DayRule = { startMin: number; endMin: number; breakStart: number | null; breakEnd: number | null };
export type Busy = { start: number; end: number }; // absolute milliseconds, the break after a session included

export function validDayRule(r: DayRule): boolean {
  if (!Number.isInteger(r.startMin) || !Number.isInteger(r.endMin) || r.startMin < 0 || r.endMin > 1440 || r.startMin >= r.endMin) return false;
  if (r.breakStart == null && r.breakEnd == null) return true;
  return r.breakStart != null && r.breakEnd != null && r.breakStart >= r.startMin && r.breakEnd <= r.endMin && r.breakStart < r.breakEnd;
}
/** Start minutes where the session itself fits in the working day and does not touch the break. */
export function candidateStarts(rule: DayRule, minutes: number): number[] {
  if (!validDayRule(rule) || minutes <= 0) return [];
  const out: number[] = [];
  for (let t = rule.startMin; t + minutes <= rule.endMin; t += STEP_MIN) {
    const hitsBreak = rule.breakStart != null && rule.breakEnd != null && t < rule.breakEnd && rule.breakStart < t + minutes;
    if (!hitsBreak) out.push(t);
  }
  return out;
}
/** Free start minutes of one therapist on one Brussels day: the session plus the break must not touch a busy interval. */
export function freeStarts(o: { day: Date; rule: DayRule | null; minutes: number; busy: Busy[]; now: Date }): number[] {
  if (!o.rule || isHoliday(o.day)) return [];
  const ds = dayString(o.day);
  const earliest = o.now.getTime() + LEAD_MIN * 60_000;
  return candidateStarts(o.rule, o.minutes).filter((t) => {
    const start = brusselsToUtc(`${ds}T${formatMinute(t)}`);
    if (!start) return false;
    const s = start.getTime();
    const e = s + (o.minutes + BUFFER_MIN) * 60_000;
    return s >= earliest && !o.busy.some((b) => s < b.end && b.start < e);
  });
}

/** Cancelling through the private link needs 24 hours of notice. Exactly 24 hours is allowed. */
export const canCancel = (startsAt: Date, now: Date) => startsAt.getTime() - now.getTime() >= CANCEL_HOURS * 3_600_000;
