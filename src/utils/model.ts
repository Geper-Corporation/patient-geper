// Pure view logic over what the API returns. Nothing here fetches, estimates or invents a value.
import type { Report, ReportVersion, StandingReport, Test, WithdrawnReport } from "../types/api";
import { formatDate, shortRef } from "./format";
import { STAGE_ORDER, isCancelled, isQcFailed, stageState, viewStages } from "./stages";

export type Tone = "neutral" | "good" | "warn" | "bad" | "info";

export const isWithdrawn = (r: Report): r is WithdrawnReport => (r as WithdrawnReport).status === "withdrawn";
export const isStanding = (r: Report): r is StandingReport => !isWithdrawn(r);

export const testName = (t: Test) => t.details?.test_name ?? "Genetic test";

export type TestStatusKey = "cancelled" | "qc_failed" | "report_withdrawn" | "report_released" | "preparing" | "in_progress";
export interface TestStatus { key: TestStatusKey; label: string; tone: Tone; description: string }

/** Cancelled and failed quality check come first: they are never presented as progress or success. */
export function testStatus(o: Test): TestStatus {
  if (isCancelled(o)) return { key: "cancelled", label: "Cancelled", tone: "warn", description: `This test was cancelled, so no further steps will happen.${o.cancellation_reason ? ` Reason given by your hospital: ${o.cancellation_reason}` : ""}` };
  if (isQcFailed(o)) return { key: "qc_failed", label: "Needs attention", tone: "bad", description: "The sample did not pass the laboratory's quality check. Please contact your hospital." };
  if (o.report_withdrawn && stageState(o, "report") !== "completed") return { key: "report_withdrawn", label: "Report withdrawn", tone: "warn", description: "The report for this test was withdrawn and is no longer valid. Your hospital will contact you about what happens next." };
  if (stageState(o, "report") === "completed") return { key: "report_released", label: "Report released", tone: "good", description: "A report for this test has been released to you." };
  if (stageState(o, "order") === "in_progress") return { key: "preparing", label: "Being prepared", tone: "neutral", description: "This order has not been placed with the laboratory yet." };
  const last = [...viewStages(o)].reverse().find((s) => s.tone === "done" || s.tone === "active");
  return { key: "in_progress", label: "In progress", tone: "info", description: last?.text ?? "Your test is being processed." };
}

/** A count of the stages the backend marks completed; not an estimate of time remaining. */
export const progress = (o: Test) => ({ done: viewStages(o).filter((s) => s.tone === "done").length, total: STAGE_ORDER.length });

export type TestFilter = "all" | "in_progress" | "completed" | "attention" | "cancelled";
export function matchesFilter(o: Test, f: TestFilter): boolean {
  if (f === "all") return true;
  const k = testStatus(o).key;
  if (f === "in_progress") return k === "in_progress" || k === "preparing";
  if (f === "completed") return k === "report_released";
  if (f === "attention") return k === "qc_failed" || k === "report_withdrawn";
  return k === "cancelled";
}

