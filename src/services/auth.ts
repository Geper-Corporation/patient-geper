import { api, ApiError } from "./api-client";
import type { OrganisationChoice } from "../types/api";

/** The key a choice is picked by: the account where the server sent one (two entries can share a hospital), else the hospital. */
export const choiceKey = (c: OrganisationChoice) => c.account_id ?? c.org_id;

/** The words shown for a choice: its label ("As guardian of Asha"), with the hospital's name when the label does not already say it. */
export const choiceLabel = (c: OrganisationChoice) => (c.label && c.label !== c.name ? `${c.label} (${c.name})` : c.label ?? c.name);

/**
 * WHAT THE PATIENT TYPED, AS THE ONE FIELD THE BACKEND WANTS. Migration 0061 lets a portal credential be held by a
 * mobile number instead of an e-mail address, and `POST /portal/login` and `POST /portal/password-reset` each take
 * EXACTLY ONE of `email` and `phone`: both, or neither, is a 400. So the single box on the form has to be sorted into
 * one of the two here, and an `@` is what sorts it -- a mobile number never contains one, and an address always does.
 *
 * THE NUMBER IS NOT NORMALISED HERE. `clinical/sms_gateway.py:normalise_phone` strips " -().", then requires E.164
 * (`^\+[1-9][0-9]{7,14}$`), and it is the only normalisation there should be: a second one in the portal could drift
 * out of step with it and refuse, or mangle, numbers the backend would have accepted. The single thing added is the
 * country code when the patient left it out, because `normalise_phone` takes no number without one and a patient who
 * has only ever dialled Indian numbers does not type `+91`. A number that already begins `+` is passed on untouched,
 * spaces and dashes and all, for the backend to clean -- including one from another country.
 */
export const identify = (typed: string): { email: string } | { phone: string } => {
  const value = typed.trim();
  if (value.includes("@")) return { email: value };
  return { phone: value.startsWith("+") ? value : `+91${value}` };
};

/** How a chosen entry is sent back: `account_id` when the server gave one, else `org_id`. A bare string is an `org_id`. */
const chosen = (choice?: string | OrganisationChoice): Record<string, string> => {
  if (!choice) return {};
  if (typeof choice === "string") return { org_id: choice };
  return choice.account_id ? { account_id: choice.account_id } : { org_id: choice.org_id };
};

export type LoginResult = { kind: "signed_in" } | { kind: "code" } | { kind: "choose"; organisations: OrganisationChoice[] };

export const auth = {
  /**
   * A MOBILE NUMBER OR AN E-MAIL ADDRESS, and a password. `choice` is only ever one the server offered after it had
   * proven the password (or an `org_id`).
   */
  async login(identifier: string, password: string, choice?: string | OrganisationChoice): Promise<LoginResult> {
    try {
      const answer = await api<{ detail?: string } | undefined>("/portal/login", {
        method: "POST",
        body: { ...identify(identifier), password, ...chosen(choice) },
        expectUnauthorized: true,
      });
      return { kind: answer?.detail === "code_required" ? "code" : "signed_in" };
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.detail === "organisation_choice_required") {
        return { kind: "choose", organisations: (e.body as { organisations: OrganisationChoice[] }).organisations };
      }
      throw e;
    }
  },
  /** The emailed second step: where the code went (null if none is waiting), and handing it in. */
  codeWaiting: () => api<{ sent_to: string | null }>("/portal/login/code", { expectUnauthorized: true }),
  submitCode: (code: string, trust_device: boolean) =>
    api("/portal/login/code", { method: "POST", body: { code, trust_device }, expectUnauthorized: true }),
  logout: () => api("/portal/logout", { method: "POST", expectUnauthorized: true }),
  /**
   * "Forgot my password", step 1: a code is sent if the number or address has an account -- texted to a number,
   * e-mailed to an address. The answer is the same either way, so that it tells the asker nothing.
   */
  startReset: (identifier: string) => api("/portal/password-reset", { method: "POST", body: identify(identifier), expectUnauthorized: true }),
  /** Step 2: the code and the new password. Every session of the account ends; the patient then signs in. */
  async completeReset(code: string, new_password: string, choice?: string | OrganisationChoice): Promise<{ kind: "done" } | { kind: "choose"; organisations: OrganisationChoice[] }> {
    try {
      await api("/portal/password-reset/complete", { method: "POST", body: { code: code.replace(/\D/g, ""), new_password, ...chosen(choice) }, expectUnauthorized: true });
      return { kind: "done" };
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.detail === "organisation_choice_required") {
        return { kind: "choose", organisations: (e.body as { organisations: OrganisationChoice[] }).organisations };
      }
      throw e;
    }
  },
  /** A successful change ends the session: the patient signs in again. */
  changePassword: (current_password: string, new_password: string) =>
    api("/portal/password", { method: "POST", body: { current_password, new_password }, expectUnauthorized: true }),
};
