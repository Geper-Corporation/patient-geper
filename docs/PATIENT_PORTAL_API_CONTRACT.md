# API contract

Every call the portal makes. Same origin, cookie authentication, JSON. No request carries a patient or organisation
identity, except the optional `org_id` at sign-in, which is only honoured together with that organisation's own
password. "Changed" and "New" refer to backend branch `patient-portal-backend`; **the portal does not work against a
backend without it.**

## Authentication

| Call | Body | Answers |
|---|---|---|
| `POST /portal/login` (**changed**) | `{email, password, org_id?}` | 204 + cookie · 401 generic · 409 `{detail:"organisation_choice_required", organisations:[{org_id,name}]}` · 422 · 429 |
| `POST /portal/logout` | none | 204 · 401 |
| `POST /portal/password` | `{current_password, new_password}` | 204, session ended · 400 policy message · 401 · 429 |

Before the change, `org_id` was required. Requests that send it behave as before, except that the e-mail is now matched
without regard to case or surrounding spaces. 409 is answered only after the password has been verified.

Cookie `clinical_patient_session`: `HttpOnly; Secure; SameSite=Strict; Path=/portal`.

## Reading (all `GET`, all session-bound)

| Path | Returns |
|---|---|
| `/portal/me` | `{patient_id, name, dob, sex}` (`patient_id` is not displayed) |
| `/portal/me/account` (**new**) | `{email, password_changed_at, organisation_name, organisation_phone, organisation_email}` |
| `/portal/me/tests` | `[{order_id, created_at, placed_at, cancelled_at, stages:[{stage, state}]}]` |
| `/portal/me/test-details` (**new**) | `[{order_id, test_name, sample_received_at, quality_checked_at, analysis_completed_at}]` |
| `/portal/me/reports` | released reports `{report_id, order_id, released_at, is_retracted}` or `{status:"withdrawn", report_id, released_at, withdrawn_at, notice}` |
| `/portal/me/reports/{report_id}` | one of the above; withdrawn answers 410 with the notice |
| `/portal/me/reports/{report_id}/document` | the patient's downloadable report: the **sealed plain-language summary** (option B1) laid out as a PDF, `application/pdf`, as an attachment (GEPER PR 167). Same gate as `/summary`: every miss, including the deployment switch `CLINICAL_PATIENT_SUMMARY_ENABLED` being off, is the anonymous 401, which the portal shows as "not ready yet". The signed clinical PDF is never offered · 503 `report_document_temporarily_unavailable` |
| `/portal/me/trends` | `[{report_id, order_id, released_at, amends_report_id, superseded_by_report_id, is_retracted}]` |
| `/portal/me/consents` (**new**) | `[{scope, recorded_at, withdrawn_at, status:"active"|"withdrawn"|"replaced"}]` |
| `/portal/me/data-summary` | counts of what is held, consent statuses, recipients, declared processors (Privacy page) |
| `/portal/me/requests` (`GET`, `POST {kind, details}`) | the patient's own requests (consent withdrawal, access, correction, erasure, grievance, nomination, other); asking changes nothing by itself |
| `/portal/me/request-timelines` | days the hospital takes to answer each kind |
| `POST /portal/me/tests/{order_id}/cancellation-requests` `{reason?}` | asks for one of the patient's own tests to be cancelled; 409 when one is already open (Test page) |

Stages: `order, sample, qc, analysis, review, report`. States: `not_started, in_progress, completed, failed, cancelled`.
Anything else is displayed as "Unknown".

The genome routes (`/portal/me/genome/*`) are not used.

## Status handling

| Status | Meaning in the portal |
|---|---|
| 401 on any read | session ended: records dropped, sign-in shown |
| 401 on `/portal/me/reports/{id}` | the portal re-checks `/portal/me`; if the session is good the report is "not available" (unknown and other people's ids look identical) |
| 403 `password_change_required` | forced password change screen |
| 410 | withdrawal notice |
| 429, 5xx, network, 20 s timeout | plain-language message; reads retried once on network/502/503/504 |

Portal responses now carry `Cache-Control: no-store`, refusals included. The API sets no other security header: the
reverse proxy adds them (`deploy/proxy/`), as the backend's `docs/DEPLOYMENT_SECURITY_HEADERS.md` requires.

## Staff routes for the patient report (not used by this portal)

Hospital staff session, `/review`. There is no staff screen for these yet.

| Route | Who |
|---|---|
| `GET`, `POST /review/patient-report-templates` | read: Interpreter, Approver, Auditor, Administrator · draft: Approver |
| `POST /review/patient-report-templates/{id}/approve` `{body_sha256}` | a second Approver |
| `POST /review/patient-report-templates/{id}/retire` | Approver |
| `POST /review/reports/{id}/patient-report` `{conditions?}` | the Approver who signed the clinical report |
| `GET .../patient-report`, `GET .../patient-report/document` | Interpreter, Approver, Auditor, Administrator |
| `POST .../patient-report/approve` `{content_sha256}` | the Approver who signed the clinical report |
| `POST .../patient-report/withdraw` `{reason}` | Approver |

Refusals: 400 with the reason, 403 role, 404 not found or another hospital's, 503 store unavailable.
