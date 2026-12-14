import type { ConsentMarkTone, SoilSampleTone } from "@krishecarbon/shared";
import { sampleToneToChecklist } from "./farmerLib";

type MarkTone = "ok" | "warn" | "error" | "none";

function Mark({
  label,
  done,
  tone,
}: {
  label: string;
  done?: boolean;
  tone?: MarkTone;
}) {
  const resolved: MarkTone = tone ?? (done ? "ok" : "none");
  const filled = resolved !== "none";
  const circle =
    resolved === "ok"
      ? "border-status-success bg-status-success-bg text-status-success"
      : resolved === "warn"
        ? "border-status-warning bg-status-warning-bg text-status-warning"
        : resolved === "error"
          ? "border-status-error bg-status-error-bg text-status-error"
          : "border-neutral-300 bg-white text-transparent";
  const text =
    resolved === "ok"
      ? "text-status-success"
      : resolved === "warn"
        ? "text-status-warning"
        : resolved === "error"
          ? "text-status-error"
          : "text-text-secondary";

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-xs ${text}`}
      aria-label={`${label}, ${filled ? "done" : "not done"}`}
    >
      <span
        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border ${circle}`}
        aria-hidden
      >
        {filled ? (
          <svg viewBox="0 0 16 16" className="h-2.5 w-2.5" aria-hidden="true">
            <path
              d="M3.5 8.5 6.5 11.5 12.5 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : null}
      </span>
      {label}
    </span>
  );
}

export default function FarmerChecklist({
  hasCompleteProfile,
  hasFarms,
  sampleTone,
  hasReport,
  hasBiomass,
  consentTone,
  showConsent = true,
}: {
  hasCompleteProfile?: boolean;
  hasFarms: boolean;
  sampleTone: SoilSampleTone;
  hasReport: boolean;
  hasBiomass: boolean;
  consentTone: ConsentMarkTone;
  showConsent?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <Mark
        tone={hasCompleteProfile === false ? "warn" : "ok"}
        label="Farmer"
      />
      <Mark done={hasFarms} label="Farms" />
      <Mark tone={sampleToneToChecklist(sampleTone)} label="Sample" />
      <Mark done={hasReport} label="Report" />
      <Mark done={hasBiomass} label="Biomass" />
      {showConsent ? <Mark tone={consentTone} label="Consent" /> : null}
    </div>
  );
}
