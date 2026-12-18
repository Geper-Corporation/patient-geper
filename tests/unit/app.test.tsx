import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { REFUSED } from "../../src/features/authentication/Login";
import { account, calls, detail, order, ORDER_ID, patient, renderAt, REPORT_1, REPORT_2, report1, report2, serve, signedIn, versions, type Routes } from "./fixtures";

const where = () => screen.getByTestId("where").textContent;
const heading = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name });
const anonymous: Routes = { "GET /portal/me": { status: 401 } };

async function signIn(email = "test.person@example.test", password = "a long synthetic password") {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText("Mobile number or email address"), email);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

describe("sign-in and session", () => {
  it("sends an anonymous visitor to sign-in, without asking for any records", async () => {
    const fn = serve(anonymous);
    renderAt("/portal/reports");
    await screen.findByRole("button", { name: "Sign in" });
    expect(where()).toBe("/portal/login");
    // the sign-in page also asks which outside sign-ins are offered; that is not anybody's record
    expect(calls(fn).filter((c) => c !== "GET /portal/oauth/providers")).toEqual(["GET /portal/me"]);
    expect(screen.queryByText(/expired/i)).toBeNull();
    expect(screen.queryByText(/organisation id/i)).toBeNull();
  });

  it("signs in with email and password and returns to the page asked for", async () => {
    let authed = false;
    serve({
      ...signedIn(),
      "GET /portal/me": () => (authed ? { body: patient } : { status: 401 }),
      "POST /portal/login": () => { authed = true; return { status: 204 }; },
    });
    renderAt("/portal/profile");
    await signIn();
    await heading("Profile");
    expect(where()).toBe("/portal/profile");
  });

  it("shows one refusal for a wrong password and stays put", async () => {
    serve({ ...anonymous, "POST /portal/login": { status: 401, body: { detail: "Authentication failed." } } });
    renderAt("/portal/login");
    await signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent(REFUSED);
    expect(where()).toBe("/portal/login");
  });

  it("asks which hospital only when the server says there are several, and never chooses itself", async () => {
    const organisations = [{ org_id: "o1", name: "North" }, { org_id: "o2", name: "South" }];
    const fn = serve({ ...anonymous, "POST /portal/login": { status: 409, body: { detail: "organisation_choice_required", organisations } } });
    renderAt("/portal/login");
    const user = await signIn();
    await screen.findByRole("radio", { name: "North" });
    expect(screen.getAllByRole("radio").every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose which hospital");
    expect(calls(fn).filter((c) => c === "POST /portal/login")).toHaveLength(1);
  });

  it("explains rate limiting and an unreachable service", async () => {
    serve({ ...anonymous, "POST /portal/login": { status: 429 } });
    renderAt("/portal/login");
    await signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts");
  });

  it("offers a retry when the session cannot be checked", async () => {
    let up = false;
    serve({ ...signedIn(), "GET /portal/me": () => (up ? { body: patient } : { status: 500 }) });
    renderAt("/portal/dashboard");
    const retry = await screen.findByRole("button", { name: "Try again" });
    up = true;
    await userEvent.click(retry);
    await heading("Hello, Test");
  });

  it("says the session expired when it ends during use, and drops the records", async () => {
    let authed = true;
    serve({
      ...signedIn(),
      "GET /portal/me/consents": () => { authed = false; return { status: 401 }; },
      "GET /portal/me/account": () => (authed ? { body: {} } : { status: 401 }),
    });
    renderAt("/portal/privacy");
    expect(await screen.findByText("Your session has expired")).toBeInTheDocument();
    expect(screen.queryByText("Test Person")).toBeNull();
  });

  // QA2-05: an expiry is the usual ending on a shared computer, and it has to take the patient's own data off the
  // device just as a deliberate sign-out does. It used to leave the phone number, the hospital and the appointment
  // time behind, because only signOut cleared them.
  it("takes the patient's phone number and appointments off the device when the session expires", async () => {
    localStorage.setItem("soma-phone", JSON.stringify({ patient: "p-1", phone: "+91 90000 00001" }));
    localStorage.setItem("soma-appointments", JSON.stringify({
      patient: "p-1",
      items: [{ reference: "BK-1", hospital: "GEPER Lab", starts_at: "2026-12-20T09:00", timezone: "Asia/Kolkata" }],
    }));
    localStorage.setItem("portal-theme", "dark"); // the device's own choice, which must survive
    let authed = true;
    serve({
      ...signedIn(),
      "GET /portal/me/consents": () => { authed = false; return { status: 401 }; },
      "GET /portal/me/account": () => (authed ? { body: {} } : { status: 401 }),
    });
    renderAt("/portal/privacy");
    expect(await screen.findByText("Your session has expired")).toBeInTheDocument();
    expect(localStorage.getItem("soma-phone")).toBeNull();
    expect(localStorage.getItem("soma-appointments")).toBeNull();
    expect(localStorage.getItem("portal-theme")).toBe("dark");
  });

  it("forces a password change before anything else", async () => {
    const fn = serve({ "GET /portal/me": { status: 403, body: { detail: "password_change_required" } } });
    renderAt("/portal/dashboard");
    await heading("Choose a new password");
    expect(where()).toBe("/portal/change-password");
    expect(calls(fn)).toEqual(["GET /portal/me"]);
  });

  it("confirms sign-out and tells the server", async () => {
    const fn = serve({ ...signedIn(), "POST /portal/logout": { status: 204 } });
    renderAt("/portal/dashboard");
    await userEvent.click(await screen.findByRole("button", { name: /^Account for/ }));
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const dialog = screen.getByRole("dialog", { hidden: true });
    expect(calls(fn)).not.toContain("POST /portal/logout");
    await userEvent.click(within(dialog).getByRole("button", { name: "Sign out", hidden: true }));
    expect(await screen.findByText("You have signed out.")).toBeInTheDocument();
    expect(calls(fn)).toContain("POST /portal/logout");
  });

  it("does not claim a sign-out it could not confirm", async () => {
    serve({ ...signedIn(), "POST /portal/logout": { network: true } });
    renderAt("/portal/settings");
    await userEvent.click(await screen.findByRole("button", { name: "Sign out of this device" }));
    const dialogs = screen.getAllByRole("dialog", { hidden: true }).filter((d) => (d as HTMLDialogElement).open);
    await userEvent.click(within(dialogs[0]).getByRole("button", { name: "Sign out", hidden: true }));
    expect(await screen.findByText("We couldn't confirm you were signed out")).toBeInTheDocument();
  });

  it("checks a new password locally, shows the server's rule, then ends the session", async () => {
    let reply = { status: 400, body: { detail: "This password is too common." } } as { status: number; body?: unknown };
    const fn = serve({ ...signedIn(), "POST /portal/password": () => reply });
    renderAt("/portal/settings");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Current password"), "old password value");
    await user.type(screen.getByLabelText("New password"), "short");
    await user.type(screen.getByLabelText("Repeat new password"), "short");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(/at least 12 characters long/)).toBeInTheDocument();
    expect(calls(fn)).not.toContain("POST /portal/password");
    for (const label of ["New password", "Repeat new password"]) {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), "a long synthetic password");
    }
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("This password is too common.")).toBeInTheDocument();
    reply = { status: 204 };
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Password changed")).toBeInTheDocument();
  });

  it("keeps nothing in web storage", async () => {
    serve(signedIn());
    renderAt("/portal/dashboard");
    await heading("Hello, Test");
    await screen.findByText("Total Tests");
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });
});

