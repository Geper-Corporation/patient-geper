import { Card } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { privacy } from "../../services/privacy";
import type { BreachNotice } from "../../types/api";
import { formatDate } from "../../utils/format";

function Item({ n }: { n: BreachNotice }) {
  const parts: Array<[string, string]> = [
    ["What happened", n.description],
    ["What it may mean for you", n.consequences],
    ["What your hospital did", n.mitigation],
    ["What you can do", n.safety_measures],
    ["Who to contact", n.contact],
  ];
  return (
    <li className="breach-notice">
      <p className="row-title">Sent {formatDate(n.sent_at)}</p>
      {parts.filter(([, text]) => text.trim()).map(([label, text]) => (
        <div key={label}><p><strong>{label}</strong></p><p className="notice-text">{text}</p></div>
      ))}
    </li>
  );
}

/** Notices the hospital sent about a breach that affected the patient's data. Nothing is shown when there are none. */
export function BreachNotices() {
  const load = useLoad((s) => privacy.getBreachNotices(s));
  if (!load.data || load.data.length === 0) return null;
  return (
    <Card title="Notices from your hospital">
      <p className="muted">Your hospital told you about a problem that affected your information.</p>
      <ul className="list">{load.data.map((n) => <Item key={n.notice_id} n={n} />)}</ul>
    </Card>
  );
}
