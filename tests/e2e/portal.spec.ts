import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const seed = JSON.parse(readFileSync(process.env.GEPER_SEED_FILE ?? ".dev-stack/seed.json", "utf8"));
const SHOTS = process.env.GEPER_SCREENSHOTS;

let problems: string[] = [];
test.beforeEach(({ page }) => {
  problems = [];
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  // the browser itself logs every non-2xx answer ("Failed to load resource"); those are expected here and asserted on screen
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) problems.push(m.text()); });
  page.on("request", (r) => { const u = new URL(r.url()); if (u.hostname !== "localhost") problems.push(`third-party request: ${u.origin}`); });
});
test.afterEach(async ({ page }) => {
  // the backend allows a limited number of live sessions per patient, so every test ends its own
  await page.request.post("/portal/logout").catch(() => undefined);
  expect(problems).toEqual([]);
});

async function signIn(page: Page, identifier = "alex@example.test", password: string = seed.password) {
  await page.goto("/app/portal/login");
  await page.getByLabel("Mobile number or email address").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

const h1 = (page: Page, name: string | RegExp) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible();

/** WCAG A and AA rules that can be checked automatically, and no sideways scrolling. */
async function check(page: Page, name: string) {
  await expect(page.locator(".skeleton")).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), name).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${name} overflows`).toBeLessThanOrEqual(0);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${test.info().project.name}-${name}.png`), fullPage: true });
}

const accountMenu = (page: Page) => page.getByRole("button", { name: /^Account for/ }).click();

async function nav(page: Page, label: string) {
  const menu = page.getByRole("button", { name: "Menu" });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("navigation", { name: "Portal" }).getByRole("link", { name: label }).click();
}

