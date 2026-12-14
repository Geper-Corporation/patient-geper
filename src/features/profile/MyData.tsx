import { useState, type FormEvent } from "react";
import { Card, Notice } from "../../components/common/ui";
import { errorMessage } from "../../services/api-client";
import { patient as patientApi } from "../../services/patient";
import { privacy } from "../../services/privacy";
import { reports as reportsApi } from "../../services/reports";
import { getTests } from "../../services/tests";
import { formatDate } from "../../utils/format";
import { saveFile } from "../../utils/save-file";

/** Everything the portal shows about the patient, gathered from their own routes into one file. Nothing is kept by the portal. */
export async function collectMyData(): Promise<Record<string, unknown>> {
  const [me, account, tests, reportList, versions, consents, requests, held] = await Promise.all([
    patientApi.getProfile(), patientApi.getAccount(), getTests(), reportsApi.getAll(), reportsApi.getVersions(),
    privacy.getConsents(), privacy.getRequests(), privacy.getDataSummary().catch(() => null),
  ]);
  return {
    exported_at: new Date().toISOString(),
    about: "Your information as MY GE FILE shows it. Report documents are downloaded separately, from each report.",
    profile: { name: me.name, date_of_birth: me.dob, sex: me.sex },
    account: { email: account.email, hospital: account.organisation_name },
    tests, reports: reportList, report_history: versions, consents, requests, data_held: held,
  };
}

export function DownloadMyData() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await collectMyData();
      saveFile(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `my-ge-file-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Download my information">
      <p className="muted">A file with your details, tests, reports list, consents and requests, as this portal shows them. It goes straight to your device.</p>
      {error && <Notice tone="danger">{error}</Notice>}
      <button type="button" className="btn" onClick={download} disabled={busy}>{busy ? "Preparing…" : "Download my information"}</button>
    </Card>
  );
}

/** Asks the hospital to correct the patient's details. Identity details are changed by the hospital, never by the patient directly. */
export function AskToCorrect() {
  const [field, setField] = useState("Full name");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim()) { setError("Tell us what it should say."); return; }
    setBusy(true);
    setError(null);
    try {
      const made = await privacy.submit("correction", `Please correct my ${field.toLowerCase()}. It should be: ${value.trim()}`);
      setDue(made.due_by);
      setValue("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Correct my details">
      {due && <Notice tone="success" title="Your request was sent">Your hospital will reply by {formatDate(due)} and makes the change once they've checked it. You can follow it on the Privacy & consent page.</Notice>}
      {error && <Notice tone="danger">{error}</Notice>}
      <form onSubmit={send} noValidate>
        <label htmlFor="correct-field">What is wrong?</label>
        <select id="correct-field" value={field} onChange={(e) => setField(e.target.value)}>
          {["Full name", "Date of birth", "Sex", "Something else"].map((f) => <option key={f}>{f}</option>)}
        </select>
        <label htmlFor="correct-value">What should it say?</label>
        <input id="correct-value" maxLength={500} value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Sending…" : "Ask my hospital to correct it"}</button>
      </form>
    </Card>
  );
}
