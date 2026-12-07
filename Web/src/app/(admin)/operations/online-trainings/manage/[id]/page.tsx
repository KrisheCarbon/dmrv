import Link from "next/link";
import { notFound } from "next/navigation";
import PageHeader from "@/components/PageHeader";
import { backendQuery } from "@/lib/backendApi";
import type { OnlineTrainingModule } from "@krishecarbon/shared";
import { requireOnlineTrainingManager } from "../../access";
import ModuleEditor from "../ModuleEditor";

export default async function EditOnlineTrainingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireOnlineTrainingManager();
  const { id } = await params;
  const result = await backendQuery<OnlineTrainingModule>(`/online-trainings/${id}`);
  if (result.error && /not found/i.test(result.error)) notFound();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <Link href="/operations/online-trainings/manage" className="text-sm Smedium text-brand-dark">
        Manage modules
      </Link>
      <PageHeader
        title="Edit module"
        description="Change the language, the name, or any video heading and link."
      />
      {result.error || !result.data ? (
        <p className="text-sm text-status-error">{result.error ?? "Could not open this module."}</p>
      ) : (
        <ModuleEditor module={result.data} />
      )}
    </div>
  );
}
