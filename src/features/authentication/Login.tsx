import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Icon } from "../../components/common/Icon";
import { Loading, Notice } from "../../components/common/ui";
import { ApiError, errorMessage } from "../../services/api-client";
import { auth, choiceKey, choiceLabel, identify } from "../../services/auth";
import type { OrganisationChoice } from "../../types/api";
import { GeFilePencil } from "./GeFilePencil";
import { GeneticBackdrop } from "./GeneticBackdrop";
import { ProviderSignIn } from "./ProviderSignIn";
import { useSession } from "./session";
import { SignInCode, UNSENT_CODE, UNSENT_TEXT_CODE } from "./SignInCode";

export const REFUSED = "We couldn't sign you in. Check your mobile number or email address, and your password. After several failed attempts an account is locked for a while: wait before trying again, or contact your hospital.";

export const PROVIDER_REFUSED = "We couldn't sign you in that way. It only works with the email address your hospital has for you. You can sign in with your password instead, or contact your hospital.";

export function Login() {
  const { status, ended, refresh } = useSession();
  const location = useLocation();
  // ONE FIELD FOR EITHER WAY IN. A patient enrolled with a mobile number and no e-mail address (migration 0061) must
  // not be asked for an address they do not have, and a patient who has only ever used a phone should not have to
  // decide between two tabs before they can start typing: the first words they meet are "Mobile number". Which of the
  // two the backend is sent is decided from what they typed, by `identify`.
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [choices, setChoices] = useState<OrganisationChoice[] | null>(null);
  const [orgId, setOrgId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  // Google and Microsoft come back to this page with ?code=needed
  const [codeStep, setCodeStep] = useState(() => new URLSearchParams(location.search).get("code") === "needed");
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => { document.title = "Sign in · MY GE FILE"; }, []);
  // MY GE FILE is the only brand on this screen, so the tab gets a plain icon while it is open
  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!icon) return;
    const { href, type } = icon;
    icon.type = "image/svg+xml";
    icon.href = `${import.meta.env.BASE_URL}mgf-icon.svg`;
    return () => { icon.type = type; icon.href = href; };
  }, []);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  const from = (location.state as { from?: string } | null)?.from;
  if (status === "authenticated") return <Navigate to={from?.startsWith("/portal/") ? from : "/portal/dashboard"} replace />;
  if (status === "password_change_required") return <Navigate to="/portal/change-password" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!identifier.trim() || !password) { setError("Enter your mobile number or email address, and your password."); return; }
    if (choices && !orgId) { setError(choices.some((c) => c.account_id && c.label) ? "Choose which record you want to sign in to." : "Choose which hospital you want to sign in to."); return; }
    setBusy(true);
    setError(null);
    setReveal(false);
    try {
      const result = await auth.login(identifier, password, choices?.find((c) => choiceKey(c) === orgId));
      if (result.kind === "choose") setChoices(result.organisations);
      else if (result.kind === "code") { setPassword(""); setCodeStep(true); }
      else { setPassword(""); await refresh(); }
    } catch (err) {
      // `code_not_sent` on the number path means the hospital has no SMS gateway yet, which is an operations task and
      // not something the patient can wait out: tell them so, and point at the way in that does work.
      const byText = "phone" in identify(identifier);
      setError(
        err instanceof ApiError && err.status === 401
          ? REFUSED
          : err instanceof ApiError && err.detail === "code_not_sent"
            ? (byText ? UNSENT_TEXT_CODE : UNSENT_CODE)
            : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  };

  const restart = () => { setChoices(null); setOrgId(""); setError(null); };

  return (
    <main className="auth-page login signin">
      <GeneticBackdrop />
      <div className="login-brand">
        <GeFilePencil />
        <p className="login-tagline">Your genetic tests and reports, in one place.</p>
        <span className="login-accent" aria-hidden="true" />
      </div>
      <div className="auth-card">
        {/* There is no online registration: "Create Account" leads to the hospitals, whose page says so */}
        <nav className="account-tabs" aria-label="Account">
          <Link to="/portal/login" aria-current="page" replace>Sign In</Link>
          <Link to="/hospitals">Create Account</Link>
        </nav>
        <h1>{codeStep ? "Enter your sign-in code" : "Sign in to your account"}</h1>
        {status === "loading" ? <Loading label="Checking your session" /> : codeStep ? (
          <SignInCode onSignedIn={refresh} onRestart={(message) => { setCodeStep(false); setChoices(null); setOrgId(""); setError(message); }} />
        ) : (
          <form onSubmit={submit} noValidate>
            {ended === "expired" && <Notice tone="warn" title="Your session has expired">Please sign in again.</Notice>}
            {ended === "signed_out" && <Notice tone="success">You have signed out.</Notice>}
            {(ended === "password_changed" || new URLSearchParams(location.search).get("reset") === "done") && <Notice tone="success" title="Password changed">Sign in with your new password.</Notice>}
            {ended === "sign_out_unconfirmed" && <Notice tone="warn" title="We couldn't confirm you were signed out">Close this browser, especially if it is shared.</Notice>}
            {status === "error" && <Notice tone="warn">The service may be unavailable at the moment.</Notice>}
            {!error && new URLSearchParams(location.search).get("sso") === "failed" && <Notice tone="danger">{PROVIDER_REFUSED}</Notice>}
            {!error && new URLSearchParams(location.search).get("code") === "unsent" && <Notice tone="danger">{UNSENT_CODE}</Notice>}
            {error && <div ref={errorRef} tabIndex={-1}><Notice tone="danger">{error}</Notice></div>}

            <label htmlFor="identifier">Mobile number or email address</label>
            {/* `type="text"`, not `email` or `tel`: either is wrong for half the patients, and the browser would refuse
                the other half's value. 320 is the address limit; a number is far shorter. */}
            <input id="identifier" type="text" inputMode="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={identifier} maxLength={320} required aria-invalid={error !== null && !identifier.trim() ? true : undefined} aria-describedby="identifier-hint" onChange={(e) => { setIdentifier(e.target.value); if (choices) restart(); }} />
            <p id="identifier-hint" className="hint">Your 10-digit mobile number, or the email address your hospital has for you. For a number from outside India, start with + and the country code.</p>
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input id="password" type={reveal ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} maxLength={1024} required aria-invalid={error !== null && !password ? true : undefined} onChange={(e) => { setPassword(e.target.value); if (choices) restart(); }} />
              <button type="button" aria-label={reveal ? "Hide password" : "Show password"} aria-controls="password" onClick={() => setReveal(!reveal)}>
                <Icon name={reveal ? "eyeOff" : "eye"} />
              </button>
            </div>
            <p className="forgot"><Link to="/portal/forgot-password">Forgot password?</Link></p>

            {choices && (
              <fieldset>
                <legend>{choices.some((c) => c.account_id && c.label) ? "These details open more than one record. Which do you want to see?" : "You have records at more than one hospital. Which do you want to see?"}</legend>
                {choices.map((c) => (
                  <label key={choiceKey(c)} className="choice">
                    <input type="radio" name="organisation" value={choiceKey(c)} checked={orgId === choiceKey(c)} onChange={() => setOrgId(choiceKey(c))} />
                    {choiceLabel(c)}
                  </label>
                ))}
              </fieldset>
            )}

            <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy ? "Signing in…" : choices ? "Continue" : "Sign in"}</button>
            <ProviderSignIn />
            <p className="create-account">New here? <Link to="/hospitals">Create account</Link></p>
          </form>
        )}
      </div>
    </main>
  );
}
