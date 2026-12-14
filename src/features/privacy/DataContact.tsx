import { Card } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { privacy } from "../../services/privacy";
import { dialable } from "../../utils/format";

/** The person the hospital has named to answer questions about how the patient's data is used. */
export function DataContactCard() {
  const load = useLoad((s) => privacy.getDataContact(s));
  return (
    <div id="data-contact">
      <Card title="Questions about your data">
        {load.loading ? <p className="muted">Loading…</p>
          : load.error ? <p role="alert">Your hospital's contact can't be shown right now. You can still send a request below.</p>
          : !load.data ? <p className="muted">Your hospital hasn't named a contact for questions about your data yet. You can send them a request below.</p>
          : (() => {
            const c = load.data;
            const number = c.phone ? dialable(c.phone) : null;
            return (
              <>
                <p>If you have a question about how your information is used, you can contact:</p>
                <p><strong>{c.name}</strong><br /><span className="muted">{c.title}</span></p>
                <p>
                  Email: <a href={`mailto:${c.email}`}>{c.email}</a>
                  {c.phone && <><br />Phone: {number ? <a href={`tel:${number}`}>{c.phone}</a> : c.phone}</>}
                  {c.address && <><br /><span className="address">{c.address}</span></>}
                </p>
                <p className="muted">You can also send a request below.</p>
              </>
            );
          })()}
      </Card>
    </div>
  );
}
