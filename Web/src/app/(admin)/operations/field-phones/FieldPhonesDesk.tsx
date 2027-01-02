"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import OverviewStatCard from "@/components/OverviewStatCard";
import { listFieldPhones, pullFieldPhone } from "./actions";
import type { FieldPhone, FieldPhoneList } from "./types";

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function statusLabel(phone: FieldPhone): string {
  if (phone.pull_requested_at) return "Waiting for phone";
  if (phone.last_dump_status === "uploading") return "Uploading";
  if (phone.last_dump_status === "received") return "Copy received";
  if (phone.last_dump_status === "failed") return "Copy failed";
  if (phone.unsynced_count > 0) return "Has offline data";
  return phone.active ? "Active" : "Last seen earlier";
}

export default function FieldPhonesDesk({
  initialList,
  initialError,
}: {
  initialList: FieldPhoneList | null;
  initialError: string | null;
}) {
  const [list, setList] = useState<FieldPhoneList | null>(initialList);
  const [error, setError] = useState<string | null>(initialError);
  const [pullingId, setPullingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  async function refresh() {
    const next = await listFieldPhones();
    setList(next.list);
    setError(next.error);
  }

  useEffect(() => {
    const timer = setInterval(() => {
      void refresh();
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  async function handlePull(phone: FieldPhone) {
    setPullingId(phone.id);
    const result = await pullFieldPhone(phone.id);
    setPullingId(null);
    if (result.error) {
      setError(result.error);
      return;
    }
    await refresh();
  }

  const phones = (list?.devices ?? []).filter((phone) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return [phone.full_name, phone.phone, phone.role, phone.device_id]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <OverviewStatCard
          label="Active phones"
          value={list?.active_count ?? 0}
          hint="Checked in during the last 15 minutes"
        />
        <OverviewStatCard
          label="Phones with offline data"
          value={list?.offline_data_count ?? 0}
          hint="Unsynced work still on the phone"
        />
        <OverviewStatCard
          label="Phones seen"
          value={list?.device_count ?? 0}
          hint="Any phone that has checked in on the new app"
        />
      </div>

      {error ? (
        <p className="rounded-xl border border-status-error bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name, phone, or role"
          className="w-full rounded-xl border border-border bg-white px-3 py-2 text-sm text-brand-dark sm:max-w-sm"
        />
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded-xl border border-border bg-white px-4 py-2 text-sm font-medium text-brand-dark"
        >
          Refresh
        </button>
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-brand-surface text-xs font-medium text-text-secondary">
            <tr>
              <th className="px-4 py-3">Person</th>
              <th className="px-4 py-3">Phone</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Offline rows</th>
              <th className="px-4 py-3">Last seen</th>
              <th className="px-4 py-3">Last copy</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            {phones.length === 0 ? (
              <tr>
                <td className="px-4 py-6 text-sm text-text-secondary" colSpan={7}>
                  No field phones have checked in yet. A phone appears here after it opens the new app
                  while signed in and online.
                </td>
              </tr>
            ) : (
              phones.map((phone) => (
                <tr key={phone.id} className="border-t border-border">
                  <td className="px-4 py-3">
                    <Link
                      href={`/operations/field-phones/${phone.id}`}
                      className="font-medium text-brand-dark underline-offset-2 hover:underline"
                    >
                      {phone.full_name || "Unnamed user"}
                    </Link>
                    <p className="text-xs text-text-secondary">{phone.role || "—"}</p>
                  </td>
                  <td className="px-4 py-3 text-brand-dark">{phone.phone || "—"}</td>
                  <td className="px-4 py-3">
                    <span className="text-sm text-brand-dark">{statusLabel(phone)}</span>
                    <p className="text-xs text-text-secondary">
                      {phone.active ? "Active now" : "Not active"}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-brand-dark">{phone.unsynced_count}</td>
                  <td className="px-4 py-3 text-text-secondary">{formatWhen(phone.last_seen_at)}</td>
                  <td className="px-4 py-3 text-text-secondary">
                    {formatWhen(phone.last_dump_at)}
                    {phone.last_dump_error ? (
                      <p className="text-xs text-status-error">{phone.last_dump_error}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void handlePull(phone)}
                      disabled={pullingId === phone.id}
                      className="rounded-xl bg-brand-dark px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
                    >
                      {pullingId === phone.id ? "Asking…" : "Pull offline data"}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
