import { describe, expect, it } from "vitest";

import { PRESETS, checkRegistry, runAudit } from "@/lib/audit";

describe("FoSCoS registry check", () => {
  it("returns the mock records for the known licenses", () => {
    expect(checkRegistry("10012022000145")).toMatchObject({
      status: "ACTIVE",
      expiry: "2028-11-30",
      type: "Central License",
    });
    expect(checkRegistry("13621011000892")).toMatchObject({
      status: "EXPIRED",
      expiry: "2025-04-15",
      type: "State License (Telangana)",
    });
    expect(checkRegistry("23623045001109")).toMatchObject({
      status: "ACTIVE",
      expiry: "2027-08-20",
      type: "Basic Registration",
    });
  });

  it("treats any other 14-digit number as unverified active", () => {
    expect(checkRegistry("Lic. No. 1234 5678 9012 34")).toMatchObject({
      status: "ACTIVE (Unverified Format)",
      expiry: "2027-12-31",
      type: "FoSCoS Registered",
    });
  });

  it("flags anything else as invalid or missing", () => {
    expect(checkRegistry("12345")).toMatchObject({
      status: "INVALID / MISSING",
      expiry: "N/A",
      type: "Unregistered",
    });
  });
});

describe("label audit", () => {
  it("passes the compliant brand pack at 100%", () => {
    const report = runAudit(PRESETS.compliant.data);
    expect(report.score).toBe(100);
    expect(report.status).toBe("COMPLIANT");
  });

  it("fails the license check for the expired license sample and rates it partial", () => {
    const report = runAudit(PRESETS.expired.data);
    expect(report.failures.map((f) => f.id)).toEqual(["license", "nutrition"]);
    expect(report.status).toBe("PARTIAL COMPLIANCE");
  });

  it("rates the local bakery sample non-compliant", () => {
    const report = runAudit(PRESETS.missing_lm.data);
    expect(report.failures.map((f) => f.id)).toEqual([
      "batch",
      "dates",
      "legal_metrology",
      "veg_logo",
      "nutrition",
      "customer_care",
    ]);
    expect(report.score).toBeLessThan(50);
    expect(report.status).toBe("NON-COMPLIANT");
  });

  it("fails a pack whose expiry is before the reference date 2026-12-09", () => {
    const report = runAudit({ ...PRESETS.compliant.data, expiry_date: "2026-12-08" });
    expect(report.failures.map((f) => f.id)).toEqual(["dates"]);
  });

  it("accepts only g, kg, ml and l as net quantity units", () => {
    for (const qty of ["150 g", "1 kg", "500ml", "1.5 L"]) {
      expect(runAudit({ ...PRESETS.compliant.data, net_quantity: qty }).score).toBe(100);
    }
    expect(
      runAudit({ ...PRESETS.compliant.data, net_quantity: "4 pcs" }).failures.map((f) => f.id),
    ).toEqual(["legal_metrology"]);
  });
});
