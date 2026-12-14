import { Link, useParams } from "react-router-dom";
import { Icon } from "../../components/common/Icon";
import { BackLink, Badge, Card, Empty, Facts, Gate, PageHeader } from "../../components/common/ui";
import { StageTracker } from "../../components/tests/StageTracker";
import { useLoad } from "../../hooks/useLoad";
import { reports as reportsApi } from "../../services/reports";
import { getTests } from "../../services/tests";
import { formatDate, shortRef } from "../../utils/format";
import { isStanding, isWithdrawn, newestFirst, reportStatus, standing, testName, testStatus } from "../../utils/model";
import { stageState } from "../../utils/stages";
import { AskToCancel } from "./AskToCancel";

const date = (d: string | null | undefined) => (d ? formatDate(d) : null);

export function TestDetail() {
  const { orderId = "" } = useParams();
  // There is no single-test endpoint: the patient's own list is read and the one asked for is picked out of it.
  const load = useLoad((s) => Promise.all([getTests(s), reportsApi.getAll(s), reportsApi.getVersions(s)]), orderId);

  return (
    <>
      <BackLink to="/portal/tests">All tests</BackLink>
      <Gate load={load}>
        {([tests, reportList, versions]) => {
          const t = tests.find((x) => x.order_id === orderId);
          if (!t) return (<><PageHeader art="tests" title="Test not found" /><Empty title="We couldn't find that test" icon="test"><p>It may not belong to your account.</p></Empty></>);
          const status = testStatus(t);
          const now = standing(t);
          const mine = newestFirst(reportList.filter(isStanding).filter((r) => r.order_id === t.order_id));
          const dates: Array<[string, string | null]> = [
            ["Ordered", date(t.created_at)],
            ["Sent to the laboratory", date(t.placed_at)],
            ["Sample received", date(t.details?.sample_received_at)],
            ["Quality check", date(t.details?.quality_checked_at)],
            ["Analysis completed", date(t.details?.analysis_completed_at)],
          ];
          if (t.cancelled_at) dates.push(["Cancelled", date(t.cancelled_at)]);
          return (
            <>
              <PageHeader art="tests" title={testName(t)} intro={`Test reference ${shortRef(t.order_id)}`}>
                <Badge tone={status.tone}>{status.label}</Badge>
              </PageHeader>
              <div className={`summary summary-${status.tone}`}>
                <Icon name={now.needsAction ? "alert" : "info"} />
                <div>
                  <p className="standing">{now.where}</p>
                  <p>{status.description}</p>
                  {status.key !== "cancelled" && !now.needsAction && <p className="muted">{now.action}</p>}
                </div>
              </div>
              <div className="split">
              <Card title="Progress">
                <StageTracker order={t} />
              </Card>
              <div className="stack">
              <Card title="Dates">
                <Facts items={dates} />
              </Card>
              {!t.cancelled_at && status.key !== "cancelled" && mine.length === 0 && (
                <Card title="Cancel this test">
                  <AskToCancel orderId={t.order_id} />
                </Card>
              )}
              <Card title="Reports for this test">
                {mine.length === 0 ? (
                  <p className="muted">
                    No report is available for this test.
                    {reportList.some(isWithdrawn) && stageState(t, "review") === "completed" && (
                      <> You also have a withdrawn report under <Link to="/portal/reports">Reports Archive</Link>; the portal cannot tell which test it was for.</>
                    )}
                  </p>
                ) : (
                  <ul className="list">
                    {mine.map((r) => {
                      const rs = reportStatus(r, versions.find((v) => v.report_id === r.report_id));
                      return (
                        <li key={r.report_id} className="row">
                          <div>
                            <Link to={`/portal/reports/${r.report_id}`} className="row-title">Report {shortRef(r.report_id)}</Link>
                            <p className="muted">Released {formatDate(r.released_at)}</p>
                          </div>
                          <Badge tone={rs.tone}>{rs.label}</Badge>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
              </div>
              </div>
            </>
          );
        }}
      </Gate>
    </>
  );
}
