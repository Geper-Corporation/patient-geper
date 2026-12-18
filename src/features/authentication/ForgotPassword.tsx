import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Notice } from "../../components/common/ui";
import { Wordmark } from "../../components/layout/Wordmark";
import { ApiError, errorMessage } from "../../services/api-client";
import { auth, choiceKey, choiceLabel, identify } from "../../services/auth";
import type { OrganisationChoice } from "../../types/api";

export const NOT_AVAILABLE = "Password reset by email isn't set up at your hospital yet. Please contact your hospital to reset it.";

/**
 * The same 503 (`reset_not_available`) when the code was asked for by TEXT: the hospital has no SMS gateway configured
 * yet. Wiring one up is an operations task, so the patient is told what is actually true and given the way in that
 * works today, rather than a failure they would read as "my number is wrong".
 */
export const TEXT_NOT_AVAILABLE = "Codes by text are not set up at your hospital yet. Ask for a code at your email address instead, or contact your hospital to reset your password.";

export const WRONG_CODE = "That code isn't right. Check the message we sent you and try again.";
export const EXPIRED_CODE = "That code is no longer valid. Ask for a new one.";

function failure(e: unknown, byText: boolean): string {
  if (e instanceof ApiError && e.status === 503) return byText ? TEXT_NOT_AVAILABLE : NOT_AVAILABLE;
  if (e instanceof ApiError && e.status === 401) return WRONG_CODE;
  if (e instanceof ApiError && e.status === 400) return e.detail === "code_expired" ? EXPIRED_CODE : e.detail || errorMessage(e);
  return errorMessage(e);
}

/**
 * "Forgot my password": a code to the account's own mobile number or email address, then a new password. No session is
 * opened. Which channel was used is remembered in `byText`, because every word after step one -- the heading, the
 * sentence about where the code went, the message when sending is unavailable -- would otherwise tell a patient who
 * reset by SMS to go and look in an inbox they may not have.
 */
export function ForgotPassword() {
  const navigate = useNavigate();
  const [step, setStep] = useState<"identifier" | "code">("identifier");
  const [identifier, setIdentifier] = useState("");
  const [byText, setByText] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [choices, setChoices] = useState<OrganisationChoice[] | null>(null);
  const [orgId, setOrgId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { document.title = "Forgot password · MY GE FILE"; }, []);

  const run = async (work: () => Promise<void>, text = byText) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await work(); } catch (e) { setError(failure(e, text)); } finally { setBusy(false); }
  };

  const ask = (e: FormEvent) => {
    e.preventDefault();
    const sent = identify(identifier);
    // the two shapes the backend will accept: an address with an `@`, or a number of at least eight digits
    const usable = "email" in sent ? sent.email.includes("@") : sent.phone.replace(/\D/g, "").length >= 8;
    if (!usable) { setError("Enter the mobile number or email address you sign in with."); return; }
    const text = "phone" in sent;
    setByText(text);
    void run(async () => { await auth.startReset(identifier); setStep("code"); }, text);
  };

  const finish = (e: FormEvent) => {
    e.preventDefault();
    if (code.replace(/\D/g, "").length !== 6) { setError("Enter the 6-digit code we sent you."); return; }
    if (password !== again) { setError("The two passwords don't match."); return; }
    if (choices && !orgId) { setError("Choose the hospital whose account this is for."); return; }
    void run(async () => {
      const result = await auth.completeReset(code, password, choices?.find((c) => choiceKey(c) === orgId));
      if (result.kind === "choose") { setChoices(result.organisations); return; }
      navigate("/portal/login?reset=done", { replace: true });
    });
  };

  return (
    <main className="auth-page lab-auth">
      <div className="auth-card">
        <div className="auth-brand"><Wordmark /><h1>{step === "identifier" ? "Forgot your password?" : byText ? "Check your phone" : "Check your email"}</h1></div>
        {error && <Notice tone="danger">{error}</Notice>}
        {step === "identifier" ? (
          <form onSubmit={ask} noValidate>
            <p className="muted">Enter the mobile number or email address you sign in with. If it has an account, we'll send you a code to choose a new password — texted to a mobile number, emailed to an address.</p>
            <label htmlFor="reset-identifier">Mobile number or email address</label>
            <input id="reset-identifier" type="text" inputMode="text" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={320} value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
            <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy ? "Sending…" : "Send me a code"}</button>
          </form>
        ) : (
          <form onSubmit={finish} noValidate>
            <p className="muted">If {identifier.trim()} has an account, a 6-digit code is on its way. It works for 10 minutes. Choosing a new password signs you out everywhere.</p>
            <label htmlFor="reset-code">Code</label>
            <input id="reset-code" inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} />
            <label htmlFor="reset-password">New password</label>
            <input id="reset-password" type="password" autoComplete="new-password" maxLength={1024} value={password} onChange={(e) => setPassword(e.target.value)} />
            <label htmlFor="reset-again">New password again</label>
            <input id="reset-again" type="password" autoComplete="new-password" maxLength={1024} value={again} onChange={(e) => setAgain(e.target.value)} />
            {choices && (
              <fieldset>
                <legend>{choices.some((c) => c.account_id && c.label) ? "There is more than one account. Which one is this for?" : "You have accounts at more than one hospital. Which one is this for?"}</legend>
                {choices.map((c) => (
                  <label key={choiceKey(c)} className="choice">
                    <input type="radio" name="reset-organisation" value={choiceKey(c)} checked={orgId === choiceKey(c)} onChange={() => setOrgId(choiceKey(c))} />
                    {choiceLabel(c)}
                  </label>
                ))}
              </fieldset>
            )}
            <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy ? "Saving…" : "Save new password"}</button>
            <button type="button" className="btn btn-link" onClick={() => { setStep("identifier"); setCode(""); setChoices(null); setError(null); }}>Send a new code</button>
          </form>
        )}
        <p className="create-account"><Link to="/portal/login">Back to sign in</Link></p>
      </div>
    </main>
  );
}
