import { describe, expect, it } from "vitest";
import { brusselsToUtc } from "./common";
import { BUFFER_MIN, canCancel, candidateStarts, freeStarts, inWindow, isHoliday, pickForSeries, rxCheck, rxRemaining, seriesDays, validDayRule, validIsoDay, validRxCode, type DayRule } from "./rules";

const rule: DayRule = { startMin: 9 * 60, endMin: 17 * 60, breakStart: 12 * 60, breakEnd: 13 * 60 };
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const TUE = day("2040-03-20");
const now = new Date("2040-03-15T10:00:00Z");

describe("working day and free times", () => {
  it("validates a day rule", () => {
    expect(validDayRule(rule)).toBe(true);
    expect(validDayRule({ ...rule, startMin: 18 * 60 })).toBe(false);
    expect(validDayRule({ ...rule, breakEnd: null })).toBe(false);
  });
  it("offers no start that touches the break or runs past closing", () => {
    const s = candidateStarts(rule, 45);
    expect(s[0]).toBe(9 * 60);
    expect(s).toContain(11 * 60 + 15); // ends exactly at the break
    expect(s).not.toContain(11 * 60 + 30);
    expect(s.at(-1)).toBe(16 * 60 + 15); // ends exactly at closing
  });
  it("keeps the break after each session and the notice before", () => {
    const b = brusselsToUtc("2040-03-20T10:00")!.getTime();
    const f = freeStarts({ day: TUE, rule, minutes: 30, busy: [{ start: b, end: b + (30 + BUFFER_MIN) * 60_000 }], now });
    expect(f).not.toContain(10 * 60 + 30); // inside the 5 minutes after the 10:00 session
    expect(f).toContain(10 * 60 + 45);
    expect(f).toContain(9 * 60 + 15); // 9:15 + 30 + 5 ends 9:50
    expect(f).not.toContain(9 * 60 + 30); // its own break would run to 10:05
    const near = brusselsToUtc("2040-03-20T08:30")!; // two hours of notice: nothing before 10:30
    const early = freeStarts({ day: TUE, rule, minutes: 30, busy: [], now: near });
    expect(early).not.toContain(10 * 60 + 15);
    expect(early[0]).toBe(10 * 60 + 30);
  });
  it("is closed on public holidays and limits bookings to 90 days", () => {
    expect(isHoliday(day("2040-05-01"))).toBe(true);
    expect(isHoliday(day("2040-04-02"))).toBe(true); // Easter is 1 April 2040, so Easter Monday is 2 April
    expect(freeStarts({ day: day("2040-05-01"), rule, minutes: 30, busy: [], now })).toEqual([]);
    expect(inWindow(day("2040-06-13"), day("2040-03-15"))).toBe(true);
    expect(inWindow(day("2040-06-14"), day("2040-03-15"))).toBe(false);
  });
});

describe("a course of weekly sessions", () => {
  it("lists weekly days and refuses a course of 0 or more than 6", () => {
    expect(seriesDays(TUE, 3).map((d) => d.toISOString().slice(0, 10))).toEqual(["2040-03-20", "2040-03-27", "2040-04-03"]);
    expect(seriesDays(TUE, 1)).toHaveLength(1);
    expect(seriesDays(TUE, 0)).toEqual([]);
    expect(seriesDays(TUE, 7)).toEqual([]);
    expect(seriesDays(TUE, 2.5)).toEqual([]);
  });
  it("needs one therapist free at that minute on every day of the course", () => {
    const a = { id: "a", name: "Ann", load: 2, starts: [new Set([600, 660]), new Set([600]), new Set([600, 660])] };
    const b = { id: "b", name: "Bo", load: 1, starts: [new Set([600, 660]), new Set([660]), new Set([600, 660])] };
    expect(pickForSeries([a, b], 600)).toBe("a"); // only Ann is free all three weeks at 10:00
    expect(pickForSeries([a, b], 660)).toBe("b"); // only Bo is free all three weeks at 11:00
    expect(pickForSeries([a, b], 720)).toBeNull();
    expect(pickForSeries([{ ...a, load: 0 }, { ...b, starts: a.starts }], 600)).toBe("a"); // the least busy wins
    expect(pickForSeries([{ ...a, load: 1 }, { ...b, starts: a.starts }], 600)).toBe("a"); // a tie goes by name
    expect(pickForSeries([{ id: "x", name: "X", load: 0, starts: [] }], 600)).toBeNull();
  });
});

describe("prescription", () => {
  const rx = { status: "VERIFIED", totalSessions: 9, used: 6, validUntil: "2040-05-31" };
  it("checks quota, validity and rejection", () => {
    expect(rxCheck(rx, 3, "2040-05-31")).toBe("OK"); // uses the last three sessions, on the last valid day
    expect(rxCheck(rx, 4, "2040-05-01")).toBe("FULL");
    expect(rxCheck(rx, 1, "2040-06-01")).toBe("EXPIRED");
    expect(rxCheck({ ...rx, status: "REJECTED" }, 1, "2040-05-01")).toBe("REJECTED");
    expect(rxCheck({ ...rx, status: "PENDING" }, 1, "2040-05-01")).toBe("OK"); // booking is allowed while the practice still checks it
    expect(rxRemaining(rx)).toBe(3);
  });
  it("validates the code and the date", () => {
    expect(validRxCode("RX-2040/123")).toBe(true);
    expect(validRxCode("ab")).toBe(false);
    expect(validRxCode("-bad-code-")).toBe(false);
    expect(validIsoDay("2040-02-29")).toBe(true);
    expect(validIsoDay("2039-02-29")).toBe(false);
    expect(validIsoDay("2040-2-9")).toBe(false);
  });
  it("closes online cancelling 24 hours before", () => {
    const start = new Date(now.getTime() + 24 * 3_600_000);
    expect(canCancel(start, now)).toBe(true);
    expect(canCancel(new Date(start.getTime() - 60_000), now)).toBe(false);
  });
});
