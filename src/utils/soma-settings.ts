// What the portal keeps in the browser, and nothing else does:
// - the patient's choices for "Hey Soma": whether it listens, and whose voice answers (Ved unless they pick Ira), and
//   whether they have chosen yet, so the visual assistant need not ask again and it need not be switched on at every visit;
// - the phone number they last booked with, so SOMA can offer it instead of asking for it again, and the appointments
//   they booked (reference, hospital and time), for the reminder bell. Both are kept for that patient only and are
//   removed whenever the session ENDS -- a deliberate sign-out, an expiry, or any 401 -- not only on sign-out: see
//   forgetPatientData below, which SessionProvider.end calls on every one of those paths. On a shared device the usual
//   case is a patient walking away and the session timing out, so clearing on sign-out alone left their phone number,
//   hospital and appointment times on disk indefinitely (QA2-04, QA2-05).
import { useSyncExternalStore } from "react";
import type { Character } from "../services/soma-voice";

const KEY = "hey-soma";
interface Choices { on: boolean; voice: Character; picked: boolean }

function remembered(): Choices {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Choices>;
    return { on: saved.on === true, voice: saved.voice === "ira" ? "ira" : "ved", picked: saved.picked === true };
  } catch {
    return { on: false, voice: "ved", picked: false };
  }
}

let choices = remembered();
let blocked = false; // the browser would not give the microphone; not remembered, so a reload tries again
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const changed = () => listeners.forEach((listener) => listener());

function keep(next: Partial<Choices>) {
  choices = { ...choices, ...next };
  try { localStorage.setItem(KEY, JSON.stringify(choices)); } catch { /* private window: lasts while the page is open */ }
  changed();
}

export const setHeySoma = (on: boolean) => { blocked = false; keep({ on }); };
/** Choosing Ved or Ira, here or in the visual assistant, is kept: the visual assistant then opens with them, without asking again. */
export const chooseHeyVoice = (voice: Character) => keep({ voice, picked: true });
export const askAgainWhoAnswers = () => keep({ picked: false });
export const hasPickedVoice = () => choices.picked;
export const useHasPickedVoice = () => useSyncExternalStore(subscribe, hasPickedVoice);
export const microphoneBlocked = () => { blocked = true; changed(); };

export const heyVoice = () => choices.voice;
export const useHeyVoice = () => useSyncExternalStore(subscribe, heyVoice);
export const useHeySoma = () => useSyncExternalStore(subscribe, () => choices.on);
export const useMicrophoneBlocked = () => useSyncExternalStore(subscribe, () => blocked);

const PHONE = "soma-phone";

export function savedPhone(patientId: string): string | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(PHONE) ?? "{}") as { patient?: string; phone?: string };
    return saved.patient === patientId ? saved.phone : undefined;
  } catch {
    return undefined;
  }
}
export function savePhone(patientId: string, phone: string) {
  try { localStorage.setItem(PHONE, JSON.stringify({ patient: patientId, phone })); } catch { /* private window */ }
}
export function forgetPhone() {
  try { localStorage.removeItem(PHONE); } catch { /* private window */ }
}

// Light or dark: the patient's own choice if they have made one, else what their device prefers.
export type Theme = "light" | "dark";
const THEME = "portal-theme";
function firstTheme(): Theme {
  try {
    const saved = localStorage.getItem(THEME);
    if (saved === "light" || saved === "dark") return saved;
  } catch { /* private window */ }
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
let theme: Theme = firstTheme();
const paint = () => {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#07101f" : "#f7f2ea");
};
paint();
export const setTheme = (next: Theme) => {
  theme = next;
  try { localStorage.setItem(THEME, next); } catch { /* lasts while the page is open */ }
  paint(); changed();
};
export const useTheme = () => useSyncExternalStore(subscribe, () => theme);

// The appointments this patient booked, kept on this device only (the booking service is anonymous and keeps nothing about
// the patient). Used for reminders in the bell and so SOMA can say when the appointment is. Removed when they sign out.
export interface SavedAppointment { reference: string; hospital: string; starts_at: string; timezone: string }
const APPOINTMENTS = "soma-appointments";
let appointmentsVersion = 0;
export function savedAppointments(patientId: string): SavedAppointment[] {
  try {
    const saved = JSON.parse(localStorage.getItem(APPOINTMENTS) ?? "{}") as { patient?: string; items?: SavedAppointment[] };
    return saved.patient === patientId && Array.isArray(saved.items) ? saved.items.filter((a) => a && typeof a.starts_at === "string" && typeof a.timezone === "string") : [];
  } catch {
    return [];
  }
}
export function saveAppointment(patientId: string | undefined, booked: SavedAppointment) {
  if (!patientId) return; // not signed in: nothing is kept
  const items = [booked, ...savedAppointments(patientId).filter((a) => a.reference !== booked.reference)].slice(0, 10);
  try { localStorage.setItem(APPOINTMENTS, JSON.stringify({ patient: patientId, items })); } catch { /* private window */ }
  appointmentsVersion++; changed();
}
export function forgetAppointments() {
  try { localStorage.removeItem(APPOINTMENTS); } catch { /* private window */ }
  appointmentsVersion++; changed();
}
export const useAppointmentsVersion = () => useSyncExternalStore(subscribe, () => appointmentsVersion);

/** Everything kept for ONE patient. Called on every path that ends a session, so nothing identifying a patient outlives
 *  their session on this device. The theme and the "Hey Soma" choices are deliberately NOT cleared: they belong to the
 *  device, name nobody, and a patient who set them would have to set them again at every visit. */
export function forgetPatientData() {
  forgetPhone();
  forgetAppointments();
}
