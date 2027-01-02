"use client";

import { useState, type ReactNode } from "react";
import Navbar from "@/components/Navbar";
import Sidebar from "@/components/Sidebar";
import type { UserRole } from "@/lib/roles";

interface AdminShellProps {
  role: UserRole | string;
  initials: string;
  displayName?: string;
  children: ReactNode;
}

export default function AdminShell({
  role,
  initials,
  displayName,
  children,
}: AdminShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(true);

  return (
    <div className="flex h-svh min-h-0 flex-col overflow-hidden bg-gray-50 text-gray-900">
      <header className="relative z-20 h-16 flex-shrink-0 border-b border-gray-200 bg-white">
        <Navbar
          initials={initials}
          displayName={displayName}
          sidebarOpen={sidebarOpen}
          onExpandSidebar={() => setSidebarOpen(true)}
        />
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside
          className={`flex-shrink-0 overflow-y-auto overscroll-y-contain border-r border-gray-200 bg-white ${
            sidebarOpen
              ? "w-48 sm:w-52 md:w-56 lg:w-64"
              : "hidden lg:block lg:w-64"
          }`}
        >
          <Sidebar role={role} onClose={() => setSidebarOpen(false)} />
        </aside>

        <main
          id="admin-main-scroll"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-y-contain p-4 lg:p-6"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
