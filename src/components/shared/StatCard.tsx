import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Número de resumo padrão do Admin PTM. Único em todo o admin.
 * Com `onClick` vira um filtro; `active` mostra que o filtro está ligado.
 */
export function StatCard({
  icon,
  label,
  value,
  hint,
  active,
  onClick,
  loading,
}: {
  icon?: ReactNode;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  active?: boolean;
  onClick?: () => void;
  loading?: boolean;
}) {
  const content = (
    <>
      <span className="flex items-start justify-between gap-2 text-sm text-muted-foreground">
        <span className="leading-5">{label}</span>
        {icon && <span className="shrink-0 [&_svg]:size-4" aria-hidden="true">{icon}</span>}
      </span>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-16" />
      ) : (
        <span
          className={cn(
            "mt-1 block truncate font-semibold leading-9 tracking-tight tabular-nums text-foreground",
            // Textos como "Sem verificação" não cabem no tamanho dos números.
            typeof value === "string" && value.length > 9 ? "text-lg" : "text-[28px]",
          )}
        >
          {value}
        </span>
      )}
      {hint && !loading && <span className="mt-0.5 block truncate text-xs text-muted-foreground">{hint}</span>}
    </>
  );
  const className = cn("block min-w-0 rounded-lg border bg-card px-4 py-3 text-left", active ? "border-primary bg-accent" : "border-border");

  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(className, "cursor-pointer transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
