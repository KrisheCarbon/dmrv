import PageHeader from "@/components/PageHeader";
import FieldPhonesDesk from "./FieldPhonesDesk";
import { listFieldPhones } from "./actions";

export default async function FieldPhonesPage() {
  const { list, error } = await listFieldPhones();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Field phones"
        description="See which phones have checked in, which still hold offline work, and pull one phone's local records into the recovery store."
      />
      <FieldPhonesDesk initialList={list} initialError={error} />
    </div>
  );
}
