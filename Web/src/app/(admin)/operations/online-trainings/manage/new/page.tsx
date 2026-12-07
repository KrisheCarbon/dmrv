import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { requireOnlineTrainingManager } from "../../access";
import ModuleEditor from "../ModuleEditor";

export default async function NewOnlineTrainingPage() {
  await requireOnlineTrainingManager();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <Link href="/operations/online-trainings/manage" className="text-sm Smedium text-brand-dark">
        Manage modules
      </Link>
      <PageHeader
        title="New module"
        description="Choose the language and name first. Then add each video as a heading and a link."
      />
      <ModuleEditor module={null} />
    </div>
  );
}
