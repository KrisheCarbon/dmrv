import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  description?: string;
  badge?: string;
  action?: ReactNode;
  level?: "page" | "section";
}

export default function PageHeader({
  title,
  description,
  badge,
  action,
  level = "page",
}: PageHeaderProps) {
  const Heading = level === "section" ? "h2" : "h1";
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1.5">
        <div className="flex items-center gap-3">
          <Heading className={level === "section" ? "text-lg font-medium text-brand-dark" : "text-2xl font-bold text-brand-dark tracking-tight"}>{title}</Heading>
          {badge ? (
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 border border-amber-200">
              {badge}
            </span>
          ) : null}
        </div>
        {description ? (
          <p className="max-w-2xl text-sm text-text-secondary">{description}</p>
        ) : null}
      </div>
      {action ? <div className="w-full sm:w-auto sm:flex-shrink-0">{action}</div> : null}
    </div>
  );
}
