"""
SYNTHETIC development data for the patient portal. Nothing here is, or is derived from, a real person.

DEVELOPMENT ONLY. It refuses to run unless GEPER_DEV_SEED=disposable, the database host is the dev stack's own `db`,
and the database is empty. It never drops or truncates anything.

To build released reports it uses the backend's OWN test helpers, and so switches off, IN THIS SEED PROCESS ONLY, the
same production gates the backend's test suite switches off: staff second factor, password policy and the signed-final-
document release gate. The API server started afterwards runs with every production default.

Released reports get a real signed PDF from the backend's own renderer, signed by an invented clinician. The files are
written to /state/artifacts.pkl for api.py to serve.

Patient reports are made through the backend's own workflow from the DRAFT wording in the backend's docs/patient_report,
"approved" here by invented clinicians. That is not clinical approval of the wording. One released report (Alex's original,
before its amendment) is left without a patient report, to show what the patient sees then.

The synthetic findings are given INVENTED condition records, named as such, because a patient report without a recorded
condition cannot be approved. The letterhead address is invented too, and allowed only by the development switch below.

Prints a JSON description of what it made (ids used by the integration, security and browser tests) to stdout.
"""

import datetime as dt
import hashlib
import json
import os
import pathlib
import pickle  # noqa: S403 -- writes the file api.py reads
import sys
import tempfile
import uuid

import psycopg
from psycopg import sql

DSN = os.environ.get("SEED_DSN", "")
if os.environ.get("GEPER_DEV_SEED") != "disposable" or "@db:" not in DSN:
    sys.exit("seed.py runs only inside the disposable dev stack (see stack.sh).")

# Development-only password for synthetic accounts. It is not kept in the repository: stack.sh passes it in from the
# untracked file .dev-stack-test-password (the owner picks something easy to type there).
# Two values, because enrolment and a ready account are different states. enrol_patient_login always writes
# password_reset_required = TRUE -- a password a member of staff assigned must be replaced -- so an account the browser
# tests sign straight into has to go through the change, with a DIFFERENT password to change to. TEMPORARY_PASSWORD is
# what staff assigned (Casey keeps it, to show the forced change); PASSWORD is what every other synthetic patient chose
# for themselves. Both are published in seed.json as `temporary_password` and `password`.
TEMPORARY_PASSWORD = os.environ["SEED_TEST_PASSWORD"]
PASSWORD = f"{TEMPORARY_PASSWORD}-chosen"
# The mobile number of the one synthetic patient who has no e-mail address. Nothing in this stack can text it -- no SMS
# gateway is configured here -- which is the only reason it is safe to make one up; unlike `.test` for the addresses
# above, there is no reserved range this is known to fall in, so it must never be used where messages can really go.
PHONE_ONLY = "+919999900001"

import clinical.data_access as data_access  # noqa: E402
try:
    import clinical.data_provenance as data_provenance  # noqa: E402
except ImportError:  # the backend ported onto current master has no provenance module; the seed then simply does not record it
    data_provenance = None
import clinical.password_policy as password_policy  # noqa: E402
from clinical.artifact_store import InMemoryObjectStore  # noqa: E402
from clinical.bootstrap import apply_schema, ensure_roles  # noqa: E402
from clinical.tests import test_w136_trends_retraction as helpers  # noqa: E402
from clinical.tests.panel_fixture import org_user, record_panel  # noqa: E402
from clinical.tests.second_approver import second_approver  # noqa: E402
from clinical.data_access import PORTAL_RELEASE_CONSUMER  # noqa: E402

# A complete SYNTHETIC analysis result, the one the report renderer's own tests use, so that the PDF can be rendered.
sys.path.append("/src/geper")
from tests.test_signoff import _make_document  # noqa: E402

helpers.RUN_DOCUMENT = _make_document()
for entry in helpers.RUN_DOCUMENT["variants"]:
    # a completed lookup that supplies no condition: no association is made up for testing
    entry["clinvar"] = {"match_status": "matched", "matched_records": [{"variant_match": True, "condition": []}]}
