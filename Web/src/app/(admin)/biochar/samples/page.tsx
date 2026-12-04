"use client";

import { useState } from "react";
import PageHeader from "@/components/PageHeader";
import FinalSamplePage from "../production-batch-sample/page";
import SampleRemainderPage from "../sample-remainder/page";
import SiteCompositeSamplePage from "../site-composite-sample/page";

const SECTIONS = [
  { id: "sites", label: "Site samples" },
  { id: "final", label: "Final sample" },
  { id: "remainder", label: "Remainder" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

export default function SamplesPage() {
  const [section, setSection] = useState<SectionId>("sites");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Samples"
        description="Site samples, the final lab sample, and the leftover pile for one production batch."
      />
      <div className="flex flex-wrap gap-2">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            className={`min-h-12 rounded-xl px-4 text-sm font-medium ${
              section === item.id
                ? "bg-brand-dark text-white"
                : "border border-border bg-white text-brand-dark"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {section === "sites" ? <SiteCompositeSamplePage embedded /> : null}
      {section === "final" ? <FinalSamplePage embedded /> : null}
      {section === "remainder" ? <SampleRemainderPage embedded /> : null}
    </div>
  );
}
