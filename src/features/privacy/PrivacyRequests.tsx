import { useState, type FormEvent } from "react";
import { Badge, Card, Notice } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { ApiError, errorMessage } from "../../services/api-client";
import { privacy } from "../../services/privacy";
import type { PrivacyRequest, RequestKind, RequestTimeline } from "../../types/api";
import { formatDate, shortRef } from "../../utils/format";
import type { Tone } from "../../utils/model";

type AskableKind = Exclude<RequestKind, "order_cancellation">;

/** What each kind of request is, in plain words. The order is the order a patient is most likely to need them. */
export const KINDS: Array<{ kind: AskableKind; label: string; hint: string }> = [
  { kind: "consent_withdrawal", label: "Withdraw my consent", hint: "Tell us which consent you want to withdraw. Your hospital will explain what it means for your testing before anything changes." },
  { kind: "access", label: "Get a copy of my information", hint: "Ask for the information the hospital holds about you." },
  { kind: "correction", label: "Correct my information", hint: "Tell us what is wrong and what it should say." },
  { kind: "erasure", label: "Delete my information", hint: "Your hospital deletes what it can, such as your sign-in, contact details and messages. Your medical records (tests, samples and reports) must be kept by law for a set time, so they stay. Your hospital will tell you what is deleted and when, before anything happens." },
  { kind: "grievance", label: "Make a complaint", hint: "Tell us what went wrong. Complaints are answered within 90 days at most." },
  { kind: "nomination", label: "Name someone to act for me", hint: "Name a person who can use these rights for you if you cannot. Give their name and how to reach them." },
  { kind: "other", label: "Something else", hint: "Ask anything else about your information." },
];

export const kindLabel = (kind: string) =>
  kind === "order_cancellation" ? "Cancel a test" : KINDS.find((k) => k.kind === kind)?.label ?? kind.replace(/_/g, " ");

const STATUS: Record<string, [Tone, string]> = {
  submitted: ["info", "Sent"],
  acknowledged: ["info", "Being looked at"],
  resolved: ["good", "Answered"],
  rejected: ["warn", "Declined"],
};
const EVENT: Record<string, string> = { acknowledged: "Your hospital is looking at it", resolved: "Answered", rejected: "Declined" };
const MAX = 4000;

function days(timelines: RequestTimeline[], kind: string): string | null {
  const t = timelines.find((x) => x.kind === kind);
  return t ? `Your hospital answers within ${t.respond_within_days} days.` : null;
}

function failure(e: unknown): string {
  if (e instanceof ApiError && (e.status === 403 || e.status === 400) && typeof e.detail === "string" && e.detail) return e.detail;
  if (e instanceof ApiError && e.status === 429) return "You already have many open requests. Please wait for a reply, or contact your hospital.";
  return errorMessage(e);
}

export function RequestRow({ r }: { r: PrivacyRequest }) {
  const [tone, label] = STATUS[r.status] ?? ["neutral", r.status];
  return (
    <li className="row">
      <div>
        <p className="row-title">{kindLabel(r.kind)} <span className="muted">· {shortRef(r.request_id)}</span></p>
        <p className="muted">
          Sent {formatDate(r.submitted_at)} · due by {formatDate(r.due_by)}
          {r.overdue && <> · <strong>past its due date</strong></>}
        </p>
        <p className="muted">{r.details}</p>
        {r.events.map((e, i) => (
          <p key={i}><strong>{EVENT[e.event] ?? e.event}</strong> {formatDate(e.recorded_at)}{e.note && <>: {e.note}</>}</p>
        ))}
      </div>
      <Badge tone={tone}>{label}</Badge>
    </li>
  );
}

/** The patient's own requests about their data, and a form to make a new one. */
export function PrivacyRequests() {
  const load = useLoad((s) => Promise.all([privacy.getRequests(s), privacy.getTimelines(s).catch((): RequestTimeline[] => [])]));
  const [kind, setKind] = useState<AskableKind>("consent_withdrawal");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<PrivacyRequest | null>(null);

  const chosen = KINDS.find((k) => k.kind === kind)!;
  const timelines = load.data?.[1] ?? [];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!details.trim()) { setError("Please describe your request."); return; }
    setBusy(true);
    setError(null);
    try {
      setSent(await privacy.submit(kind, details.trim()));
      setDetails("");
      load.reload();
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="split">
      <Card title="Make a request">
        {sent && (
          <Notice tone="success" title="Your request was sent">
            <p>Your hospital's data protection contact will answer by {formatDate(sent.due_by)}. Sending a request does not by itself change, delete or withdraw anything.</p>
          </Notice>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <form onSubmit={submit} noValidate>
          <label htmlFor="request-kind">What would you like to do?</label>
          <select id="request-kind" value={kind} onChange={(e) => { setKind(e.target.value as AskableKind); setSent(null); }}>
            {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
          <p className="muted">{chosen.hint} {days(timelines, kind)}</p>
          <label htmlFor="request-details">Your request</label>
          <textarea id="request-details" rows={5} maxLength={MAX} value={details} onChange={(e) => setDetails(e.target.value)} />
          <p className="muted">{details.length} / {MAX}</p>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Sending…" : "Send request"}</button>
        </form>
      </Card>
      <Card title="Your requests">
        {load.loading ? <p className="muted">Loading your requests…</p>
          : load.error ? <p role="alert">{load.error}</p>
          : load.data![0].length === 0 ? <p className="muted">You haven't made any requests.</p>
          : <ul className="list">{load.data![0].map((r) => <RequestRow key={r.request_id} r={r} />)}</ul>}
      </Card>
    </div>
  );
}
