import type { PyrolysisBatchStatusValue } from "@krishecarbon/shared";

const TONE_CLASSES = {
  neutral: "bg-neutral-100 text-neutral-700",
  success: "bg-status-success-bg text-status-success",
  warning: "bg-status-warning-bg text-status-warning",
  danger: "bg-status-error-bg text-status-error",
} as const;

export default function StatusBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: keyof typeof TONE_CLASSES;
}) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}

export function ReviewStatusBadge({
  tone,
  label,
}: {
  status?: PyrolysisBatchStatusValue;
  tone: keyof typeof TONE_CLASSES;
  label: string;
}) {
  return <StatusBadge label={label} tone={tone} />;
}
