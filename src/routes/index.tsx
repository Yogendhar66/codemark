import { Link, createFileRoute } from "@tanstack/react-router";
import {
  AlertTriangle,
  BadgeCheck,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FileWarning,
  Gauge,
  Home,
  ImageUp,
  ListChecks,
  Loader2,
  Package,
  ScanLine,
  ScanSearch,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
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

const VIEWS = ["home", "samples", "scan", "report", "settings"] as const;
type View = (typeof VIEWS)[number];
const isView = (value: unknown): value is View =>
  typeof value === "string" && (VIEWS as readonly string[]).includes(value);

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
  validateSearch: (search: Record<string, unknown>): { view?: View } => {
    const view = search["view"];
    return isView(view) && view !== "home" ? { view } : {};
  },
  component: Index,
});

const MODES: { key: AuditMode; label: string }[] = [
  { key: "consumer", label: "Consumer Watchdog" },
  { key: "industry", label: "Industry Pre-Print Audit" },
];

const PRESET_ORDER: PresetKey[] = ["compliant", "expired", "missing_lm"];

const FEATURES = [
  { icon: BadgeCheck, title: "License Check", text: "FoSCoS status" },
  { icon: ListChecks, title: "Label Checklist", text: "7 statutory rules" },
  { icon: Gauge, title: "Compliance Score", text: "Pass or fail at a glance" },
  { icon: FileWarning, title: "Complaint Dossier", text: "Ready to submit" },
];

const NAV: { view: View; label: string; icon: typeof Home }[] = [
  { view: "home", label: "Home", icon: Home },
  { view: "samples", label: "Samples", icon: Package },
  { view: "scan", label: "Scan", icon: ScanLine },
  { view: "report", label: "Report", icon: ClipboardCheck },
  { view: "settings", label: "Settings", icon: Settings },
];

