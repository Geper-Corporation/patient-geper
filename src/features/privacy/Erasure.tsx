import { Link } from "react-router-dom";
import { Notice } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { privacy } from "../../services/privacy";
import type { Erasure } from "../../types/api";
import { formatDate, formatDateTime } from "../../utils/format";

function Lists({ e }: { e: Erasure }) {
  return (
    <>
      {e.what_is_deleted.length > 0 && (<><p><strong>What is deleted</strong></p><ul className="bullets">{e.what_is_deleted.map((w) => <li key={w}>{w}</li>)}</ul></>)}
      {e.what_is_kept.length > 0 && (<><p><strong>What is kept</strong></p><ul className="bullets">{e.what_is_kept.map((w) => <li key={w}>{w}</li>)}</ul></>)}
    </>
  );
}

/** What the patient sees about an approved request to delete their information. `brief` is the dashboard's short form. */
export function ErasureView({ erasure: e, brief = false }: { erasure: Erasure; brief?: boolean }) {
  if (e.state === "scheduled") {
    return (
      <Notice tone="warn" title="Your hospital has approved deleting your information">
        <p>Your information will be deleted on {formatDateTime(e.delete_after)}. Until then you can still read your records here, but no new tests can be ordered.</p>
        {brief ? <p><Link to="/portal/privacy">See what is deleted and what is kept</Link></p> : (
          <>
            <Lists e={e} />
            <p>Records the law requires your hospital to keep, such as test results and reports, stay for that time.</p>
            <p>If you don't want this to happen, contact your hospital or send a request below before {formatDateTime(e.delete_after)}.</p>
          </>
        )}
      </Notice>
    );
  }
  if (e.state === "cancelled") {
    if (brief) return null;
    return (
      <Notice title="The deletion of your information was cancelled">
        <p>Your hospital approved deleting your information on {formatDate(e.approved_at)}, then cancelled it. Nothing was deleted.</p>
      </Notice>
    );
  }
  if (brief) return null;
  return (
    <Notice title="Your information has been deleted">
      <p>Your hospital deleted your information after {formatDate(e.delete_after)}.</p>
      <Lists e={e} />
    </Notice>
  );
}

/** Loads the erasure and shows it; nothing at all when there is none or it can't be read. */
export function ErasureBanner({ brief = false }: { brief?: boolean }) {
  const load = useLoad((s) => privacy.getErasure(s));
  if (!load.data) return null;
  return <ErasureView erasure={load.data} brief={brief} />;
}
