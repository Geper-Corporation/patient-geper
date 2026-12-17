// QA2-04 / QA2-05. The portal keeps a little in this browser, and the audit found two problems with it: what it keeps
// identifies a patient (their id, the phone number they booked with, which hospital treats them and when their
// appointment is), and it was removed only when the patient pressed "Sign out". On a shared computer the usual ending is
// a timeout, so a patient who walked away left that behind for whoever sat down next.
//
// These tests pin the behaviour, not the file name. tests/unit/patient-only.test.ts allows soma-settings.ts to touch
// localStorage by name, which meant nothing checked WHAT it stored or when it let go of it; that guard still has its
// place (it stops a second module starting to store things) but it cannot answer this question.
import { beforeEach, describe, expect, it } from "vitest";
import {
  forgetPatientData,
  savedAppointments,
  savedPhone,
  saveAppointment,
  savePhone,
  setHeySoma,
  setTheme,
} from "../../src/utils/soma-settings";

const PATIENT = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const appointment = { reference: "BK-1", hospital: "GEPER Lab", starts_at: "2026-12-20T09:00", timezone: "Asia/Kolkata" };

describe("what the portal keeps for one patient", () => {
  beforeEach(() => localStorage.clear());

  it("keeps the phone number and the appointment for that patient", () => {
    savePhone(PATIENT, "+91 90000 00001");
    saveAppointment(PATIENT, appointment);
    expect(savedPhone(PATIENT)).toBe("+91 90000 00001");
    expect(savedAppointments(PATIENT)).toEqual([appointment]);
  });

  it("shows another patient nothing, even before anything is cleared", () => {
    savePhone(PATIENT, "+91 90000 00001");
    saveAppointment(PATIENT, appointment);
    expect(savedPhone(OTHER)).toBeUndefined();
    expect(savedAppointments(OTHER)).toEqual([]);
  });

  it("forgetPatientData removes it from the device, not just from the reader", () => {
    savePhone(PATIENT, "+91 90000 00001");
    saveAppointment(PATIENT, appointment);
    forgetPatientData();
    expect(savedPhone(PATIENT)).toBeUndefined();
    expect(savedAppointments(PATIENT)).toEqual([]);
    // the point of the finding: scoping the READ to a patient id is not enough, the bytes must be gone
    const left = Object.keys(localStorage).filter((k) => (localStorage.getItem(k) ?? "").includes(PATIENT));
    expect(left).toEqual([]);
  });

  it("leaves the device's own choices alone, so a patient need not set them again every visit", () => {
    setTheme("dark");
    setHeySoma(true);
    savePhone(PATIENT, "+91 90000 00001");
    forgetPatientData();
    expect(localStorage.getItem("portal-theme")).toBe("dark");
    expect(JSON.parse(localStorage.getItem("hey-soma") ?? "{}").on).toBe(true);
  });

  it("names no patient in anything that is left", () => {
    setTheme("dark");
    setHeySoma(true);
    savePhone(PATIENT, "+91 90000 00001");
    saveAppointment(PATIENT, appointment);
    forgetPatientData();
    const kept = Object.keys(localStorage).map((k) => `${k}=${localStorage.getItem(k)}`).join("\n");
    for (const identifying of [PATIENT, "90000 00001", "GEPER Lab", "BK-1", appointment.starts_at]) {
      expect(kept).not.toContain(identifying);
    }
  });
});
