import { useState } from "react";
import { errorMessage } from "../../services/api-client";
import { privacy } from "../../services/privacy";
import type { ConsentNotice } from "../../types/api";
import { formatDate } from "../../utils/format";

/** Which notice a consent was given under, in plain words. */
export const noticeLabel = (version: string | null | undefined) =>
  version ? `Given under notice ${version}` : "Given before notices were versioned";

/** "Read the current notice": the privacy notice consents are given under now, fetched only when asked for. */
export function CurrentNotice() {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<ConsentNotice | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (notice !== undefined || busy) return;
    setBusy(true);
    setError(null);
    try { setNotice(await privacy.getConsentNotice()); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div className="current-notice">
      <button type="button" className="btn btn-link" aria-expanded={open} aria-controls="current-notice" onClick={() => void toggle()}>
        {open ? "Hide the current notice" : "Read the current notice"}
      </button>
      {open && (
        <div id="current-notice">
          {busy ? <p className="muted" role="status">Loading the notice…</p>
            : error ? <p role="alert">{error}</p>
            : !notice ? <p className="muted">Your hospital's notice can't be shown here yet. Ask your hospital for a copy.</p>
            : (
              <>
                <p className="muted">Notice {notice.version}, in use from {formatDate(notice.effective_from)}</p>
                <div className="notice-text">{notice.text}</div>
              </>
            )}
        </div>
      )}
    </div>
  );
}
