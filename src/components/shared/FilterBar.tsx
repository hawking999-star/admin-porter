import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function FilterBar({
  children,
  resultText,
  className,
}: {
  children: ReactNode;
  resultText?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "sticky top-0 z-20 mb-4 flex flex-wrap items-center gap-2.5 border-b border-border bg-card py-3",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">{children}</div>
      {resultText && (
        <span className="ml-auto shrink-0 text-sm tabular-nums text-muted-foreground">
          {resultText}
        </span>
      )}
    </div>
  );
}
