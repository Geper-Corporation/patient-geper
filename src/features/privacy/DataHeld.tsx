import { Card, Facts } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { privacy } from "../../services/privacy";
import { formatDate } from "../../utils/format";

/** DPDP s.11: what the laboratory system holds about the patient (counts only) and who their reports were released to. */
export function DataHeld() {
  const load = useLoad((s) => privacy.getDataSummary(s));
  if (load.loading) return <Card title="What we hold about you"><p className="muted">Loading…</p></Card>;
  if (load.error || !load.data) return <Card title="What we hold about you"><p role="alert">{load.error ?? "This summary can't be shown right now."}</p></Card>;
  const d = load.data;
  const h = d.held;
  return (
    <Card title="What we hold about you">
      <Facts items={[
        ["Record created", formatDate(d.record_created_at)],
        ["Test orders", String(h.test_orders)],
        ["Samples", String(h.samples)],
        ["Genetic data files", String(h.variant_files)],
        ["Analyses", String(h.interpretations)],
        ["Reports", String(h.reports)],
      ]} />
      {d.genomic_file_retention_days.length > 0 && (
        <p className="muted">Genetic data files are kept for {Array.from(new Set(d.genomic_file_retention_days)).map((n) => `${n} days`).join(" or ")}.</p>
      )}
      <h3>Who your reports were sent to</h3>
      {d.released_to.length === 0 ? <p className="muted">No report has been sent to anyone outside the laboratory.</p> : (
        <ul className="list">
          {d.released_to.map((r) => (
            <li key={r.recipient} className="row"><div><p className="row-title">{r.recipient}</p><p className="muted">{r.release_count} time{r.release_count === 1 ? "" : "s"}, last on {formatDate(r.last_released_at)}</p></div></li>
          ))}
        </ul>
      )}
      <h3>Other organisations that process your data</h3>
      {d.processors.declared && d.processors.entries.length > 0 ? (
        <ul className="bullets">{d.processors.entries.map((p) => <li key={p.name}><strong>{p.name}</strong> ({p.role}): {p.data_shared}</li>)}</ul>
      ) : <p className="muted">Your hospital hasn't listed any here yet. Ask them if you'd like to know.</p>}
      <p className="muted">{d.scope_notice}</p>
    </Card>
  );
}
