import { notFound } from "next/navigation";

/**
 * Local phone preview of the Sample module.
 * Development only. Dummy batch covers site-1 and site-2.
 */

type View = "batches" | "batch" | "site" | "final";

const VIEWS: View[] = ["batches", "batch", "site", "final"];

export default async function SamplingPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { view: raw } = await searchParams;
  const view: View = VIEWS.includes(raw as View) ? (raw as View) : "batches";

  return (
    <main className="min-h-svh bg-white text-brand-dark">
      <div className="mx-auto flex min-h-svh w-full max-w-[390px] flex-col bg-white">
        {view === "batches" ? <BatchList /> : null}
        {view === "batch" ? <BatchOverview /> : null}
        {view === "site" ? <SiteCollect /> : null}
        {view === "final" ? <FinalSample /> : null}
      </div>
    </main>
  );
}

function Back({ label }: { label: string }) {
  return <p className="flex min-h-12 items-center text-base font-medium text-brand-dark">{label}</p>;
}

function Title({ children }: { children: string }) {
  return <h1 className="text-2xl font-bold tracking-tight text-brand-dark">{children}</h1>;
}

function PhotoSlot({
  label,
  detail,
  action = "Take photo",
}: {
  label: string;
  detail: string;
  action?: string;
}) {
  return (
    <div className="mb-2.5 space-y-1.5">
      <p className="text-sm text-text-secondary">{detail}</p>
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-brand-dark">{label} *</p>
        <div className="flex items-center gap-2.5">
          <div className="flex size-16 shrink-0 items-center justify-center rounded-xl border border-dashed border-border bg-brand-surface text-lg">
            <span aria-hidden="true">📷</span>
          </div>
          <span className="inline-flex min-h-12 items-center rounded-xl border border-brand-dark bg-brand-surface px-4 text-base font-medium text-brand-dark">
            {action}
          </span>
        </div>
      </div>
    </div>
  );
}

function BatchList() {
  return (
    <div className="flex flex-col gap-4 px-6 pb-12">
      <Back label="Back" />
      <Title>Sample</Title>
      <p className="text-base leading-snug text-[#1A1A1A]">Closing at 200 t. Limit 205 t.</p>
      <article className="flex min-h-12 flex-col gap-1.5 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-bold text-[#1A1A1A]">batch-1</h2>
        <p className="text-sm text-text-secondary">batch-1 · Prosopis</p>
        <p className="text-sm text-text-secondary">202.0 t · 2 sites · closed on 200 tonnes</p>
        <p className="text-sm text-text-secondary">4 Jun 2026 – 18 Nov 2026</p>
        <p className="mt-1.5 text-xs font-medium text-brand-dark">1 of 2 site samples collected</p>
      </article>
    </div>
  );
}

function BatchOverview() {
  return (
    <div className="flex flex-col gap-4 px-6 pb-12">
      <Back label="All batches" />
      <Title>Sample</Title>
      <article className="flex min-h-12 flex-col gap-1.5 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-bold text-[#1A1A1A]">batch-1</h2>
        <p className="text-sm text-text-secondary">batch-1 · Prosopis</p>
        <p className="text-sm text-text-secondary">202.0 t · closed on 200 tonnes · 2 sites</p>
        <p className="text-sm text-text-secondary">4 Jun 2026 – 18 Nov 2026</p>
        <p className="text-base font-medium text-status-warning">Closing at 200 t. Limit 205 t.</p>
      </article>
      <h2 className="text-lg font-medium text-brand-dark">Site composite sample</h2>
      <article className="flex min-h-12 flex-col gap-1.5 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-bold text-[#1A1A1A]">site-1</h2>
        <p className="text-sm text-text-secondary">41 kiln runs</p>
        <p className="mt-1.5 text-xs font-medium text-brand-dark">Sample not taken</p>
      </article>
      <article className="flex min-h-12 flex-col gap-1.5 rounded-2xl border border-border bg-white p-4">
        <h2 className="text-lg font-bold text-[#1A1A1A]">site-2</h2>
        <p className="text-sm text-text-secondary">38 kiln runs</p>
        <p className="mt-1.5 text-xs font-medium text-brand-dark">Saved on this phone</p>
      </article>
      <button
        type="button"
        className="flex min-h-14 items-center justify-center rounded-xl bg-brand-dark px-4 text-base font-medium text-white"
      >
        Create final sample
      </button>
    </div>
  );
}

