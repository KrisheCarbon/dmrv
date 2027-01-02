"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { dmrvViewerPathAllowed, isDmrvViewer } from "@/lib/roles";

const PortalRoleContext = createContext("");
const PortalUserContext = createContext("");

export function usePortalRole() {
  return useContext(PortalRoleContext);
}

export function usePortalUserId() {
  return useContext(PortalUserContext);
}

export function useIsDmrvViewer() {
  return isDmrvViewer(usePortalRole());
}

export default function DmrvViewerGate({
  role,
  userId = "",
  children,
}: {
  role: string;
  userId?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const blocked = isDmrvViewer(role) && !dmrvViewerPathAllowed(pathname);

  useEffect(() => {
    if (blocked) router.replace("/biochar/production");
  }, [blocked, router]);

  if (blocked) return null;
  return (
    <PortalRoleContext.Provider value={role}>
      <PortalUserContext.Provider value={userId}>{children}</PortalUserContext.Provider>
    </PortalRoleContext.Provider>
  );
}
