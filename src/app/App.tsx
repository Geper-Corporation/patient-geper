import { lazy, Suspense, type ComponentType } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ErrorState, Loading, PageHeader } from "../components/common/ui";
import { Shell } from "../components/layout/Shell";
import { ForcedPasswordChange } from "../features/authentication/ForcedPasswordChange";
import { ForgotPassword } from "../features/authentication/ForgotPassword";
import { Login } from "../features/authentication/Login";
import { useSession } from "../features/authentication/session";
import { Dashboard } from "../features/dashboard/Dashboard";
import { Support, Welcome } from "../features/public/Entry";

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const TestList = page(() => import("../features/tests/TestList"), "TestList");
const TestDetail = page(() => import("../features/tests/TestDetail"), "TestDetail");
const ReportList = page(() => import("../features/reports/ReportList"), "ReportList");
const ReportDetail = page(() => import("../features/reports/ReportDetail"), "ReportDetail");
const Timeline = page(() => import("../features/history/Timeline"), "Timeline");
const Trends = page(() => import("../features/health-trends/Trends"), "Trends");
const Profile = page(() => import("../features/profile/Profile"), "Profile");
const Privacy = page(() => import("../features/privacy/Privacy"), "Privacy");
const Settings = page(() => import("../features/settings/Settings"), "Settings");
const HospitalList = page(() => import("../features/directory/HospitalList"), "HospitalList");
const HospitalDetail = page(() => import("../features/directory/HospitalDetail"), "HospitalDetail");
const Appointment = page(() => import("../features/directory/Appointment"), "Appointment");
const HospitalSupport = page(() => import("../features/support/HospitalSupport"), "HospitalSupport");

/** Shows the signed-in application only to a signed-in patient. The server, not this, is what protects the data. */
function Protected() {
  const { status, refresh } = useSession();
  const location = useLocation();
  if (status === "loading") return <Loading label="Checking your session" />;
  if (status === "error") return <main className="auth-page"><ErrorState message="We can't reach the service at the moment." onRetry={() => void refresh()} /></main>;
  if (status === "password_change_required") return <Navigate to="/portal/change-password" replace />;
  if (status === "anonymous") return <Navigate to="/portal/login" replace state={{ from: location.pathname }} />;
  return <Shell />;
}

function NotFound() {
  return (<><PageHeader title="Page not found" /><p><Link to="/portal/dashboard">Go to your dashboard</Link></p></>);
}

const screen = (Page: ComponentType) => <Suspense fallback={<Loading />}><Page /></Suspense>;

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Welcome />} />
      <Route path="/get-started" element={<Navigate to="/hospitals" replace />} />
      <Route path="/support" element={<Support />} />
      <Route path="/hospitals" element={screen(HospitalList)} />
      <Route path="/hospitals/:listingId" element={screen(HospitalDetail)} />
      <Route path="/hospitals/:listingId/appointment" element={screen(Appointment)} />
      <Route path="/portal/login" element={<Login />} />
      <Route path="/portal/change-password" element={<ForcedPasswordChange />} />
      <Route path="/portal/forgot-password" element={<ForgotPassword />} />
      <Route path="/portal" element={<Protected />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="tests" element={screen(TestList)} />
        <Route path="tests/:orderId" element={screen(TestDetail)} />
        <Route path="reports" element={screen(ReportList)} />
        <Route path="reports/:reportId" element={screen(ReportDetail)} />
        <Route path="timeline" element={screen(Timeline)} />
        <Route path="trends" element={screen(Trends)} />
        <Route path="profile" element={screen(Profile)} />
        <Route path="privacy" element={screen(Privacy)} />
        <Route path="settings" element={screen(Settings)} />
        <Route path="support" element={screen(HospitalSupport)} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="*" element={<Navigate to="/portal/dashboard" replace />} />
    </Routes>
  );
}
