"use client";

import { useEffect, useState } from "react";
import { getFieldPhone, pullFieldPhone } from "../actions";
import type { FieldPhoneDetail, FieldPhoneRecord } from "../types";

function formatWhen(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function summary(record: FieldPhoneRecord): string {
  const payload = record.payload ?? {};
  const keys = [
    "farmer_name",
    "kontikki_code",
    "batch_number",
    "generated_batch_code",
    "qr_code",
    "farm_name",
    "status",
    "sync_status",
    "sync_error",
  ];
  return keys
    .map((key) => payload[key])
    .filter((value) => typeof value === "string" && value.trim())
    .slice(0, 3)
    .join(" · ");
}

export default function FieldPhoneDetailDesk({
  phoneId,
  initialDetail,
  initialError,
}: {
  phoneId: string;
  initialDetail: FieldPhoneDetail | null;
  initialError: string | null;
}) {
  const [detail, setDetail] = useState<FieldPhoneDetail | null>(initialDetail);
  const [error, setError] = useState<string | null>(initialError);
  const [pulling, setPulling] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  async function refresh() {
    const next = await getFieldPhone(phoneId);
    setDetail(next.detail);
    setError(next.error);
  }

  useEffect(() => {
    const timer = setInterval(() => {
      void refresh();
    }, 10_000);
    return () => clearInterval(timer);
  }, [phoneId]);

  async function handlePull() {
    setPulling(true);
    const result = await pullFieldPhone(phoneId);
    setPulling(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    await refresh();
  }

  if (!detail) {
    return (
      <p className="rounded-xl border border-status-error bg-status-error-bg px-4 py-3 text-sm text-status-error">
        {error || "This phone was not found."}
      </p>
    );
  }

  const phone = detail.device;

  return (
    <div className="space-y-6">
      {error ? (
        <p className="rounded-xl border border-status-error bg-status-error-bg px-4 py-3 text-sm text-status-error">
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 rounded-2xl border border-border bg-white p-6 sm:grid-cols-2">
        <p className="text-sm text-brand-dark">
          Phone: <span className="font-medium">{phone.phone || "—"}</span>
        </p>
        <p className="text-sm text-brand-dark">
          Role: <span className="font-medium">{phone.role || "—"}</span>
        </p>
        <p className="text-sm text-brand-dark">
          Offline rows: <span className="font-medium">{phone.unsynced_count}</span>
        </p>
        <p className="text-sm text-brand-dark">
          Last seen: <span className="font-medium">{formatWhen(phone.last_seen_at)}</span>
        </p>
        <p className="text-sm text-brand-dark">
          Last copy: <span className="font-medium">{phone.last_dump_status || "None yet"}</span>
        </p>
        <p className="text-sm text-brand-dark">
          App version: <span className="font-medium">{phone.app_version || "—"}</span>
        </p>
      </div>

      <button
        type="button"
        onClick={() => void handlePull()}
        disabled={pulling}
        className="rounded-xl bg-brand-dark px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {pulling ? "Asking…" : "Pull offline data"}
      </button>

      <div className="overflow-hidden rounded-2xl border border-border bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-brand-surface text-xs font-medium text-text-secondary">
            <tr>
              <th className="px-4 py-3">Record</th>
              <th className="px-4 py-3">Local ID</th>
              <th className="px-4 py-3">Values</th>
              <th className="px-4 py-3">Copied</th>
            </tr>
          </thead>
          <tbody>
            {detail.records.length === 0 ? (
              <tr>
                <td className="px-4 py-6 text-sm text-text-secondary" colSpan={4}>
                  No recovery copy yet. Pull offline data, then keep this phone open and online.
                </td>
              </tr>
            ) : (
              detail.records.map((record) => (
                <tr key={record.id} className="border-t border-border align-top">
                  <td className="px-4 py-3 text-brand-dark">{record.entity_type}</td>
                  <td className="px-4 py-3 text-text-secondary">{record.local_id}</td>
                  <td className="px-4 py-3">
                    <p className="text-sm text-brand-dark">{summary(record) || "Open values"}</p>
                    <button
                      type="button"
                      onClick={() => setOpenId(openId === record.id ? null : record.id)}
                      className="mt-1 text-xs font-medium text-brand-dark underline"
                    >
                      {openId === record.id ? "Hide values" : "Show values"}
                    </button>
                    {openId === record.id ? (
                      <pre className="mt-2 max-h-80 overflow-auto rounded-xl bg-brand-surface p-3 text-xs text-brand-dark">
                        {JSON.stringify(record.payload, null, 2)}
                      </pre>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-text-secondary">{formatWhen(record.updated_at)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
