import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { PrivacyRequests } from "../../src/features/privacy/PrivacyRequests";
import { AskToCancel } from "../../src/features/tests/AskToCancel";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const ORDER = "aaaaaaaa-1111-4111-8111-111111111111";
const made = (kind: string, details: string) => ({
  request_id: "11111111-2222-4333-8444-555555555555", kind, channel: "portal", details, submitted_at: "2026-12-14T10:00:00Z",
  due_by: "2027-01-13T10:00:00Z", status: "submitted", overdue: false, events: [], order_id: kind === "order_cancellation" ? ORDER : null,
});

function serve(post: (path: string, body: unknown) => Response) {
  const listed: unknown[] = [];
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${path}`;
    calls.push(init?.body ? `${call} ${init.body}` : call);
    if (call === "GET /portal/me/requests") return json(200, listed);
    if (call === "GET /portal/me/request-timelines") return json(200, [{ kind: "consent_withdrawal", respond_within_days: 30, legal_maximum_days: null }]);
    if (init?.method === "POST") {
      const r = post(path, JSON.parse(String(init.body)));
      if (r.status === 201) listed.push(made("consent_withdrawal", "Withdraw research consent"));
      return r;
    }
    return json(404, {});
  }));
  return calls;
}

describe("privacy requests", () => {
  it("sends a consent withdrawal in the patient's words and lists it", async () => {
    const calls = serve((_p, b) => json(201, made((b as { kind: string }).kind, (b as { details: string }).details)));
    render(<PrivacyRequests />);
    const user = userEvent.setup();
    expect(await screen.findByText(/answers within 30 days/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Your request"), "Withdraw research consent");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Your request was sent")).toBeInTheDocument();
    expect(calls).toContain('POST /portal/me/requests {"kind":"consent_withdrawal","details":"Withdraw research consent"}');
    await waitFor(() => expect(screen.getByText("Withdraw research consent")).toBeInTheDocument());
  });

  it("sends nothing without a description", async () => {
    const calls = serve(() => json(201, {}));
    render(<PrivacyRequests />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Send request" }));
    expect(screen.getByText("Please describe your request.")).toBeInTheDocument();
    expect(calls.some((c) => c.startsWith("POST"))).toBe(false);
  });

  it("says plainly when a request for a minor must come from a guardian", async () => {
    serve(() => json(403, { detail: "Requests for a patient under 18 are made by their parent or guardian through the hospital's data protection contact." }));
    render(<PrivacyRequests />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Your request"), "x");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/parent or guardian/)).toBeInTheDocument();
  });
});

describe("asking to cancel a test", () => {
  it("asks first, then sends the reason for that test only", async () => {
    const calls = serve(() => json(201, made("order_cancellation", "Moving city")));
    render(<AskToCancel orderId={ORDER} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Ask to cancel this test" }));
    await user.type(screen.getByLabelText("Reason (optional)"), "Moving city");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Your request was sent")).toBeInTheDocument();
    expect(calls).toContain(`POST /portal/me/tests/${ORDER}/cancellation-requests {"reason":"Moving city"}`);
  });

  it("shows the hospital's answer when a request is already open", async () => {
    serve(() => json(409, { detail: "A request to cancel this order is already open." }));
    render(<AskToCancel orderId={ORDER} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Ask to cancel this test" }));
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/already open/)).toBeInTheDocument();
  });
});
