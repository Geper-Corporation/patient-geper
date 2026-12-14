import { api, ApiError } from "./api-client";
import type { BreachNotice, Consent, ConsentNotice, DataContact, DataSummary, Erasure, Patient, PrivacyRequest, RequestKind, RequestTimeline } from "../types/api";

/**
 * A route a hospital's backend may not have yet (the India privacy items). A 404 means "not there": the fallback is shown instead.
 * A 401 on a good session is the anonymous refusal for a miss, so the session is checked again first: if it really is gone, that
 * check raises the session event as every other page does; if not, the fallback is shown. Anything else is raised as usual.
 */
async function optional<T>(path: string, fallback: T, signal?: AbortSignal): Promise<T> {
  try {
    return await api<T>(path, { signal, expectUnauthorized: true });
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return fallback;
    if (e instanceof ApiError && (e.isUnauthorized || e.passwordChangeRequired)) {
      await api<Patient>("/portal/me", { signal });
      if (e.isUnauthorized) return fallback;
    }
    throw e;
  }
}

// Consent is recorded by staff. What a patient can do here is ASK: every request is a record the hospital's data protection
// contact answers; asking does not by itself withdraw, erase or correct anything (the backend says so too).
export const privacy = {
  getConsents: (signal?: AbortSignal) => api<Consent[]>("/portal/me/consents", { signal }),
  getDataSummary: (signal?: AbortSignal) => api<DataSummary>("/portal/me/data-summary", { signal }),
  getRequests: (signal?: AbortSignal) => api<PrivacyRequest[]>("/portal/me/requests", { signal }),
  getTimelines: (signal?: AbortSignal) => api<RequestTimeline[]>("/portal/me/request-timelines", { signal }),
  submit: (kind: Exclude<RequestKind, "order_cancellation">, details: string) =>
    api<PrivacyRequest>("/portal/me/requests", { method: "POST", body: { kind, details } }),
  /** Asks the hospital to cancel one of the patient's own tests. Staff decide; nothing is cancelled by asking. */
  askToCancelTest: (orderId: string, reason: string) =>
    api<PrivacyRequest>(`/portal/me/tests/${encodeURIComponent(orderId)}/cancellation-requests`, { method: "POST", body: { reason: reason.trim() || null } }),
  /** Who answers questions about the patient's data. Null until the hospital names someone (or where the route is not there yet). */
  getDataContact: async (signal?: AbortSignal): Promise<DataContact | null> =>
    (await optional<{ contact: DataContact | null }>("/portal/me/data-contact", { contact: null }, signal)).contact ?? null,
  /** The privacy notice in force now. Null where the hospital's backend does not serve one yet. */
  getConsentNotice: (signal?: AbortSignal) => optional<ConsentNotice | null>("/portal/me/consent-notice", null, signal),
  /** The patient's approved erasure, if there is one. */
  getErasure: async (signal?: AbortSignal): Promise<Erasure | null> =>
    (await optional<{ erasure: Erasure | null }>("/portal/me/erasure", { erasure: null }, signal)).erasure ?? null,
  /** Notices the hospital sent about breaches that affected the patient's data, newest first. */
  getBreachNotices: async (signal?: AbortSignal): Promise<BreachNotice[]> => {
    const { notices } = await optional<{ notices: BreachNotice[] }>("/portal/me/breach-notices", { notices: [] }, signal);
    return [...(notices ?? [])].sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at));
  },
};
