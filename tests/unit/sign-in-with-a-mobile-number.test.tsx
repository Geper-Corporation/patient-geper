// A patient enrolled with a mobile number and no e-mail address: signing in, and resetting a forgotten password.
// The backend (migration 0061) takes EXACTLY ONE of `email` and `phone` on both routes and refuses both-or-neither
// with a 400, so what these tests pin down is mostly which of the two the portal sends, and that it never sends both.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes as RouterRoutes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { ForgotPassword, TEXT_NOT_AVAILABLE } from "../../src/features/authentication/ForgotPassword";
import { UNSENT_TEXT_CODE } from "../../src/features/authentication/SignInCode";
import { identify } from "../../src/services/auth";
import { calls, patient, renderAt, serve, signedIn, type Routes } from "./fixtures";

const anonymous: Routes = { "GET /portal/me": { status: 401 } };
const IDENTIFIER = "Mobile number or email address";
const bodies = (fn: ReturnType<typeof serve>, url: string) =>
  fn.mock.calls.filter(([u]) => u === url).map(([, init]) => JSON.parse(String(init!.body)));

async function signIn(identifier: string, password = "a long synthetic password") {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(IDENTIFIER), identifier);
  await user.type(screen.getByLabelText("Password"), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

function forgotPasswordPage() {
  render(<MemoryRouter initialEntries={["/portal/forgot-password"]}><RouterRoutes>
    <Route path="/portal/forgot-password" element={<ForgotPassword />} />
    <Route path="/portal/login" element={<p>sign in page</p>} />
  </RouterRoutes></MemoryRouter>);
  return userEvent.setup();
}

// `clinical/sms_gateway.py:normalise_phone` strips " -().", then requires E.164: `^\+[1-9][0-9]{7,14}$`. The portal
// adds nothing but the country code a patient who has only ever dialled Indian numbers leaves out, and never rewrites
// a number that already carries one, so no second normalisation can disagree with the backend's.
describe("what the portal makes of what a patient typed", () => {
  it("treats anything with an @ as an address and everything else as a number", () => {
    expect(identify("me@example.in")).toEqual({ email: "me@example.in" });
    expect(identify("  me@example.in  ")).toEqual({ email: "me@example.in" });
    expect(identify("+919876543210")).toEqual({ phone: "+919876543210" });
  });

  it("keeps a number spelt the ways Indian patients type it, adding +91 only when it is missing", () => {
    expect(identify("+91 98765 43210")).toEqual({ phone: "+91 98765 43210" });
    expect(identify("+91-98765-43210")).toEqual({ phone: "+91-98765-43210" });
    expect(identify("9876543210")).toEqual({ phone: "+919876543210" });
    expect(identify("98765 43210")).toEqual({ phone: "+9198765 43210" });
    // a number from somewhere else is left alone: the patient said which country it is
    expect(identify("+44 20 7946 0958")).toEqual({ phone: "+44 20 7946 0958" });
  });

  it("never answers with both fields or with neither", () => {
    for (const typed of ["me@example.in", "9876543210", "+91 98765 43210", "nonsense"]) {
      expect(Object.keys(identify(typed))).toHaveLength(1);
    }
  });
});

describe("signing in with a mobile number", () => {
  it("sends the number as `phone`, never as `email`", async () => {
    let authed = false;
    const fn = serve({
      ...signedIn(),
      "GET /portal/me": () => (authed ? { body: patient } : { status: 401 }),
      "POST /portal/login": () => { authed = true; return { status: 204 }; },
    });
    renderAt("/portal/login");
    await signIn("+91 98765 43210");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/portal/dashboard"));
    expect(bodies(fn, "/portal/login")).toEqual([{ phone: "+91 98765 43210", password: "a long synthetic password" }]);
  });

  it("still sends an address as `email`", async () => {
    let authed = false;
    const fn = serve({
      ...signedIn(),
      "GET /portal/me": () => (authed ? { body: patient } : { status: 401 }),
      "POST /portal/login": () => { authed = true; return { status: 204 }; },
    });
    renderAt("/portal/login");
    await signIn("test.person@example.test");
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/portal/dashboard"));
    expect(bodies(fn, "/portal/login")).toEqual([{ email: "test.person@example.test", password: "a long synthetic password" }]);
  });

  it("says plainly that texted codes are not set up yet, rather than a generic failure", async () => {
    serve({ ...anonymous, "POST /portal/login": { status: 503, body: { detail: "code_not_sent" } } });
    renderAt("/portal/login");
    await signIn("9876543210");
    expect(await screen.findByText(UNSENT_TEXT_CODE)).toBeInTheDocument();
    expect(screen.getByText(UNSENT_TEXT_CODE).textContent).toMatch(/email address instead/);
  });

  it("asks for no record it has no business asking for before the patient has signed in", async () => {
    const fn = serve({ ...anonymous, "POST /portal/login": { status: 401 } });
    renderAt("/portal/login");
    await signIn("9876543210");
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn't sign you in");
    expect(calls(fn).filter((c) => c.startsWith("GET /portal/me/"))).toEqual([]);
  });
});

describe("resetting a forgotten password by text", () => {
  it("sends the number as `phone` and then talks about the phone, not an inbox", async () => {
    const fn = serve({
      "POST /portal/password-reset": { status: 202, body: { detail: "code_sent_if_account" } },
      "POST /portal/password-reset/complete": { status: 204 },
    });
    const user = forgotPasswordPage();
    await user.type(screen.getByLabelText(IDENTIFIER), "98765 43210");
    await user.click(screen.getByRole("button", { name: "Send me a code" }));
    await screen.findByLabelText("Code");
    expect(bodies(fn, "/portal/password-reset")).toEqual([{ phone: "+9198765 43210" }]);
    // a patient who reset by SMS must not be told to look in an e-mail inbox
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Check your phone");
    expect(document.body.textContent).not.toMatch(/email/i);
  });

  it("still talks about e-mail when an address was used", async () => {
    const fn = serve({ "POST /portal/password-reset": { status: 202, body: { detail: "code_sent_if_account" } } });
    const user = forgotPasswordPage();
    await user.type(screen.getByLabelText(IDENTIFIER), "me@example.in");
    await user.click(screen.getByRole("button", { name: "Send me a code" }));
    await screen.findByLabelText("Code");
    expect(bodies(fn, "/portal/password-reset")).toEqual([{ email: "me@example.in" }]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Check your email");
  });

  it("says texted codes are not set up yet when the gateway is missing, and points at e-mail", async () => {
    serve({ "POST /portal/password-reset": { status: 503, body: { detail: "reset_not_available" } } });
    const user = forgotPasswordPage();
    await user.type(screen.getByLabelText(IDENTIFIER), "9876543210");
    await user.click(screen.getByRole("button", { name: "Send me a code" }));
    expect(await screen.findByText(TEXT_NOT_AVAILABLE)).toBeInTheDocument();
    expect(TEXT_NOT_AVAILABLE).toMatch(/email address/);
  });
});
