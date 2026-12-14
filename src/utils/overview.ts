// A count of what the hospital's records say about the patient's own tests and reports. Nothing here reads a result,
// scores, ranks or estimates: it only counts and names what is already recorded.
import type { Report, ReportVersion, Test } from "../types/api";
import { isStanding, lastUpdate, standing, testName, testStatus, type TestStatusKey } from "./model";

export interface Overview {
  total: number;
  counts: Record<TestStatusKey, number>;
  /** Reports released and standing (not withdrawn). */
  released: number;
  /** Reports that were replaced by a newer version. */
  replaced: number;
  withdrawn: number;
  retracted: number;
  /** Things the portal asks the patient to do (today: contact the hospital about a sample). */
  attention: Array<{ order_id: string; name: string; action: string }>;
  rows: Array<{ order_id: string; name: string; status: ReturnType<typeof testStatus>; where: string; updated: string; reports: Report[] }>;
}

export function overview(tests: Test[], reportList: Report[], versions: ReportVersion[]): Overview {
  const counts: Record<TestStatusKey, number> = { cancelled: 0, qc_failed: 0, report_withdrawn: 0, report_released: 0, preparing: 0, in_progress: 0 };
  const attention: Overview["attention"] = [];
  const rows: Overview["rows"] = [];
  for (const t of tests) {
    const status = testStatus(t);
    counts[status.key] += 1;
    const stand = standing(t);
    if (stand.needsAction) attention.push({ order_id: t.order_id, name: testName(t), action: stand.action });
    rows.push({
      order_id: t.order_id,
      name: testName(t),
      status,
      where: stand.where,
      updated: lastUpdate(t, reportList),
      reports: reportList.filter((r) => isStanding(r) && r.order_id === t.order_id),
    });
  }
  rows.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
  const replaced = reportList.filter((r) => isStanding(r) && versions.some((v) => v.report_id === r.report_id && v.superseded_by_report_id)).length;
  return {
    total: tests.length,
    counts,
    released: reportList.filter((r) => isStanding(r) && !r.is_retracted).length,
    replaced,
    withdrawn: reportList.filter((r) => !isStanding(r)).length,
    retracted: reportList.filter((r) => isStanding(r) && r.is_retracted).length,
    attention,
    rows,
  };
}
