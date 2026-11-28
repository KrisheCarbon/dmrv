import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { backendQuery } from "@/lib/backendApi";
import { RAINBOW_NOT_CERTIFIED_NOTICE, type RainbowCreditLine } from "@krishecarbon/shared";
import DownloadRainbowReportButton from "../DownloadRainbowReportButton";

interface RainbowAssessment {
  disclaimer: string;
  notes: string[];
  lines: RainbowCreditLine[];
  issuableCount: number;
  blockedCount: number;
  estimateTco2e: number;
}

function tonnes(value: number | null): string {
  if (value == null) return "—";
  return value.toLocaleString("en-IN", { maximumFractionDigits: 4 });
}

export default async function RainbowCreditPage() {
  const result = await backendQuery<RainbowAssessment>("/verification-reports/rainbow/assessment");
  const assessment = result.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Rainbow estimate"
        description="Internal estimate for the open-kiln, 100-year pathway. A row with a missing input stays blocked and has no tonnes."
        badge="Not certified"
        action={<DownloadRainbowReportButton />}
      />

      <p className="max-w-3xl rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        {assessment?.disclaimer ?? RAINBOW_NOT_CERTIFIED_NOTICE}
      </p>

      {result.error ? (
        <p className="text-sm text-red-700">{result.error}</p>
      ) : null}

      {assessment ? (
        <>
          <div className="grid max-w-3xl gap-4 sm:grid-cols-3">
            <Stat label="Blocked rows" value={String(assessment.blockedCount)} />
            <Stat label="Estimate rows" value={String(assessment.issuableCount)} />
            <Stat label="Estimate tCO2e" value={tonnes(assessment.estimateTco2e)} />
          </div>

          {assessment.notes.length > 0 ? (
            <ul className="max-w-3xl list-disc space-y-1 pl-5 text-sm text-gray-600">
              {assessment.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}

          <div className="overflow-x-auto rounded-2xl border bg-white" style={{ borderColor: "var(--border)" }}>
            <table className="min-w-full text-left text-sm">
              <thead className="border-b text-xs text-gray-500" style={{ borderColor: "var(--border)" }}>
                <tr>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Farm</th>
                  <th className="px-4 py-3 font-medium">Feedstock</th>
                  <th className="px-4 py-3 font-medium">Year</th>
                  <th className="px-4 py-3 font-medium">Dry biochar t</th>
                  <th className="px-4 py-3 font-medium">Estimate tCO2e</th>
                  <th className="px-4 py-3 font-medium">Why blocked</th>
                </tr>
              </thead>
              <tbody>
                {assessment.lines.length === 0 ? (
                  <tr>
                    <td className="px-4 py-6 text-gray-500" colSpan={7}>
                      No mixing entry is linked to a kiln run yet.
                    </td>
                  </tr>
                ) : (
                  assessment.lines.map((line) => (
                    <tr key={`${line.mixingEntryId}-${line.feedstockId}-${line.year}`} className="border-t align-top" style={{ borderColor: "var(--border)" }}>
                      <td className="px-4 py-3">{line.status === "blocked" ? "Blocked" : "Estimate"}</td>
                      <td className="px-4 py-3">{line.farmName}</td>
                      <td className="px-4 py-3">{line.feedstockName}</td>
                      <td className="px-4 py-3">{line.year || "—"}</td>
                      <td className="px-4 py-3">{tonnes(line.dryBiocharTonnes)}</td>
                      <td className="px-4 py-3">{tonnes(line.issuableTco2e)}</td>
                      <td className="px-4 py-3 text-gray-600">{line.reasons.join(" ") || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <p className="max-w-3xl text-sm text-gray-600">
        Lab samples, the yearly pollutant test, methane, leakage, transport, kiln steel, processing energy, and soil temperature are entered on each{" "}
        <Link href="/biochar/feedstock" className="font-medium text-brand-dark hover:underline">
          feedstock
        </Link>
        . One lab sample covers 200 tonnes or 6 months. Methane needs three runs on three kilns. The estimate uses mean methane plus one standard deviation, GWP 27, and a 2% buffer.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border bg-white p-4" style={{ borderColor: "var(--border)" }}>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-medium text-brand-dark">{value}</p>
    </div>
  );
}
