// Pure audit engine for CodeMark: label data in, statutory compliance report out.

export type AuditMode = "consumer" | "industry";

export interface LabelData {
  product_name: string;
  manufacturer: string;
  fssai_license: string;
  batch_number: string;
  mfg_date: string;
  expiry_date: string;
  mrp: string;
  net_quantity: string;
  veg_nonveg_logo: boolean;
  added_sugars_declared: boolean;
  trans_fat_declared: boolean;
  allergen_declared: boolean;
  customer_care: string;
}

export type PresetKey = "compliant" | "expired" | "missing_lm";

export const REFERENCE_DATE = "2026-12-09";

export const PRESETS: Record<PresetKey, { label: string; data: LabelData }> = {
  compliant: {
    label: "1. Compliant Brand Pack (Pass)",
    data: {
      product_name: "Multigrain Roasted Millet Bites (150g)",
      manufacturer: "NutriHarvest Foods Pvt Ltd, Plot 42, IDA Jeedimetla, Hyderabad - 500055",
      fssai_license: "10012022000145",
      batch_number: "BN-HYD-2026-09A",
      mfg_date: "2026-10-15",
      expiry_date: "2027-04-14",
      mrp: "₹120.00 (Incl. of all taxes)",
      net_quantity: "150 g",
      veg_nonveg_logo: true,
      added_sugars_declared: true,
      trans_fat_declared: true,
      allergen_declared: true,
      customer_care: "1800-425-9900 / care@nutriharvest.in",
    },
  },
  expired: {
    label: "2. Expired FSSAI License Trap",
    data: {
      product_name: "Spicy Masala Banana Chips (200g)",
      manufacturer: "Deccan Crunch Snacks, Kukatpally, Hyderabad - 500072",
      fssai_license: "13621011000892",
      batch_number: "DC-884",
      mfg_date: "2026-11-01",
      expiry_date: "2027-02-01",
      mrp: "₹90.00 (Incl. of all taxes)",
      net_quantity: "200 g",
      veg_nonveg_logo: true,
      added_sugars_declared: true,
      trans_fat_declared: false,
      allergen_declared: true,
      customer_care: "9849012345",
    },
  },
  missing_lm: {
    label: "3. Local Bakery (Missing Batch & Added Sugar)",
    data: {
      product_name: "Assorted Chocolate Muffins (4 Pack)",
      manufacturer: "Hyderabad Fresh Bakes, Secunderabad",
      fssai_license: "23623045001109",
      batch_number: "",
      mfg_date: "2026-12-01",
      expiry_date: "",
      mrp: "₹150",
      net_quantity: "4 pcs",
      veg_nonveg_logo: false,
      added_sugars_declared: false,
      trans_fat_declared: false,
      allergen_declared: false,
      customer_care: "",
    },
  },
};

export interface RegistryRecord {
  digits: string;
  status: string;
  expiry: string;
  type: string;
  active: boolean;
}

const MOCK_REGISTRY: Record<string, { status: string; expiry: string; type: string }> = {
  "10012022000145": { status: "ACTIVE", expiry: "2028-11-30", type: "Central License" },
  "13621011000892": {
    status: "EXPIRED",
    expiry: "2025-04-15",
    type: "State License (Telangana)",
  },
  "23623045001109": { status: "ACTIVE", expiry: "2027-08-20", type: "Basic Registration" },
};

export function checkRegistry(license: string): RegistryRecord {
  const digits = (license ?? "").replace(/\D/g, "");
  const known = MOCK_REGISTRY[digits];
  if (known) return { digits, ...known, active: known.status === "ACTIVE" };
  if (digits.length === 14) {
    return {
      digits,
      status: "ACTIVE (Unverified Format)",
      expiry: "2027-12-31",
      type: "FoSCoS Registered",
      active: true,
    };
  }
  return { digits, status: "INVALID / MISSING", expiry: "N/A", type: "Unregistered", active: false };
}

