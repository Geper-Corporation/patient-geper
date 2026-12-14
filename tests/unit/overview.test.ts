import { describe, expect, it } from "vitest";
import { overview } from "../../src/utils/overview";
import type { Report, ReportVersion, Test } from "../../src/types/api";

const stages = (over: Record<string, string> = {}) =>
  Object.entries({ order: "completed", sample: "completed", qc: "completed", analysis: "completed", review: "completed", report: "completed", ...over }).map(([stage, state]) => ({ stage, state }));
const test = (id: string, over: Partial<Test> = {}, st = stages()): Test => ({ order_id: id, created_at: "2026-03-01T09:00:00Z", placed_at: "2026-03-02T09:00:00Z", cancelled_at: null, stages: st, details: { order_id: id, test_name: `Panel ${id}`, sample_received_at: null, quality_checked_at: null, analysis_completed_at: null }, ...over }) as Test;
const report = (id: string, order: string, over: Partial<Report> = {}): Report => ({ report_id: id, order_id: order, released_at: "2026-03-10T09:00:00Z", is_retracted: false, ...over }) as Report;

describe("the testing overview", () => {
  const released = test("a");
  const cancelled = test("b", { cancelled_at: "2026-03-05T09:00:00Z" }, stages({ order: "cancelled" }));
  const failed = test("c", {}, stages({ qc: "failed", analysis: "pending", review: "pending", report: "pending" }));
  const waiting = test("d", {}, stages({ sample: "in_progress", qc: "pending", analysis: "pending", review: "pending", report: "pending" }));
  const reports = [report("r1", "a"), report("r2", "a", { released_at: "2026-03-20T09:00:00Z" })];
  const versions: ReportVersion[] = [
    { report_id: "r1", order_id: "a", released_at: "x", is_retracted: false, amends_report_id: null, superseded_by_report_id: "r2" } as ReportVersion,
    { report_id: "r2", order_id: "a", released_at: "y", is_retracted: false, amends_report_id: "r1", superseded_by_report_id: null } as ReportVersion,
  ];
  const o = overview([released, cancelled, failed, waiting], reports, versions);

  it("counts each kind of test once", () => {
    expect(o.total).toBe(4);
    expect(o.counts).toEqual({ report_released: 1, cancelled: 1, qc_failed: 1, report_withdrawn: 0, in_progress: 1, preparing: 0 });
  });
  it("counts reports and the ones replaced by a newer version", () => {
    expect(o.released).toBe(2);
    expect(o.replaced).toBe(1);
    expect(o.withdrawn).toBe(0);
  });
  it("asks the patient to act only where a sample failed", () => {
    expect(o.attention.map((a) => a.order_id)).toEqual(["c"]);
    expect(o.attention[0].action).toMatch(/contact your hospital/i);
  });
  it("lists the test with the latest news first and attaches its reports", () => {
    expect(o.rows[0].order_id).toBe("a");
    expect(o.rows[0].reports).toHaveLength(2);
    expect(o.rows.find((r) => r.order_id === "b")?.status.label).toBe("Cancelled");
  });
  it("counts withdrawn and retracted reports separately and never as released", () => {
    const w = { status: "withdrawn", report_id: "w", released_at: "2026-03-01T09:00:00Z", withdrawn_at: "2026-03-02T09:00:00Z", notice: "n" } as Report;
    const x = overview([released], [report("r1", "a", { is_retracted: true }), w], []);
    expect(x).toMatchObject({ released: 0, retracted: 1, withdrawn: 1 });
  });
  it("is empty for nobody with no records", () => {
    expect(overview([], [], [])).toMatchObject({ total: 0, released: 0, attention: [], rows: [] });
  });
});
