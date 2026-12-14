import { useSession } from "../../features/authentication/session";
import type { ActingAs } from "../../types/api";
import { formatDate } from "../../utils/format";

/** "You're signed in as …, on behalf of …, until …": a parent or guardian using a child's record. */
export const actingAsText = (a: ActingAs, patientName: string) =>
  `You're signed in as ${a.guardian_name}${a.relationship ? ` (${a.relationship})` : ""}, on behalf of ${patientName}${a.until ? `, until ${formatDate(a.until)}` : ""}.`;

/** Shown on every signed-in page while a guardian is acting for a child. */
export function ActingAsLine() {
  const { patient } = useSession();
  if (!patient?.acting_as || patient.acting_as.kind !== "guardian") return null;
  return <p className="acting-as" role="note">{actingAsText(patient.acting_as, patient.name)}</p>;
}
