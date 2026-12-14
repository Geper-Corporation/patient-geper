# Deployment

**Nothing has been deployed.** No staging or production check has been performed.

## Order

1. Deploy the GEPER backend from `master` (it carries the patient routes this portal calls, including the report download,
   GEPER PR 167). Turn on `CLINICAL_PATIENT_SUMMARY_ENABLED=1` only once the summary wording is approved: until then every
   download and summary says "not ready yet".
2. `npm ci` then `npm run build`; publish `dist/` under `/app/`.
3. Start the other services with `deploy/docker-compose.patient-services.yml`: the hospital directory (GEPER's
   `clinical.directory_app`, from the GEPER image), SOMA's speech service (`soma-service`) and booking (`booking-service`).
   Each listens on 127.0.0.1 only.
4. Configure the reverse proxy from `deploy/proxy/` (nginx: `/app/`, `/portal/soma/`, `/portal/`, `/booking/`, `/directory/`).
5. Run the staging checks below with synthetic accounts.

SOMA's voice (decided 2026-12-14): Ved speaks in the founder's own voice, the recording GEPER already ships as
`soma-chatbot/voice_services/voices/soma-male.wav`; start it with `COMPOSE_PROFILES=voice` (see the compose file). Ira's
voice comes from her own sample (a 7-second Tamil recording, received Dec 14), which is kept on the server and never in git;
set `SOMA_TTS_IRA_SAMPLE` to it. In general: point `SOMA_STT_URL` at GEPER's faster-whisper service and `SOMA_TTS_URL_VED` / `SOMA_TTS_URL_IRA` at two
Chatterbox services started with Ved's and Ira's samples (GEPER `soma-chatbot/voice_services`), and list those hosts in
`SOMA_VOICE_ALLOWED_HOSTS`. Without them SOMA still works, written only. Written consent from the two voice owners and a privacy
review of patient voice recordings are needed before real patients use the microphone. SOMA's model routes (`ask`,
`understand`, `explain`) refuse outside `SOMA_ENVIRONMENT=development`, because the model has had no clinical validation.

## Requirements

- One HTTPS origin for `/app/`, `/portal/` and `/directory/`. No CORS.
- The proxy preserves `Host` (with port), overwrites `X-Forwarded-For`, forwards **only** `/portal/` and `GET /directory/` for patients, and
  sends the security headers in the templates. Staff access needs its own host or configuration.
- `CLINICAL_TRUSTED_PROXIES` set to the proxy, or every patient shares one throttle bucket.
- One API process, or an additional shared rate limit at the proxy (the built-in throttle is per process).
- Organisation phone and general e-mail filled in: the portal shows them wherever a patient must contact the hospital.
- Log retention for proxy and API logs.
- The patient's PDF is the report's sealed plain-language summary: an Approver seals it after sign-off, and it is served only
  with `CLINICAL_PATIENT_SUMMARY_ENABLED=1`. The signed clinical PDF is never offered to patients.
- The laboratory's verified name and address entered in the `frame` wording. **Never set
  `CLINICAL_PATIENT_REPORT_ALLOW_SYNTHETIC_DATA` in staging or production.**
- `CLINICAL_DEPLOYMENT_ENVIRONMENT` set to `production` or `staging` (unset also means production). The service refuses to
  start with the synthetic-data switch there.
- Verification records for each organisation, laboratory letterhead, signing clinician and patient, entered by an operator
  (`python -m clinical.data_provenance`, backend `docs/patient_report/README.md`). Until then no patient gets a PDF. This is a
  manual process with no screen; the hospital has to decide who does it and on what evidence.

## What was checked locally

The nginx templates were rendered and run with nginx 1.27 and a self-signed certificate in front of the development API:
configuration test passed; the app, deep links and logo served; `/portal/` proxied; sign-in set the cookie with its
flags; staff and documentation paths answered 404; each security header appeared once. The Caddy template was edited to
forward only `/portal/*` but **was not run**.

The `/directory/` rules were added later. The nginx template was run again in front of the development directory
service: listing and locations answered with the service's one-minute cache header and the security headers; `POST` was
refused; the Caddy rules **were not run**.

## Staging checklist (not done)

- [ ] TLS, redirect and HSTS on the real host name
- [ ] Sign-in, sign-out, password change, forced change
- [ ] Cross-patient and cross-hospital attempts refused
- [ ] Security headers and `no-store` seen from outside
- [ ] Throttle sees real client addresses
- [ ] Phone and tablet devices, Safari and Firefox
- [ ] Monitoring, alerting, backup and restore
- [ ] Rollback rehearsed
- [ ] Penetration test, accessibility audit, clinical wording and privacy sign-off

## Rollback

Serve the previous `dist/`. The previous combined UI sends `org_id`, which the new backend still accepts.
