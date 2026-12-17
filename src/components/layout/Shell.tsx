import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useSession } from "../../features/authentication/session";
import { Soma } from "../../features/dashboard/Soma";
import { ErrorBoundary } from "../common/ErrorBoundary";
import { Icon, type IconName } from "../common/Icon";
import { ConfirmDialog } from "../common/ui";
import { ActingAsLine } from "./ActingAs";
import { Bell, NoticesProvider, ProfileMenu } from "./TopActions";
import { ThemeLamp } from "./ThemeLamp";
import { Wordmark } from "./Wordmark";

const NAV: Array<[string, Array<[string, string, IconName]>]> = [
  ["Your Laboratory", [
    ["/portal/dashboard", "Laboratory", "home"],
    ["/portal/tests", "My Tests", "test"],
    ["/portal/reports", "Reports Archive", "report"],
    ["/portal/timeline", "Genetic Timeline", "timeline"],
    ["/portal/trends", "Health Insights", "trend"],
  ]],
  ["Your Account", [
    ["/portal/profile", "Profile", "profile"],
    ["/portal/privacy", "Privacy & Consent", "shield"],
    ["/portal/settings", "Settings", "settings"],
    ["/portal/support", "Support", "help"],
  ]],
];

export function Shell() {
  const { patient, signOut } = useSession();
  const [menu, setMenu] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const main = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const first = useRef(true);

  // after a navigation, close the menu and move focus to the new page
  useEffect(() => {
    setMenu(false);
    if (first.current) { first.current = false; return; }
    main.current?.focus();
    window.scrollTo(0, 0);
  }, [pathname]);

  // Escape closes the open menu and returns focus to its button
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); toggle.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menu]);

  return (
    <NoticesProvider>
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <Link to="/portal/dashboard" className="brand"><Wordmark /></Link>
        <div className="topbar-end">
          <ThemeLamp />
          <Bell />
          {patient && <ProfileMenu name={patient.name} onSignOut={() => setConfirming(true)} />}
          {/* aria-label, because the word is hidden on a 320px screen (app.css): the name stays "Menu" at every width. */}
          <button ref={toggle} type="button" className="btn btn-small menu-button" aria-label="Menu" aria-expanded={menu} aria-controls="nav" onClick={() => setMenu(!menu)}>
            <Icon name={menu ? "close" : "menu"} size={18} /><span className="menu-button-text">Menu</span>
          </button>
        </div>
      </header>
      <nav id="nav" className={menu ? "sidebar open" : "sidebar"} aria-label="Portal">
        <div className="sidebar-inner">
          <Link to="/portal/dashboard" className="sidebar-brand"><Wordmark /></Link>
          {NAV.map(([group, links]) => (
            <div key={group}>
              <p className="nav-group" id={`nav-${group.replace(/\s+/g, "-")}`}>{group}</p>
              <ul aria-labelledby={`nav-${group.replace(/\s+/g, "-")}`}>
                {links.map(([to, label, icon]) => (
                  <li key={to}>
                    <NavLink to={to} onClick={() => setMenu(false)}><Icon name={icon} />{label}</NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="workspace-card">Your<br />Genetic Workspace</p>
        </div>
      </nav>
      <main id="main" ref={main} tabIndex={-1} className="content">
        <ActingAsLine />
        <Soma />
        {/* keyed by address, so moving to another page leaves a failed one behind */}
        <ErrorBoundary key={pathname}><Outlet /></ErrorBoundary>
      </main>
      <ConfirmDialog open={confirming} title="Sign out?" confirmLabel="Sign out" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); void signOut(); }}>
        <p>You will need your email address and password to sign in again.</p>
      </ConfirmDialog>
    </div>
    </NoticesProvider>
  );
}
