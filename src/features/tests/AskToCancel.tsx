import { useState } from "react";
import { ConfirmDialog, Notice } from "../../components/common/ui";
import { ApiError, errorMessage } from "../../services/api-client";
import { privacy } from "../../services/privacy";
import { formatDate } from "../../utils/format";

/** Asks the hospital to cancel one of the patient's own tests. Staff decide: nothing is cancelled by asking. */
export function AskToCancel({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const made = await privacy.askToCancelTest(orderId, reason);
      setDone(made.due_by);
      setOpen(false);
    } catch (e) {
      setOpen(false);
      setError(e instanceof ApiError && (e.status === 409 || e.status === 403) && typeof e.detail === "string" && e.detail ? e.detail : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) return <Notice tone="success" title="Your request was sent"><p>Your hospital will reply by {formatDate(done)}. The test goes on until they cancel it. You can follow it on the Privacy & consent page.</p></Notice>;
  return (
    <>
      {error && <Notice tone="danger">{error}</Notice>}
      <button type="button" className="btn" onClick={() => setOpen(true)} disabled={busy}>Ask to cancel this test</button>
      <ConfirmDialog open={open} title="Ask to cancel this test?" confirmLabel={busy ? "Sending…" : "Send request"} onConfirm={send} onCancel={() => setOpen(false)}>
        <p>Your hospital reviews the request before anything is cancelled.</p>
        <label htmlFor="cancel-reason">Reason (optional)</label>
        <textarea id="cancel-reason" rows={3} maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </ConfirmDialog>
    </>
  );
}
