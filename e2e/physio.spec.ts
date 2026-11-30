import { expect, test, type Browser, type Page } from "@playwright/test";
import { cleanup, inDays, insertSession, sessionDay, timeOffDay } from "./db";

const stamp = String(Date.now()).slice(-6);
test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await cleanup();
});

const login = async (page: Page, who: string) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill(`${who}@physio.demo`);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/admin$/);
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();

const FIXED = ["1-1", "5-1", "7-21", "8-15", "11-1", "11-11", "12-25"];
/** A day 7 to 28 days ahead with the given weekday (0 = Sunday); the three following weeks are no holiday either, and it is not the seeded time-off day. */
async function nextDay(weekday: number): Promise<string> {
  const off = await timeOffDay();
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  const day = (n: number) => {
    const d = new Date(`${base}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d;
  };
  const ok = (d: Date) => !FIXED.includes(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`) && d.toISOString().slice(0, 10) !== off;
  for (let n = 7; n <= 28; n++) {
    const d = day(n);
    if (d.getUTCDay() === weekday && [0, 7, 14, 21].every((k) => ok(day(n + k)))) return d.toISOString().slice(0, 10);
  }
  throw new Error("no day");
}

/** Opens the booking page for a treatment (by its label), a first day and a number of weekly sessions. */
async function openTimes(page: Page, treatment: string, day: string, sessions: number, expectTimes = true) {
  await page.goto("/en/book");
  await page.getByTestId("pick-treatment").selectOption({ label: treatment });
  await page.getByTestId("pick-day").fill(day);
  await page.getByTestId("pick-sessions").fill(String(sessions));
  await page.getByTestId("show-times").click();
  if (expectTimes) await expect(page.getByTestId("slots")).toBeVisible();
}
const fill = async (page: Page, code: string, rxSessions: number, name: string, email: string) => {
  await page.locator("#rxCode").fill(code);
  await page.locator("#rxSessions").fill(String(rxSessions));
  await page.locator("#rxValid").fill(inDays(120));
  await page.locator("#name").fill(name);
  await page.locator("#email").fill(email);
};

test("public site: languages, SEO files, structured data; private session pages are noindex", async ({ page, request }) => {
  await page.goto("/nl");
  await expect(page.getByTestId("hero-book")).toBeVisible();
  await page.goto("/en/treatments");
  await expect(page.getByTestId("treatment")).toHaveCount(4);
  await page.goto("/fr/team");
  await expect(page.getByTestId("therapist")).toHaveCount(2);
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /*/session/");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/en/team");
  expect(sitemap).not.toContain("/session/");
  await page.goto("/en");
  expect(await page.locator('script[type="application/ld+json"]').first().textContent()).toContain("Physiotherapy");
  expect(await (await request.get("/en/session/demo-session-token")).text()).toContain("noindex");
  expect((await request.get("/en/session/does-not-exist")).status()).toBe(404);
});

test("a course of three weekly sessions is booked at once; cancelling one gives it back; cancelling the course cancels the rest", async ({ page }) => {
  const day = await nextDay(3);
  await openTimes(page, "Manual therapy", day, 3);
  await expect(page.getByTestId("course-total")).toContainText("3 ×");
  await page.locator(".slot", { hasText: /^14:00$/ }).click();
  await fill(page, `E2E-A-${stamp}`, 6, "E2E Patient", `course${stamp}@e2e.example`);
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/session\//);
  await expect(page.getByTestId("course-list").locator("li")).toHaveCount(3);
  await expect(page.getByTestId("session-rx")).toContainText("3 of 6 sessions used");
  await page.getByTestId("cancel-session").click();
  await expect(page.getByTestId("cancelled-note")).toBeVisible();
  await expect(page.getByTestId("session-rx")).toContainText("2 of 6 sessions used");
  await expect(page.getByTestId("session-status")).toHaveAttribute("data-status", "CANCELLED");
  await page.getByTestId("cancel-course").click();
  await expect(page.getByTestId("cancelled-course-note")).toContainText("2");
  await expect(page.getByTestId("session-rx")).toContainText("0 of 6 sessions used");
  await expect(page.getByTestId("cancel-course")).toHaveCount(0);
});

test("the prescription quota is enforced and typed values stay after an error", async ({ page }) => {
  const day = await nextDay(4);
  const code = `E2E-B-${stamp}`, email = `quota${stamp}@e2e.example`;
  await openTimes(page, "Sports rehab", day, 4);
  await page.locator(".slot", { hasText: /^14:00$/ }).click();
  await fill(page, code, 3, "E2E Quota", email);
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-error")).toContainText("enough sessions");
  await expect(page.locator("#rxCode")).toHaveValue(code);
  await expect(page.locator("#email")).toHaveValue(email);
  await openTimes(page, "Sports rehab", day, 3);
  await page.locator(".slot", { hasText: /^14:00$/ }).click();
  await fill(page, code, 3, "E2E Quota", email);
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/session\//);
  await expect(page.getByTestId("session-rx")).toContainText("3 of 3 sessions used");
  await openTimes(page, "Sports rehab", day, 1);
  await page.locator(".slot", { hasText: /^15:00$/ }).click();
  await fill(page, code, 3, "E2E Quota", email);
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-error")).toContainText("enough sessions"); // nothing left
});

test("three visitors, one time: two therapists take the first two courses, the third is told nothing was booked", async ({ page, browser }) => {
  const day = await nextDay(3);
  const second = await newPage(browser);
  const third = await newPage(browser);
  const all = [page, second, third];
  for (const p of all) await openTimes(p, "Manual therapy", day, 2);
  for (const p of all) await p.locator(".slot", { hasText: /^16:00$/ }).click(); // both therapists work then, in both weeks
  for (const [i, p] of all.entries()) await fill(p, `E2E-R${i}-${stamp}`, 9, `E2E Visitor ${i}`, `v${i}-${stamp}@e2e.example`);
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/session\//);
  await second.getByTestId("book-submit").click();
  await expect(second).toHaveURL(/\/en\/session\//);
  await third.getByTestId("book-submit").click();
  await expect(third.getByTestId("book-error")).toContainText("Nothing was booked");
});

test("cancelling closes 24 hours before; staff close only after the start", async ({ page, browser }) => {
  const soon = await insertSession(`soon${stamp}@e2e.example`, 23 * 60, "soon");
  await page.goto(`/en/session/${soon.token}`);
  await expect(page.getByTestId("too-late")).toBeVisible();
  await expect(page.getByTestId("cancel-session")).toHaveCount(0);
  const later = await insertSession(`later${stamp}@e2e.example`, 25 * 60, "later");
  await page.goto(`/en/session/${later.token}`);
  await expect(page.getByTestId("cancel-session")).toBeVisible();
  const gone = await insertSession(`gone${stamp}@e2e.example`, -300, "gone");
  const admin = await newPage(browser);
  await login(admin, "staff");
  await admin.goto(`/en/admin/sessions?day=${await sessionDay(gone.token)}`);
  await admin.locator("[data-testid=session-row]", { hasText: `gone${stamp}@e2e.example` }).getByTestId("noshow").click();
  await expect(admin.locator("[data-testid=session-row]", { hasText: `gone${stamp}@e2e.example` })).toHaveAttribute("data-status", "NO_SHOW");
  await admin.goto("/en/admin/prescriptions");
  await expect(admin.locator(`[data-testid=rx-row][data-code="${gone.code}"]`)).toHaveAttribute("data-used", "1"); // a missed session still counts
  await admin.goto(`/en/admin/sessions?day=${await sessionDay(soon.token)}`);
  await expect(admin.locator("[data-testid=session-row]", { hasText: `soon${stamp}@e2e.example` }).getByTestId("complete")).toHaveCount(0);
});

test("prescriptions: verify one, reject one (future sessions cancelled, quota returned); roles and admin guards hold", async ({ browser }) => {
  const rej = await insertSession(`rej${stamp}@e2e.example`, 48 * 60, "rej");
  const ver = await insertSession(`ver${stamp}@e2e.example`, 72 * 60, "ver", "PENDING");
  const staff = await newPage(browser);
  await login(staff, "staff");
  await staff.goto("/en/admin/prescriptions");
  await staff.locator(`[data-testid=rx-row][data-code="${ver.code}"]`).getByTestId("rx-verify").click();
  await expect(staff.locator(`[data-testid=rx-row][data-code="${ver.code}"]`)).toHaveAttribute("data-status", "VERIFIED");
  await staff.locator(`[data-testid=rx-row][data-code="${rej.code}"]`).getByTestId("rx-reject").click();
  await expect(staff.getByTestId("flash-ok")).toContainText("1");
  await expect(staff.locator(`[data-testid=rx-row][data-code="${rej.code}"]`)).toHaveAttribute("data-status", "REJECTED");
  await expect(staff.locator(`[data-testid=rx-row][data-code="${rej.code}"]`)).toHaveAttribute("data-used", "0");
  await staff.goto(`/en/session/${rej.token}`);
  await expect(staff.getByTestId("session-status")).toHaveAttribute("data-status", "CANCELLED");
  await staff.goto("/en/admin/team");
  await expect(staff).toHaveURL(/forbidden/);

  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/team");
  // Sam has the demo course coming: he can neither be hidden nor give up manual therapy
  await owner.locator('[data-testid=therapist-row][data-name="Sam Verhoeven"]').getByTestId("toggle-therapist").click();
  await expect(owner.getByTestId("flash-error")).toContainText("clash");
  await owner.goto("/en/admin/team");
  const sam = owner.locator('[data-testid=therapist-row][data-name="Sam Verhoeven"]');
  await sam.locator('input[data-slug="manual"]').uncheck();
  await sam.getByTestId("save-skills").click();
  await expect(owner.getByTestId("flash-error")).toContainText("clash");
  // a new therapist
  await owner.goto("/en/admin/team");
  await owner.locator("#new-therapist").fill(`E2E Therapist ${stamp}`);
  await owner.locator('form:has(#new-therapist) input[data-slug="manual"]').check();
  await owner.getByTestId("create-therapist").click();
  await expect(owner.locator(`[data-testid=therapist-row][data-name="E2E Therapist ${stamp}"]`)).toBeVisible();
  // a wrong time changes nothing
  await owner.goto("/en/admin/team");
  const row = owner.locator(`[data-testid=therapist-row][data-name="E2E Therapist ${stamp}"]`);
  await row.getByTestId("s1").fill("9am");
  await row.getByTestId("e1").fill("17:00");
  await row.getByTestId("save-hours").click();
  await expect(owner.getByTestId("flash-error")).toBeVisible();
  // a treatment
  await owner.goto("/en/admin/treatments");
  const f = owner.locator("form", { has: owner.getByTestId("treatment-create") });
  await f.locator("[name=nameEn]").fill(`E2E Treatment ${stamp}`);
  await f.locator("[name=nameNl]").fill("E2E Behandeling");
  await f.locator("[name=nameFr]").fill("E2E Soin");
  await f.locator("[name=minutes]").fill("30");
  await f.locator("[name=price]").fill("45");
  await f.getByTestId("treatment-create").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  await owner.goto("/en/treatments");
  await expect(owner.getByRole("heading", { name: `E2E Treatment ${stamp}` })).toBeVisible();
});