test("sign-in page, refusal and password help", async ({ page }) => {
  await page.goto("/app/portal/dashboard");
  await h1(page, "Sign in to your account");
  await expect(page).toHaveURL(/\/app\/portal\/login$/);
  await check(page, "login");
  // MY GE FILE is the only brand on this screen
  await expect(page).toHaveTitle("Sign in · MY GE FILE");
  await expect(page.locator("body")).not.toContainText(/GEPER/i);
  await expect(page.locator("main img, .logo")).toHaveCount(0);
  for (const name of ["Create Account", "Create account"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await h1(page, "Choose your healthcare provider"); // there is no online registration, and that page says so
    await expect(page.getByText("Online registration is not available yet.")).toBeVisible();
    await page.goBack();
    await h1(page, "Sign in to your account");
  }
  await signIn(page, "alex@example.test", "a wrong password value");
  await expect(page.getByRole("alert")).toContainText("We couldn't sign you in");
  await page.getByText("Forgot password?").click();
  // The portal sends a code by email now; it no longer tells the patient to ring the hospital for a new password.
  await expect(page.getByRole("heading", { level: 1, name: "Forgot your password?" })).toBeVisible();
  await expect(page.getByText("we'll send you a code")).toBeVisible();
  await check(page, "login-refused");
});

// Most patients in India have a mobile number and no e-mail address, and migration 0061 lets a portal credential be
// held by either. seed.py enrols Priya with a number and nothing else, so this is the only check that such a patient
// can get in at all: the portal has to send `phone` rather than `email`, and the backend has to accept it.
test("a patient with a mobile number and no email address can sign in", async ({ page }) => {
  await signIn(page, seed.phone_only);
  await h1(page, "Hello, Priya");
  // and the same number typed the way a patient would, without the country code and with a space in it
  await page.request.post("/portal/logout");
  await signIn(page, seed.phone_only.replace("+91", "").replace(/^(\d{5})/, "$1 "));
  await h1(page, "Hello, Priya");
  await check(page, "login-by-mobile-number");
});

test("every page for a patient with records", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  // Seven, because the seed gives Alex seven: the four it drives through the pipeline (Hereditary Cancer, Exome,
  // Pharmacogenomic, Cardiac) and three more for the other states (Carrier Screening, Metabolic, and a cancelled
  // Hearing Loss Panel). Counted in the database, not guessed. Keep this in step with scripts/dev-backend/seed.py.
  await expect(page.getByRole("list", { name: "Testing overview" })).toContainText("7 Total Tests");
  await expect(page.getByRole("list", { name: "Testing overview" })).toContainText("2 Reports Ready");
  await check(page, "dashboard");
  const narrow = page.viewportSize()!.width <= 896;
  await expect(page.getByRole("button", { name: "Menu" })).toBeVisible({ visible: narrow });

  await nav(page, "My Tests");
  await h1(page, "My tests & orders");
  await page.getByLabel("Status").selectOption("attention");
  await expect(page.getByRole("link", { name: "Metabolic Panel" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Cardiac Gene Panel" })).toHaveCount(0);
  await page.getByLabel("Status").selectOption("all");
  await check(page, "tests");

  await page.getByRole("link", { name: "Cardiac Gene Panel" }).click();
  await h1(page, "Cardiac Gene Panel");
  await expect(page.getByRole("list", { name: "Test progress" }).getByRole("listitem")).toHaveCount(6);
  await check(page, "test-detail");

  await nav(page, "Reports Archive");
  await h1(page, "Reports Archive");
  await check(page, "reports");

  await page.goto(`/app/portal/reports/${seed.alex.amendment_report_id}`);
  await h1(page, "Hereditary Cancer Panel report");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download report (PDF)" }).click()]);
  // The backend names the file (services/reports.ts takes the server's name): a patient downloads the sealed
  // plain-language summary, "genetic-report-summary-<date>.pdf". Either name is accepted, the date is the point.
  expect(download.suggestedFilename()).toMatch(/^genetic-report(-summary)?-\d{4}-\d{2}-\d{2}\.pdf$/);
  expect(readFileSync((await download.path())!).subarray(0, 5).toString()).toBe("%PDF-");
  await expect(page.getByText("Version 2 (this page)")).toBeVisible();
  await check(page, "report-amended");

  await page.goto(`/app/portal/reports/${seed.alex.withdrawn_report_id}`);
  await expect(page.getByRole("alert")).toContainText("Withdrawn");
  await check(page, "report-withdrawn");

  for (const [label, title] of [["Genetic Timeline", "Genetic Timeline"], ["Health Insights", "Health Insights"], ["Profile", "Profile"], ["Privacy & consent", "Privacy & consent"], ["Settings", "Settings"]]) {
    await nav(page, label);
    await h1(page, title);
    await check(page, title.toLowerCase().replace(/[^a-z]+/g, "-"));
  }

  // nothing about the patient or the session is kept in the browser's storage or readable by script
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
});

test("empty states for a patient with nothing yet", async ({ page }) => {
  await signIn(page, "blair@example.test");
  await expect(page.getByRole("heading", { name: "No tests yet" })).toBeVisible();
  await check(page, "empty-dashboard");
  await nav(page, "Reports Archive");
  await expect(page.getByRole("heading", { name: "No reports yet" })).toBeVisible();
});

test("an address at two hospitals asks which one", async ({ page }) => {
  await signIn(page, "sam@example.test");
  await expect(page.getByRole("radio")).toHaveCount(2);
  await check(page, "login-choose-hospital");
  await page.getByLabel("Hawkins Hospital").check();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await h1(page, "Hello, Sam");
  await expect(page.getByRole("link", { name: /Southern Panel/ }).first()).toBeVisible();
});

test("another patient's report is not available and the session stays", async ({ page }) => {
  await signIn(page, "blair@example.test");
  await h1(page, /Hello/);
  await page.goto(`/app/portal/reports/${seed.alex.amendment_report_id}`);
  await h1(page, "Report not available");
  // still signed in (the menu is collapsed on small screens)
  await accountMenu(page);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(page.getByText("Hereditary")).toHaveCount(0);
});

test("service failure shows an error that can be retried", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  await page.route("**/portal/me/reports", (r) => r.fulfill({ status: 500, body: "Traceback: internal" }));
  await nav(page, "Reports Archive");
  await h1(page, "Reports Archive"); // the dashboard being left has alerts of its own
  await expect(page.getByRole("alert")).toContainText("having a problem");
  await expect(page.getByText("Traceback")).toHaveCount(0);
  await check(page, "error");
  await page.unroute("**/portal/me/reports");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: /report$/ }).first()).toBeVisible();
});

