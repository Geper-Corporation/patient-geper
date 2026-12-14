import { HospitalContact } from "../../components/common/HospitalContact";
import { Link } from "react-router-dom";
import { Card, Facts, Gate, Notice, PageHeader } from "../../components/common/ui";
import { useLoad } from "../../hooks/useLoad";
import { patient as patientApi } from "../../services/patient";
import { formatDate, sexLabel } from "../../utils/format";
import { actingAsText } from "../../components/layout/ActingAs";
import { AskToCorrect, DownloadMyData } from "./MyData";

export function Profile() {
  const load = useLoad((s) => Promise.all([patientApi.getProfile(s), patientApi.getAccount(s)]));
  return (
    <>
      <PageHeader art="profile" eyebrow="Your account" title="Profile" intro="The details your hospital holds for you." />
      <Gate load={load}>
        {([me, account]) => (
          <div className="split">
            <Card title="Your details">
              <Facts items={[
                ...(me.acting_as ? [["Signed in as", actingAsText(me.acting_as, me.name)] as [string, string]] : []),
                ["Full name", me.name],
                ["Date of birth", formatDate(me.dob)],
                ["Sex", sexLabel(me.sex)],
                ["Sign-in email", account.email],
                ["Hospital", account.organisation_name],
              ]} />
            </Card>
            <Notice title="Something wrong?">
              <p>Your hospital keeps these details, so they change them for you. Ask below, or contact {account.organisation_name}.</p>
              <HospitalContact account={account} />
              <p className="muted"><Link to="/portal/privacy#data-contact">Questions about how your data is used?</Link></p>
            </Notice>
          </div>
        )}
      </Gate>
      <div className="split">
        <AskToCorrect />
        <DownloadMyData />
      </div>
    </>
  );
}
