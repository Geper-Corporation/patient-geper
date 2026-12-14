// Shapes of the GEPER patient API, read from clinical/portal_endpoints.py and auth_endpoints.py.
export interface Patient { patient_id: string; name: string; dob: string; sex: string }

export interface Account {
  email: string;
  password_changed_at: string;
  organisation_name: string;
  organisation_phone: string | null;
  organisation_email: string | null;
}

export interface Stage { stage: string; state: string }

export interface Order {
  order_id: string;
  created_at: string;
  placed_at: string | null;
  cancelled_at: string | null;
  /** Why the hospital cancelled it, in the words it recorded. Null when it recorded none. */
  cancellation_reason?: string | null;
  stages: Stage[];
  /** A report released to the patient was later withdrawn and nothing current has replaced it. */
  report_withdrawn?: boolean;
}

export interface OrderDetail {
  order_id: string;
  test_name: string;
  sample_received_at: string | null;
  quality_checked_at: string | null;
  analysis_completed_at: string | null;
}

/** An order joined with its details. `details` is null when the backend did not send any for it. */
export interface Test extends Order { details: OrderDetail | null }

export interface StandingReport { report_id: string; order_id: string; released_at: string; is_retracted: boolean }
export interface WithdrawnReport { status: "withdrawn"; report_id: string; released_at: string; withdrawn_at: string; notice: string }
export type Report = StandingReport | WithdrawnReport;

/** One released report in the amendment series (GET /portal/me/trends). Report history, NOT clinical measurements. */
export interface ReportVersion {
  report_id: string;
  order_id: string;
  released_at: string;
  amends_report_id: string | null;
  superseded_by_report_id: string | null;
  is_retracted: boolean;
}

export interface Consent { scope: string; recorded_at: string; withdrawn_at: string | null; status: "active" | "withdrawn" | "replaced" }

export interface OrganisationChoice { org_id: string; name: string }

/**
 * `GET /portal/me/reports/{id}/summary`: the sealed plain-language summary of one released report (GEPER option B1).
 * Fixed sentences only, sealed by the Approver: no gene, no variant, no classification. The backend serves it only when
 * the deployment switch is on; every other case is a 404.
 */
export interface ReportSummary {
  report_id: string;
  released_at: string;
  template_version: string;
  /** One per area the test looked at, in the backend's fixed order. */
  items: Array<{ analysis_type: string; title: string; state: string; text: string }>;
  next_steps: string;
  limits: string;
}

/** `GET /portal/me/data-summary` (DPDP s.11): counts of what the hospital's laboratory system holds, and who reports went to. */
export interface DataSummary {
  record_created_at: string;
  held: { identity_record: number; external_identifiers: number; test_orders: number; samples: number; variant_files: number; interpretations: number; reports: number };
  genomic_file_retention_days: number[];
  consents: Array<{ scope: string; recorded_at: string; status: "active" | "withdrawn" | "superseded"; withdrawn_at: string | null }>;
  released_to: Array<{ recipient: string; release_count: number; first_released_at: string; last_released_at: string }>;
  processors: { declared: boolean; declared_by_deployment: boolean; entries: Array<{ name: string; role: string; data_shared: string }> };
  scope_notice: string;
}

export type RequestKind = "grievance" | "access" | "correction" | "erasure" | "consent_withdrawal" | "nomination" | "other" | "order_cancellation";

/** `GET/POST /portal/me/requests` (DPDP ss.12-14). Recording a request changes nothing by itself; staff answer it. */
export interface PrivacyRequest {
  request_id: string;
  kind: RequestKind | string;
  channel: string;
  details: string;
  submitted_at: string;
  due_by: string;
  status: "submitted" | "acknowledged" | "resolved" | "rejected" | string;
  overdue: boolean;
  events: Array<{ event: string; recorded_at: string; note: string }>;
  order_id: string | null;
}

/** `GET /portal/me/request-timelines`: how long the hospital takes to answer each kind of request. */
export interface RequestTimeline { kind: string; respond_within_days: number; legal_maximum_days: number | null }
