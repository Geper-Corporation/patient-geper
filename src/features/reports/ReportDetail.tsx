import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { HospitalContact } from "../../components/common/HospitalContact";
import { DownloadReport } from "../../components/reports/DownloadReport";
import { BackLink, Badge, Card, Empty, ErrorState, Facts, Loading, Notice, PageHeader } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { ApiError } from "../../services/api-client";
import { patient as patientApi } from "../../services/patient";
import { reports as reportsApi } from "../../services/reports";
import { getTests } from "../../services/tests";
import { formatDate, shortRef } from "../../utils/format";
import { isStanding, isWithdrawn, reportStatus, testName, versionChain } from "../../utils/model";

export function ReportDetail() {
  const { reportId = "" } = useParams();
  const load = useLoad(async (s) => {
    const report = await reportsApi.getById(reportId, s);
    const [versions, tests, account] = await Promise.all([reportsApi.getVersions(s), getTests(s), patientApi.getAccount(s)]);
    return { report, versions, tests, account };
  }, reportId);

  const back = <BackLink to="/portal/reports">All reports</BackLink>;
  if (load.loading) return <>{back}<Loading /></>;
  if (load.errorObj instanceof ApiError && load.errorObj.status === 404) {
    return (<>{back}<PageHeader art="reports" title="Report not available" /><Empty title="This report is not available" icon="report"><p>It may not have been released, or it does not belong to your account.</p></Empty></>);
  }
  if (!load.data) return <>{back}<ErrorState message={load.error ?? "Something went wrong."} onRetry={load.reload} /></>;

  const { report, versions, tests, account } = load.data;
  const version = versions.find((v) => v.report_id === report.report_id);
  const status = reportStatus(report, version);
  const test = isStanding(report) ? tests.find((t) => t.order_id === report.order_id) : undefined;
  const chain = versionChain(report.report_id, versions);

  const facts: Array<[string, ReactNode]> = [["Released to you", formatDate(report.released_at)], ["Status", status.label]];
  if (isWithdrawn(report)) facts.push(["Withdrawn", formatDate(report.withdrawn_at)]);
  if (chain.length > 1) facts.push(["Version", `${chain.findIndex((v) => v.report_id === report.report_id) + 1} of ${chain.length}`]);
  if (test) facts.push(["Related test", <Link to={`/portal/tests/${test.order_id}`}>{testName(test)} · {shortRef(test.order_id)}</Link>]);

  return (
    <>
      {back}
      <PageHeader art="reports" title={test ? `${testName(test)} report` : "Report"} intro={`Report reference ${shortRef(report.report_id)}`}>
        <Badge tone={status.tone}>{status.label}</Badge>
      </PageHeader>

      {status.key !== "released" && (
        <Notice tone={status.tone === "bad" ? "danger" : status.tone === "warn" ? "warn" : "info"} title={status.label}>
          <p>{status.description}</p>
          {version?.superseded_by_report_id && <p><Link to={`/portal/reports/${version.superseded_by_report_id}`}>Open the newer version</Link></p>}
        </Notice>
      )}

      <div className="split">
        <div className="stack">
          {!isWithdrawn(report) && (
            <Card title="Your report">
              <p>
                The download is your patient report: your results in everyday language, once a clinician has approved it. Ask your
                doctor or {account.organisation_name} to talk through what it means for you.
              </p>
              <p>You can also ask your healthcare provider for the full clinical report, subject to your access rights and their policy.</p>
              <div className="download"><DownloadReport key={report.report_id} reportId={report.report_id} checkReady /></div>
              <HospitalContact account={account} />
            </Card>
          )}
          {chain.length > 1 && (
            <Card title="Version history">
              <p className="muted">An amended report is not the same as the version before it. Rely only on the current version.</p>
              <ol className="list versions">
                {chain.map((v, i) => (
                  <li key={v.report_id}>
                    {v.report_id === report.report_id ? <strong>Version {i + 1} (this page)</strong> : <Link to={`/portal/reports/${v.report_id}`}>Version {i + 1}</Link>}
                    <p className="muted">
                      {i === 0 ? "Released" : "Amendment released"} {formatDate(v.released_at)} · {v.is_retracted ? "Retracted" : v.superseded_by_report_id ? "Previous version" : "Current version"}
                    </p>
                  </li>
                ))}
              </ol>
            </Card>
          )}
        </div>
        <div className="stack">
          <Card title="Report information">
            <Facts items={facts} />
          </Card>
        </div>
      </div>
    </>
  );
}
