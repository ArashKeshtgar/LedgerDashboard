import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { nightlyRuns, nightlyTotals, readNightlyReport } from "../src/nightly.js";

let dir;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "nightly-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const row = (date, folder, extra = {}) => ({
  date, folder, company: folder, role: "Developer", notes: "🌙 امتیاز تخمینی شبانه", match_score: "60", variant: "dotnet_azure", ...extra,
});

describe("nightly runs", () => {
  it("marks each day as saved, empty, stopped or missed", () => {
    writeFileSync(path.join(dir, "2026-12-20.md"), "# report");
    writeFileSync(path.join(dir, "2026-12-19.md"), "# report");
    writeFileSync(
      path.join(dir, "2026-12-18.json"),
      JSON.stringify({ status: "stopped", stop_reason: "LinkedIn signed out", read: { dev: 0, it: 0 } })
    );
    mkdirSync(path.join(dir, "2026-12-20_postings"));
    writeFileSync(path.join(dir, "2026-12-20_postings", "a.txt"), "x");
    const rows = [
      row("2026-12-20", "A", { match_score: "70" }),
      row("2026-12-20", "B", { variant: "itsupport", match_score: "80" }),
      row("2026-12-20", "Manual", { notes: "added by hand" }),
    ];
    const runs = nightlyRuns(dir, rows, { days: 4, today: "2026-12-20" });
    expect(runs.map((r) => [r.date, r.status])).toEqual([
      ["2026-12-20", "saved"],
      ["2026-12-19", "empty"],
      ["2026-12-18", "stopped"],
      ["2026-12-17", "missed"],
    ]);
    expect(runs[0].saved).toEqual({ dev: 1, it: 1 });
    expect(runs[0].rows.map((r) => r.folder)).toEqual(["B", "A"]);
    expect(runs[0].postingsRead).toBe(1);
    expect(runs[2].summary.stopReason).toBe("LinkedIn signed out");

    const totals = nightlyTotals(runs);
    expect(totals).toMatchObject({ days: 4, ran: 3, missed: 1, saved: 2, savedDev: 1, savedIt: 1, bestScore: 80 });
  });

  it("ignores a broken summary file instead of failing", () => {
    writeFileSync(path.join(dir, "2026-12-20.json"), "{ not json");
    const [run] = nightlyRuns(dir, [], { days: 1, today: "2026-12-20" });
    expect(run.status).toBe("missed");
  });

  it("reads a report only for a well-formed date", () => {
    writeFileSync(path.join(dir, "2026-12-20.md"), "hello");
    expect(readNightlyReport(dir, "2026-12-20")).toBe("hello");
    expect(readNightlyReport(dir, "../secret")).toBeNull();
    expect(readNightlyReport(dir, "2026-12-01")).toBeNull();
  });
});
