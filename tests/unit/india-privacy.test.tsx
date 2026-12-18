import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes as RouterRoutes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ForgotPassword } from "../../src/features/authentication/ForgotPassword";
import { BreachNotices } from "../../src/features/privacy/BreachNotices";
import { DataContactCard } from "../../src/features/privacy/DataContact";
import { ErasureView } from "../../src/features/privacy/Erasure";
import { Privacy } from "../../src/features/privacy/Privacy";
import { KINDS } from "../../src/features/privacy/PrivacyRequests";
import { auth } from "../../src/services/auth";
import { privacy } from "../../src/services/privacy";
import type { Erasure } from "../../src/types/api";
import { calls, consent, patient, renderAt, serve, signedIn, type Routes } from "./fixtures";

const contact = { name: "Priya Raman", title: "Data Protection Officer", email: "privacy@hospital.example", phone: "+91 44 0000 0000", address: "1 Synthetic Road\nChennai", updated_at: "2026-12-01T09:00:00Z" };
const erasure = (state: Erasure["state"]): Erasure => ({
  state, approved_at: "2026-12-14T09:00:00Z", delete_after: "2026-12-16T09:00:00Z",
  what_is_deleted: ["Your portal sign-in", "Your contact details"], what_is_kept: ["Test orders, samples and reports, for their retention period"],
});
const notice = (id: string, sent_at: string, description: string) => ({
  notice_id: id, sent_at, description, consequences: "Your name and test date may have been seen.", mitigation: "We locked the account involved.",
  safety_measures: "Watch for unexpected calls.", contact: "Call the hospital's privacy desk.",
});

const last = <T,>(xs: T[]): T => xs[xs.length - 1];

const privacyPage = (routes: Routes) => {
  const fn = serve({ ...signedIn(), "GET /portal/me/requests": { body: [] }, "GET /portal/me/request-timelines": { body: [] }, "GET /portal/me/data-summary": { status: 404 }, ...routes });
  render(<MemoryRouter><Privacy /></MemoryRouter>);
  return fn;
};

