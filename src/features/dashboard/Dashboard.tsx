import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Icon, type IconName } from "../../components/common/Icon";
import { Badge, Empty, Gate } from "../../components/common/ui";
import { useNotices } from "../../components/layout/TopActions";
import { DownloadReport } from "../../components/reports/DownloadReport";
import { StageTracker } from "../../components/tests/StageTracker";
import { useLoad } from "../../hooks/useLoad";
import { ErasureBanner } from "../privacy/Erasure";
import { reports as reportsApi } from "../../services/reports";
import { getTests } from "../../services/tests";
import type { Report, ReportVersion, Test } from "../../types/api";
import { firstName, formatDate, shortRef } from "../../utils/format";
import { buildTimeline, isStanding, lastUpdate, matchesFilter, newestFirst, recordNotices, reportStatus, sortTests, standing, testName, testStatus, type NoticeKind, type RecordNotice } from "../../utils/model";
import { useSession } from "../authentication/session";

const KIND: Record<NoticeKind, [IconName, string]> = {
  qc: ["alert", "Action needed"],
  withdrawn: ["ban", "Withdrawn"],
  retracted: ["ban", "Retracted"],
  newer: ["replace", "Amendment"],
};

const QUICK: Array<[string, string, string, IconName]> = [
  ["/portal/tests", "My Tests", "Track your genetic tests and orders", "dna"],
  ["/portal/reports", "Reports Archive", "Every report released to you", "layers"],
  ["/portal/timeline", "Genetic Timeline", "Your testing journey over time", "route"],
  ["/portal/trends", "Health Insights", "Where your tests and reports stand", "heart"],
];

