"use client";

import { useEffect, useState } from "react";
import { browserData, fetchOwnProfile } from "@/lib/awsDataBrowser";
import { canEditUser, formatRoleLabel, getUserManagementHint, type UserRole } from "@/lib/roles";
import DataTable from "@/components/table/DataTable";
import RoleSelect from "@/components/RoleSelect";
import AddUserModal from "./AddUserModal";
import EditUserModal from "./EditUserModal";
import { resendSignupEmail, sendPasswordReset } from "./actions";
import { unwrapUserAction } from "./userActionResult";
import type { UserProfile } from "@/types";
import type { UserTableRow } from "@/types/entities";
import { contactEmail } from "./contact";

function mapUserRow(u: UserProfile & { full_name?: string | null }): UserTableRow {
  return {
    id: u.id,
    name: u.full_name ?? "",
    email: contactEmail(u.email) ?? "",
    phone: u.phone ?? "",
    role: formatRoleLabel(u.role),
    status:
      u.status === "disabled"
        ? "Disabled"
        : u.status === "pending_auth"
          ? "Pending signup"
          : "Active",
    raw: u,
  };
}

export default function UsersPage() {
  const [rows, setRows] = useState<UserTableRow[]>([]);
  const [actorRole, setActorRole] = useState<UserRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editUser, setEditUser] = useState<UserProfile | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [resendLoading, setResendLoading] = useState<string | null>(null);
  const [resetLoading, setResetLoading] = useState<string | null>(null);

  async function fetchData() {
    setLoading(true);
    setLoadError(null);

    try {
      const profile = await fetchOwnProfile<{ role?: UserRole }>();
      if (profile?.role) {
        setActorRole(profile.role);
      }

      const dataClient = await browserData();
      const { data, error } = await dataClient
        .from("users")
        .select(`
          id,
          full_name,
          first_name,
          middle_name,
          last_name,
          email,
          phone,
          role,
          status
        `)
        .order("created_at", { ascending: false });

      if (error) {
        setLoadError(`Could not load users: ${error.message}`);
      } else {
        setRows((data ?? []).map((u) => mapUserRow(u)));
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? `Could not load users: ${err.message}` : "Could not load users.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchData();
  }, []);

  async function handlePasswordReset(row: UserTableRow) {
    if (!confirm(`Email ${row.email} a link to choose a new password?`)) return;

    setResetLoading(row.id);
    try {
      const { email } = unwrapUserAction(await sendPasswordReset(row.id));
      alert(`Password link sent to ${email}. They open it and choose a new password.`);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Unknown error");
    }
    setResetLoading(null);
  }

  async function handleResendEmail(row: UserTableRow) {
    setResendLoading(row.id);
    try {
      unwrapUserAction(await resendSignupEmail(row.id, row.email));
      alert(`Setup link sent to ${row.email}. They open it and choose a password.`);
      fetchData();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Unknown error");
    }
    setResendLoading(null);
  }

  const filteredRows = rows.filter((r) => {
    const query = search.toLowerCase();
    const matchesSearch =
      r.name.toLowerCase().includes(query) ||
      r.email.toLowerCase().includes(query) ||
      r.phone.toLowerCase().includes(query);
    const matchesStatus = !statusFilter || r.status === statusFilter;
    const matchesRole = !roleFilter || r.raw.role === roleFilter;
    return matchesSearch && matchesStatus && matchesRole;
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div>
          <h1 className="text-xl font-semibold">Users</h1>
          <p className="text-sm text-gray-500 mt-1">
            Manage Admin, Manager, Supervisor, and Climapreneur accounts
          </p>
        </div>
        {actorRole ? (
          <button
            onClick={() => setShowAdd(true)}
            className="bg-black text-white px-4 py-2 rounded text-sm"
          >
            + Add User
          </button>
        ) : null}
      </div>

      <p className="text-sm text-gray-500">
        Web portal access is for <strong>admins</strong>,{" "}
        <strong>managers</strong>, and <strong>supervisors</strong> only.
        Climapreneurs use the mobile app. Each account needs an email or a
        mobile number. If one is entered, the other is optional. Company and
        personal emails are both allowed. For someone with no email, set a
        password here so they can sign in with their mobile number.
        {actorRole && getUserManagementHint(actorRole) ? (
          <> {getUserManagementHint(actorRole)}</>
        ) : null}
      </p>

      <div className="flex flex-wrap gap-3 items-center">
        <input
          placeholder="Search by name, email, or phone"
          className="border px-3 py-2 rounded text-sm w-64"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select
          className="border px-3 py-2 rounded text-sm"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">All statuses</option>
          <option value="Active">Active</option>
          <option value="Pending signup">Pending signup</option>
          <option value="Disabled">Disabled</option>
        </select>

        <RoleSelect
          className="border px-3 py-2 rounded text-sm"
          value={roleFilter}
          includeAllOption
          allOptionLabel="All roles"
          onChange={setRoleFilter}
        />
      </div>

      {loadError ? (
        <p role="alert" className="text-sm text-status-error">
          {loadError}
        </p>
      ) : null}

      <DataTable
        loading={loading}
        columns={[
          { key: "name", label: "Name" },
          {
            key: "email",
            label: "Email",
            render: (value) => (value ? String(value) : "—"),
          },
          {
            key: "phone",
            label: "Phone",
            render: (value) => (value ? String(value) : "—"),
          },
          { key: "role", label: "Role" },
          {
            key: "status",
            label: "Status",
            render: (value) => (
              <span
                className={`px-2 py-0.5 rounded text-xs font-medium ${
                  value === "Active"
                    ? "bg-green-100 text-green-700"
                    : value === "Pending signup"
                      ? "bg-yellow-100 text-yellow-700"
                      : "bg-gray-200 text-gray-600"
                }`}
              >
                {String(value)}
              </span>
            ),
          },
        ]}
        rows={filteredRows}
        actions={(row) => {
          const editable =
            actorRole && canEditUser(actorRole, row.raw.role as string);

          return (
            <div className="flex gap-3">
              {editable && row.status === "Pending signup" && (
                <button
                  onClick={() => handleResendEmail(row)}
                  disabled={resendLoading === row.id}
                  className="text-green-700 hover:underline text-sm disabled:opacity-50"
                >
                  {resendLoading === row.id ? "Sending…" : "Resend setup link"}
                </button>
              )}
              {editable && row.status === "Active" && (
                <button
                  onClick={() => handlePasswordReset(row)}
                  disabled={resetLoading === row.id}
                  className="text-green-700 hover:underline text-sm disabled:opacity-50"
                >
                  {resetLoading === row.id ? "Sending…" : "Send password link"}
                </button>
              )}
              {editable ? (
                <button
                  onClick={() => setEditUser(row.raw)}
                  className="text-blue-600 hover:underline text-sm"
                >
                  Edit
                </button>
              ) : (
                <span className="text-xs text-gray-400">View only</span>
              )}
            </div>
          );
        }}
      />

      {showAdd && actorRole ? (
        <AddUserModal
          actorRole={actorRole}
          onClose={() => setShowAdd(false)}
          onSuccess={() => {
            setShowAdd(false);
            fetchData();
          }}
        />
      ) : null}

      {editUser && actorRole ? (
        <EditUserModal
          actorRole={actorRole}
          data={editUser}
          onClose={() => setEditUser(null)}
          onSuccess={() => {
            setEditUser(null);
            fetchData();
          }}
        />
      ) : null}
    </div>
  );
}