test("an assigned password must be replaced first", async ({ page }) => {
  await signIn(page, "casey@example.test", seed.temporary_password);
  await h1(page, "Choose a new password");
  await page.goto("/app/portal/reports");
  await h1(page, "Choose a new password");
  await check(page, "forced-password-change");
});

test("session expiry, sign-out confirmation and Back after sign-out", async ({ page, context }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  await context.clearCookies();
  await nav(page, "Genetic Timeline");
  await expect(page.getByText("Your session has expired")).toBeVisible();

  await signIn(page);
  await h1(page, /Hello|Timeline/);
  await accountMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign out?" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await accountMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("You have signed out.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.getByText("You have signed out.")).toHaveCount(0); // said once, about that event only
  await page.goBack();
  await h1(page, "Sign in to your account");
  await expect(page.getByText("Alex Synthetic")).toHaveCount(0);
});

test("keyboard: skip link and visible focus", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  await page.reload();
  await h1(page, "Hello, Alex");
  await expect(page.getByRole("list", { name: "Testing overview" })).toBeVisible();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe("none");
});

test("small phone width: nothing scrolls sideways, and the menu opens, closes and navigates", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page);
  await h1(page, "Hello, Alex");
  await check(page, "dashboard-320");
  const menu = page.getByRole("button", { name: "Menu" });
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await check(page, "menu-320");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toBeFocused();
  for (const [label, title] of [["My Tests", "My tests & orders"], ["Reports Archive", "Reports Archive"], ["Genetic Timeline", "Genetic Timeline"], ["Privacy & Consent", "Privacy & consent"], ["Settings", "Settings"], ["Support", "Support"]]) {
    await nav(page, label);
    await h1(page, title);
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await check(page, `${label.toLowerCase().replace(/[^a-z]+/g, "-")}-320`);
  }
});

test("every warning on the dashboard leads to its own record", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  const links = page.getByRole("region", { name: /Needs your attention/ }).getByRole("link");
  await expect(links).toHaveCount(3);
  const targets = await links.evaluateAll((all) => all.map((a) => a.getAttribute("href")!));
  expect(new Set(targets).size).toBe(3);
  for (const target of targets) {
    await page.goto(target);
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/not found|not available/i);
  }
});

test("clicking every test and report link opens a page", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  for (const [list, title, section] of [["My Tests", "My tests & orders", "tests"], ["Reports Archive", "Reports Archive", "reports"]]) {
    await nav(page, list);
    await h1(page, title);
    const links = page.getByRole("main").locator(`a[href^="/app/portal/${section}/"]`);
    await expect(links.first()).toBeVisible();
    const count = await links.count();
    for (let i = 0; i < count; i++) {
      // clicked, not typed into the address bar: this is what fetches the page's code
      const href = await links.nth(i).getAttribute("href");
      await links.nth(i).click();
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await nav(page, list);
      await h1(page, title);
    }
  }
});

test("a page whose code cannot be fetched says so instead of going blank", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  await page.route("**/assets/TestDetail-*.js", (r) => r.abort());
  await nav(page, "My Tests");
  await page.getByRole("link", { name: "Hearing Loss Panel" }).click();
  await expect(page.getByRole("alert")).toContainText("This page couldn't be opened");
  await check(page, "page-failed");
  await nav(page, "Reports Archive"); // the rest of the portal still works
  await h1(page, "Reports Archive");
  await page.unroute("**/assets/TestDetail-*.js");
  await nav(page, "My Tests");
  await page.getByRole("link", { name: "Hearing Loss Panel" }).click();
  await page.getByRole("button", { name: "Reload the page" }).click();
  await h1(page, "Hearing Loss Panel");
  problems = []; // the failure was the point of this test, and the browser reports it
});

