"use client";

import { useEffect, useRef, useState } from "react";
import { clearCognitoIdToken } from "@/lib/cognitoSession";
import { useRouter } from "next/navigation";
import NotificationMenu from "@/components/NotificationMenu";

interface NavbarProps {
  initials: string;
  displayName?: string;
  sidebarOpen?: boolean;
  onExpandSidebar?: () => void;
}

export default function Navbar({
  initials,
  displayName,
  sidebarOpen = true,
  onExpandSidebar,
}: NavbarProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  async function handleLogout() {
    await fetch("/api/auth/cognito/logout", { method: "POST" });
    clearCognitoIdToken();
    router.push("/auth");
    router.refresh();
  }

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <div className="flex h-full items-center justify-between px-4 lg:px-6">
      <div className="flex min-w-0 items-center gap-2">
        {!sidebarOpen && onExpandSidebar ? (
          <button
            type="button"
            onClick={onExpandSidebar}
            aria-label="Expand sidebar"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-brand-dark hover:bg-brand-dark/5 lg:hidden"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            </svg>
          </button>
        ) : null}
        <img
          src="/icons/logo-horizontal.png"
          alt="KriSHE Carbon"
          className="h-9 w-auto lg:h-11"
        />
      </div>

      <div className="flex items-center gap-4">
        <NotificationMenu />

        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-dark text-sm font-medium text-white"
            title={displayName}
          >
            {initials}
          </button>

          {open && (
            <div className="absolute right-0 z-50 mt-2 w-48 rounded-2xl border border-[var(--border)] bg-white shadow-lg">
              {displayName && (
                <div className="border-b border-[var(--border)] px-4 py-3">
                  <p className="truncate text-sm font-medium text-brand-dark">
                    {displayName}
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-12 w-full px-4 text-left text-sm text-status-error hover:bg-status-error-bg"
              >
                Logout
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
