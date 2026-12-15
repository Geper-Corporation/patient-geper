# GEPER Patient Portal

A web application for **patients** to follow their genetic tests and see the status of their released reports. It talks to
the GEPER backend ([`Geper-Corporation/GEPER`](https://github.com/Geper-Corporation/GEPER)). It has no staff, laboratory or
administration features.

It has **not** been deployed to staging or production and is not claimed to be production-ready.

## What it does

- Sign in with e-mail and password (a patient registered at two hospitals chooses which, after the password is checked)
- Forced replacement of an assigned password, password change, sign-out
- Dashboard, test list with search/filter/sort, six-stage progress for each test
- Released reports: PDF download of the approved patient report (plain language), amendment history and withdrawal notices
- Timeline of recorded events
- Read-only profile and consent records
- Without sign-in: a hospital directory and an instant genetic-consultation appointment (local only, [limits](docs/MY_GE_FILE_INSTANT_APPOINTMENT.md#limits))

## What it does not do

No findings shown on screen (they are in the patient report PDF), no health-trend charts (the page says there is no data), no profile editing, no consent
withdrawal, no forgotten-password e-mail, no notifications. Reasons: [docs/PATIENT_PORTAL_BACKEND_GAPS.md](docs/PATIENT_PORTAL_BACKEND_GAPS.md).

## Install and run

Requires Node 20.19+ or 22.12+ (developed on 24).

```bash
npm ci
npm run dev          # http://localhost:5173/app/
```

The dev server forwards `/portal` to `http://localhost:8000`. Set `GEPER_API_URL` to use another address.

**The backend must include branch `patient-portal-backend`.** An older backend refuses sign-in without an organisation id
and has none of the account, test-detail or consent routes.

### A disposable backend for development

Needs Docker, Git Bash on Windows, and a checkout of the backend beside this repository (or `GEPER_BACKEND_DIR`).

```bash
scripts/dev-backend/stack.sh up      # in-memory database, API on :8765, hospital directory on :8865, booking on :8965, synthetic data
GEPER_API_URL=http://127.0.0.1:8765 npm run dev
scripts/dev-backend/stack.sh down
```

Those are Git Bash commands. PowerShell cannot run `.sh` files, and plain `bash` may start WSL instead, so from the
repository folder use:

```powershell
& "C:\Program Files\Git\bin\bash.exe" scripts/dev-backend/stack.sh up
```

The directory address is `GEPER_DIRECTORY_URL` (default `http://localhost:8865`; the stack uses the API port + 100).

Synthetic accounts and their development-only passwords are defined in `scripts/dev-backend/seed.py`. The seed switches
off some production release gates in its own process so it can create released reports; never use it on a real database
(it refuses anything but the stack's own empty one).

## Authentication

The backend keeps the session; the browser holds an HttpOnly cookie. The app stores no password, token or record in the
browser. Accounts are created, and forgotten passwords reset, by the hospital.

## Test and build

```bash
npm run typecheck
npm test                              # unit and component tests
npm run build                         # dist/
scripts/dev-backend/stack.sh up
npm run test:integration              # real API, including isolation and security cases
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e   # desktop, tablet, mobile, with accessibility checks
```

Without `PLAYWRIGHT_CHANNEL`, run `npx playwright install chromium` first.
The login rate-limit test is separate: see [docs/PATIENT_PORTAL_TESTING.md](docs/PATIENT_PORTAL_TESTING.md).

## Deployment

Static files at `/app/` on the same HTTPS origin as the API: [docs/PATIENT_PORTAL_DEPLOYMENT.md](docs/PATIENT_PORTAL_DEPLOYMENT.md).

## Documents

[Audit](docs/PATIENT_PORTAL_REBUILD_AUDIT.md) · [Architecture](docs/PATIENT_PORTAL_ARCHITECTURE.md) ·
[API contract](docs/PATIENT_PORTAL_API_CONTRACT.md) · [Backend gaps](docs/PATIENT_PORTAL_BACKEND_GAPS.md) ·
[Security](docs/PATIENT_PORTAL_SECURITY.md) · [Testing](docs/PATIENT_PORTAL_TESTING.md) ·
[Deployment](docs/PATIENT_PORTAL_DEPLOYMENT.md) · [Acceptance](docs/PATIENT_PORTAL_ACCEPTANCE.md) ·
[Instant appointment](docs/MY_GE_FILE_INSTANT_APPOINTMENT.md) ·
[Digital Laboratory interface](docs/MY_GE_FILE_DIGITAL_LABORATORY.md) · [SOMA](docs/MY_GE_FILE_SOMA.md)
