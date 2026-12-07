import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { backendQuery } from "@/lib/backendApi";
import type { OnlineTrainingModule } from "@krishecarbon/shared";
import { requireOnlineTrainingManager } from "../access";
import ManageList from "./ManageList";

export default async function ManageOnlineTrainingsPage() {
  await requireOnlineTrainingManager();
  const result = await backendQuery<OnlineTrainingModule[]>("/online-trainings");

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <Link href="/operations/online-trainings" className="text-sm Smedium text-brand-dark">
        Online trainings
      </Link>
      <PageHeader
        title="Manage modules"
        description="Create a module, choose the language, then add a heading and a link for each video."
        action={
          <Link
            href="/operations/online-trainings/manage/new"
            className="inline-flex min-h-14 items-center rounded-xl bg-brand-dark px-5 text-base Smedium text-white"
          >
            New module
          </Link>
        }
      />
      {result.error ? (
        <p className="rounded-xl border border-status-error/30 bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {result.error}
        </p>
      ) : (
        <ManageList modules={result.data ?? []} />
      )}
    </div>
  );
}