export interface CheckResult {
  id: string;
  title: string;
  regulation: string;
  passed: boolean;
  detail: string;
  consumerNote: string;
  industryNote: string;
}

export type OverallStatus = "COMPLIANT" | "PARTIAL COMPLIANCE" | "NON-COMPLIANT";

export interface AuditReport {
  data: LabelData;
  registry: RegistryRecord;
  checks: CheckResult[];
  score: number;
  status: OverallStatus;
  failures: CheckResult[];
}

function parseDate(value: string): number | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : time;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function runAudit(input: LabelData, referenceDate: string = REFERENCE_DATE): AuditReport {
  const data = input;
  const registry = checkRegistry(data.fssai_license);
  const checks: CheckResult[] = [];

  // 1. FSSAI license
  const licenseOk = registry.digits.length === 14 && registry.active;
  checks.push({
    id: "license",
    title: "FSSAI 14-Digit License & Active FoSCoS Status",
    regulation: "FSSAI (Labelling & Display) Reg. 5(5)",
    passed: licenseOk,
    detail: licenseOk
      ? `License ${registry.digits} is ${registry.status} (valid till ${registry.expiry}).`
      : registry.digits.length === 14
        ? `License ${registry.digits} is ${registry.status} (lapsed on ${registry.expiry}).`
        : "No valid 14-digit FSSAI license number found on the label.",
    consumerNote:
      "The pack carries no valid, active FSSAI license. Selling food without one is an offence — report it.",
    industryNote:
      "Renew or obtain the FSSAI license on FoSCoS and print the active 14-digit number with the FSSAI logo.",
  });

  // 2. Batch
  const batchOk = text(data.batch_number).length > 0;
  checks.push({
    id: "batch",
    title: "Batch / Lot / Code Identification",
    regulation: "FSSAI Reg. 5(8) & Legal Metrology Rule 6",
    passed: batchOk,
    detail: batchOk
      ? `Batch / Lot code declared: ${text(data.batch_number)}.`
      : "No batch, lot or code number is printed on the pack.",
    consumerNote:
      "Without a batch number the product cannot be traced or recalled if it turns out to be unsafe.",
    industryNote:
      "Print a batch / lot / code number (e.g. 'Batch No.' or 'Lot No.') on every pack for traceability.",
  });

  // 3. Dates
  const mfg = parseDate(data.mfg_date);
  const exp = parseDate(data.expiry_date);
  const ref = parseDate(referenceDate) ?? 0;
  let dateDetail = "";
  let datesOk = false;
  if (mfg === null && exp === null) {
    dateDetail = "Neither a date of manufacture nor an expiry / use-by date is declared.";
  } else if (mfg === null) {
    dateDetail = "Date of manufacture / packing is missing.";
  } else if (exp === null) {
    dateDetail = "Use-by / expiry date is missing.";
  } else if (exp <= mfg) {
    dateDetail = "Expiry date is not later than the date of manufacture.";
  } else if (mfg > ref) {
    dateDetail = `Date of manufacture (${text(data.mfg_date)}) is after the audit date ${referenceDate}.`;
  } else if (exp < ref) {
    dateDetail = `Product expired on ${text(data.expiry_date)} (audit date ${referenceDate}).`;
  } else {
    datesOk = true;
    dateDetail = `Mfg ${text(data.mfg_date)}, expiry ${text(data.expiry_date)} — within shelf life as on ${referenceDate}.`;
  }
  checks.push({
    id: "dates",
    title: "Date of Manufacture & Use-By / Expiry Date",
    regulation: "FSSAI Reg. 5(9)",
    passed: datesOk,
    detail: dateDetail,
    consumerNote:
      "You cannot tell whether this food is still safe to eat. Do not consume it and report the seller.",
    industryNote:
      "Print both 'Date of Manufacture / Packing' and 'Expiry / Use By' in DD/MM/YY or MMM YYYY format.",
  });

  // 4. Legal Metrology
  const mrp = text(data.mrp);
  const mrpOk = /\d/.test(mrp) && /incl/i.test(mrp) && /tax/i.test(mrp);
  const qtyOk = /^\d+(\.\d+)?\s*(g|kg|ml|l)$/i.test(text(data.net_quantity));
  const lmIssues: string[] = [];
  if (!mrpOk)
    lmIssues.push(
      mrp ? `MRP "${mrp}" lacks the "(Incl. of all taxes)" declaration` : "MRP is missing",
    );
  if (!qtyOk)
    lmIssues.push(
      text(data.net_quantity)
        ? `net quantity "${text(data.net_quantity)}" is not in a standard metric unit (g, kg, ml, l)`
        : "net quantity is missing",
    );
  const lmDetail = lmIssues.join("; ");
  checks.push({
    id: "legal_metrology",
    title: "Legal Metrology: MRP (Incl. of Taxes) & Standard Net Qty",
    regulation: "Legal Metrology (Packaged Commodities) Rules, 2011",
    passed: mrpOk && qtyOk,
    detail:
      mrpOk && qtyOk
        ? `MRP ${mrp}; net quantity ${text(data.net_quantity)}.`
        : lmDetail.charAt(0).toUpperCase() + lmDetail.slice(1) + ".",
    consumerNote:
      "The price or quantity declaration is not as the law requires, so you may be overcharged or short-weighted.",
    industryNote:
      "Print 'MRP ₹__ (Incl. of all taxes)' and the net quantity in g, kg, ml or l.",
  });

  // 5. Veg / Non-veg
  const vegOk = data.veg_nonveg_logo === true;
  checks.push({
    id: "veg_logo",
    title: "Mandatory Veg / Non-Veg Symbol Declaration",
    regulation: "FSSAI Reg. 5(4)",
    passed: vegOk,
    detail: vegOk
      ? "Veg / Non-Veg symbol is present on the pack."
      : "No green (veg) or brown (non-veg) symbol is shown on the pack.",
    consumerNote:
      "You cannot tell whether the food is vegetarian or non-vegetarian from this pack.",
    industryNote:
      "Add the green circle (veg) or brown triangle (non-veg) symbol close to the product name.",
  });

  // 6. Nutrition
  const missingNutri: string[] = [];
  if (data.added_sugars_declared !== true) missingNutri.push("Added Sugars");
  if (data.trans_fat_declared !== true) missingNutri.push("Trans Fat");
  if (data.allergen_declared !== true) missingNutri.push("Allergen declaration");
  const nutriOk = missingNutri.length === 0;
  checks.push({
    id: "nutrition",
    title: "Nutritional Table: Added Sugars, Trans Fat & Allergens",
    regulation: "FSSAI Reg. 5(3) & Schedule IX",
    passed: nutriOk,
    detail: nutriOk
      ? "Added sugars, trans fat and allergen information are all declared."
      : `Not declared: ${missingNutri.join(", ")}.`,
    consumerNote:
      "Key health information is hidden — this matters for diabetics, heart patients and people with allergies.",
    industryNote: `Add to the nutrition panel: ${missingNutri.join(", ") || "all mandatory lines"}.`,
  });

  // 7. Consumer care
  const careOk = text(data.customer_care).length > 0;
  checks.push({
    id: "customer_care",
    title: "Consumer Care Contact Details",
    regulation: "FSSAI Reg. 5(6) & Legal Metrology Rule 6",
    passed: careOk,
    detail: careOk
      ? `Consumer care: ${text(data.customer_care)}.`
      : "No consumer care phone number or e-mail is printed.",
    consumerNote: "There is no way to contact the manufacturer with a complaint.",
    industryNote: "Print a consumer care phone number and e-mail address with the manufacturer's name and address.",
  });

  const passedCount = checks.filter((c) => c.passed).length;
  const score = Math.round((passedCount / checks.length) * 100);
  const failures = checks.filter((c) => !c.passed);
  const status: OverallStatus =
    failures.length === 0 ? "COMPLIANT" : score >= 50 ? "PARTIAL COMPLIANCE" : "NON-COMPLIANT";

  return { data, registry, checks, score, status, failures };
}