test("sign-in shows the wordmark beside the card, writes it once, and respects reduced motion", async ({ page }) => {
  const unwritten = () => page.locator(".gfp-ink path").evaluateAll((all) => all.filter((p) => getComputedStyle(p).visibility !== "visible" || Math.abs(parseFloat(getComputedStyle(p).strokeDashoffset)) > 0.01).length);
  await page.goto("/app/portal/login");
  const title = page.getByRole("img", { name: "MY GE FILE" });
  await expect(title).toBeVisible();
  await expect(page.getByText("Your genetic tests and reports, in one place.")).toBeVisible();
  await expect.poll(unwritten, { timeout: 6000 }).toBe(0);
  await page.waitForTimeout(4500);
  expect(await unwritten()).toBe(0); // it settles; it does not start again

  const box = (await title.boundingBox())!;
  const card = (await page.locator(".auth-card").boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(box.width / box.height).toBeCloseTo(656 / 160, 1); // never stretched
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  if (width >= 960) expect(box.x + box.width).toBeLessThan(card.x); // beside the card
  else expect(box.y + box.height).toBeLessThan(card.y); // above it
  await expect(page.locator(".logo")).toHaveCount(0);
  await check(page, "login-wordmark");

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(title).toBeVisible();
  expect(await unwritten()).toBe(0);
});

test("the sign-in background is decoration: genetic letters that never touch the content, still when motion is reduced", async ({ page }) => {
  await page.goto("/app/portal/login");
  const backdrop = page.locator(".gencode");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await expect(page.locator(".auth-card .notice")).toHaveCount(0); // a fresh visit reports nothing
  await expect(backdrop).toHaveAttribute("aria-hidden", "true");
  expect(await backdrop.evaluate((el) => [getComputedStyle(el).pointerEvents, getComputedStyle(el).zIndex])).toEqual(["none", "-1"]);
  expect(await backdrop.locator("span").evaluateAll((all) => all.every((s) => /^[ATGC\n]+$/.test(s.getAttribute("data-run") ?? "")))).toBe(true);
  await expect(backdrop).toHaveText(""); // decoration only: nothing in it is text on the page
  await expect(page.locator(".helix, .ribbon")).toHaveCount(0);

  const overlaps = () => page.evaluate(() => {
    const content = [...document.querySelectorAll(".login-brand > *, .auth-card")].map((e) => e.getBoundingClientRect());
    const shown = [...document.querySelectorAll(".gencode span")].filter((e) => getComputedStyle(e).visibility === "visible").map((e) => e.getBoundingClientRect());
    return { shown: shown.length, touching: shown.filter((r) => content.some((c) => r.left < c.right && r.right > c.left && r.top < c.bottom && r.bottom > c.top)).length };
  });
  await expect.poll(async () => (await overlaps()).touching).toBe(0); // runs are re-checked as the card settles
  const fresh = await overlaps();
  // Some decoration survives: the backdrop is never blank. The floor is 1 on a phone, not a count of runs -- keeping
  // clear of the wordmark, the tagline, the card and of other runs comes first (GeneticBackdrop.tsx), and on a 412px
  // phone the card leaves room for only a couple. What matters on every screen is `touching`, asserted above and again
  // once the card grows.
  expect(fresh.shown).toBeGreaterThanOrEqual(page.viewportSize()!.width < 600 ? 1 : 20);
  await page.getByRole("button", { name: "Sign in" }).click(); // an empty submit makes the card taller
  await expect(page.getByRole("alert")).toBeVisible();
  await expect.poll(async () => (await overlaps()).touching).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  expect(await backdrop.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => backdrop.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
});

test("no unsupported sign-in provider is offered, and the password can be shown and hidden", async ({ page }) => {
  await page.goto("/app/portal/login");
  await expect(page.getByText(/Google|Microsoft/)).toHaveCount(0);
  await expect(page.getByText("Remember me")).toHaveCount(0);
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("typed words");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
});

test("health insights counts the patient's own records and leads to the timeline", async ({ page }) => {
  await signIn(page);
  await h1(page, /Hello/);
  await nav(page, "Health Insights");
  await h1(page, "Health Insights");
  await expect(page.getByRole("heading", { name: "At a glance" })).toBeVisible();
  await expect(page.getByText(/not a statement about your health/)).toBeVisible();
  await check(page, "trends-overview");
  await page.getByRole("link", { name: "timeline", exact: true }).click();
  await h1(page, "Genetic Timeline");
});

test("the welcome page leads to sign-in, get-started to the hospitals, and to support, and invents nothing", async ({ page }) => {
  const patientCalls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/portal/me/")) patientCalls.push(r.url()); });
  await page.goto("/app/");
  await expect(page.getByRole("heading", { level: 1, name: "MY GE FILE" })).toBeVisible();
  await expect(page.getByText("Your genetic tests and reports, in one place.")).toBeVisible();
  await expect.poll(() => page.locator(".gfp-ink path").evaluateAll((all) => all.filter((p) => getComputedStyle(p).visibility !== "visible" || Math.abs(parseFloat(getComputedStyle(p).strokeDashoffset)) > 0.01).length), { timeout: 6000 }).toBe(0);
  await check(page, "welcome");

  await page.getByRole("link", { name: "Get Started" }).click();
  await h1(page, "Choose your healthcare provider");
  await expect(page.getByText("Online registration is not available yet.")).toBeVisible();
  await expect(page.locator('input:not([type="search"])')).toHaveCount(0); // nothing is collected that could not be used
  await check(page, "get-started");

  await page.getByRole("link", { name: "Need help?" }).click();
  await h1(page, "Support");
  await expect(page.locator('a[href^="tel:"], a[href^="mailto:"]')).toHaveCount(0); // no hospital is known yet
  await check(page, "support");

  await page.getByRole("link", { name: "Sign In" }).click();
  await h1(page, "Sign in to your account");
  expect(patientCalls).toEqual([]);

  await signIn(page);
  await h1(page, /Hello/);
  await page.goto("/app/");
  await h1(page, /Hello/); // a signed-in patient goes to the dashboard
});

test("support shows the signed-in patient's own hospital contacts and books nothing", async ({ page }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  await nav(page, "Support");
  await h1(page, "Support");
  await expect(page.getByText("Not sure which test is right for you?")).toBeVisible();
  await expect(page.getByRole("link", { name: "Call your hospital" })).toHaveAttribute("href", "tel:+00000000100");
  await expect(page.getByRole("link", { name: "Email your hospital" })).toHaveAttribute("href", "mailto:records@north.example.test");
  await expect(page.getByRole("button", { name: "Book a doctor appointment" })).toBeDisabled();
  await check(page, "portal-support");
});

test("the hospital directory is open to anyone, searches, and reads no patient data", async ({ page }) => {
  const patientCalls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/portal/me/")) patientCalls.push(r.url()); });
  await page.goto("/app/get-started"); // the old address still arrives
  await h1(page, "Choose your healthcare provider");
  await expect(page.getByRole("link", { name: "Hawkins Hospital" })).toBeVisible();
  await expect(page.getByText("Synthetic test hospital")).toHaveCount(2);
  await check(page, "hospitals");

  await page.getByLabel("City", { exact: true }).selectOption("Southport");
  await expect(page.getByRole("link", { name: "GEPER Lab" })).toHaveCount(0);
  await page.getByLabel("City", { exact: true }).selectOption("");
  await page.getByLabel("Hospital name or city").fill("nowhere at all");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("No hospitals match your search")).toBeVisible();
  await check(page, "hospitals-no-match");
  await page.getByRole("button", { name: "Clear search" }).click();

  await page.getByRole("link", { name: "GEPER Lab" }).click();
  await h1(page, "GEPER Lab");
  await expect(page.getByRole("link", { name: "Call", exact: true })).toHaveAttribute("href", "tel:+00000000100");
  await expect(page.getByText("Details last confirmed on")).toBeVisible();
  await check(page, "hospital-detail");
  expect(patientCalls).toEqual([]);

  await page.goto("/app/hospitals/00000000-0000-4000-8000-000000000000");
  await h1(page, "This hospital is not listed");
  await signIn(page);
  await h1(page, /Hello/);
  await page.goto("/app/hospitals");
  await expect(page.getByRole("link", { name: "Back to your portal" })).toBeVisible();
});

test("instant appointment matches the wanted time with the hospital's hours and gives a reference code", async ({ page }) => {
  const patientCalls: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/portal/me/")) patientCalls.push(r.url()); });
  await page.goto("/app/hospitals");
  await page.getByRole("link", { name: "GEPER Lab" }).click();
  await expect(page.getByRole("link", { name: /Website/ })).toHaveCount(0);
  await page.getByRole("link", { name: "Book instant appointment" }).click();
  await h1(page, "Genetic consultation appointment");
  await expect(page.getByText("Hospital time: India Standard Time")).toBeVisible();

  // 08:00 is before opening on every day, so the closest free times are offered
  await page.getByLabel("Preferred date").fill(new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10));
  await page.getByLabel("Preferred time").fill("08:00");
  await page.getByRole("button", { name: "Check availability" }).click();
  await expect(page.getByText("That time is not available.")).toBeVisible();
  await page.getByRole("radio").first().check();
  await page.getByLabel("Your name").fill("Synthetic Visitor");
  await page.getByLabel("Phone number").fill(`+00${Date.now()}`); // a new number each run: one number may hold only a few times
  await page.getByRole("checkbox").check();
  await check(page, "appointment-form");
  await page.getByRole("button", { name: "Book appointment" }).click();
  await expect(page.getByRole("heading", { name: "Your appointment is booked" })).toBeVisible();
  await expect(page.locator(".booking-reference")).toHaveText(/^MGF-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await expect(page.getByText("We are sending your request to the hospital.")).toBeVisible();
  await check(page, "appointment-booked");
  expect(patientCalls).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test("SOMA hands over a report, lists tests and books with a doctor, without the model", async ({ page, context }) => {
  await signIn(page);
  await h1(page, "Hello, Alex");
  const card = page.getByRole("region", { name: "SOMA" });
  const ask = async (text: string) => { await card.getByLabel("Ask SOMA a question").fill(text); await card.getByRole("button", { name: "Ask SOMA", exact: true }).click(); };

  await ask("Where is my report?");
  const download = page.waitForEvent("download");
  await card.getByRole("button", { name: "Download report (PDF)" }).first().click(); // SOMA offers each ready report
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  await check(page, "soma-report");

  await ask("I am confused which test to take");
  await expect(card.getByText(/Carrier Screening/)).toBeVisible();
  await check(page, "soma-tests");

  await ask("Show me the booking form for Dr Rohan");
  await expect(card.getByText("Tuesday 14:00 to 17:00")).toBeVisible();
  await card.locator("input[name=soma-slot]").first().check();
  await card.getByLabel("Phone number").fill(`+00${Date.now()}`);
  await card.getByLabel(/Share these details/).check();
  await check(page, "soma-booking");
  await card.getByRole("button", { name: "Confirm booking" }).click();
  await expect(card.locator(".booking-reference")).toHaveText(/^MGF-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  await check(page, "soma-booked");
  // A booking made while SIGNED IN is remembered on this device, which is how the appointment bell can remind the
  // patient and how SOMA answers "when is my appointment?". This used to assert that nothing at all was kept, which was
  // simply untrue of a signed-in booking -- it asserts what the portal does, and what it must not do:
  //   - nothing in sessionStorage, and nothing in localStorage but the appointments this patient booked;
  //   - all of it gone the moment the session ENDS, expiry included, not only on a deliberate sign-out (QA2-04, QA2-05).
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual(["soma-appointments"]);

  await context.clearCookies(); // the session ends under the patient, as a timeout does
  await ask("Where is my report?"); // the next request SOMA makes comes back 401, and the portal ends the session
  await expect(page.getByText("Your session has expired")).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test("no staff area exists", async ({ page }) => {
  for (const path of ["/app/hospital", "/app/login", "/app/admin"]) {
    await page.goto(path);
    await h1(page, "Sign in to your account");
    await expect(page.getByText(/staff|hospital sign|administrator/i)).toHaveCount(0);
  }
});
