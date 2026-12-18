import { cn } from "@/lib/utils";

const STATUS_FILL: Record<string, string> = {
  active: "bg-status-online",
  in_call: "bg-status-call",
  idle: "bg-status-idle",
  blocked: "bg-status-blocked",
  outside_shift: "bg-status-outside",
  offline: "bg-status-offline",
};

/** Barra única com a divisão por status; os números ao lado dispensam adivinhar pela cor. */
export function StatusBreakdown({ items }: { items: Array<{ status: string; label: string; count: number }> }) {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  return (
    <div>
      <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {items.filter((item) => item.count > 0).map((item) => (
          <span key={item.status} className={STATUS_FILL[item.status] ?? "bg-status-offline"} style={{ flexGrow: item.count, flexBasis: 0 }} />
        ))}
      </div>
      <dl className="mt-4">
        {items.map((item) => (
          <div key={item.status} className="flex items-center gap-3 border-t border-border py-2 text-sm first:border-t-0">
            <span className={cn("h-2.5 w-2.5 shrink-0 rounded-full", STATUS_FILL[item.status] ?? "bg-status-offline")} aria-hidden="true" />
            <dt className="flex-1 text-foreground">{item.label}</dt>
            <dd className="tabular-nums text-foreground">
              {item.count}
              <span className="ml-2 inline-block w-10 text-right text-muted-foreground">{total ? Math.round((item.count / total) * 100) : 0}%</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
