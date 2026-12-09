import { createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileWarning,
  ImageUp,
  Loader2,
  ScanSearch,
  Search,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import {
  PRESETS,
  buildDossier,
  checkRegistry,
  normalizeLabel,
  runAudit,
  type AuditMode,
  type AuditReport,
  type LabelData,
  type PresetKey,
  type RegistryRecord,
} from "@/lib/audit";
import { cn } from "@/lib/utils";

const TITLE = "CodeMark — FSSAI & Legal Metrology Label Auditor";
const DESCRIPTION =
  "Statutory food label auditor and consumer grievance engine: check a pack against FSSAI and Legal Metrology rules in seconds.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

const MODES: { key: AuditMode; label: string }[] = [
  { key: "consumer", label: "Consumer Watchdog" },
  { key: "industry", label: "Industry Pre-Print Audit" },
];

const PRESET_ORDER: PresetKey[] = ["compliant", "expired", "missing_lm"];

const GEMINI_PROMPT = `You are a food label OCR auditor for India. Read this packaged food label photo and return STRICT JSON only (no markdown) with exactly these keys:
"product_name" (string), "manufacturer" (string, name and address), "fssai_license" (string, the 14-digit number), "batch_number" (string), "mfg_date" (string, YYYY-MM-DD), "expiry_date" (string, YYYY-MM-DD), "mrp" (string, exactly as printed including any "incl. of all taxes" text), "net_quantity" (string, e.g. "150 g"), "veg_nonveg_logo" (boolean), "added_sugars_declared" (boolean), "trans_fat_declared" (boolean), "allergen_declared" (boolean), "customer_care" (string).
Use an empty string for any text field that is not visible and false for any declaration that is not visible.`;

async function scanWithGemini(apiKey: string, dataUrl: string): Promise<LabelData> {
  const match = /^data:(.+?);base64,(.*)$/.exec(dataUrl);
  const mimeType = match?.[1] ?? "image/jpeg";
  const base64 = match?.[2] ?? "";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          { parts: [{ text: GEMINI_PROMPT }, { inlineData: { mimeType, data: base64 } }] },
        ],
        generationConfig: { responseMimeType: "application/json" },
      }),
    },
  );
  if (!response.ok) throw new Error(`Gemini request failed (${response.status})`);
  const payload: unknown = await response.json();
  const raw =
    (payload as { candidates?: { content?: { parts?: { text?: string }[] } }[] }).candidates?.[0]
      ?.content?.parts?.[0]?.text ?? "";
  const cleaned = raw.replace(/```json|```/g, "").trim();
  if (!cleaned) throw new Error("Gemini returned no label data");
  return normalizeLabel(JSON.parse(cleaned));
}