const bool = (value: unknown) => value === true || value === "true";

/** Turn whatever the OCR model returned into a well-formed label record. */
export function normalizeLabel(raw: unknown): LabelData {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (key: string) => {
    const v = r[key];
    return v === null || v === undefined ? "" : String(v).trim();
  };
  return {
    product_name: s("product_name") || "Unidentified Product",
    manufacturer: s("manufacturer") || "Manufacturer not found on label",
    fssai_license: s("fssai_license"),
    batch_number: s("batch_number"),
    mfg_date: s("mfg_date"),
    expiry_date: s("expiry_date"),
    mrp: s("mrp"),
    net_quantity: s("net_quantity"),
    veg_nonveg_logo: bool(r["veg_nonveg_logo"]),
    added_sugars_declared: bool(r["added_sugars_declared"]),
    trans_fat_declared: bool(r["trans_fat_declared"]),
    allergen_declared: bool(r["allergen_declared"]),
    customer_care: s("customer_care"),
  };
}

export function buildDossier(report: AuditReport, referenceDate: string = REFERENCE_DATE): string {
  const { data, registry, failures, score, status } = report;
  const or = (v: string) => (v && v.trim() ? v.trim() : "NOT DECLARED ON LABEL");
  const lines = [
    "TO: The Designated Officer / Food Safety Commissioner",
    "Food Safety and Standards Authority of India (FSSAI)",
    "CC: Controller, Legal Metrology Department",
    "",
    "SUBJECT: Consumer complaint regarding non-compliant labelling of a pre-packaged food product",
    "",
    `Date of complaint: ${referenceDate}`,
    "",
    "1. PRODUCT DETAILS",
    `   Product name      : ${or(data.product_name)}`,
    `   Manufacturer      : ${or(data.manufacturer)}`,
    `   FSSAI license no. : ${or(data.fssai_license)}`,
    `   FoSCoS status     : ${registry.status} (${registry.type}, validity: ${registry.expiry})`,
    `   Batch / Lot no.   : ${or(data.batch_number)}`,
    `   Date of mfg.      : ${or(data.mfg_date)}`,
    `   Expiry / Use by   : ${or(data.expiry_date)}`,
    `   MRP               : ${or(data.mrp)}`,
    `   Net quantity      : ${or(data.net_quantity)}`,
    `   Consumer care     : ${or(data.customer_care)}`,
    "",
    `2. AUDIT SUMMARY: ${status} — compliance score ${score}%`,
    "",
    `3. VIOLATIONS OBSERVED (${failures.length})`,
    ...failures.flatMap((f, i) => [
      `   ${i + 1}. ${f.title}`,
      `      Provision : ${f.regulation}`,
      `      Finding   : ${f.detail}`,
    ]),
    "",
    "4. RELIEF SOUGHT",
    "   a) Inspection of the manufacturer / seller and sampling of the above product.",
    "   b) Withdrawal of non-compliant stock from sale until the label is corrected.",
    "   c) Appropriate action under the Food Safety and Standards Act, 2006 and the",
    "      Legal Metrology Act, 2009.",
    "",
    "5. EVIDENCE",
    "   Photograph of the package label is attached with this complaint.",
    "",
    "I declare that the above information is true to the best of my knowledge.",
    "",
    "Complainant name : ______________________",
    "Contact number   : ______________________",
    "Place of purchase: ______________________",
    "",
    "(Prepared with CodeMark — FSSAI & Legal Metrology Label Auditor)",
  ];
  return lines.join("\n");
}
