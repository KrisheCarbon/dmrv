"use client";

import { useRouter } from "next/navigation";
import type { OnlineTrainingPersonProgress } from "@krishecarbon/shared";
import DataTable from "@/components/table/DataTable";

export default function StatsTable({ people }: { people: OnlineTrainingPersonProgress[] }) {
  const router = useRouter();
  const rows = people.map((person) => ({
    id: person.id,
    name: person.full_name,
    role: person.role_label,
    contact: person.email ?? "",
    seen_count: person.videos_seen,
    completed_count: person.videos_completed,
    videos_total: person.videos_total,
    modules_completed: person.modules_completed,
    modules_total: person.modules_total,
    progress_percent: person.progress_percent,
  }));

  return (
    <DataTable
      rows={rows}
      emptyText="No people yet."
      onRowClick={(row) => router.push(`/operations/online-trainings/stats/${String(row.id)}`)}
      columns={[
        { key: "name", label: "Name", filterable: true },
        { key: "role", label: "Role", filterable: true },
        {
          key: "seen_count",
          label: "Seen",
          sortValue: (row) => Number(row.seen_count),
          render: (_value, row) => `${row.seen_count} of ${row.videos_total}`,
        },
        {
          key: "completed_count",
          label: "Completed",
          sortValue: (row) => Number(row.completed_count),
          render: (_value, row) => `${row.completed_count} of ${row.videos_total}`,
        },
        {
          key: "modules_completed",
          label: "Modules",
          sortValue: (row) => Number(row.modules_completed),
          render: (_value, row) =>
            Number(row.modules_total) === 0
              ? "No videos"
              : `${row.modules_completed} of ${row.modules_total} done`,
        },
        {
          key: "progress_percent",
          label: "Total progress",
          sortValue: (row) => Number(row.progress_percent),
          render: (_value, row) =>
            Number(row.videos_total) === 0 ? "No videos" : `${row.progress_percent}%`,
        },
      ]}
    />
  );
}
