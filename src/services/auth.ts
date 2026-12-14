import { api, ApiError } from "./api-client";
import type { OrganisationChoice } from "../types/api";

/** The key a choice is picked by: the account where the server sent one (two entries can share a hospital), else the hospital. */
export const choiceKey = (c: OrganisationChoice) => c.account_id ?? c.org_id;

/** The words shown for a choice: its label ("As guardian of Asha"), with the hospital's name when the label does not already say it. */
export const choiceLabel = (c: OrganisationChoice) => (c.label && c.label !== c.name ? `${c.label} (${c.name})` : c.label ?? c.name);

/** How a chosen entry is sent back: `account_id` when the server gave one, else `org_id`. A bare string is an `org_id`. */
const chosen = (choice?: string | OrganisationChoice): Record<string, string> => {
  if (!choice) return {};
  if (typeof choice === "string") return { org_id: choice };
  return choice.account_id ? { account_id: choice.account_id } : { org_id: choice.org_id };
};

export type LoginResult = { kind: "signed_in" } | { kind: "code" } | { kind: "choose"; organisations: OrganisationChoice[] };

export const auth = {
  /** E-mail and password. `choice` is only ever one the server offered after it had proven the password (or an `org_id`). */
  async login(email: string, password: string, choice?: string | OrganisationChoice): Promise<LoginResult> {
    try {
      const answer = await api<{ detail?: string } | undefined>("/portal/login", {
        method: "POST",
        body: { email: email.trim(), password, ...chosen(choice) },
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
  /** "Forgot my password", step 1: a code is e-mailed if the address has an account (the answer is the same either way). */
  startReset: (email: string) => api("/portal/password-reset", { method: "POST", body: { email: email.trim() }, expectUnauthorized: true }),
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