/** The latest date the backend recorded anything for this test. */
export function lastUpdate(t: Test, reportList: Report[] = []): string {
  const dates = [
    t.created_at, t.placed_at, t.cancelled_at,
    t.details?.sample_received_at, t.details?.quality_checked_at, t.details?.analysis_completed_at,
    ...reportList.filter((r) => isStanding(r) && r.order_id === t.order_id).map((r) => r.released_at),
  ].filter((d): d is string => Boolean(d));
  return dates.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

export type TestSort = "newest" | "oldest" | "updated";
export function sortTests(tests: Test[], sort: TestSort, reportList: Report[] = []): Test[] {
  const key = (t: Test) => Date.parse(sort === "updated" ? lastUpdate(t, reportList) : t.created_at);
  return [...tests].sort((a, b) => (sort === "oldest" ? key(a) - key(b) : key(b) - key(a)));
}

export function searchTests(tests: Test[], q: string): Test[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return tests;
  return tests.filter((t) => testName(t).toLowerCase().includes(needle) || shortRef(t.order_id).toLowerCase().includes(needle));
}

export type ReportStatusKey = "withdrawn" | "retracted" | "superseded" | "amended" | "released";
export interface ReportStatus { key: ReportStatusKey; label: string; tone: Tone; description: string }

export function reportStatus(r: Report, version?: ReportVersion): ReportStatus {
  if (isWithdrawn(r)) return { key: "withdrawn", label: "Withdrawn", tone: "bad", description: r.notice };
  if (r.is_retracted) return { key: "retracted", label: "Retracted", tone: "bad", description: "This report has been retracted. Please do not rely on it. Contact your hospital." };
  if (version?.superseded_by_report_id) return { key: "superseded", label: "Replaced", tone: "warn", description: "A newer version of this report has been released and replaces this one." };
  if (version?.amends_report_id) return { key: "amended", label: "Amended version", tone: "info", description: "This report was issued to correct an earlier one." };
  return { key: "released", label: "Released", tone: "good", description: "This report has been released to you." };
}

/** The versions of one report, oldest to newest, following the amendment links the backend returned. Safe against cycles. */
export function versionChain(reportId: string, versions: ReportVersion[]): ReportVersion[] {
  const by = new Map(versions.map((v) => [v.report_id, v]));
  let node = by.get(reportId);
  const seen = new Set<string>();
  while (node?.amends_report_id && by.has(node.amends_report_id) && !seen.has(node.report_id)) {
    seen.add(node.report_id);
    node = by.get(node.amends_report_id);
  }
  const chain: ReportVersion[] = [];
  seen.clear();
  while (node && !seen.has(node.report_id)) {
    chain.push(node);
    seen.add(node.report_id);
    node = node.superseded_by_report_id ? by.get(node.superseded_by_report_id) : undefined;
  }
  return chain;
}

export const newestFirst = <T extends { released_at: string }>(xs: T[]) => [...xs].sort((a, b) => Date.parse(b.released_at) - Date.parse(a.released_at));

export interface TimelineEvent { key: string; at: string; title: string; subject: string; to: string; tone: Tone; state: string }

/** One event per timestamp the backend returned, newest first. Events with no recorded date are not shown. */
export function buildTimeline(tests: Test[], reportList: Report[], versions: ReportVersion[]): TimelineEvent[] {
  const events: TimelineEvent[] = [];
  const byTest = new Map(tests.map((t) => [t.order_id, t]));
  const byVersion = new Map(versions.map((v) => [v.report_id, v]));
  for (const t of tests) {
    const subject = `${testName(t)} · ref ${shortRef(t.order_id)}`;
    const to = `/portal/tests/${t.order_id}`;
    const state = testStatus(t).label;
    const add = (kind: string, at: string | null | undefined, title: string, tone: Tone = "neutral") => {
      if (at) events.push({ key: `${kind}-${t.order_id}`, at, title, subject, to, tone, state });
    };
    add("ordered", t.created_at, "Test ordered");
    add("sample", t.details?.sample_received_at, "Sample received");
    add("qc", t.details?.quality_checked_at, isQcFailed(t) ? "Quality check: did not pass" : "Quality check completed", isQcFailed(t) ? "bad" : "neutral");
    add("analysis", t.details?.analysis_completed_at, "Analysis completed");
    add("cancelled", t.cancelled_at, "Test cancelled", "warn");
  }
  for (const r of reportList) {
    const status = reportStatus(r, byVersion.get(r.report_id));
    const t = isStanding(r) ? byTest.get(r.order_id) : undefined;
    const subject = `${t ? `${testName(t)} · ` : ""}report ref ${shortRef(r.report_id)}`;
    const to = `/portal/reports/${r.report_id}`;
    const amends = byVersion.get(r.report_id)?.amends_report_id;
    const previous = amends ? reportList.find((x) => x.report_id === amends) : undefined;
    events.push({
      key: `released-${r.report_id}`, at: r.released_at, subject, to, state: status.label,
      title: amends ? `Amended report released${previous ? `, replacing the version of ${formatDate(previous.released_at)}` : ""}` : "Report released",
      tone: status.tone,
    });
    if (isWithdrawn(r)) events.push({ key: `withdrawn-${r.report_id}`, at: r.withdrawn_at, title: "Report withdrawn", subject, to, tone: "bad", state: status.label });
  }
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Where a test stands and whether the patient is asked to do something, from the stage states alone. No estimates. */
export function standing(o: Test): { where: string; action: string; needsAction: boolean } {
  const stages = viewStages(o);
  const current = stages.find((s) => s.tone === "active");
  const done = [...stages].reverse().find((s) => s.tone === "done");
  if (isCancelled(o)) return { where: "This test was cancelled", action: "No further steps will happen.", needsAction: false };
  if (isQcFailed(o)) return { where: "Stopped at the quality check", action: "Please contact your hospital about your sample.", needsAction: true };
  if (stageState(o, "report") === "completed") return { where: "Report released", action: "Your report is listed under reports for this test.", needsAction: false };
  const where = current ? `Current step: ${current.label}` : done ? `Last completed step: ${done.label}` : "Status not available";
  return { where, action: "The portal has nothing for you to do at this step.", needsAction: false };
}

export type NoticeKind = "qc" | "withdrawn" | "retracted" | "newer";
export interface RecordNotice { key: string; kind: NoticeKind; ref: string; tone: "warn" | "danger"; title: string; text: string; to: string }
/** Things the patient should not miss, read from their own records. Not a notification service (there is none). */
export function recordNotices(tests: Test[], reportList: Report[], versions: ReportVersion[]): RecordNotice[] {
  const out: RecordNotice[] = [];
  for (const t of tests) if (isQcFailed(t) && !isCancelled(t)) out.push({ key: `q-${t.order_id}`, kind: "qc", ref: shortRef(t.order_id), tone: "danger", title: "A sample did not pass the quality check", text: "Please contact your hospital.", to: `/portal/tests/${t.order_id}` });
  for (const r of reportList) {
    if (isWithdrawn(r)) out.push({ key: `w-${r.report_id}`, kind: "withdrawn", ref: shortRef(r.report_id), tone: "danger", title: "A report was withdrawn", text: "It is no longer valid. Please do not rely on it.", to: `/portal/reports/${r.report_id}` });
    else if (r.is_retracted) out.push({ key: `t-${r.report_id}`, kind: "retracted", ref: shortRef(r.report_id), tone: "danger", title: "A report was retracted", text: "Please do not rely on it.", to: `/portal/reports/${r.report_id}` });
  }
  for (const v of versions) if (v.superseded_by_report_id && !v.is_retracted) out.push({ key: `s-${v.report_id}`, kind: "newer", ref: shortRef(v.report_id), tone: "warn", title: "A report has a newer version", text: "The newer version replaces the earlier one.", to: `/portal/reports/${v.superseded_by_report_id}` });
  return out;
}
