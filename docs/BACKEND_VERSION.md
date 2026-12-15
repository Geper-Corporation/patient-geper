# Which GEPER backend this portal needs

This portal talks to the GEPER backend only through its web address. It does not share code with it.

| Portal | Backend repo | Backend branch | Needs migrations |
|---|---|---|---|
| `patient-portal-only` | `Geper-Corporation/GEPER` | `master` (GEPER pull requests 105 and 109) | up to `0045_record_provenance` |

Report summaries: the portal shows master's sealed plain-language summary (option B1, migration 0040): fixed sentences,
no gene names, sealed by the Approver who signed the report. The backend serves it only when
`CLINICAL_PATIENT_SUMMARY_ENABLED` is on. It is OFF by default, and switching it on for real patients is a clinical and
legal decision. `scripts/dev-backend/stack.sh` turns it on for the local test stack only, and the seed seals summaries
for the made-up reports. The old template-based patient report (migration 0026) was not ported. Branch `patient-portal-backend` (migrations up to 0030) is kept as a backup.

What the portal uses from the backend:

- Sign-in with email and password, emailed sign-in codes, Google sign-in, and the SMS sign-in code (off until configured).
- Reports, tests and the reason a test was cancelled (migration 0029).
- The hospital directory and the booking service.

If the backend changes one of these, update this file and the matching note in the GEPER repo
(`docs/PATIENT_PORTAL_VERSION.md`).

To run the local test stack, create the untracked file `.dev-stack-test-password` in the repo root with the
test password for the made-up accounts, then use `scripts/dev-backend/stack.sh`.
