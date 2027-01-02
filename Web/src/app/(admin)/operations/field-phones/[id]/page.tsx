import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { getFieldPhone } from "../actions";
import FieldPhoneDetailDesk from "./FieldPhoneDetailDesk";

export default async function FieldPhoneDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { detail, error } = await getFieldPhone(id);

  return (
    <div className="space-y-6">
      <PageHeader
        title={detail?.device.full_name || "Field phone"}
        description="Recovery copy of this phone's local records. These rows stay available even if a later app or API change blocks normal sync."
        action={
          <Link
            href="/operations/field-phones"
            className="rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-brand-dark"
          >
            All field phones
          </Link>
        }
      />
      <FieldPhoneDetailDesk phoneId={id} initialDetail={detail} initialError={error} />
    </div>
  );
}
