import { api } from "./api-client";
import type { Consent, DataSummary, PrivacyRequest, RequestKind, RequestTimeline } from "../types/api";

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
};
