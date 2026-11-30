"use server";

import { run, str } from "@/lib/admin-run";
import { parseTime } from "@/lib/common";
import type { DayRule } from "@/lib/rules";
import { addTimeOff, createTherapist, rejectRx, removeTimeOff, saveTreatment, saveWorkDay, setSkills, setStatus, setTherapistActive, setTreatmentActive, verifyRx } from "@/lib/physio";
import { AppError } from "@/lib/svc";

const ALL = ["OWNER", "STAFF"] as ("OWNER" | "STAFF")[];

export async function statusAction(lang: string, id: string, to: "COMPLETED" | "NO_SHOW" | "CANCELLED", day: string) {
  await run(lang, `/sessions?day=${day}`, ALL, (actor) => setStatus(id, to, actor));
}
export async function verifyRxAction(lang: string, id: string) {
  await run(lang, "/prescriptions", ALL, (actor) => verifyRx(id, actor));
}
export async function rejectRxAction(lang: string, id: string) {
  await run(lang, "/prescriptions", ALL, (actor) => rejectRx(id, actor), { flag: "n" });
}

export async function createTherapistAction(lang: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], (actor) => createTherapist(str(fd, "name"), fd.getAll("skill").map(String), actor));
}
export async function therapistActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/team", ["OWNER"], (actor) => setTherapistActive(id, active, actor));
}
export async function skillsAction(lang: string, id: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], (actor) => setSkills(id, fd.getAll("skill").map(String), actor));
}
/** Seven rows of start/end/break times. Everything is checked first, so a typo changes nothing. */
export async function workDaysAction(lang: string, therapistId: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], async (actor) => {
    const rules: [number, DayRule | null][] = [];
    for (let w = 1; w <= 7; w++) {
      const [s, e, bs, be] = ["s", "e", "bs", "be"].map((k) => str(fd, `${k}${w}`));
      if (!s && !e) { rules.push([w, null]); continue; }
      const start = parseTime(s), end = parseTime(e);
      const hasBreak = bs !== "" || be !== "";
      const b1 = hasBreak ? parseTime(bs) : null, b2 = hasBreak ? parseTime(be) : null;
      if (start == null || end == null || (hasBreak && (b1 == null || b2 == null))) throw new AppError("INVALID");
      rules.push([w, { startMin: start, endMin: end, breakStart: b1, breakEnd: b2 }]);
    }
    for (const [w, rule] of rules) await saveWorkDay(therapistId, w, rule, actor);
  });
}
export async function timeOffAction(lang: string, therapistId: string, fd: FormData) {
  await run(lang, "/team", ["OWNER"], (actor) => addTimeOff(therapistId, str(fd, "from"), str(fd, "to"), str(fd, "reason"), actor));
}
export async function removeTimeOffAction(lang: string, id: string) {
  await run(lang, "/team", ["OWNER"], (actor) => removeTimeOff(id, actor));
}

const euros = (v: string) => Math.round(Number(v.replace(",", ".")) * 100);
export async function saveTreatmentAction(lang: string, id: string | null, fd: FormData) {
  await run(lang, "/treatments", ["OWNER"], (actor) => saveTreatment(id, { nameEn: str(fd, "nameEn"), nameNl: str(fd, "nameNl"), nameFr: str(fd, "nameFr"), minutes: str(fd, "minutes"), cents: euros(str(fd, "price")) }, actor));
}
export async function treatmentActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/treatments", ["OWNER"], (actor) => setTreatmentActive(id, active, actor));
}