function PresetIcon({ name }: { name: PresetKey }) {
  const Icon = name === "compliant" ? CheckCircle2 : name === "expired" ? XCircle : AlertTriangle;
  return <Icon className="size-5 shrink-0" aria-hidden="true" />;
}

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
  const view: View = Route.useSearch().view ?? "home";
  const navigate = Route.useNavigate();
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

  useEffect(() => {
    if (view !== "scan") {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setCameraOn(false);
    }
  }, [view]);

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
    if (licenseInput.trim()) setLicenseResult(checkRegistry(licenseInput));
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

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [view]);

  const startAudit = () => {
    if (timer.current) clearTimeout(timer.current);
    setLoading(true);
    setReport(null);
    setDossierOpen(false);
    setCopied(false);
    void navigate({ to: ".", search: { view: "report" } });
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

  const card = "card-surface p-5";
  const fieldClass =
    "h-12 w-full rounded-full border border-input bg-muted px-4 text-base outline-hidden placeholder:text-muted-foreground focus:ring-3 focus:ring-ring/40 sm:text-sm";

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b bg-background/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-xl flex-col items-center gap-3 px-4 pt-4 pb-4">
          <Link to="/" className="flex flex-col items-center gap-2" aria-label="CodeMark home">
            <span className="glow-soft flex size-11 items-center justify-center rounded-2xl bg-accent text-primary-glow">
              <ShieldCheck className="size-6" />
            </span>
            <h1 className="text-base font-bold tracking-[0.18em] text-primary-glow">CODEMARK</h1>
          </Link>
          <form onSubmit={checkLicense} className="relative w-full">
            <label htmlFor="license-number" className="sr-only">
              FSSAI license number
            </label>
            <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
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
              placeholder="FSSAI license number"
              className={cn(fieldClass, "pr-16 pl-11")}
            />
            <button
              type="submit"
              disabled={!licenseInput.trim()}
              aria-label="Check License"
              className="btn-gradient absolute top-1/2 right-1.5 h-9 -translate-y-1/2 rounded-full px-4 text-sm font-bold disabled:opacity-50"
            >
              Go
            </button>
          </form>
        </div>
      </header>

      <main className="mx-auto max-w-xl space-y-4 px-4 pt-5 pb-[calc(8rem+env(safe-area-inset-bottom))]">
        {licenseResult && (
          <section className={cn(card, "animate-rise")} aria-label="License check result">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">FoSCoS License Registry Check</p>
                <p className="mt-1 font-mono text-sm break-all">{licenseResult.digits || "—"}</p>
              </div>
              <button
                type="button"
                onClick={() => setLicenseResult(null)}
                aria-label="Close license result"
                className="-m-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="size-5" />
              </button>
            </div>
            <dl role="status" className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div className="col-span-2">
                <dt className="text-xs text-muted-foreground">Status</dt>
                <dd
                  className={cn(
                    "text-base font-bold",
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
          </section>
        )}

        {notice && (
          <div
            role={notice.tone === "error" ? "alert" : "status"}
            className={cn(
              "flex items-start gap-3 rounded-2xl border p-4 text-sm",
              notice.tone === "error"
                ? "border-destructive/40 bg-danger-soft text-destructive"
                : "border-primary/40 bg-primary-soft text-accent-foreground",
            )}
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <p className="min-w-0 flex-1">{notice.text}</p>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="-my-3 min-h-12 shrink-0 px-1 font-semibold underline underline-offset-2"
            >
              Dismiss
            </button>
          </div>
        )}

        {view === "home" && (
          <section className="animate-rise flex flex-col items-center pt-6 text-center">
            <div className="glow-strong bg-brand-gradient flex size-32 flex-col items-center justify-center gap-1 rounded-3xl text-primary-foreground">
              <ShieldCheck className="size-12" />
              <span className="text-sm font-bold tracking-wider">CODEMARK</span>
              <span className="rounded-full bg-background/30 px-2 py-0.5 text-[10px] font-bold tracking-wide">
                FSSAI + LM
              </span>
            </div>
            <h2 className="mt-7 text-2xl font-bold">Audit Your Food Label</h2>
            <p className="mt-2 max-w-xs text-sm text-muted-foreground">
              Statutory Food Label Auditor &amp; Consumer Grievance Engine. Scan any pack to see if
              it follows FSSAI and Legal Metrology rules.
            </p>
            <ul className="mt-7 grid w-full max-w-sm grid-cols-2 gap-3">
              {FEATURES.map((f) => (
                <li key={f.title} className="card-surface px-3 py-4">
                  <f.icon className="mx-auto size-7 text-primary-glow" />
                  <p className="mt-2 text-sm font-semibold">{f.title}</p>
                  <p className="text-xs text-muted-foreground">{f.text}</p>
                </li>
              ))}
            </ul>
            <Link
              to="/"
              search={{ view: "scan" }}
              className="btn-gradient mt-8 inline-flex h-13 items-center gap-3 rounded-full px-8 text-base font-bold"
            >
              <ScanLine className="size-5" />
              Scan a Label
            </Link>
            <Link
              to="/"
              search={{ view: "samples" }}
              className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              <Sparkles className="size-3.5 text-primary-glow" />
              Or try a ready-made demo sample
            </Link>
          </section>
        )}

        {view === "samples" && (
          <section className={cn(card, "animate-rise")}>
            <h2 className="text-lg font-bold">
              Upload a Real Label or Test Live Exhibition Samples
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Works offline with pre-loaded FoSCoS test cases, or paste a Gemini API Key for live
              OCR scanning of any photo.
            </p>
            <div className="mt-4 grid gap-3">
              {PRESET_ORDER.map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={loading}
                  onClick={() => runPreset(key)}
                  className="flex min-h-14 items-center gap-3 rounded-2xl border bg-muted px-4 py-3 text-left text-sm font-semibold transition-all hover:border-primary active:scale-[0.98] disabled:opacity-60"
                >
                  <span
                    className={cn(
                      key === "compliant" && "text-success",
                      key === "expired" && "text-destructive",
                      key === "missing_lm" && "text-warning",
                    )}
                  >
                    <PresetIcon name={key} />
                  </span>
                  <span className="min-w-0">{PRESETS[key].label}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        {view === "scan" && (
          <section className={cn(card, "animate-rise")}>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <ImageUp className="size-5 text-primary-glow" />
              Capture / Upload Package Label
            </h2>
            {cameraOn && (
              <div className="mt-4 rounded-2xl border-2 border-primary bg-muted p-3">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  aria-label="Live camera preview"
                  className="h-72 w-full rounded-xl bg-background object-contain"
                />
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={capturePhoto}
                    className="btn-gradient flex h-12 items-center justify-center gap-2 rounded-full text-sm font-bold"
                  >
                    <Camera className="size-4" />
                    Capture Photo
                  </button>
                  <button
                    type="button"
                    onClick={closeCamera}
                    className="h-12 rounded-full border bg-card text-sm font-semibold hover:bg-accent"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            <label
              htmlFor="label-upload"
              className={cn(
                "mt-4 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-input bg-muted p-4 text-center transition-colors hover:border-primary",
                cameraOn ? "hidden" : "flex",
              )}
            >
              {image ? (
                <>
                  <img
                    src={image}
                    alt="Uploaded package label preview"
                    className="h-48 w-full rounded-xl object-contain"
                  />
                  <span className="mt-2 max-w-full truncate text-xs text-muted-foreground">
                    {fileName} — tap to replace
                  </span>
                </>
              ) : (
                <div className="flex h-48 flex-col items-center justify-center gap-2">
                  <ImageUp className="size-10 text-primary-glow" />
                  <span className="text-sm font-semibold">Tap to upload a label photo</span>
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
                className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full border border-primary/50 bg-primary-soft text-sm font-bold text-accent-foreground transition-colors hover:border-primary"
              >
                <Camera className="size-4" />
                {image ? "Retake with Live Camera" : "Use Live Camera"}
              </button>
            )}
            <button
              type="button"
              onClick={auditUpload}
              disabled={!image || loading}
              className="btn-gradient mt-3 flex h-13 w-full items-center justify-center gap-2 rounded-full text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ScanSearch className="size-4" />
              )}
              Audit Label Compliance
            </button>
            {!image && (
              <p className="mt-3 text-center text-xs text-muted-foreground">
                Upload or capture a label photo to enable the audit.
              </p>
            )}
          </section>
        )}

        {view === "report" && (
          <section className={cn(card, "animate-rise")}>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <ShieldCheck className="size-5 text-primary-glow" />
              Live Regulatory Audit Dashboard
            </h2>

            {loading && (
              <div
                role="status"
                className="mt-4 flex min-h-72 flex-col items-center justify-center gap-3 rounded-2xl bg-muted p-6 text-center"
              >
                <Loader2 className="size-10 animate-spin text-primary-glow" />
                <p className="text-sm font-semibold">
                  Auditing label against FSSAI &amp; Legal Metrology rules…
                </p>
                <p className="text-xs text-muted-foreground">
                  Cross-checking the FoSCoS license registry
                </p>
              </div>
            )}

            {!loading && !report && (
              <div className="mt-4 flex min-h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-muted p-6 text-center">
                <ClipboardCheck className="size-12 text-primary-glow" />
                <p className="text-sm font-semibold">No audit has been run yet</p>
                <p className="max-w-xs text-xs text-muted-foreground">
                  Scan a label or pick one of the three demo samples to see the compliance score,
                  license check and statutory checklist here.
                </p>
                <Link
                  to="/"
                  search={{ view: "scan" }}
                  className="btn-gradient mt-2 inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-bold"
                >
                  <ScanLine className="size-4" />
                  Scan a Label
                </Link>
              </div>
            )}

            {!loading && report && (
              <Results report={report} mode={mode} onDossier={() => setDossierOpen(true)} />
            )}
          </section>
        )}

        {view === "report" && dossierOpen && report && (
          <section ref={dossierRef} className={cn(card, "animate-rise scroll-mt-48")}>
            <h2 className="flex items-center gap-2 text-base font-bold">
              <FileWarning className="size-5 text-destructive" />
              Official Grievance Dossier
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Copy this complaint and submit it on the FSSAI consumer grievance portal.
            </p>
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2">
              <button
                type="button"
                onClick={copyDossier}
                className={cn(
                  "inline-flex h-12 items-center justify-center gap-2 rounded-full px-4 text-sm font-bold transition-colors",
                  copied ? "bg-success text-success-foreground" : "btn-gradient",
                )}
              >
                {copied ? <CheckCircle2 className="size-4" /> : <Copy className="size-4" />}
                {copied ? "Copied!" : "Copy Complaint Evidence"}
              </button>
              <button
                type="button"
                onClick={() => setDossierOpen(false)}
                className="inline-flex h-12 items-center rounded-full border px-5 text-sm font-semibold hover:bg-accent"
              >
                Close
              </button>
            </div>
            <label htmlFor="dossier-text" className="sr-only">
              Complaint text
            </label>
            <textarea
              id="dossier-text"
              readOnly
              value={dossier}
              rows={20}
              className="mt-4 w-full rounded-2xl border bg-muted p-4 font-mono text-xs leading-relaxed outline-hidden focus:ring-3 focus:ring-ring/40"
            />
            <a
              href="https://foscos.fssai.gov.in/consumergrievance/"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-glow underline underline-offset-4"
            >
              Open the FSSAI Consumer Grievance Portal
              <ExternalLink className="size-4" />
            </a>
          </section>
        )}

        {view === "settings" && (
          <>
            <section className={cn(card, "animate-rise")}>
              <h2 className="text-base font-bold">Audit mode</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Choose who the report speaks to. This changes the advice and actions on the report.
              </p>
              <div
                role="group"
                aria-label="Audit mode"
                className="mt-4 grid gap-1 rounded-3xl bg-muted p-1 sm:grid-cols-2 sm:rounded-full"
              >
                {MODES.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={mode === m.key}
                    onClick={() => setMode(m.key)}
                    className={cn(
                      "min-h-11 rounded-full px-3 text-sm font-semibold transition-colors",
                      mode === m.key
                        ? "btn-gradient"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </section>
            <section className={cn(card, "animate-rise")}>
              <h2 className="text-base font-bold">Live label reading</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Paste a Gemini API Key to read the text from your own label photos. Without it, the
                app uses the built-in test cases. The key is only kept while this page is open.
              </p>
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
                className={cn(fieldClass, "mt-4")}
              />
            </section>
          </>
        )}
      </main>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 px-4"
      >
        <ul className="mx-auto grid h-16 max-w-md grid-cols-5 items-center rounded-full border bg-card/90 px-2 shadow-2xl backdrop-blur-md">
          {NAV.map((item) => {
            const active = view === item.view;
            return (
              <li key={item.view} className="flex justify-center">
                {item.view === "scan" ? (
                  <Link
                    to="/"
                    search={{ view: "scan" }}
                    aria-label="Scan"
                    aria-current={active ? "page" : undefined}
                    className="btn-gradient glow-strong flex size-16 -translate-y-3 items-center justify-center rounded-full"
                  >
                    <ScanLine className="size-7" />
                  </Link>
                ) : (
                  <Link
                    to="/"
                    search={item.view === "home" ? {} : { view: item.view }}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-12 min-w-12 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-medium transition-colors",
                      active ? "text-primary-glow" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <item.icon className="size-5" />
                    {item.label}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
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
  const toneText =
    status === "COMPLIANT"
      ? "text-success"
      : status === "PARTIAL COMPLIANCE"
        ? "text-warning"
        : "text-destructive";
  const toneSoft =
    status === "COMPLIANT"
      ? "bg-success-soft"
      : status === "PARTIAL COMPLIANCE"
        ? "bg-warning-soft"
        : "bg-danger-soft";

  return (
    <div className="mt-4 space-y-4">
      {/* Score banner */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-2xl border bg-muted p-4">
        <div className="min-w-0">
          <span
            className={cn(
              "inline-block rounded-full px-3 py-1 text-xs font-bold tracking-wider",
              toneSoft,
              toneText,
            )}
          >
            {status}
          </span>
          <h3 className="mt-2 text-lg leading-snug font-bold">{data.product_name}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{data.manufacturer}</p>
        </div>
        <div className="shrink-0 text-center">
          <div className={cn("relative size-24", toneText)}>
            <svg viewBox="0 0 96 96" className="size-24 -rotate-90" aria-hidden="true">
              <circle
                cx="48"
                cy="48"
                r="41"
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                opacity="0.2"
              />
              <circle
                cx="48"
                cy="48"
                r="41"
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={257.6}
                strokeDashoffset={257.6 * (1 - score / 100)}
              />
            </svg>
            <p className="absolute inset-0 flex items-center justify-center text-2xl font-bold text-foreground">
              {score}%
            </p>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Compliance score</p>
        </div>
      </div>

      {/* Registry */}
      <div className="rounded-2xl border p-4">
        <h3 className="flex items-center gap-2 text-sm font-bold">
          <BadgeCheck className="size-4 text-primary-glow" />
          FoSCoS License Registry Check
        </h3>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">License No.</dt>
            <dd className="font-mono font-medium break-all">{registry.digits || "—"}</dd>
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
      <div className="rounded-2xl border p-4">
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
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3">
                  <p className="text-sm font-semibold">{check.title}</p>
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider",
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
        <div className="flex items-start gap-3 rounded-2xl border border-success/40 bg-success-soft p-4 text-success">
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
        <div className="rounded-2xl border border-primary/40 bg-primary-soft p-4">
          <p className="text-sm font-semibold">
            {failures.length} violation{failures.length === 1 ? "" : "s"} found. You can report this
            product to the food safety authority.
          </p>
          <button
            type="button"
            onClick={onDossier}
            className="btn-gradient mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-bold"
          >
            <FileWarning className="size-4" />
            Generate FSSAI Complaint Dossier
          </button>
        </div>
      ) : (
        <div className="rounded-2xl border border-warning/40 bg-warning-soft p-4">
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
