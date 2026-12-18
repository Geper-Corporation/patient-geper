import { useEffect, useRef, useState, type FormEvent } from "react";
import { Notice } from "../../components/common/ui";
import { ApiError, errorMessage } from "../../services/api-client";
import { auth } from "../../services/auth";

export const WRONG_CODE = "That code isn't right. Check the message we sent you and try again.";
export const EXPIRED_CODE = "That code is no longer valid. Please sign in again to get a new one.";
export const UNSENT_CODE = "We couldn't email your sign-in code. Wait a few minutes and try again, or contact your hospital.";

/**
 * The same 503 (`code_not_sent`) when the patient signed in with a MOBILE NUMBER. The hospital has no SMS gateway
 * configured yet, so waiting will not help and there is no point suggesting it: a patient who also has an e-mail
 * address can get in that way today. Said plainly, because "something went wrong" would leave them stuck.
 */
export const UNSENT_TEXT_CODE = "We can't text your sign-in code yet: codes by text are not set up at your hospital. Sign in with your email address instead, or contact your hospital.";

// The second step of signing in: the code the server sent -- texted to a confirmed mobile number, e-mailed otherwise,
// which is why the sentence below reads `sent_to` rather than assuming -- and whether to ask again on this device.
export function SignInCode({ onSignedIn, onRestart }: { onSignedIn: () => Promise<void>; onRestart: (message: string | null) => void }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const restart = useRef(onRestart);
  restart.current = onRestart;

  useEffect(() => {
    let gone = false;
    input.current?.focus();
    auth.codeWaiting()
      .then((answer) => {
        if (gone) return;
        if (answer?.sent_to) setSentTo(answer.sent_to);
        else restart.current(EXPIRED_CODE);
      })
      .catch(() => {}); // the code can still be typed in
    return () => { gone = true; };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const digits = code.replace(/\D/g, "");
    if (digits.length !== 6) { setError("Enter the 6-digit code we sent you."); return; }
    setBusy(true);
    setError(null);
    try {
      await auth.submitCode(digits, trust);
      await onSignedIn();
    } catch (err) {
      if (err instanceof ApiError && err.detail === "code_expired") onRestart(EXPIRED_CODE);
      else setError(err instanceof ApiError && err.status === 401 ? WRONG_CODE : errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <p>We {sentTo?.startsWith("+") ? "texted" : "emailed"} a 6-digit code to {sentTo ?? "your mobile number or email address"}. It works for 10 minutes.</p>
      {error && <Notice tone="danger">{error}</Notice>}
      <label htmlFor="sign-in-code">Code</label>
      <input id="sign-in-code" ref={input} inputMode="numeric" autoComplete="one-time-code" maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} />
      <label className="choice">
        <input type="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
        Trust this device for 30 days
      </label>
      <p className="provider-note">Leave it unticked on a shared computer. We will then send a new code every time.</p>
      <button type="submit" className="btn btn-primary btn-wide" disabled={busy}>{busy ? "Checking…" : "Verify and sign in"}</button>
      <button type="button" className="btn btn-wide" onClick={() => onRestart(null)}>Start again</button>
    </form>
  );
}
