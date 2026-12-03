"use client";

import { useState } from "react";
import { createUser } from "./actions";
import { unwrapUserAction } from "./userActionResult";
import UserCreatedModal from "./UserCreatedModal";
import RoleSelect from "@/components/RoleSelect";
import { getAssignableRoles, getUserManagementHint, type UserRole } from "@/lib/roles";
import type { CreateUserResult, ModalCallbacks, UserFormData, UserOnboardingMethod } from "@/types";

interface AddUserModalProps extends ModalCallbacks {
  actorRole: UserRole;
}

function defaultMethodForRole(role: string): UserOnboardingMethod {
  return role === "climapreneur" ? "password" : "invite";
}

function passwordIsStrong(value: string): boolean {
  const password = value.trim();
  return (
    password.length >= 8 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

function generatePassword() {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*";
  const all = upper + lower + digits + symbols;
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let index = 4; index < bytes.length; index += 1) {
    chars.push(all[bytes[index] % all.length]);
  }
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = bytes[index % bytes.length] % (index + 1);
    const current = chars[index];
    chars[index] = chars[swap];
    chars[swap] = current;
  }
  return chars.join("");
}

export default function AddUserModal({
  actorRole,
  onClose,
  onSuccess,
}: AddUserModalProps) {
  const assignableRoles = getAssignableRoles(actorRole);
  const defaultRole = assignableRoles[0] ?? "climapreneur";
  const managementHint = getUserManagementHint(actorRole);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<
    (CreateUserResult & { password?: string }) | null
  >(null);

  const [form, setForm] = useState<UserFormData>({
    first_name: "",
    middle_name: "",
    last_name: "",
    email: "",
    phone: "",
    role: defaultRole,
    onboardingMethod: defaultMethodForRole(defaultRole),
    password: "",
    activateNow: true,
  });

  function updateRole(role: string) {
    setForm((current) => ({
      ...current,
      role,
      onboardingMethod: defaultMethodForRole(role),
    }));
  }

  async function handleSubmit() {
    setError(null);

    const hasEmail = Boolean(form.email.trim());
    const hasPhone = Boolean(form.phone.trim());

    if (!form.first_name.trim() || !form.last_name.trim()) {
      setError("Enter a first and last name.");
      return;
    }

    if (!hasEmail && !hasPhone) {
      setError("Enter an email address or a mobile number.");
      return;
    }

    if (form.onboardingMethod !== "password" && !hasEmail) {
      setError(
        "Sending a setup email needs an email address. Enter an email, or set a password instead.",
      );
      return;
    }

    if (form.onboardingMethod === "password" && !passwordIsStrong(form.password ?? "")) {
      setError(
        "Set a password of at least 8 characters, with upper and lower case, a number, and a symbol. Or generate one.",
      );
      return;
    }

    setLoading(true);

    try {
      const result = unwrapUserAction(await createUser(form));
      setCreated({
        ...result,
        password:
          form.onboardingMethod === "password" ? form.password?.trim() : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    }

    setLoading(false);
  }

  if (created) {
    return (
      <UserCreatedModal
        email={created.email}
        phone={created.phone}
        emailSent={created.emailSent}
        activated={created.activated}
        password={created.password}
        signupUrl={created.signupUrl}
        onClose={() => {
          setCreated(null);
          onSuccess();
        }}
      />
    );
  }

  const usingPassword = form.onboardingMethod === "password";

  return (
    <div className="fixed inset-0 bg-black/40 z-50">
      <div className="absolute inset-0 overflow-y-auto">
        <div className="min-h-full flex justify-center py-10">
          <div className="bg-white w-full max-w-lg p-6 rounded space-y-4">
            <h2 className="text-lg font-semibold">Add User</h2>

            {managementHint ? (
              <p className="text-sm text-gray-500">{managementHint}</p>
            ) : null}

            <input
              placeholder="First name *"
              className="w-full border px-3 py-2 rounded"
              value={form.first_name}
              onChange={(e) =>
                setForm({ ...form, first_name: e.target.value })
              }
            />

            <input
              placeholder="Middle name"
              className="w-full border px-3 py-2 rounded"
              value={form.middle_name}
              onChange={(e) =>
                setForm({ ...form, middle_name: e.target.value })
              }
            />

            <input
              placeholder="Last name *"
              className="w-full border px-3 py-2 rounded"
              value={form.last_name}
              onChange={(e) =>
                setForm({ ...form, last_name: e.target.value })
              }
            />

            <div className="space-y-2">
              <p className="text-sm text-gray-800">
                Email or mobile number. At least one is required.
              </p>
              <input
                type="email"
                placeholder="Email"
                className="w-full border px-3 py-2 rounded"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
              <input
                placeholder="Phone"
                className="w-full border px-3 py-2 rounded"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
              <p className="text-sm text-gray-500">
                Company and personal emails are both allowed. If you enter one
                of these, the other can be left blank. This applies to every
                role.
              </p>
            </div>

            <RoleSelect
              value={form.role}
              roles={assignableRoles}
              onChange={updateRole}
            />

            <div className="space-y-2 rounded-lg border border-gray-200 p-3">
              <p className="text-sm font-medium text-gray-800">How they sign in</p>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={usingPassword}
                  onChange={() =>
                    setForm({ ...form, onboardingMethod: "password" })
                  }
                />
                <span>
                  Set a password here. They sign in with whichever you entered:
                  email, mobile number, or both. Use this when there is no
                  email, and for climapreneurs and personal inboxes.
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={!usingPassword}
                  onChange={() =>
                    setForm({ ...form, onboardingMethod: "invite" })
                  }
                />
                <span>
                  Email a setup link. They open it, choose a password, confirm
                  it, and can sign in. No code.
                </span>
              </label>
            </div>

            {usingPassword ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Password * (min. 8 characters)"
                    className="w-full border px-3 py-2 rounded font-mono text-sm"
                    value={form.password ?? ""}
                    onChange={(e) =>
                      setForm({ ...form, password: e.target.value })
                    }
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    className="shrink-0 border px-3 py-2 rounded text-sm"
                    onClick={() =>
                      setForm({ ...form, password: generatePassword() })
                    }
                  >
                    Generate
                  </button>
                </div>
                <p className="text-sm text-gray-500">
                  At least 8 characters, with upper and lower case, a number, and a symbol.
                  This is their sign-in password. Nothing is emailed.
                </p>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={Boolean(form.activateNow)}
                    onChange={(e) =>
                      setForm({ ...form, activateNow: e.target.checked })
                    }
                  />
                  <span>
                    Activate now so they can sign in to the app. Uncheck to
                    leave them invited until you mark them Active on this page.
                  </span>
                </label>
              </div>
            ) : null}

            {error && <p className="text-sm text-red-600">{error}</p>}

            <div className="flex justify-end gap-2 pt-4">
              <button onClick={onClose}>Cancel</button>
              <button
                onClick={handleSubmit}
                disabled={loading}
                className="bg-black text-white px-4 py-2 rounded"
              >
                {loading ? "Creating..." : "Create"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
