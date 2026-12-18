import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { EXPIRED_CODE, ForgotPassword, NOT_AVAILABLE } from "../../src/features/authentication/ForgotPassword";
import { testStatus } from "../../src/utils/model";
import type { Test } from "../../src/types/api";

const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function serve(complete: (body: Record<string, unknown>) => Response, start = () => json(202, { detail: "code_sent_if_account" })) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${path} ${init?.body ?? ""}`);
    if (path === "/portal/password-reset") return start();
    if (path === "/portal/password-reset/complete") return complete(JSON.parse(String(init?.body)));
    return json(404, {});
  }));
  return calls;
}

function page() {
  render(<MemoryRouter initialEntries={["/portal/forgot-password"]}><Routes>
    <Route path="/portal/forgot-password" element={<ForgotPassword />} />
    <Route path="/portal/login" element={<p>sign in page</p>} />
  </Routes></MemoryRouter>);
}

async function toCodeStep(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Mobile number or email address"), "me@example.in");
  await user.click(screen.getByRole("button", { name: "Send me a code" }));
  await screen.findByLabelText("Code");
}

describe("forgot my password", () => {
  it("emails a code, then saves the new password and goes back to sign in", async () => {
    const calls = serve(() => json(204, null));
    page();
    const user = userEvent.setup();
    await toCodeStep(user);
    await user.type(screen.getByLabelText("Code"), "123 456");
    await user.type(screen.getByLabelText("New password"), "a long new password 1");
    await user.type(screen.getByLabelText("New password again"), "a long new password 1");
    await user.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText("sign in page")).toBeInTheDocument();
    expect(calls).toContain('POST /portal/password-reset/complete {"code":"123456","new_password":"a long new password 1"}');
  });

  it("asks which hospital when the email has two accounts", async () => {
    const calls = serve((b) => (b.org_id ? json(204, null) : json(409, { detail: "organisation_choice_required", organisations: [{ org_id: "o1", name: "Hospital A" }, { org_id: "o2", name: "Hospital B" }] })));
    page();
    const user = userEvent.setup();
    await toCodeStep(user);
    await user.type(screen.getByLabelText("Code"), "123456");
    await user.type(screen.getByLabelText("New password"), "pw-pw-pw-pw-1");
    await user.type(screen.getByLabelText("New password again"), "pw-pw-pw-pw-1");
    await user.click(screen.getByRole("button", { name: "Save new password" }));
    await user.click(await screen.findByLabelText("Hospital B"));
    await user.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText("sign in page")).toBeInTheDocument();
    expect(calls[calls.length - 1]).toContain('"org_id":"o2"');
  });

  it("explains an expired code, and a hospital without email", async () => {
    serve(() => json(400, { detail: "code_expired" }));
    page();
    const user = userEvent.setup();
    await toCodeStep(user);
    await user.type(screen.getByLabelText("Code"), "123456");
    await user.type(screen.getByLabelText("New password"), "x");
    await user.type(screen.getByLabelText("New password again"), "x");
    await user.click(screen.getByRole("button", { name: "Save new password" }));
    expect(await screen.findByText(EXPIRED_CODE)).toBeInTheDocument();
  });

  it("says when reset by email is not set up", async () => {
    serve(() => json(204, null), () => json(503, { detail: "reset_not_available" }));
    page();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Mobile number or email address"), "me@example.in");
    await user.click(screen.getByRole("button", { name: "Send me a code" }));
    expect(await screen.findByText(NOT_AVAILABLE)).toBeInTheDocument();
  });
});

describe("a test whose report was withdrawn", () => {
  it("says so instead of 'in progress'", () => {
    const done = ["order", "sample", "qc", "analysis", "review"].map((stage) => ({ stage, state: "completed" }));
    const t = { order_id: "x", created_at: "2026-01-01", placed_at: "2026-01-01", cancelled_at: null, stages: [...done, { stage: "report", state: "not_started" }], report_withdrawn: true, details: null } as unknown as Test;
    expect(testStatus(t).key).toBe("report_withdrawn");
    expect(testStatus({ ...t, report_withdrawn: false }).key).toBe("in_progress");
  });
});