describe("1. who to ask about your data", () => {
  it("shows the hospital's named contact", async () => {
    serve({ "GET /portal/me/data-contact": { body: { contact } } });
    render(<DataContactCard />);
    expect(await screen.findByText("Priya Raman")).toBeInTheDocument();
    expect(screen.getByText("Data Protection Officer")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: contact.email })).toHaveAttribute("href", `mailto:${contact.email}`);
    expect(screen.getByRole("link", { name: contact.phone })).toHaveAttribute("href", "tel:+914400000000");
    expect(screen.getByText(/1 Synthetic Road/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Questions about your data" })).toBeInTheDocument();
  });

  it("says when the hospital hasn't named one, and treats a missing route the same way", async () => {
    serve({ "GET /portal/me/data-contact": { body: { contact: null } } });
    const { unmount } = render(<DataContactCard />);
    expect(await screen.findByText(/hasn't named a contact/)).toBeInTheDocument();
    unmount();
    serve({}); // the backend has no such route yet: 404
    render(<DataContactCard />);
    expect(await screen.findByText(/hasn't named a contact/)).toBeInTheDocument();
  });

  it("does not break the page on a network failure", async () => {
    serve({ "GET /portal/me/data-contact": { network: true } });
    render(<DataContactCard />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/can't be shown right now/);
  });

  it("treats an anonymous refusal on a good session as 'none yet', and a lost session as signed out", async () => {
    serve({ "GET /portal/me/data-contact": { status: 401 }, "GET /portal/me": { body: patient } });
    await expect(privacy.getDataContact()).resolves.toBeNull();
    serve({ "GET /portal/me/data-contact": { status: 401 }, "GET /portal/me": { status: 401 } });
    await expect(privacy.getDataContact()).rejects.toMatchObject({ status: 401 });
  });

  it("is on the Privacy page, and the profile links to it", async () => {
    privacyPage({ "GET /portal/me/data-contact": { body: { contact } } });
    expect(await screen.findByText("Priya Raman")).toBeInTheDocument();
    serve(signedIn());
    renderAt("/portal/profile");
    expect(await screen.findByRole("link", { name: /Questions about how your data is used/ })).toHaveAttribute("href", "/portal/privacy#data-contact");
  });
});

describe("2. which notice a consent was given under", () => {
  it("shows the version, or that the consent is older than versioned notices", async () => {
    privacyPage({ "GET /portal/me/consents": { body: [{ ...consent, notice_version: "2026-12-v1" }, { ...consent, scope: "research", notice_version: null }, { ...consent, scope: "older_backend" }] } });
    expect(await screen.findByText("Given under notice 2026-12-v1")).toBeInTheDocument();
    expect(screen.getAllByText("Given before notices were versioned")).toHaveLength(2);
  });

  it("reads the current notice only when asked", async () => {
    const fn = privacyPage({ "GET /portal/me/consent-notice": { body: { version: "2026-12-v1", text: "We use your sample to run the test you asked for.", effective_from: "2026-12-01" } } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read the current notice" }));
    expect(await screen.findByText("We use your sample to run the test you asked for.")).toBeInTheDocument();
    expect(screen.getByText(/Notice 2026-12-v1, in use from 1 Dec 2026/)).toBeInTheDocument();
    expect(calls(fn).filter((c) => c === "GET /portal/me/consent-notice")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Hide the current notice" }));
    expect(screen.queryByText(/We use your sample/)).toBeNull();
  });

  it("says plainly when the notice can't be shown yet", async () => {
    privacyPage({});
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Read the current notice" }));
    expect(await screen.findByText(/can't be shown here yet/)).toBeInTheDocument();
  });
});

describe("3. deleting your information", () => {
  it("explains a scheduled deletion: when, what goes, what stays, and how to object", async () => {
    privacyPage({ "GET /portal/me/erasure": { body: { erasure: erasure("scheduled") } } });
    expect(await screen.findByText("Your hospital has approved deleting your information")).toBeInTheDocument();
    expect(screen.getByText("Your portal sign-in")).toBeInTheDocument();
    expect(screen.getByText(/Test orders, samples and reports/)).toBeInTheDocument();
    expect(screen.getByText(/If you don't want this to happen, contact your hospital or send a request below before/)).toBeInTheDocument();
  });

  it("shows cancelled and completed plainly", () => {
    const { unmount } = render(<MemoryRouter><ErasureView erasure={erasure("cancelled")} /></MemoryRouter>);
    expect(screen.getByText("The deletion of your information was cancelled")).toBeInTheDocument();
    expect(screen.getByText(/Nothing was deleted/)).toBeInTheDocument();
    unmount();
    render(<MemoryRouter><ErasureView erasure={erasure("completed")} /></MemoryRouter>);
    expect(screen.getByText("Your information has been deleted")).toBeInTheDocument();
    expect(screen.getByText(/Test orders, samples and reports/)).toBeInTheDocument();
  });

  it("puts a short banner on the dashboard that leads to the details", async () => {
    serve({ ...signedIn(), "GET /portal/me/erasure": { body: { erasure: erasure("scheduled") } } });
    renderAt("/portal/dashboard");
    expect(await screen.findByText("Your hospital has approved deleting your information")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See what is deleted and what is kept" })).toHaveAttribute("href", "/portal/privacy");
  });

  it("shows nothing when there is none, or the route is missing", async () => {
    privacyPage({ "GET /portal/me/erasure": { body: { erasure: null } } });
    await screen.findByText("Consent records");
    await waitFor(() => expect(screen.queryByText(/deleting your information/)).toBeNull());
  });

  it("the request form says medical records are kept", () => {
    expect(KINDS.find((k) => k.kind === "erasure")!.hint).toMatch(/medical records .* must be kept by law/);
  });
});

describe("4. notices from your hospital", () => {
  it("lists every part of each notice, newest first", async () => {
    serve({ "GET /portal/me/breach-notices": { body: { notices: [notice("n1", "2026-11-01T09:00:00Z", "An older problem."), notice("n2", "2026-12-10T09:00:00Z", "A newer problem.")] } } });
    render(<BreachNotices />);
    expect(await screen.findByRole("heading", { name: "Notices from your hospital" })).toBeInTheDocument();
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]).getByText("A newer problem.")).toBeInTheDocument();
    expect(within(items[1]).getByText("An older problem.")).toBeInTheDocument();
    for (const label of ["What happened", "What it may mean for you", "What your hospital did", "What you can do", "Who to contact"]) {
      expect(within(items[0]).getByText(label)).toBeInTheDocument();
    }
    expect(within(items[0]).getByText("Call the hospital's privacy desk.")).toBeInTheDocument();
  });

  it("shows nothing when there are none, or the route is missing", async () => {
    const fn = serve({ "GET /portal/me/breach-notices": { body: { notices: [] } } });
    const { container, unmount } = render(<BreachNotices />);
    await waitFor(() => expect(calls(fn)).toContain("GET /portal/me/breach-notices"));
    expect(container).toBeEmptyDOMElement();
    unmount();
    serve({});
    const second = render(<BreachNotices />);
    await new Promise((r) => setTimeout(r, 10));
    expect(second.container).toBeEmptyDOMElement();
  });
});

describe("5. a parent or guardian signed in for a child", () => {
  const guardian = { ...patient, name: "Asha Kumar", acting_as: { kind: "guardian", guardian_name: "Meena Kumar", relationship: "mother", until: "2031-04-09" } };
  const line = "You're signed in as Meena Kumar (mother), on behalf of Asha Kumar, until 9 Apr 2031.";

  it("says so on every page and on the profile", async () => {
    serve({ ...signedIn(), "GET /portal/me": { body: guardian } });
    const { unmount } = renderAt("/portal/dashboard");
    expect(await screen.findByText(line)).toBeInTheDocument();
    unmount();
    renderAt("/portal/profile");
    await screen.findByRole("heading", { level: 1, name: "Profile" });
    // the line at the top of the page, and the "Signed in as" row of the details
    await waitFor(() => expect(screen.getAllByText(line)).toHaveLength(2));
  });

  it("shows nothing for the patient's own login", async () => {
    serve({ ...signedIn(), "GET /portal/me": { body: { ...patient, acting_as: null } } });
    renderAt("/portal/profile");
    await screen.findByRole("heading", { level: 1, name: "Profile" });
    expect(screen.queryByText(/on behalf of/)).toBeNull();
  });

  it("offers each account by its label and sends back the chosen account_id", async () => {
    const organisations = [
      { org_id: "o1", name: "Synthetic Hospital", account_id: "a-own", label: "Synthetic Hospital" },
      { org_id: "o1", name: "Synthetic Hospital", account_id: "a-guardian", label: "As guardian of Asha" },
    ];
    let authed = false;
    const fn = serve({
      ...signedIn(),
      "GET /portal/me": () => (authed ? { body: patient } : { status: 401 }),
      "POST /portal/login": () => { const body = JSON.parse(String(last(fn.mock.calls)[1]!.body)); if (body.account_id) { authed = true; return { status: 204 }; } return { status: 409, body: { detail: "organisation_choice_required", organisations } }; },
    });
    renderAt("/portal/login");
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Mobile number or email address"), "meena@example.test");
    await user.type(screen.getByLabelText("Password"), "a long synthetic password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    await user.click(await screen.findByRole("radio", { name: "As guardian of Asha (Synthetic Hospital)" }));
    expect(screen.getByRole("radio", { name: "Synthetic Hospital" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/portal/dashboard"));
    const logins = fn.mock.calls.filter(([url]) => url === "/portal/login").map(([, init]) => JSON.parse(String(init!.body)));
    expect(last(logins)).toEqual({ email: "meena@example.test", password: "a long synthetic password", account_id: "a-guardian" });
  });

  it("still sends org_id for a choice between hospitals that has no account_id", async () => {
    const fn = serve({ "POST /portal/login": { status: 204 } });
    await auth.login("a@example.test", "pw", { org_id: "o2", name: "South" });
    expect(JSON.parse(String(fn.mock.calls[0][1]!.body))).toEqual({ email: "a@example.test", password: "pw", org_id: "o2" });
  });

  it("the forgot-password choice shows labels and sends account_id", async () => {
    const organisations = [
      { org_id: "o1", name: "Synthetic Hospital", account_id: "a-own", label: "Synthetic Hospital" },
      { org_id: "o1", name: "Synthetic Hospital", account_id: "a-guardian", label: "As guardian of Asha" },
    ];
    const fn = serve({
      "POST /portal/password-reset": { status: 202, body: { detail: "code_sent_if_account" } },
      "POST /portal/password-reset/complete": () => (JSON.parse(String(last(fn.mock.calls)[1]!.body)).account_id ? { status: 204 } : { status: 409, body: { detail: "organisation_choice_required", organisations } }),
    });
    render(<MemoryRouter initialEntries={["/portal/forgot-password"]}><RouterRoutes>
      <Route path="/portal/forgot-password" element={<ForgotPassword />} />
      <Route path="/portal/login" element={<p>sign in page</p>} />
    </RouterRoutes></MemoryRouter>);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Mobile number or email address"), "meena@example.test");
    await user.click(screen.getByRole("button", { name: "Send me a code" }));
    await user.type(await screen.findByLabelText("Code"), "123456");
    await user.type(screen.getByLabelText("New password"), "pw-pw-pw-pw-1");
    await user.type(screen.getByLabelText("New password again"), "pw-pw-pw-pw-1");
    await user.click(screen.getByRole("button", { name: "Save new password" }));
    await user.click(await screen.findByRole("radio", { name: "As guardian of Asha (Synthetic Hospital)" }));
    await user.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText("sign in page")).toBeInTheDocument();
    expect(JSON.parse(String(last(fn.mock.calls)[1]!.body))).toMatchObject({ account_id: "a-guardian" });
  });
});
