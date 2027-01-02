"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { getNavForRole } from "@/lib/nav-helpers";
import type { NavGroupConfig } from "@/lib/navigation";
import { ROLE_LABELS, type UserRole } from "@/lib/roles";

interface SidebarProps {
  role: UserRole | string;
  onClose?: () => void;
}

export default function Sidebar({ role, onClose }: SidebarProps) {
  const pathname = usePathname();
  const navItems = getNavForRole(role);

  return (
    <nav className="p-4 space-y-1 mt-2">
      <div className="flex items-center justify-between gap-2 px-2 pb-3 lg:px-4">
        <p className="min-w-0 truncate text-xs font-medium uppercase tracking-wide text-gray-400">
          {ROLE_LABELS[role as UserRole] ?? role}
        </p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Minimize sidebar"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-brand-dark hover:bg-brand-dark/5 lg:hidden"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        ) : null}
      </div>

      {navItems.map((item) =>
        item.type === "item" ? (
          <SidebarItem
            key={item.href}
            href={item.href}
            label={item.label}
            icon={item.icon}
            pathname={pathname}
          />
        ) : (
          <SidebarGroup key={item.label} item={item} pathname={pathname} />
        ),
      )}
    </nav>
  );
}

function SidebarGroup({
  item,
  pathname,
}: {
  item: NavGroupConfig;
  pathname: string;
}) {
  const isActive = pathname.startsWith(item.prefix);
  const [open, setOpen] = useState(isActive);
  const [prevIsActive, setPrevIsActive] = useState(isActive);

  if (isActive !== prevIsActive) {
    setPrevIsActive(isActive);
    setOpen(isActive);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center gap-3 px-4 py-2.5 rounded-md text-base transition
          ${
            isActive
              ? "bg-gray-100 text-gray-900 Sbold"
              : "text-gray-600 hover:bg-gray-50 Snormal"
          }`}
      >
        <img src={item.icon} className="h-5 w-5 opacity-80" alt="" />
        <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
        <span className="text-xs text-gray-400">{open ? "▾" : "▸"}</span>
      </button>

      {open ? (
        <div className="ml-8 mt-1 mb-1 space-y-0.5">
          {item.children.map((child) => (
            <SubItem
              key={child.href}
              href={child.href}
              label={child.label}
              pathname={pathname}
              exact={child.exact}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}

function SidebarItem({
  href,
  label,
  icon,
  pathname,
}: {
  href: string;
  label: string;
  icon: string;
  pathname: string;
}) {
  const active =
    pathname === href || (href !== "/" && pathname.startsWith(`${href}/`)) ||
    (href !== "/" && pathname === href);

  const isDashboard = href === "/" && pathname === "/";

  return (
    <Link
      href={href}
      className={`relative flex items-center gap-3 px-4 py-2.5 rounded-md text-base transition
        ${active || isDashboard ? "bg-gray-100 text-gray-900 Sbold" : "text-gray-600 hover:bg-gray-50 Snormal"}
      `}
    >
      {(active || isDashboard) && (
        <span className="absolute left-0 top-1 bottom-1 w-1 bg-brand-dark rounded-r" />
      )}
      <img src={icon} className="h-5 w-5 opacity-80" alt="" />
      <span className="min-w-0 truncate tracking-tight">{label}</span>
    </Link>
  );
}

function SubItem({
  href,
  label,
  pathname,
  exact = false,
}: {
  href: string;
  label: string;
  pathname: string;
  exact?: boolean;
}) {
  const active = exact
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      className={`block px-3 py-1.5 rounded-md text-sm transition
        ${active ? "bg-gray-50 text-gray-900 Smedium" : "text-gray-600 hover:text-gray-900 hover:bg-gray-50 Snormal"}
      `}
    >
      {label}
    </Link>
  );
}
