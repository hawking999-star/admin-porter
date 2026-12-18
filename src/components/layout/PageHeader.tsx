import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-9 text-foreground">{title}</h1>
        {description && <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">{action}</div>}
    </div>
  );
}