/** Every notice is listed; none is collapsed or hidden behind a control. */
function Attention({ notices }: { notices: RecordNotice[] }) {
  if (!notices.length) return null;
  return (
    <section className="attention" aria-labelledby="attention-title">
      <div className="section-head">
        <h2 id="attention-title">Needs your attention<span className="count">{notices.length}</span></h2>
      </div>
      <ul className="alerts">
        {notices.map((n) => (
          <li key={n.key} className={`alert alert-${n.tone}`}>
            <span className="alert-icon"><Icon name={KIND[n.kind][0]} /></span>
            <div>
              <span className="alert-tag">{KIND[n.kind][1]}</span>
              <h3>{n.title}</h3>
              <p>{n.text} <span className="muted">Ref {n.ref}</span></p>
            </div>
            <Link className="alert-link" to={n.to}>View details<span className="sr-only">: {n.title}, ref {n.ref}</span><Icon name="next" size={16} /></Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The test in progress that moved most recently. */
function Experiment({ active, reportList }: { active: Test[]; reportList: Report[] }) {
  const t = active[0];
  return (
    <section className="panel experiment" aria-labelledby="experiment-title">
      <div className="panel-head">
        <h2 id="experiment-title"><Icon name="test" size={22} />Active Experiment</h2>
        <Link to="/portal/tests?status=in_progress">View all{active.length > 1 ? ` ${active.length} active tests` : ""}<Icon name="next" size={16} /></Link>
      </div>
      {!t ? <p className="muted">You have no tests in progress.</p> : (
        <article className="specimen">
          <div className="row">
            <div>
              <h3><Link to={`/portal/tests/${t.order_id}`}>{testName(t)}</Link></h3>
              <p className="muted"><span className="ref">Ref {shortRef(t.order_id)}</span> · Ordered {formatDate(t.created_at)} · Last update {formatDate(lastUpdate(t, reportList))}</p>
            </div>
            <Badge tone={testStatus(t).tone}>{testStatus(t).label}</Badge>
          </div>
          <StageTracker order={t} compact label={`Progress of ${testName(t)}, ref ${shortRef(t.order_id)}`} />
          <div className="current-step">
            <Icon name="info" />
            <div>
              <p className="standing">{standing(t).where}</p>
              <p>{testStatus(t).description} {standing(t).action}</p>
            </div>
            <Link className="btn btn-small" to={`/portal/tests/${t.order_id}`}>View details<span className="sr-only">: {testName(t)}, ref {shortRef(t.order_id)}</span></Link>
          </div>
        </article>
      )}
    </section>
  );
}

/** Only reports that stand: never one that was withdrawn, retracted or replaced. */
function RecentReports({ current, tests, versions }: { current: Report[]; tests: Test[]; versions: ReportVersion[] }) {
  return (
    <section className="panel" aria-labelledby="recent-title">
      <div className="panel-head">
        <h2 id="recent-title"><Icon name="report" size={22} />Recent Reports</h2>
        <Link to="/portal/reports">View all<Icon name="next" size={16} /></Link>
      </div>
      {current.length === 0 ? <p className="muted">No current report has been released to you.</p> : (
        <ul className="report-cards">
          {newestFirst(current).slice(0, 3).map((r) => {
            const status = reportStatus(r, versions.find((v) => v.report_id === r.report_id));
            const test = isStanding(r) ? tests.find((t) => t.order_id === r.order_id) : undefined;
            return (
              <li key={r.report_id}>
                <span className="tile-icon"><Icon name="dna" /></span>
                <div>
                  <Link to={`/portal/reports/${r.report_id}`} className="row-title">{test ? testName(test) : "Report"} · {shortRef(r.report_id)}</Link>
                  <p className="muted">Released {formatDate(r.released_at)}</p>
                  <Badge tone={status.tone}>{status.label}</Badge>
                </div>
                <DownloadReport iconOnly reportId={r.report_id} label={`Download report (PDF), ref ${shortRef(r.report_id)}`} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Records({ tests, reportList, versions }: { tests: Test[]; reportList: Report[]; versions: ReportVersion[] }) {
  const notices = recordNotices(tests, reportList, versions);
  const { publish } = useNotices();
  // handed to the bell, once for each set of records
  useEffect(() => { publish(notices); }, [tests, reportList, versions]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = reportList.filter((r) => ["released", "amended"].includes(reportStatus(r, versions.find((v) => v.report_id === r.report_id)).key));
  const active = sortTests(tests.filter((t) => matchesFilter(t, "in_progress")), "updated", reportList)
    .sort((a, b) => Number(testStatus(a).key !== "in_progress") - Number(testStatus(b).key !== "in_progress"));
  // report releases are already listed under "Recent Reports", so only test events are repeated here
  const activity = buildTimeline(tests, reportList, versions).filter((e) => e.to.startsWith("/portal/tests/")).slice(0, 4);
  const stats: Array<[string, number, string, IconName, string]> = [
    ["Total Tests", tests.length, "/portal/tests", "test", "plain"],
    ["In Progress", active.length, "/portal/tests?status=in_progress", "replace", "blue"],
    ["Completed", tests.filter((t) => matchesFilter(t, "completed")).length, "/portal/tests?status=completed", "check", "green"],
    ["Reports Ready", current.length, "/portal/reports", "report", "violet"],
  ];
  return (
    <>
      <div className="lab-main">
        <ul className="stats" aria-label="Testing overview">
          {stats.map(([label, value, to, icon, tint]) => (
            <li key={label}><Link to={to} className={`stat stat-${tint}`}><span className="stat-icon"><Icon name={icon} size={24} /></span><span className="stat-text"><strong>{value}</strong> <span>{label}</span></span></Link></li>
          ))}
        </ul>
        <Attention notices={notices} />
        <Experiment active={active} reportList={reportList} />
      </div>
      <div className="lab-side">
        <RecentReports current={current} tests={tests} versions={versions} />
        <section className="panel" aria-labelledby="activity-title">
          <div className="panel-head">
            <h2 id="activity-title">Recent test activity</h2>
            <Link to="/portal/timeline">Full timeline<Icon name="next" size={16} /></Link>
          </div>
          {activity.length === 0 ? <p className="muted">No test activity is recorded yet.</p> : (
            <ul className="activity">
              {activity.map((e) => (
                <li key={e.key} className={`tone-${e.tone}`}>
                  <Link to={e.to}>{e.title}</Link>
                  <p className="muted">{formatDate(e.at)} · {e.subject}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export function Dashboard() {
  const { patient } = useSession();
  const load = useLoad((s) => Promise.all([getTests(s), reportsApi.getAll(s), reportsApi.getVersions(s)]));
  const name = firstName(patient?.name ?? "");
  useEffect(() => { document.title = "Laboratory · MY GE FILE"; }, []);

  return (
    <>
    <ErasureBanner brief />
    <div className="lab">
      <header className="lab-hero">
        <div className="lab-art" aria-hidden="true" />
        <p className="eyebrow">Personal genetics lab</p>
        <h1 tabIndex={-1}>Hello, <span>{name}</span></h1>
        <p>Your genetic tests, reports and insights — in one place.</p>
      </header>
      <Gate load={load}>
        {([tests, reportList, versions]) =>
          !tests.length && !reportList.length ? (
            <div className="lab-main">
              <Empty title="No tests yet" icon="test">
                <p>Your testing information will appear here once your hospital creates a test order for you.</p>
              </Empty>
            </div>
          ) : <Records tests={tests} reportList={reportList} versions={versions} />}
      </Gate>
      <nav className="quick" aria-label="Quick access">
        <ul>
          {QUICK.map(([to, title, text, icon]) => (
            <li key={to}>
              <Link to={to}>
                <Icon name={icon} size={30} />
                <strong>{title}</strong>
                <span>{text}</span>
                <Icon name="next" size={20} />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
    </>
  );
}
