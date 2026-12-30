import PlaceholderPage from "@/components/PlaceholderPage";
import { getSectionLinks } from "@/lib/nav-helpers";

export default function NetworkSupervisorsPage() {
  return (
    <PlaceholderPage
      title="Supervisors"
      description="Supervisor accounts, with the clusters and villages they cover."
      section="Network"
      relatedLinks={getSectionLinks("Network")}
    />
  );
}