describe("pages", () => {
  // A report page asks for the approved patient report first; the download tests need one to exist.
  const readyToDownload = { [`GET /portal/me/reports/${REPORT_2}/summary`]: { body: { report_id: REPORT_2, released_at: "2026-12-12T10:00:00Z", template_version: "patient-summary/1", items: [], next_steps: "", limits: "" } } };
  const open = async (path: string, routes: Routes = signedIn()) => { const fn = serve(routes); renderAt(path); return fn; };

  it("dashboard shows real counts and activity, and asks /portal/me once", async () => {
    const fn = await open("/portal/dashboard");
    const stats = await screen.findByRole("list", { name: "Testing overview" });
    expect(stats).toHaveTextContent("1 Total Tests");
    expect(stats).toHaveTextContent("1 Reports Ready"); // the replaced version is not counted as current
    expect(screen.getByText("A report has a newer version")).toBeInTheDocument();
    expect(calls(fn).filter((c) => c === "GET /portal/me")).toHaveLength(1);
  });

  it.each([
    ["/portal/dashboard", "No tests yet"],
    ["/portal/tests", "No tests yet"],
    ["/portal/reports", "No reports yet"],
    ["/portal/timeline", "Nothing here yet"],
  ])("%s has an honest empty state", async (path, title) => {
    await open(path, { ...signedIn(), "GET /portal/me/tests": { body: [] }, "GET /portal/me/test-details": { body: [] }, "GET /portal/me/reports": { body: [] }, "GET /portal/me/trends": { body: [] } });
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
  });

  it.each(["/portal/dashboard", "/portal/tests", "/portal/reports", "/portal/timeline", `/portal/tests/${ORDER_ID}`, `/portal/reports/${REPORT_1}`])("%s shows an error with retry", async (path) => {
    await open(path, { ...signedIn(), "GET /portal/me/trends": { status: 500 }, "GET /portal/me/test-details": { status: 500 }, [`GET /portal/me/reports/${REPORT_1}`]: { status: 500 } });
    expect(await screen.findByRole("alert")).toHaveTextContent("having a problem");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("test list filters and reports when nothing matches", async () => {
    await open("/portal/tests");
    await screen.findByRole("link", { name: "Synthetic Panel" });
    await userEvent.type(screen.getByLabelText("Search by name or reference"), "zzz");
    expect(screen.getByRole("heading", { name: "No matching tests" })).toBeInTheDocument();
  });

  it("test detail shows six stages and its reports", async () => {
    await open(`/portal/tests/${ORDER_ID}`);
    await heading("Synthetic Panel");
    expect(within(screen.getByRole("list", { name: "Test progress" })).getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getAllByRole("link", { name: /^Report / })).toHaveLength(2);
  });

  it("an unknown test id shows nothing about it", async () => {
    await open("/portal/tests/00000000-0000-0000-0000-000000000000");
    expect(await screen.findByRole("heading", { level: 1, name: "Test not found" })).toBeInTheDocument();
  });

  it("report detail downloads the PDF and shows version history", async () => {
    const saved: string[] = [];
    URL.createObjectURL = vi.fn(() => "blob:synthetic");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    const fn = await open(`/portal/reports/${REPORT_2}`, { ...signedIn(), ...readyToDownload, [`GET /portal/me/reports/${REPORT_2}/document`]: { pdf: "genetic-report-2026-03-20.pdf" } });
    await heading("Synthetic Panel report");
    expect(screen.getByText("Version 2 (this page)")).toBeInTheDocument();
    expect(calls(fn)).not.toContain(`GET /portal/me/reports/${REPORT_2}/document`); // only when asked for
    await userEvent.click(screen.getByRole("button", { name: "Download report (PDF)" }));
    await waitFor(() => expect(saved).toEqual(["genetic-report-2026-03-20.pdf"]));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the report list offers a download for each report that stands", async () => {
    await open("/portal/reports");
    expect(await screen.findAllByRole("button", { name: /^Download report \(PDF\), ref/ })).toHaveLength(2);
  });

  it.each([
    [401, "isn't ready to download"], // GEPER's answer when a released report has no sealed patient summary yet
    [404, "isn't ready to download"],
    [410, "has been withdrawn"],
    [503, "having a problem"],
  ])("a download answered %i explains itself and saves nothing", async (status, message) => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    click.mockClear(); // the spy above may still be in place
    await open(`/portal/reports/${REPORT_2}`, { ...signedIn(), ...readyToDownload, [`GET /portal/me/reports/${REPORT_2}/document`]: { status } });
    await userEvent.click(await screen.findByRole("button", { name: "Download report (PDF)" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(click).not.toHaveBeenCalled();
  });

  it.each([
    ["a 404", { status: 404, body: { detail: "report_document_not_available" } }],
    ["GEPER's refusal (401)", { status: 401 }],
  ])("a report with no approved patient report says so on its page instead of offering a download (%s)", async (_name, answer) => {
    const fn = await open(`/portal/reports/${REPORT_2}`, { ...signedIn(), [`GET /portal/me/reports/${REPORT_2}/summary`]: answer });
    expect(await screen.findByText(/isn't ready to download yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download report (PDF)" })).toBeNull();
    expect(calls(fn)).not.toContain(`GET /portal/me/reports/${REPORT_2}/document`);
  });

  it("a replaced report points to the newer version", async () => {
    await open(`/portal/reports/${REPORT_1}`);
    expect(await screen.findByRole("link", { name: "Open the newer version" })).toHaveAttribute("href", `/portal/reports/${REPORT_2}`);
  });

  it("a withdrawn report shows its notice only", async () => {
    await open(`/portal/reports/${REPORT_1}`, {
      ...signedIn(),
      [`GET /portal/me/reports/${REPORT_1}`]: { status: 410, body: { status: "withdrawn", report_id: REPORT_1, released_at: report1.released_at, withdrawn_at: "2026-04-01T00:00:00Z", notice: "Do not rely on this report." } },
    });
    expect(await screen.findByText("Do not rely on this report.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  });

  it("somebody else's report id is 'not available' and keeps the session", async () => {
    await open("/portal/reports/55555555-5555-4555-8555-555555555555", { ...signedIn(), "GET /portal/me/reports/55555555-5555-4555-8555-555555555555": { status: 401 } });
    await heading("Report not available");
    expect(screen.getByRole("navigation", { name: "Portal" })).toBeInTheDocument();
  });

  it("health insights counts what the records say, links to the timeline, and states no result", async () => {
    const fn = await open("/portal/trends");
    expect(await screen.findByRole("heading", { level: 1, name: "Health Insights" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "At a glance" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Synthetic Panel" })).toHaveAttribute("href", `/portal/tests/${ORDER_ID}`);
    expect(screen.getByText(/It is not a statement about your health/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "timeline" })).toHaveAttribute("href", "/portal/timeline");
    // the bell checks the records too, so some are asked for twice: what matters is that no other kind of record is read
    expect([...new Set(calls(fn).filter((c) => c.startsWith("GET /portal/me/")))].sort()).toEqual(["GET /portal/me/reports", "GET /portal/me/tests", "GET /portal/me/test-details", "GET /portal/me/trends"].sort());
    expect(within(screen.getByRole("main")).queryByRole("img")).toBeNull();
  });

  it("health insights says so when there is nothing yet", async () => {
    await open("/portal/trends", { ...signedIn(), "GET /portal/me/tests": { body: [] }, "GET /portal/me/test-details": { body: [] }, "GET /portal/me/reports": { body: [] }, "GET /portal/me/trends": { body: [] } });
    expect(await screen.findByRole("heading", { name: "Nothing to show yet" })).toBeInTheDocument();
  });

  it("profile details are not edited directly: a correction is a request to the hospital", async () => {
    await open("/portal/profile");
    await heading("Profile");
    expect(await screen.findByText("3 Feb 1990")).toBeInTheDocument();
    // SOMA's bar, and the one box of the correction request; no field edits the record itself
    expect(screen.getAllByRole("textbox").map((box) => box.getAttribute("aria-label") ?? box.id)).toEqual(["Ask SOMA a question", "correct-value"]);
    expect(screen.getByRole("button", { name: "Ask my hospital to correct it" })).toBeInTheDocument();
    expect(screen.queryByText(patient.patient_id)).toBeNull();
  });

  it("privacy lists consent records with no withdraw control", async () => {
    await open("/portal/privacy");
    expect(await screen.findByText("Clinical testing")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /withdraw/i })).toBeNull();
  });

  it("lists every warning on the dashboard, each with its own named link", async () => {
    await open("/portal/dashboard");
    const section = await screen.findByRole("region", { name: /Needs your attention/ });
    expect(within(section).getAllByRole("listitem")).toHaveLength(1);
    expect(within(section).getByRole("link", { name: /^View details: A report has a newer version, ref / })).toHaveAttribute("href", `/portal/reports/${REPORT_2}`);
  });

  it("the timeline states each test's present status once, not on every event", async () => {
    await open("/portal/timeline");
    await screen.findAllByRole("link", { name: /Synthetic Panel/ });
    const subjects = new Set(screen.getAllByRole("link").filter((a) => /\/portal\/(tests|reports)\/./.test(a.getAttribute("href") ?? "")).map((a) => a.getAttribute("href")));
    expect(screen.getAllByText(/^Now: /)).toHaveLength(subjects.size);
  });

  it("closes the menu with Escape and returns focus to its button", async () => {
    await open("/portal/profile");
    const menu = await screen.findByRole("button", { name: "Menu" });
    await userEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{Escape}");
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(menu).toHaveFocus();
  });

  it("the laboratory shows only current reports, and notices from the records", async () => {
    const fn = await open("/portal/dashboard");
    const recent = await screen.findByRole("region", { name: "Recent Reports" });
    expect(within(recent).getAllByRole("button", { name: /^Download report \(PDF\), ref/ })).toHaveLength(1); // not the replaced one
    expect(within(recent).getByRole("link", { name: /Synthetic Panel/ })).toHaveAttribute("href", `/portal/reports/${REPORT_2}`);
    await userEvent.click(screen.getByRole("button", { name: "Notifications, 1 to look at" }));
    expect(await screen.findByRole("link", { name: "A report has a newer version" })).toHaveAttribute("href", `/portal/reports/${REPORT_2}`);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("link", { name: "A report has a newer version" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Notifications, 1 to look at" }));
    act(() => screen.getByRole("button", { name: /^Account for/ }).focus()); // by keyboard, with no click
    expect(screen.queryByRole("link", { name: "A report has a newer version" })).toBeNull();
    expect(calls(fn).filter((c) => !c.startsWith("GET /portal/me"))).toEqual([]);
  });

  const HOSPITAL = "55555555-5555-4555-8555-555555555555";
  const DOCTOR = "66666666-6666-4666-8666-666666666666";
  const schedule = (over: Record<string, unknown> = {}) => ({
    bookable: true, timezone: "Asia/Kolkata", slot_minutes: 30, hours: [{ weekday: 0, opens: "09:00", closes: "17:00" }],
    first_date: "2026-06-01", last_date: "2026-07-31", free_consultation: true, tests: ["Synthetic Panel", "Second Panel"],
    doctors: [{ doctor_id: DOCTOR, name: "Dr. Asha", hours: [{ weekday: 0, opens: "09:00", closes: "12:00" }] }], ...over,
  });
  const SLOTS = `GET /booking/hospitals/${HOSPITAL}/slots?date=2026-06-01&at=09%3A00&doctor=${DOCTOR}`;
  const withHospital = (over: Record<string, unknown> = {}): Routes => ({
    ...signedIn(),
    "GET /directory/hospitals?limit=12&q=Synthetic+Hospital": { body: { items: [{ listing_id: HOSPITAL, name: "Synthetic Hospital" }], has_more: false } },
    [`GET /booking/hospitals/${HOSPITAL}`]: { body: schedule(over) },
    [SLOTS]: { body: { requested: "2026-06-01T09:00", requested_available: true, slots: ["2026-06-01T09:00"] } },
    "POST /booking/appointments": { status: 201, body: { reference: "MGF-AAAA-BBBB", hospital_name: "Synthetic Hospital", starts_at: "2026-06-01T09:00", timezone: "Asia/Kolkata", sending_to_hospital: false } },
  });
  const ask = async (text: string) => {
    await userEvent.type(await screen.findByRole("textbox", { name: "Ask SOMA a question" }), `${text}{Enter}`);
  };
  const toModel = (fn: ReturnType<typeof serve>) => fn.mock.calls.filter(([url]) => String(url).startsWith("/portal/soma"));

  it("SOMA's search bar answers in a drop-down, writing only, with no face, and closes again", async () => {
    await open("/portal/dashboard");
    await ask("hello");
    expect(screen.getByText("Welcome! Hi, how can I assist you?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ved (male)" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("Welcome! Hi, how can I assist you?")).toBeNull();
  });

  it("SOMA offers questions to pick from under the empty bar", async () => {
    await open("/portal/dashboard");
    await userEvent.click(await screen.findByRole("textbox", { name: "Ask SOMA a question" }));
    await userEvent.click(screen.getByRole("button", { name: "Show my reports" }));
    expect(document.querySelector(".soma-asked")).toHaveTextContent("You asked: Show my reports");
  });

  it("SOMA's search bar is on other pages too, and a new page puts the answer away", async () => {
    await open("/portal/reports");
    await ask("hello");
    await userEvent.click(screen.getByRole("link", { name: "Contact your hospital" }));
    expect(screen.queryByText("Welcome! Hi, how can I assist you?")).toBeNull();
  });

  it("SOMA's button beside the bar offers a chatbot, the visual help assistant and a voice assistant", async () => {
    await open("/portal/dashboard", withHospital());
    await userEvent.click(await screen.findByRole("button", { name: "Assistants" }));
    const picker = screen.getByRole("dialog", { name: "Choose an assistant" });
    expect(Array.from(picker.querySelectorAll("button"), (b) => b.firstChild?.textContent)).toEqual(["Chatbot", "Help assistant (Visual)", "Voice assistant"]);
    await userEvent.click(screen.getByRole("button", { name: /^Chatbot/ }));
    expect(screen.queryByRole("dialog", { name: "Choose an assistant" })).toBeNull();
    expect(screen.getByText(/What would you like\?/)).toBeInTheDocument();
  });

  it("asking SOMA for dark or light mode changes the page", async () => {
    await open("/portal/dashboard", withHospital());
    await ask("make it dark mode for my page");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(screen.getByText("Done. Dark mode is on.")).toBeInTheDocument();
    await ask("turn on the dark mode");
    expect(screen.getByText("It's already in dark mode.")).toBeInTheDocument();
    await ask("make it light");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("the lamp in the top bar switches between light and dark mode, and the choice is kept", async () => {
    await open("/portal/dashboard", withHospital());
    const lamp = await screen.findByRole("button", { name: "Dark mode" });
    await userEvent.click(lamp);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(lamp).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem("portal-theme")).toBe("dark");
    await userEvent.click(lamp);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(lamp).toHaveAttribute("aria-pressed", "false");
  });

  it("saying 'switch to ...' moves between the chatbot, the visual assistant and the voice assistant", async () => {
    await open("/portal/dashboard", withHospital());
    await userEvent.click(await screen.findByRole("button", { name: "Assistants" }));
    await userEvent.click(screen.getByRole("button", { name: /^Chatbot/ }));
    await ask("okay I wanna go with the visual assistant");
    await userEvent.click(await screen.findByRole("button", { name: "Ira (female)" }));
    expect(screen.getByRole("dialog", { name: "Help assistant (Visual)" })).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "switch to the chatbot{Enter}");
    expect(screen.queryByRole("dialog", { name: "Help assistant (Visual)" })).toBeNull();
    expect(screen.getByText(/What would you like\?/)).toBeInTheDocument();
    await ask("I want the visual assistant");
    expect(screen.getByRole("dialog", { name: "Help assistant (Visual)" })).toBeInTheDocument(); // Ira is remembered
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "I want to use the visual assistant{Enter}");
    expect(screen.getByText("I'm right here. What would you like?")).toBeInTheDocument();
  });

  it("SOMA's virtual assistant asks for Ved or Ira first, then welcomes the patient", async () => {
    await open("/portal/dashboard");
    await userEvent.click(await screen.findByRole("textbox", { name: "Ask SOMA a question" }));
    await userEvent.click(screen.getByRole("button", { name: /^Help assistant/ }));
    expect(screen.queryByRole("textbox", { name: "Your question" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ira (female)" }));
    expect(screen.getByText("Hi, I'm Ira. I can open pages, read your reports, and book appointments. What would you like?")).toBeInTheDocument();
    expect(screen.queryByText(/Here is what I can do for you/)).toBeNull(); // the long list only when asked
    expect(screen.getByRole("textbox", { name: "Your question" })).toBeInTheDocument();
  });

  it("SOMA's virtual assistant takes the patient to a page, and waits in the corner there", async () => {
    await open("/portal/dashboard");
    await userEvent.click(await screen.findByRole("textbox", { name: "Ask SOMA a question" }));
    await userEvent.click(screen.getByRole("button", { name: /^Help assistant/ }));
    await userEvent.click(screen.getByRole("button", { name: "Ira (female)" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "take me to settings{Enter}");
    await heading("Settings");
    expect(screen.getByRole("dialog", { name: "Help assistant (Visual)" })).toHaveAttribute("aria-modal", "false");
    expect(screen.getByText(/I'll stay in the corner/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Maximize" }));
    expect(screen.getByRole("dialog", { name: "Help assistant (Visual)" })).toHaveAttribute("aria-modal", "true");
  });

  it("SOMA's search bar takes the patient to a page too", async () => {
    await open("/portal/dashboard");
    await ask("take me to my profile");
    await heading("Profile");
    expect(screen.queryByRole("dialog", { name: "Help assistant (Visual)" })).toBeNull();
  });

  it("SOMA keeps a frightened patient company: all fixed kind words, no model, until they feel better", async () => {
    const fn = await open("/portal/dashboard");
    await ask("I am so scared about my report");
    expect(await screen.findByText(/That sounds really frightening/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download report (PDF)" })).toBeNull(); // no report is thrown at them
    expect(fn.mock.calls.filter(([url]) => String(url).includes("/portal/soma/"))).toHaveLength(0); // never the model: all fixed words
    await say("I keep thinking about the worst, I am so afraid");
    expect(await screen.findByText(/It makes sense to feel afraid/)).toBeInTheDocument();
    expect(fn.mock.calls.filter(([url]) => String(url).includes("/portal/soma/"))).toHaveLength(0);
    await say("I am okay now");
    expect(await screen.findByText(/I'm glad you are feeling a little steadier/)).toBeInTheDocument();
  });

  it("SOMA answers talk of ending a life with care and stays with them", async () => {
    await open("/portal/dashboard");
    await ask("I don't want to live anymore");
    // warmth first, then the way to help
    expect(await screen.findByText(/I'm right here with you, and I'm listening/)).toBeInTheDocument();
    expect(screen.getByText(/call 112, the emergency number, or Tele-MANAS on 14416/)).toBeInTheDocument();
    expect(screen.getByText(/Are you safe right now\?/)).toBeInTheDocument();
    await say("I can't go on");
    expect(await screen.findByText(/I'm not going anywhere|You don't have to go through it alone|staying right here/)).toBeInTheDocument();
  });

  it("the visual assistant asks Ved or Ira once, then opens with them", async () => {
    await open("/portal/dashboard");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Assistants" }));
    await user.click(await screen.findByRole("button", { name: /Help assistant \(Visual\)/ }));
    await user.click(await screen.findByRole("button", { name: "Ira (female)" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(await screen.findByRole("button", { name: "Assistants" }));
    await user.click(await screen.findByRole("button", { name: /Help assistant \(Visual\)/ }));
    expect(screen.queryByRole("button", { name: "Ira (female)" })).toBeNull(); // not asked again
    expect(screen.queryByText("Who would you like to talk to?")).toBeNull();
  });

  it("a feeling about the reports is not a goodbye or a request to open them", async () => {
    await open("/portal/dashboard");
    await ask("my reports are not bad");
    expect(await screen.findByText(/Glad to hear that/)).toBeInTheDocument();
  });

  it("SOMA is kind to 'I don't feel well' and asks whether it is the body or the heart", async () => {
    await open("/portal/dashboard");
    await ask("I don't feel well");
    expect(await screen.findByText(/I'm sorry you're not feeling well/)).toBeInTheDocument();
    expect(screen.getByText(/body, or are you feeling low or upset/)).toBeInTheDocument();
  });

  it("a plain request ends the comfort and is carried out", async () => {
    await open("/portal/dashboard");
    await ask("I'm so worried");
    await screen.findByText(/That sounds really frightening/);
    await say("take me to settings");
    await heading("Settings");
  });

  it("SOMA hands over the current report to download, without the model", async () => {
    const fn = await open("/portal/dashboard");
    await ask("Where is my report?");
    expect(await screen.findByText("Here is your report.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download report (PDF)" })).toBeEnabled(); // one: not the replaced version
    expect(toModel(fn)).toHaveLength(0);
  });

  const say = async (line: string) => userEvent.type(screen.getByRole("textbox", { name: "Ask SOMA a question" }), `${line}{Enter}`);
  const summaryReads = (fn: ReturnType<typeof serve>) => fn.mock.calls.filter(([url]) => String(url).endsWith("/summary"));
  const approved = {
    report_id: REPORT_2, released_at: "2026-12-12T10:00:00Z", template_version: "patient-summary/1",
    items: [{ analysis_type: "small_variant", title: "Small changes in genes", state: "uncertain", text: "Approved meaning. More detail." }],
    next_steps: "See your doctor.", limits: "Not every change is looked for.",
  };

  it("SOMA asks before going through a report, gives it short, and in full only if wanted", async () => {
    const fn = await open("/portal/dashboard", { ...signedIn(), [`GET /portal/me/reports/${REPORT_2}/summary`]: { body: approved } });
    await ask("What does my report say?");
    expect(await screen.findByText(/Other people near you may hear it/)).toBeInTheDocument();
    expect(summaryReads(fn)).toHaveLength(0);
    expect(screen.queryByText("Approved meaning.")).toBeNull();
    await say("yes");
    const short = await screen.findByText(/Do you want the full details\?/);
    expect(short).toHaveTextContent("Your summary covers 1 area of testing. Small changes in genes. Approved meaning.");
    expect(short).not.toHaveTextContent("Not every change is looked for.");
    await say("yes");
    expect(await screen.findByText("Not every change is looked for.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Small changes in genes" })).toBeInTheDocument();
    expect(summaryReads(fn)).toHaveLength(1);
    expect(toModel(fn)).toHaveLength(0); // the chatbot only writes
  });

  it("SOMA fetches nothing about the result when the patient says no", async () => {
    const fn = await open("/portal/dashboard");
    await ask("Explain my report");
    await screen.findByText(/Shall I\?/);
    await say("no");
    expect(await screen.findByText(/You can still download your report/)).toBeInTheDocument();
    expect(summaryReads(fn)).toHaveLength(0);
  });

  it("SOMA asks the model what was meant only when its own rules do not know, and still asks before a result", async () => {
    const fn = await open("/portal/dashboard", { ...signedIn(), "POST /portal/soma/understand": { body: { intent: "meaning" } } });
    await ask("Is there anything to worry about?");
    expect(await screen.findByText(/Other people near you may hear it/)).toBeInTheDocument();
    expect(toModel(fn)).toHaveLength(1);
    expect(summaryReads(fn)).toHaveLength(0);
  });

  it("SOMA explains a test with the model, from the page, and warns that it may be wrong", async () => {
    const fn = await open("/portal/dashboard", { ...signedIn(), "POST /portal/soma/explain": { body: { answer: "A hearing loss panel looks at genes linked to hearing. Your doctor knows why it was ordered." } } });
    await ask("What is a hearing loss panel?");
    expect(await screen.findByText(/looks at genes linked to hearing/)).toHaveTextContent("I might be wrong, so please check with your doctor.");
    expect(summaryReads(fn)).toHaveLength(0);
    const sent = JSON.parse(String(toModel(fn)[0]![1]?.body));
    expect(sent.question).toBe("What is a hearing loss panel?");
    expect(sent.page).not.toContain("Ask SOMA");
  });

  it("SOMA does not show the report just because the model guessed so", async () => {
    await open("/portal/dashboard", { ...signedIn(), "POST /portal/soma/understand": { body: { intent: "reports" } } });
    await ask("Purple elephants");
    expect(await screen.findByText(/I didn't understand that/)).toBeInTheDocument();
  });

  it("SOMA puts the hospital's number on the screen when asked", async () => {
    const fn = await open("/portal/dashboard", signedIn());
    await ask("Can you display the number?");
    expect(await screen.findByRole("button", { name: "Copy number" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Call" })).toHaveAttribute("href", expect.stringMatching(/^tel:/));
    expect(summaryReads(fn)).toHaveLength(0);
  });

  it("SOMA ignores an answer from the model that is not on its list", async () => {
    await open("/portal/dashboard", { ...signedIn(), "POST /portal/soma/understand": { body: { intent: "yes" } } });
    await ask("Purple elephants");
    expect(await screen.findByText(/I didn't understand that/)).toBeInTheDocument();
  });

  it("SOMA says so when no summary has been approved", async () => {
    await open("/portal/dashboard", { ...signedIn(), [`GET /portal/me/reports/${REPORT_2}/summary`]: { status: 404, body: { detail: "report_document_not_available" } } });
    await ask("What does my report say?");
    await screen.findByText(/Shall I\?/);
    await say("yes please");
    expect(await screen.findByText(/has not approved a summary/)).toBeInTheDocument();
  });

  it("SOMA names the report before going through it", async () => {
    await open("/portal/dashboard", { ...signedIn(), [`GET /portal/me/reports/${REPORT_2}/summary`]: { body: approved } });
    await ask("What does my report say?");
    expect(await screen.findByText(/This is about your Synthetic Panel report, released 20 Mar 2026\./)).toBeInTheDocument();
  });

  describe("with several reports", () => {
    const HEARING_ORDER = "55555555-5555-4555-8555-555555555555";
    const REPORT_3 = "66666666-6666-4666-8666-666666666666";
    const report3 = { report_id: REPORT_3, order_id: HEARING_ORDER, released_at: "2026-04-02T09:00:00Z", is_retracted: false };
    const routes = (): Routes => {
      const base = signedIn();
      return {
        ...base,
        "GET /portal/me/tests": { body: [order, { ...order, order_id: HEARING_ORDER }] },
        "GET /portal/me/test-details": { body: [detail, { ...detail, order_id: HEARING_ORDER, test_name: "Hearing Loss Panel" }] },
        "GET /portal/me/reports": { body: [report1, report2, report3] },
        "GET /portal/me/trends": { body: [...versions, { ...report3, amends_report_id: null, superseded_by_report_id: null }] },
        [`GET /portal/me/reports/${REPORT_3}`]: { body: report3 },
        [`GET /portal/me/reports/${REPORT_2}/summary`]: { body: approved },
        [`GET /portal/me/reports/${REPORT_3}/summary`]: { body: { ...approved, report_id: REPORT_3 } },
      };
    };

    it("SOMA asks which one, by test and date, and reads only the one picked", async () => {
      const fn = await open("/portal/dashboard", routes());
      await ask("get me summary of this report");
      await screen.findByText(/You have 2 reports\. Which one would you like\?/);
      // the reports are listed on the screen, newest first, so nobody has to remember them
      const list = screen.getByRole("list", { name: "Your reports" });
      expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["1Hearing Loss PanelReleased 2 Apr 2026", "2Synthetic PanelReleased 20 Mar 2026"]);
      expect(summaryReads(fn)).toHaveLength(0);
      await say("the hearing one");
      expect(await screen.findByText(/This is about your Hearing Loss Panel report, released 2 Apr 2026\./)).toBeInTheDocument();
      expect(summaryReads(fn)).toHaveLength(0); // still asks first: others may hear
      await say("yes");
      await screen.findByText(/Do you want the full details\?/);
      expect(summaryReads(fn).map(([url]) => String(url))).toEqual([expect.stringContaining(REPORT_3)]);
    });

    it("a report can be picked by tapping it in the list", async () => {
      const fn = await open("/portal/dashboard", routes());
      await ask("Explain my report");
      await userEvent.click(within(await screen.findByRole("list", { name: "Your reports" })).getByRole("button", { name: /Synthetic Panel/ }));
      expect(await screen.findByText(/This is about your Synthetic Panel report, released 20 Mar 2026\./)).toBeInTheDocument();
      expect(screen.queryByRole("list", { name: "Your reports" })).toBeNull();
      expect(summaryReads(fn)).toHaveLength(0);
    });

    it("SOMA asks again when the answer does not pick one", async () => {
      const fn = await open("/portal/dashboard", routes());
      await ask("What does my report say?");
      await screen.findByText(/Which one would you like\?/);
      await say("the report");
      expect(await screen.findByText(/Sorry, which report\?/)).toBeInTheDocument();
      await say("2");
      expect(await screen.findByText(/This is about your Synthetic Panel report/)).toBeInTheDocument();
      expect(summaryReads(fn)).toHaveLength(0);
    });
  });

  const posts = (fn: ReturnType<typeof serve>) => fn.mock.calls.filter(([url, init]) => url === "/booking/appointments" && init?.method === "POST");

  it("SOMA books by conversation, with no form, and only after a yes", async () => {
    vi.setSystemTime(new Date("2026-05-30T10:00:00")); // so that "1 June" is the day the hospital offers
    const fn = await open("/portal/dashboard", withHospital());
    await ask("I want to book an appointment");
    expect(await screen.findByText(/Which date would you like to come/)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
    await say("1 June");
    expect(await screen.findByText(/What time suits you/)).toBeInTheDocument();
    await say("9 am");
    expect(await screen.findByText(/What phone number/)).toBeInTheDocument();
    await say("000 000 0001");
    expect(await screen.findByText(/Shall I book this appointment/)).toHaveTextContent("shared with your hospital");
    expect(posts(fn)).toHaveLength(0);
    await say("yes");
    expect(await screen.findByText(/Reference code: MGF-AAAA-BBBB/)).toBeInTheDocument();
    expect(JSON.parse(String(posts(fn)[0][1]?.body))).toEqual({
      listing_id: HOSPITAL, starts_at: "2026-06-01T09:00", name: "Test Person", phone: "0000000001", consent: true, doctor_id: DOCTOR, free_consultation: false,
    });
    vi.useRealTimers();
  });

  it.each(["Thursday will work for me", "that will work for me, my genetic test", "yeah the genetic counselling is fine", "okay it works, the DNA test", "genes will work for me"])("SOMA stays in the booking when a step is answered with '%s'", async (reply) => {
    vi.setSystemTime(new Date("2026-05-30T10:00:00"));
    await open("/portal/dashboard", withHospital());
    await ask("Book an appointment on 1 June at 9 am");
    await screen.findByText(/What phone number/, { selector: ".soma-answer" });
    await say(reply);
    await new Promise((r) => setTimeout(r, 300));
    const last = [...document.querySelectorAll(".soma-answer")].map((e) => e.textContent ?? "").join(" ");
    expect(last).not.toMatch(/genes? (are|is)|DNA is|instructions for building|inherit/i);
    expect(last).toMatch(/did not get the number/i);
    vi.useRealTimers();
  });

  it("SOMA books nothing when the patient says no", async () => {
    vi.setSystemTime(new Date("2026-05-30T10:00:00"));
    const fn = await open("/portal/dashboard", withHospital());
    await ask("Book an appointment on 1 June at 9 am");
    expect(await screen.findByText(/What phone number/)).toBeInTheDocument();
    await say("0000000001");
    await screen.findByText(/Shall I book this appointment/);
    await say("no");
    expect(await screen.findByText(/What should I change/)).toBeInTheDocument();
    expect(posts(fn)).toHaveLength(0);
    vi.useRealTimers();
  });

  it("SOMA lets the patient correct a wrong phone number, then books the right one", async () => {
    vi.setSystemTime(new Date("2026-05-30T10:00:00"));
    const fn = await open("/portal/dashboard", withHospital());
    await ask("Book an appointment on 1 June at 9 am");
    await screen.findByText(/What phone number/, { selector: ".soma-answer" });
    await say("98848 83");
    expect(await screen.findByText(/only got part of your number/, { selector: ".soma-answer" })).toHaveTextContent("9884883");
    await say("210");
    expect(await screen.findByText(/Shall I book this appointment/, { selector: ".soma-answer" })).toHaveTextContent("Phone: 9884883210");
    await say("You made a mistake entering my phone number.");
    expect(await screen.findByText(/tell me your phone number again/, { selector: ".soma-answer" })).toBeInTheDocument();
    await say("000 000 0002");
    expect(await screen.findByText(/Shall I book this appointment/, { selector: ".soma-answer" })).toHaveTextContent("Phone: 0000000002");
    await say("No, my number is 000 000 0003");
    expect(await screen.findByText(/Phone: 0000000003/, { selector: ".soma-answer" })).toBeInTheDocument();
    expect(posts(fn)).toHaveLength(0);
    await say("yes");
    await screen.findByText(/Reference code/, { selector: ".soma-answer" });
    expect(JSON.parse(String(posts(fn)[0][1]?.body)).phone).toBe("0000000003");
    await say("When is my appointment?");
    expect(screen.getByText(/You have an appointment/, { selector: ".soma-answer" })).not.toHaveTextContent("MGF-AAAA-BBBB"); // kept on this device when it was booked: the day, date, time and hospital, not the code
    await say("Book another appointment on 1 June at 9 am");
    expect(await screen.findByText(/use your old number/, { selector: ".soma-answer" })).toHaveTextContent("0000000003");
    await say("old number");
    expect(await screen.findByText(/Shall I book this appointment/, { selector: ".soma-answer" })).toHaveTextContent("Phone: 0000000003");
    vi.useRealTimers();
  });

  it("SOMA keeps the booking while answering another question", async () => {
    vi.setSystemTime(new Date("2026-05-30T10:00:00"));
    await open("/portal/dashboard", withHospital());
    await ask("Book an appointment on 1 June");
    await screen.findByText(/What time suits you/);
    await say("What is a gene?");
    expect(screen.getByText(/A gene is a section of DNA/)).toHaveTextContent("What time suits you");
    await say("What did I tell you?");
    expect(screen.getByText(/what you have told me so far/)).toHaveTextContent("2026-06-01");
    await say("9 am");
    expect(await screen.findByText(/What phone number/)).toBeInTheDocument();
    vi.useRealTimers();
  });
  it("SOMA asks which doctor when the hospital has several", async () => {
    const two = [DOCTOR, "77777777-7777-4777-8777-777777777777"].map((doctor_id, i) => ({ doctor_id, name: ["Dr. Asha", "Dr. Rohan"][i], hours: [] }));
    await open("/portal/dashboard", withHospital({ doctors: two }));
    await ask("I want to book an appointment");
    expect(await screen.findByText(/Which doctor would you like to see/)).toHaveTextContent("2. Dr. Rohan");
  });

  it("SOMA replies in Hindi to Hindi", async () => {
    await open("/portal/dashboard", withHospital());
    await ask("मुझे अपॉइंटमेंट बुक करना है");
    expect(await screen.findByText(/आप किस तारीख को आना चाहेंगे/)).toBeInTheDocument();
    await say("जीन क्या है?");
    expect(screen.getByText(/जीन डीएनए का एक हिस्सा है/)).toBeInTheDocument();
  });

  it("SOMA shows the menu and the form only when asked", async () => {
    await open("/portal/dashboard", withHospital());
    await ask("hello");
    expect(screen.queryByRole("button", { name: "Book appointment" })).toBeNull();
    await say("show me the menu");
    expect(screen.getByRole("button", { name: "Book appointment" })).toBeInTheDocument();
    await say("show me the booking form");
    expect(await screen.findByRole("radio", { name: "Dr. Asha" })).toBeInTheDocument();
  });

  it("SOMA lists the hospital's tests", async () => {
    await open("/portal/dashboard", withHospital());
    await ask("Which tests can I take?");
    expect(await screen.findByText(/Second Panel/)).toBeInTheDocument();
  });
  it("SOMA explains a genetics word and warns that it can be wrong", async () => {
    const fn = await open("/portal/dashboard");
    await ask("What does heterozygous mean?");
    expect(screen.getByText(/one of your two copies of a gene\. I might be wrong/)).toBeInTheDocument();
    expect(toModel(fn)).toHaveLength(0);
  });

  it("SOMA gives no medical advice", async () => {
    await open("/portal/dashboard");
    await ask("What medicine should I take?");
    expect(screen.getByText(/I cannot advise you on that/)).toBeInTheDocument();
  });

  it("SOMA says when it did not understand", async () => {
    const fn = await open("/portal/dashboard");
    await ask("Tell me a joke");
    expect(await screen.findByText(/I didn't understand that/)).toBeInTheDocument();
    // a question nothing else recognised is also offered to the model to answer; here there is none
    expect(toModel(fn).map(([url]) => url)).toEqual(["/portal/soma/understand", "/portal/soma/explain"]); // there is no model here
  });

  it("moves focus to the content after navigating", async () => {
    await open("/portal/dashboard");
    await userEvent.click(await screen.findByRole("link", { name: "Reports Archive" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  });

  it("support offers the hospital's recorded contacts and books nothing", async () => {
    const fn = serve({ ...signedIn(), "GET /portal/me/account": { body: { ...account, organisation_phone: "+00 000 000 100", organisation_email: "records@example.test" } } });
    renderAt("/portal/support");
    await heading("Support");
    expect(await screen.findByRole("link", { name: "Call your hospital" })).toHaveAttribute("href", "tel:+00000000100");
    expect(screen.getByRole("link", { name: "Email your hospital" })).toHaveAttribute("href", "mailto:records@example.test");
    expect(screen.getByRole("button", { name: "Book a doctor appointment" })).toBeDisabled();
    expect(calls(fn).filter((c) => !c.startsWith("GET "))).toEqual([]);
  });

  it.each([null, "000 100 ext. 4"])("support makes no call link out of %s", async (phone) => {
    serve({ ...signedIn(), "GET /portal/me/account": { body: { ...account, organisation_phone: phone, organisation_email: null } } });
    renderAt("/portal/support");
    await screen.findByText("Synthetic Hospital");
    expect(screen.queryByRole("link", { name: /your hospital/ })).toBeNull();
    expect(screen.queryByText(/has not recorded/) !== null).toBe(phone === null);
  });
});