function SiteCollect() {
  return (
    <div className="flex flex-col gap-4 px-6 pb-12">
      <Back label="Batch" />
      <Title>Site composite sample</Title>
      <div className="space-y-1.5">
        <h2 className="text-lg font-bold text-[#1A1A1A]">batch-1</h2>
        <p className="text-sm text-text-secondary">site-1 · Prosopis · batch-1</p>
        <p className="text-sm text-text-secondary">202.0 t · site-1 · closed on 200 tonnes</p>
        <p className="text-base leading-snug text-brand-dark">
          Photograph the pile. Scan the QR, then photograph the QR attached on the packet.
        </p>
      </div>
      <PhotoSlot label="Mixed pile" detail="Photograph the mixed site pile." action="Take photo" />
      <div className="mb-2.5 space-y-1.5">
        <p className="text-sm text-text-secondary">Scan the QR. The scan is stored as the sample id.</p>
        <p className="text-xs font-medium text-brand-dark">Scan QR *</p>
        <span className="inline-flex min-h-12 items-center rounded-xl border border-brand-dark bg-brand-surface px-4 text-base font-medium text-brand-dark">
          Scan QR
        </span>
        <p className="text-base font-medium text-brand-dark">ID SITE-1</p>
      </div>
      <PhotoSlot
        label="Photo of QR on the packet"
        detail="Photograph the QR attached on the packet."
        action="Take photo"
      />
      <button
        type="button"
        className="flex min-h-14 w-full items-center justify-center rounded-xl bg-brand-dark px-4 text-base font-medium text-white"
      >
        Save sample
      </button>
    </div>
  );
}

function FinalSample() {
  return (
    <div className="flex flex-col gap-2.5 px-4 pb-12">
      <Back label="Batch" />
      <Title>Final sample</Title>
      <div className="space-y-1">
        <h2 className="text-lg font-medium text-brand-dark">batch-1</h2>
        <p className="text-sm text-text-secondary">Prosopis · 2 of 2 site samples collected</p>
        <p className="text-sm text-text-secondary">202.0 t · site-1 and site-2 · limit 205 t</p>
        <p className="text-sm text-text-secondary">site-1: ID SITE-1</p>
        <p className="text-sm text-text-secondary">site-2: ID SITE-2</p>
      </div>
      <p className="text-base leading-snug text-brand-dark">
        Scan each site QR. Scan the final QR, then photograph the packet with the QR on it.
      </p>
      {["site-1", "site-2"].map((site) => (
        <div key={site} className="space-y-1.5">
          <p className="text-sm text-text-secondary">Scan the QR for {site}</p>
          <button
            type="button"
            className="flex min-h-14 w-full items-center justify-center rounded-xl bg-brand-dark px-4 text-base font-medium text-white"
          >
            Scan {site}
          </button>
        </div>
      ))}
      <PhotoSlot label="Mixed pile" detail="Photograph the pile made from the site samples." action="Take photo" />
      <div className="mb-2.5 space-y-1.5">
        <p className="text-sm text-text-secondary">Scan the QR. The scan is stored as the sample id.</p>
        <p className="text-xs font-medium text-brand-dark">Scan QR *</p>
        <span className="inline-flex min-h-12 items-center rounded-xl border border-brand-dark bg-brand-surface px-4 text-base font-medium text-brand-dark">
          Scan QR
        </span>
        <p className="text-base font-medium text-brand-dark">ID FINAL-1</p>
      </div>
      <PhotoSlot
        label="Photo of the packet with QR"
        detail="Photograph the packet with the QR on it."
        action="Take photo"
      />
      <button
        type="button"
        className="flex min-h-14 w-full items-center justify-center rounded-xl bg-brand-dark px-4 text-base font-medium text-white"
      >
        Save sample
      </button>
    </div>
  );
}
