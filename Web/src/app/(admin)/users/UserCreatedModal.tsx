"use client";

import { useState } from "react";
import { contactEmail } from "./contact";

interface UserCreatedModalProps {
  email: string;
  phone?: string;
  emailSent?: boolean;
  activated?: boolean;
  password?: string;
  signupUrl?: string;
  onClose: () => void;
}

export default function UserCreatedModal({
  email,
  phone,
  emailSent = true,
  activated = false,
  password,
  signupUrl,
  onClose,
}: UserCreatedModalProps) {
  const [copied, setCopied] = useState<"login" | "link" | null>(null);
  const passwordReady = Boolean(password);
  const inbox = contactEmail(email);
  const signInWith =
    inbox && phone
      ? "email or mobile number"
      : inbox
        ? "their email"
        : "their mobile number";

  async function copyText(text: string, which: "login" | "link") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-4">
      <div className="bg-white w-full max-w-lg rounded-lg p-6 space-y-4">
        <h2 className="text-lg font-semibold">User created</h2>

        {passwordReady ? (
          <>
            <p className="text-sm text-green-700 bg-green-50 border border-green-100 rounded-md px-3 py-2">
              No setup email was sent. Share these login details so they can
              sign in with {signInWith}
              {activated ? " now" : " after you mark them Active"}.
            </p>
            <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 space-y-1">
              {inbox ? (
                <p className="text-sm">
                  <span className="text-gray-500">Email:</span>{" "}
                  <span className="font-medium break-all">{inbox}</span>
                </p>
              ) : null}
              {phone ? (
                <p className="text-sm">
                  <span className="text-gray-500">Mobile:</span>{" "}
                  <span className="font-medium">{phone}</span>
                </p>
              ) : null}
              <p className="text-sm">
                <span className="text-gray-500">Password:</span>{" "}
                <span className="font-mono font-medium">{password}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const lines: string[] = [];
                if (inbox) lines.push(`Email: ${inbox}`);
                if (phone) lines.push(`Mobile: ${phone}`);
                if (password) lines.push(`Password: ${password}`);
                void copyText(lines.join("\n"), "login");
              }}
              className="text-sm font-medium text-brand-dark hover:underline"
            >
              {copied === "login" ? "Copied" : "Copy login details"}
            </button>
          </>
        ) : (
          <>
            <p className="text-sm text-green-700 bg-green-50 border border-green-100 rounded-md px-3 py-2">
              A setup link was emailed to{" "}
              <span className="font-medium">{email}</span>. They open it, enter
              a password, confirm it, and can sign in. The link works for 7
              days.
            </p>
            {signupUrl ? (
              <div className="space-y-2">
                <p className="text-sm break-all rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                  {signupUrl}
                </p>
                <button
                  type="button"
                  onClick={() => void copyText(signupUrl, "link")}
                  className="text-sm font-medium text-brand-dark hover:underline"
                >
                  {copied === "link" ? "Copied" : "Copy setup link"}
                </button>
              </div>
            ) : null}
            <p className="text-sm text-gray-500">
              If the email does not arrive, check spam or send the link above.
              You can also use Resend setup link on their row.
            </p>
          </>
        )}

        <div className="flex justify-end pt-2">
          <button
            onClick={onClose}
            className="bg-black text-white px-4 py-2 rounded text-sm"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