# DEVELOPMENT ONLY. Synthetic data may be approved here because all three hold: this environment name, this switch, and the
# database's own non-production marker, set below (backend clinical/deployment_environment.py).
os.environ["CLINICAL_DEPLOYMENT_ENVIRONMENT"] = "development"
os.environ["CLINICAL_PATIENT_REPORT_ALLOW_SYNTHETIC_DATA"] = "1"

data_access._STAFF_MFA_MANDATORY = False
data_access.DataAccess._ENFORCE_FINAL_ARTIFACT_GATE = False
password_policy.PASSWORD_POLICY_ENFORCED = False


def main():
    role_password = os.environ["SEED_ROLE_PASSWORD"]
    conn = psycopg.connect(DSN, autocommit=False, connect_timeout=10)
    with conn.cursor() as cur:
        cur.execute("SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'")
        if cur.fetchone()[0]:
            sys.exit("seed.py: the database is not empty; refusing to touch it.")
    ensure_roles(
        conn,
        app_password=role_password,
        retention_password=role_password,
        bound_passwords={r: role_password for r in ("clinical_web", "clinical_auth", "clinical_worker")},
    )
    apply_schema(conn)
    with conn.cursor() as cur:
        # the public directory service's own login (it can only call the directory functions)
        cur.execute(sql.SQL("ALTER ROLE clinical_directory LOGIN PASSWORD {}").format(sql.Literal(role_password)))
        cur.execute("ALTER DATABASE clinical SET clinical.data_environment = 'non_production'")
    conn.commit()
    store = InMemoryObjectStore(store_id="memory:dev")
    dao = data_access.DataAccess(conn, artifact_store=store, artifact_staging_retention_days=1)

    handle, path = tempfile.mkstemp(suffix=".vcf")
    os.close(handle)
    pathlib.Path(path).write_text(helpers.VCF_TEXT, encoding="utf-8")
    vcf = (path, hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest())

    # The genes of the synthetic result document (tests/test_signoff.py's _VARIANT_SPECS). A report is limited to the
    # genes of the ordered test, and a test that lists none reports NOTHING -- the backend raises PanelNotRecordedError
    # rather than treat an empty panel as "every gene". So the panel has to be recorded here, and it has to cover these
    # three, or the seeded report would come out empty.
    PANEL = ("BRCA1", "MYH7", "TTN")

    def catalogue(org_id, name):
        test_id = uuid.uuid4()
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO tests (test_id, org_id, name, assembly, status, created_at) VALUES (%s,%s,%s,%s,%s,%s)",
                (test_id, org_id, name, "GRCh38", "active", dt.datetime.now(dt.timezone.utc)),
            )
        # the backend's own fixture helper, so this follows any change to how a panel is stored
        record_panel(conn, org_id, test_id, org_user(conn, org_id), PANEL)
        conn.commit()
        return test_id

    orgs = {}
    for tag, name, phone, email in (
        ("north", "GEPER Lab", "+00 000 000 100", "records@north.example.test"),
        ("south", "Hawkins Hospital", None, None),
    ):
        org_id = dao.create_organisation(name)
        # recorded for good: nothing in this organisation can ever be verified, even in a copy of this database elsewhere
        if data_provenance:
            data_provenance.record(
                conn,
                org_id=org_id,
                subject_type="organisation",
                subject_id=org_id,
                provenance="synthetic",
                method="created by the development seed",
                reference="scripts/dev-backend/seed.py",
                recorded_by="development seed",
            )
        staff = helpers._staff(dao, conn, org_id, f"staff@{tag}.example.test")
        with conn.cursor() as cur:
            cur.execute("UPDATE organisations SET phone = %s, general_email = %s WHERE org_id = %s", (phone, email, org_id))
        conn.commit()
        orgs[tag] = {"org_id": org_id, "staff": staff, "name": name}

    # ── two SYNTHETIC directory listings ──
    # Written straight to the table: the operator routes need a signed-in operator with a second factor. Publishing through
    # those routes is covered by the backend's own tests. The operator row below can never sign in.
    with conn.cursor() as cur:
        cur.execute(
            # 'support_agent', not 'operator': migration 0054 gave the support team four roles and renamed the old
            # 'operator' to exactly this one, with a CHECK that allows only the four. This row still cannot sign in.
            "INSERT INTO platform_operators (email, display_name, role, bootstrap_origin) "
            "VALUES ('directory-seed@example.test', 'Synthetic directory seed', 'support_agent', TRUE) RETURNING operator_id"
        )
        operator_id = cur.fetchone()[0]
        for tag, city, phone, email, website, services in (
            ("north", "Northtown", "+00 000 000 100", "records@north.example.test", "https://north.example.test",
             ["Genetic counselling", "Hereditary cancer testing", "Carrier screening"]),
            ("south", "Southport", "+00 000 000 200", None, None, []),
        ):
            cur.execute(
                "INSERT INTO directory_listings (org_id, display_name, address_line1, city, region, country, phone, email, "
                "website, services, consent_reference, confirmed_at, confirmed_by, published_at) "
                "VALUES (%s,%s,%s,%s,'Synthetic Region','IN',%s,%s,%s,%s,'synthetic: no real agreement',now(),%s,now())",
                (orgs[tag]["org_id"], orgs[tag]["name"], "1 Synthetic Street", city, phone, email, website, services, operator_id),
            )
    conn.commit()

    def person(tag, name, email, password=PASSWORD, sex="F"):
        org = orgs[tag]
        patient_id = dao.create_patient(org["staff"], name, dt.date(1990, 4, 12), sex)
        login_id = dao.enrol_patient_login(org["staff"], patient_id, email, TEMPORARY_PASSWORD)
        conn.commit()
        # Replace the assigned password through the patient's own writer, so the account is READY: without this every
        # synthetic patient meets "Choose a new password" instead of their dashboard, because enrolment marks an
        # assigned password as one to replace. Casey is reset to the assigned password afterwards, on purpose.
        session = dao.patient_login(email, org["org_id"], TEMPORARY_PASSWORD)
        dao.change_own_patient_password(session, TEMPORARY_PASSWORD, password)
        conn.commit()
        return patient_id, login_id

    def person_by_phone(tag, name, phone, password=PASSWORD, sex="F"):
        """
        A PATIENT WITH A MOBILE NUMBER AND NO E-MAIL ADDRESS -- which migration 0061 allows and which most patients in
        India actually are. The portal's sign-in box has to take this number, so there has to be one here to type.

        `phone_confirmed=True` stands in for the `phone_verify` round trip enrolment would normally make: this stack has
        no SMS gateway, so no code could be texted and nothing would ever be confirmed.
        """
        org = orgs[tag]
        patient_id = dao.create_patient(org["staff"], name, dt.date(1990, 4, 12), sex)
        login_id = dao.enrol_patient_login(org["staff"], patient_id, None, TEMPORARY_PASSWORD, phone=phone, phone_confirmed=True)
        conn.commit()
        session = dao.patient_login(phone, org["org_id"], TEMPORARY_PASSWORD, by="phone")
        dao.change_own_patient_password(session, TEMPORARY_PASSWORD, password)
        conn.commit()
        return patient_id, login_id

    summaries_supported = hasattr(dao, "seal_patient_summary")

    def results(org, out):
        """Synthetic per-layer result documents for the run, which the sealed summary (option B1) is built from."""
        from clinical.tests.test_genomic_result_storage import _layer_document
        from shared import genomic_result as gr

        with conn.cursor() as cur:
            cur.execute(
                "SELECT v.sequencing_run_id FROM interpretations i JOIN vcfs v ON v.org_id = i.org_id AND v.id = i.vcf_id "
                "WHERE i.org_id = %s AND i.id = %s",
                (org["org_id"], out["interpretation_id"]),
            )
            run_id = cur.fetchone()[0]
        sample = str(out["sample_id"])
        docs = [
            _layer_document("small_variant", sample),
            _layer_document("copy_number_variant", sample),
            gr.not_tested_document("rna", sample_id=sample, run_id="geper-run-1", reason="not ordered",
                                   validation_status={"implementation_state": gr.PARTIALLY_IMPLEMENTED, "validation_state": gr.TECHNICALLY_TESTED}),
        ]
        dao.record_genomic_result_documents(dao._create_system_session(org["org_id"]), run_id, docs)
        conn.commit()

    def run(tag, patient_id, test_name, upto):
        org = dict(orgs[tag], test_id=catalogue(orgs[tag]["org_id"], test_name))
        # The result documents must exist BEFORE the report is approved. The summary describes the documents the approval
        # seal and the final PDF cover -- the backend's query takes only documents with created_at <= approved_at, "never
        # a document recorded after sign-off" -- so recording them after a run straight to `released` left the report
        # with nothing to summarise and seal_patient_summary raised "the report has no result document to summarise".
        # The last two steps are the same writers _pipeline uses for them, in the same order, so the report still reaches
        # `released` through the methods that own those states.
        if upto == "released" and summaries_supported:
            out = helpers._pipeline(dao, org, patient_id, vcf, "under_review", tag="synthetic")
            conn.commit()
            results(org, out)
            dao.approve_report(second_approver(dao, org), out["report_id"])  # two-person approval: not the preparer
            conn.commit()
            dao._release_report(org["staff"], out["report_id"], consumer=PORTAL_RELEASE_CONSUMER,
                                actor_id=org["staff"].user_id)
            conn.commit()
        else:
            out = helpers._pipeline(dao, org, patient_id, vcf, upto, tag="synthetic")
            conn.commit()
        # the second approver is created once per organisation and reused
        if "approver" in org:
            orgs[tag]["approver"] = org["approver"]
        return org, out

    def sign_pdf(org, report_id):
        """The backend's own finalisation: render the signed report and store it."""
        with conn.cursor() as cur:
            cur.execute(
                # every synthetic staff account of the hospital: an amendment's PDF also names who signed the original
                "UPDATE users SET full_name = %s, registration_number = 'SYNTHETIC-' || left(user_id::text, 8), hospital = %s "
                "WHERE org_id = %s",
                ("Dr Synthetic Signer", org["name"], org["org_id"]),
            )
        conn.commit()
        dao.finalise_report(org["approver"], report_id)
        conn.commit()

    # The backend on GEPER master has no patient-facing report templates yet (they wait for the report-design decision):
    # the seed then makes everything else and simply skips the patient-readable reports.
    reports_supported = hasattr(dao, "create_patient_report_template")
    drafts = {}
    if reports_supported:
        drafts = json.loads(pathlib.Path("/src/docs/patient_report/DRAFT_TEMPLATES_en.json").read_text(encoding="utf-8"))
        drafts["frame"]["lab_address"] = "[Temporary Synthetic Address]\nChennai, Tamil Nadu, India"
    templated = set()

    def patient_report(org, report_id):
        """Wording written by one synthetic Approver and approved by another, then the report prepared and approved."""
        if not reports_supported:
            # GEPER master: the sealed plain-language summary (option B1) instead, sealed by the Approver who signed the report.
            # It is shown only when stack.sh switches CLINICAL_PATIENT_SUMMARY_ENABLED on, for this development stack only.
            if summaries_supported:
                dao.seal_patient_summary(org["approver"], report_id)
                conn.commit()
            return
        if org["org_id"] not in templated:
            for section, body in drafts.items():
                made = dao.create_patient_report_template(org["staff"], section, body)
                dao.approve_patient_report_template(org["approver"], made["id"], made["body_sha256"])
            templated.add(org["org_id"])
        draft = dao.prepare_patient_report(org["approver"], report_id)
        dao.approve_patient_report(org["approver"], report_id, draft["content_sha256"])
        conn.commit()

    def early(tag, patient_id, test_name, upto):
        """An order that stops before analysis."""
        staff = orgs[tag]["staff"]
        consent = dao.record_consent(staff, patient_id, "testing")
        order_id = dao.create_order(
            staff,
            patient_id=patient_id,
            test_id=catalogue(orgs[tag]["org_id"], test_name),
            required_scope="testing",
            consent_id=consent,
            priority="routine",
            clinical_indication="synthetic",
        )
        if upto != "created":
            dao.place_order(staff, order_id)
        if upto in ("received", "qc_failed"):
            sample = dao.receive_sample(staff, order_id, "blood")
            if upto == "qc_failed":
                dao.record_qc(staff, sample, "failed", "synthetic failure")
        if upto == "cancelled":
            dao.cancel_order(staff, order_id)
        conn.commit()
        return str(order_id)

    # ── Alex: one of everything ──
    alex, _ = person("north", "Alex Synthetic", "alex@example.test")
    org, amended = run("north", alex, "Hereditary Cancer Panel", "released")
    sign_pdf(org, amended["report_id"])
    amendment_id = helpers._amend(dao, org, amended, reason="synthetic correction")
    conn.commit()
    sign_pdf(org, amendment_id)
    patient_report(org, amendment_id)
    # a second report ready to read: SOMA must ask which one, never pick it for the patient
    org, exome = run("north", alex, "Exome Analysis", "released")
    sign_pdf(org, exome["report_id"])
    patient_report(org, exome["report_id"])
    org, withdrawn = run("north", alex, "Pharmacogenomic Panel", "released")
    sign_pdf(org, withdrawn["report_id"])
    patient_report(org, withdrawn["report_id"])  # a withdrawn report with stored files is still refused
    helpers.T0 = dt.datetime.now(dt.timezone.utc)  # the helper stamps this as the withdrawal time
    helpers._tombstone(conn, orgs["north"]["org_id"], withdrawn["report_id"])
    _, under_review = run("north", alex, "Cardiac Gene Panel", "under_review")
    received = early("north", alex, "Carrier Screening", "received")
    failed = early("north", alex, "Metabolic Panel", "qc_failed")
    cancelled = early("north", alex, "Hearing Loss Panel", "cancelled")
    research = dao.record_consent(orgs["north"]["staff"], alex, "research")
    dao.withdraw_consent(orgs["north"]["staff"], research)
    conn.commit()

    # ── others ──
    person("north", "Blair Nothingyet", "blair@example.test", sex="M")
    sam_north, _ = person("north", "Sam Atnorth", "sam@example.test")
    sam_south, _ = person("south", "Sam Atsouth", "sam@example.test")
    south_org, south_run = run("south", sam_south, "Southern Panel", "released")
    sign_pdf(south_org, south_run["report_id"])
    patient_report(south_org, south_run["report_id"])
    casey, casey_login = person("north", "Casey Mustchange", "casey@example.test")
    dao.reset_patient_password(orgs["north"]["staff"], casey_login, TEMPORARY_PASSWORD)
    person("north", "Dana Changer", "dana@example.test")
    person("north", "Lee Locked", "lee@example.test")
    # the patient who has a phone and no e-mail address at all: the portal must let them in by that number
    person_by_phone("north", "Priya Phoneonly", PHONE_ONLY)
    conn.commit()
    with open("/state/artifacts.pkl", "wb") as fh:
        pickle.dump(store._objects, fh)

    print(
        json.dumps(
            {
                "password": PASSWORD,
                "temporary_password": TEMPORARY_PASSWORD,
                "phone_only": PHONE_ONLY,
                "organisations": {k: {"org_id": str(v["org_id"]), "name": v["name"]} for k, v in orgs.items()},
                "alex": {
                    "amended_order_id": str(amended["order_id"]),
                    "original_report_id": str(amended["report_id"]),
                    "amendment_report_id": str(amendment_id),
                    "withdrawn_report_id": str(withdrawn["report_id"]),
                    "unreleased_report_id": str(under_review["report_id"]),
                    "received_order_id": received,
                    "failed_order_id": failed,
                    "cancelled_order_id": cancelled,
                },
                "south": {"report_id": str(south_run["report_id"]), "order_id": str(south_run["order_id"])},
            },
            indent=2,
        )
    )


main()