function Index() {
  const [mode, setMode] = useState<AuditMode>("consumer");
  const [apiKey, setApiKey] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<AuditReport | null>(null);
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [dossierOpen, setDossierOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dossierRef = useRef<HTMLDivElement | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [licenseInput, setLicenseInput] = useState("");
  const [licenseResult, setLicenseResult] = useState<RegistryRecord | null>(null);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  useEffect(() => stopStream, []);

  useEffect(() => {
    const video = videoRef.current;
    if (cameraOn && video && streamRef.current) {
      video.srcObject = streamRef.current;
      void video.play().catch(() => undefined);
    }
  }, [cameraOn]);

  const openCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice({
        tone: "error",
        text: "This browser cannot open a camera here. Please upload a label photo instead.",
      });
      return;
    }
    try {
      stopStream();
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      setNotice(null);
      setCameraOn(true);
    } catch (error) {
      console.error(error);
      setNotice({
        tone: "error",
        text: "The camera could not be opened. Allow camera access in your browser when asked, or upload a label photo instead.",
      });
    }
  };

  const closeCamera = () => {
    stopStream();
    setCameraOn(false);
  };

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    setImage(canvas.toDataURL("image/jpeg", 0.9));
    setFileName("Camera photo");
    closeCamera();
  };

  const checkLicense = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLicenseResult(checkRegistry(licenseInput));
  };

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (dossierOpen) dossierRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [dossierOpen]);

  const startAudit = () => {
    if (timer.current) clearTimeout(timer.current);
    setLoading(true);
    setReport(null);
    setDossierOpen(false);
    setCopied(false);
  };

  const finishWith = (data: LabelData, delay = 700) => {
    timer.current = setTimeout(() => {
      setReport(runAudit(data));
      setLoading(false);
    }, delay);
  };

  const runPreset = (key: PresetKey) => {
    setNotice(null);
    startAudit();
    finishWith(PRESETS[key].data);
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setNotice({ tone: "error", text: "Please choose an image file (JPG, PNG or WEBP)." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setImage(typeof reader.result === "string" ? reader.result : null);
      setFileName(file.name);
    };
    reader.readAsDataURL(file);
  };

  const auditUpload = async () => {
    if (!image) return;
    const key = apiKey.trim();
    startAudit();
    if (!key) {
      setNotice({
        tone: "info",
        text: "No Gemini API key entered, so the photo was not scanned. Showing the offline “Local Bakery” test case instead — paste a key above to read your own label.",
      });
      finishWith(PRESETS.missing_lm.data);
      return;
    }
    setNotice(null);
    try {
      const data = await scanWithGemini(key, image);
      finishWith(data, 0);
    } catch (error) {
      console.error(error);
      setNotice({
        tone: "error",
        text: "Live scan failed — please check the Gemini API key and your internet connection. Showing the offline “Expired FSSAI License” test case instead.",
      });
      finishWith(PRESETS.expired.data, 0);
    }
  };

  const dossier = report ? buildDossier(report) : "";

  const copyDossier = async () => {
    try {
      await navigator.clipboard.writeText(dossier);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({
        tone: "error",
        text: "Could not copy automatically — select the text and copy it manually.",
      });
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 bg-header text-header-foreground shadow-lg">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span className="shrink-0 rounded-md bg-header-foreground px-2 py-1 text-xs font-extrabold tracking-wide text-header">
              FSSAI + LM
            </span>
            <div className="min-w-0">
              <h1 className="text-xl font-extrabold leading-tight tracking-tight">CodeMark</h1>
              <p className="text-xs text-header-muted">
                Statutory Food Label Auditor &amp; Consumer Grievance Engine
              </p>
            </div>
          </div>
          <div
            role="group"
            aria-label="Audit mode"
            className="flex w-full gap-1 rounded-full bg-header-accent/50 p-1 md:w-auto"
          >
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                aria-pressed={mode === m.key}
                onClick={() => setMode(m.key)}
                className={cn(
                  "flex-1 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors sm:text-sm md:flex-none md:px-4",
                  mode === m.key
                    ? "bg-header-foreground text-header shadow-sm"
                    : "text-header-muted hover:text-header-foreground",
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        {/* Exhibition stall controls */}
        <section className="rounded-xl border bg-card p-5 shadow-sm">
          <h2 className="text-lg font-bold">Upload a Real Label or Test Live Exhibition Samples</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Works offline with pre-loaded FoSCoS test cases, or paste a Gemini API Key for live OCR
            scanning of any photo.
          </p>
          <div className="mt-4 grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <label htmlFor="gemini-key" className="sr-only">
                Gemini API Key
              </label>
              <input
                id="gemini-key"
                type="password"
                autoComplete="off"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Optional: Gemini API Key (AIza...)"
                className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-hidden focus:ring-3 focus:ring-ring/40"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-3 lg:col-span-8">
              {PRESET_ORDER.map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={loading}
                  onClick={() => runPreset(key)}
                  className={cn(
                    "min-h-11 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors disabled:opacity-60",
                    key === "compliant" &&
                      "border-success/30 bg-success-soft text-success hover:border-success",
                    key === "expired" &&
                      "border-destructive/30 bg-danger-soft text-destructive hover:border-destructive",
                    key === "missing_lm" &&
                      "border-warning/30 bg-warning-soft text-warning hover:border-warning",
                  )}
                >
                  {PRESETS[key].label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {notice && (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className={cn(
              "flex items-start gap-3 rounded-lg border p-4 text-sm",
              notice.tone === "error"
                ? "border-destructive/30 bg-danger-soft text-destructive"
                : "border-primary/20 bg-primary-soft text-accent-foreground",
            )}
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 flex-1">{notice.text}</p>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 font-semibold underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left column */}
          <div className="space-y-6 lg:col-span-5 lg:self-start">
            <section className="rounded-xl border bg-card p-5 shadow-sm">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <ImageUp className="size-5 text-primary" />
                Capture / Upload Package Label
              </h2>
              {cameraOn && (
                <div className="mt-4 rounded-xl border-2 border-primary bg-muted p-3">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    aria-label="Live camera preview"
                    className="h-64 w-full rounded-lg bg-foreground object-contain"
                  />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={capturePhoto}
                      className="flex h-11 items-center justify-center gap-2 rounded-lg bg-primary text-sm font-bold text-primary-foreground hover:bg-primary/90"
                    >
                      <Camera className="size-4" />
                      Capture Photo
                    </button>
                    <button
                      type="button"
                      onClick={closeCamera}
                      className="h-11 rounded-lg border bg-card text-sm font-semibold hover:bg-muted"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <label
                htmlFor="label-upload"
                className={cn(
                  "mt-4 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-input bg-muted p-4 text-center transition-colors hover:border-primary hover:bg-primary-soft",
                  cameraOn ? "hidden" : "flex",
                )}
              >
                {image ? (
                  <>
                    <img
                      src={image}
                      alt="Uploaded package label preview"
                      className="h-48 w-full rounded-lg object-contain"
                    />
                    <span className="mt-2 max-w-full truncate text-xs text-muted-foreground">
                      {fileName} — click to replace
                    </span>
                  </>
                ) : (
                  <div className="flex h-48 flex-col items-center justify-center gap-2">
                    <ImageUp className="size-10 text-muted-foreground" />
                    <span className="text-sm font-semibold">Click to upload a label photo</span>
                    <span className="text-xs text-muted-foreground">JPG, PNG or WEBP</span>
                  </div>
                )}
                <input
                  id="label-upload"
                  type="file"
                  accept="image/*"
                  onChange={onFile}
                  className="sr-only"
                />
              </label>
              {!cameraOn && (
                <button
                  type="button"
                  onClick={openCamera}
                  className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-primary/40 bg-primary-soft text-sm font-bold text-accent-foreground transition-colors hover:border-primary"
                >
                  <Camera className="size-4" />
                  {image ? "Retake with Live Camera" : "Use Live Camera"}
                </button>
              )}
              <button
                type="button"
                onClick={auditUpload}
                disabled={!image || loading}
                className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary text-sm font-bold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ScanSearch className="size-4" />
                )}
                Audit Label Compliance
              </button>
              {!image && (
                <p className="mt-2 text-center text-xs text-muted-foreground">
                  Upload or capture a label photo to enable the audit, or use a demo sample above.
                </p>
              )}
            </section>

            <section className="rounded-xl border bg-card p-5 shadow-sm">
              <h2 className="flex items-center gap-2 text-base font-bold">
                <BadgeCheck className="size-5 text-primary" />
                Check an FSSAI License Number
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Type the 14-digit number printed next to the FSSAI logo on the pack.
              </p>
              <form onSubmit={checkLicense} className="mt-3 flex gap-2">
                <label htmlFor="license-number" className="sr-only">
                  FSSAI license number
                </label>
                <input
                  id="license-number"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={24}
                  value={licenseInput}
                  onChange={(e) => {
                    setLicenseInput(e.target.value);
                    setLicenseResult(null);
                  }}
                  placeholder="e.g. 10012022000145"
                  className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 font-mono text-sm outline-hidden focus:ring-3 focus:ring-ring/40"
                />
                <button
                  type="submit"
                  disabled={!licenseInput.trim()}
                  className="flex h-11 shrink-0 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Search className="size-4" />
                  Check License
                </button>
              </form>
              {licenseResult && (
                <dl
                  role="status"
                  className={cn(
                    "mt-3 grid grid-cols-2 gap-3 rounded-lg border p-3 text-sm",
                    licenseResult.active
                      ? "border-success/30 bg-success-soft"
                      : "border-destructive/30 bg-danger-soft",
                  )}
                >
                  <div className="col-span-2">
                    <dt className="text-xs text-muted-foreground">Status</dt>
                    <dd
                      className={cn(
                        "font-extrabold",
                        licenseResult.active ? "text-success" : "text-destructive",
                      )}
                    >
                      {licenseResult.status}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">Valid till</dt>
                    <dd className="font-medium">{licenseResult.expiry}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted-foreground">License type</dt>
                    <dd className="font-medium">{licenseResult.type}</dd>
                  </div>
                </dl>
              )}
            </section>
          </div>

          {/* Right column */}
          <section className="rounded-xl border bg-card p-5 shadow-sm lg:col-span-7">
            <h2 className="flex items-center gap-2 text-base font-bold">
              <ShieldCheck className="size-5 text-primary" />
              Live Regulatory Audit Dashboard
            </h2>

            {loading && (
              <div
                role="status"
                className="mt-4 flex min-h-80 flex-col items-center justify-center gap-3 rounded-xl bg-muted text-center"
              >
                <Loader2 className="size-10 animate-spin text-primary" />
                <p className="text-sm font-semibold">
                  Auditing label against FSSAI &amp; Legal Metrology rules…
                </p>
                <p className="text-xs text-muted-foreground">
                  Cross-checking the FoSCoS license registry
                </p>
              </div>
            )}

            {!loading && !report && (
              <div className="mt-4 flex min-h-80 flex-col items-center justify-center gap-3 rounded-xl border border-dashed bg-muted p-6 text-center">
                <ClipboardCheck className="size-12 text-muted-foreground" />
                <p className="text-sm font-semibold">No audit has been run yet</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  Pick one of the three demo samples or upload a label photo to see the compliance
                  score, license check and statutory checklist here.
                </p>
              </div>
            )}

            {!loading && report && (
              <Results report={report} mode={mode} onDossier={() => setDossierOpen(true)} />
            )}
          </section>
        </div>

        {dossierOpen && report && (
          <section
            ref={dossierRef}
            className="scroll-mt-28 rounded-xl border bg-card p-5 shadow-sm"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-base font-bold">
                  <FileWarning className="size-5 text-destructive" />
                  Official Grievance Dossier
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Copy this complaint and submit it on the FSSAI consumer grievance portal.
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copyDossier}
                  className={cn(
                    "inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors",
                    copied
                      ? "bg-success text-success-foreground"
                      : "bg-primary text-primary-foreground hover:bg-primary/90",
                  )}
                >
                  {copied ? <CheckCircle2 className="size-4" /> : <Copy className="size-4" />}
                  {copied ? "Copied!" : "Copy Complaint Evidence"}
                </button>
                <button
                  type="button"
                  onClick={() => setDossierOpen(false)}
                  className="inline-flex h-10 items-center rounded-lg border px-4 text-sm font-semibold hover:bg-muted"
                >
                  Close
                </button>
              </div>
            </div>
            <label htmlFor="dossier-text" className="sr-only">
              Complaint text
            </label>
            <textarea
              id="dossier-text"
              readOnly
              value={dossier}
              rows={22}
              className="mt-4 w-full rounded-lg border bg-muted p-4 font-mono text-xs leading-relaxed outline-hidden focus:ring-3 focus:ring-ring/40"
            />
            <a
              href="https://foscos.fssai.gov.in/consumergrievance/"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-primary underline underline-offset-4"
            >
              Open the FSSAI Consumer Grievance Portal
              <ExternalLink className="size-4" />
            </a>
          </section>
        )}
      </main>
    </div>
  );
}

function Results({
  report,
  mode,
  onDossier,
}: {
  report: AuditReport;
  mode: AuditMode;
  onDossier: () => void;
}) {
  const { data, registry, checks, score, status, failures } = report;
  const tone =
    status === "COMPLIANT" ? "success" : status === "PARTIAL COMPLIANCE" ? "warning" : "danger";

  return (
    <div className="mt-4 space-y-4">
      {/* Score banner */}
      <div
        className={cn(
          "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-xl p-5",
          tone === "success" && "bg-success text-success-foreground",
          tone === "warning" && "bg-warning text-warning-foreground",
          tone === "danger" && "bg-destructive text-destructive-foreground",
        )}
      >
        <div className="min-w-0">
          <span className="inline-block rounded-full bg-background/20 px-3 py-1 text-xs font-extrabold tracking-wider">
            {status}
          </span>
          <h3 className="mt-2 text-lg font-bold leading-snug">{data.product_name}</h3>
          <p className="mt-1 text-xs opacity-90">{data.manufacturer}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-4xl font-extrabold leading-none">{score}%</p>
          <p className="mt-1 text-xs opacity-90">Compliance score</p>
        </div>
      </div>

      {/* Registry */}
      <div className="rounded-xl border p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <BadgeCheck className="size-4 text-primary" />
          FoSCoS License Registry Check
        </h3>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">License No.</dt>
            <dd className="break-all font-mono font-medium">{registry.digits || "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd>
              <span
                className={cn(
                  "inline-block rounded-full px-2 py-0.5 text-xs font-bold",
                  registry.active
                    ? "bg-success-soft text-success"
                    : "bg-danger-soft text-destructive",
                )}
              >
                {registry.status}
              </span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Valid till</dt>
            <dd className="font-medium">{registry.expiry}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">License type</dt>
            <dd className="font-medium">{registry.type}</dd>
          </div>
        </dl>
      </div>

      {/* Checklist */}
      <div className="rounded-xl border p-4">
        <h3 className="text-sm font-bold">FSSAI (2020) &amp; Legal Metrology Checklist</h3>
        <ul className="mt-3 divide-y">
          {checks.map((check) => (
            <li key={check.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
              {check.passed ? (
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-label="Pass" />
              ) : (
                <XCircle className="mt-0.5 size-5 shrink-0 text-destructive" aria-label="Fail" />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p className="text-sm font-semibold">{check.title}</p>
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider",
                      check.passed
                        ? "bg-success-soft text-success"
                        : "bg-danger-soft text-destructive",
                    )}
                  >
                    {check.passed ? "PASS" : "FAIL"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{check.regulation}</p>
                <p className="mt-1 text-sm">{check.detail}</p>
                {!check.passed && (
                  <p className="mt-1 text-xs font-medium text-destructive">
                    {mode === "consumer" ? check.consumerNote : `Fix: ${check.industryNote}`}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* Action */}
      {failures.length === 0 ? (
        <div className="flex items-start gap-3 rounded-xl border border-success/30 bg-success-soft p-4 text-success">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
          <div>
            <p className="text-sm font-bold">All statutory checks passed</p>
            <p className="text-sm">
              {mode === "consumer"
                ? "This label meets the FSSAI and Legal Metrology declarations checked. No complaint is needed."
                : "This artwork meets the FSSAI and Legal Metrology declarations checked and is ready for print."}
            </p>
          </div>
        </div>
      ) : mode === "consumer" ? (
        <div className="rounded-xl border border-destructive/30 bg-danger-soft p-4">
          <p className="text-sm font-semibold text-destructive">
            {failures.length} violation{failures.length === 1 ? "" : "s"} found. You can report this
            product to the food safety authority.
          </p>
          <button
            type="button"
            onClick={onDossier}
            className="mt-3 inline-flex h-11 items-center gap-2 rounded-lg bg-destructive px-4 text-sm font-bold text-destructive-foreground shadow-sm transition-opacity hover:opacity-90"
          >
            <FileWarning className="size-4" />
            Generate FSSAI Complaint Dossier
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-warning/30 bg-warning-soft p-4">
          <p className="text-sm font-bold text-warning">Pre-Print Remediation Checklist</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm">
            {failures.map((f) => (
              <li key={f.id}>
                <span className="font-semibold">{f.title}:</span> {f.industryNote}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
