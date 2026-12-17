import { HospitalContact } from "../../components/common/HospitalContact";
import { Badge, Card, Gate, Notice, PageHeader } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { patient as patientApi } from "../../services/patient";
import { privacy } from "../../services/privacy";
import { formatDate } from "../../utils/format";
import { BreachNotices } from "./BreachNotices";
import { CurrentNotice, noticeLabel } from "./ConsentNotice";
import { DataContactCard } from "./DataContact";
import { DataHeld } from "./DataHeld";
import { ErasureBanner } from "./Erasure";
import { PrivacyRequests } from "./PrivacyRequests";

const STATUS = { active: ["good", "Active"], withdrawn: ["warn", "Withdrawn"], replaced: ["neutral", "Replaced"] } as const;
export const scopeLabel = (scope: string) => scope.replace(/[_-]+/g, " ").replace(/^./, (c) => c.toUpperCase());

export function Privacy() {
  const load = useLoad((s) => Promise.all([privacy.getConsents(s), patientApi.getAccount(s)]));
  return (
    <>
      <PageHeader art="privacy" eyebrow="Your account" title="Privacy & consent" intro="The consent your hospital has recorded for you, what it holds about you, and requests you can make about your information." />
      <ErasureBanner />
      <BreachNotices />
      <Gate load={load}>
        {([consents, account]) => (
          <div className="split">
            <Card title="Consent records">
              {consents.length === 0 ? <p className="muted">No consent records are shown for you.</p> : (
                <ul className="list">
                  {consents.map((c, i) => {
                    const [tone, label] = STATUS[c.status];
                    return (
                      <li key={i} className="row">
                        <div>
                          <p className="row-title">{scopeLabel(c.scope)}</p>
                          <p className="muted">Recorded {formatDate(c.recorded_at)}{c.withdrawn_at && <> · withdrawn {formatDate(c.withdrawn_at)}</>}</p>
                          <p className="muted">{noticeLabel(c.notice_version)}</p>
                        </div>
                        <Badge tone={tone}>{label}</Badge>
                      </li>
                    );
                  })}
                </ul>
              )}
              <CurrentNotice />
            </Card>
            <Notice title="Changing or withdrawing consent">
              <p>To withdraw consent, choose "Withdraw my consent" under Make a request below. {account.organisation_name} will explain what withdrawing would mean for your testing before recording your decision. You can also contact them directly.</p>
              <HospitalContact account={account} />
            </Notice>
          </div>
        )}
      </Gate>
      <DataContactCard />
      <PrivacyRequests />
      <DataHeld />
      <Card title="How this portal handles your information">
        <ul className="bullets">
          <li>You see only your own records, after signing in.</li>
          <li>The portal does not keep your records or password in your browser's storage, and asks the browser not to cache them.</li>
          <li>
            While you are signed in, this browser remembers the phone number you last booked with and the appointments you
            booked, so we need not ask again. Both are removed as soon as your session ends, whether you sign out or it
            simply expires.
          </li>
          <li>It contains no advertising or analytics.</li>
          <li>On a shared computer, sign out and close the browser when you finish.</li>
        </ul>
        <p className="muted">You can read your hospital's current privacy notice under Consent records, or ask your hospital for a copy.</p>
      </Card>
    </>
  );
}
