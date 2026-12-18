import { useQuery } from "@tanstack/react-query";
import { Activity, Cloud, Database, HardDrive, ServerCog } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { UpdatedAt } from "@/components/shared/UpdatedAt";
import { getOperationalHealth, type HealthState } from "@/lib/operational";
import { cn } from "@/lib/utils";
import { describeR2Health } from "@/lib/r2-health";

const stateMeta: Record<HealthState, { label: string; dot: string; className: string }> = {
  healthy: { label: "Saudável", dot: "bg-status-online", className: "bg-success text-success-foreground" },
  degraded: { label: "Atenção", dot: "bg-status-idle", className: "bg-warning text-warning-foreground" },
  offline: { label: "Offline", dot: "bg-status-blocked", className: "bg-destructive text-destructive-foreground" },
  stalled: { label: "Parada", dot: "bg-status-blocked", className: "bg-destructive text-destructive-foreground" },
  unknown: { label: "Sem sinal", dot: "bg-status-outside", className: "bg-muted-foreground text-background" },
};

const overallLabel: Record<HealthState, string> = {
  healthy: "Serviços normais",
  degraded: "Serviços com atenção",
  offline: "Serviço fora do ar",
  stalled: "Serviço parado",
  unknown: "Serviços sem sinal",
};

function HealthRow({
  icon,
  label,
  state,
  detail,
  stateLabel,
  wrapDetail = false,
}: {
  icon: React.ReactNode;
  label: string;
  state: HealthState;
  detail: string;
  stateLabel?: string;
  wrapDetail?: boolean;
}) {
  const meta = stateMeta[state];
  return (
    <div className="flex items-start gap-3 rounded-lg border border-border p-3">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">{label}</span>
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", meta.className)}>{stateLabel ?? meta.label}</span>
        </div>
        <p className={cn("mt-1 text-xs text-muted-foreground", wrapDetail ? "break-words" : "truncate")} title={detail}>{detail}</p>
      </div>
    </div>
  );
}

export function SystemHealthPopover() {
  const health = useQuery({
    queryKey: ["operational-health"],
    queryFn: getOperationalHealth,
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const data = health.data;
  const workerState = data?.worker?.state ?? "unknown";
  const r2 = describeR2Health(data);
  const r2State = r2.state;
  const queueState: HealthState = (data?.storage_cleanup?.with_errors ?? 0) > 0
    ? "degraded"
    : data?.imports?.state ?? "unknown";
  // Sem resposta ainda é diferente de fora do ar: só acusa queda depois de um erro.
  const databaseState: HealthState = data?.database_connected ? "healthy" : health.isError ? "offline" : "unknown";
  const overall: HealthState = databaseState !== "healthy"
    ? databaseState
    : [workerState, r2State, queueState].some((state) => ["offline", "stalled"].includes(state))
      ? "offline"
      : [workerState, r2State, queueState].some((state) => ["degraded", "unknown"].includes(state))
        ? "degraded"
        : "healthy";

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="gap-2" aria-label={`Saúde dos serviços: ${health.isPending ? "verificando" : overallLabel[overall]}`}>
          <span className={cn("h-2 w-2 rounded-full", stateMeta[overall].dot)} />
          <span className="hidden sm:inline">{health.isPending ? "Verificando serviços" : overallLabel[overall]}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[360px] max-w-[calc(100vw-2rem)]">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">Saúde operacional</h2>
            <p className="text-xs text-muted-foreground">Banco, processador de músicas, armazenamento e filas.</p>
          </div>
          <Activity className={cn("h-5 w-5", health.isFetching && "animate-pulse")} />
        </div>
        <div className="space-y-2">
          <HealthRow icon={<Database className="h-4 w-4" />} label="Banco de dados" state={databaseState} detail={databaseState === "healthy" ? "Respondendo normalmente" : health.isError ? "Sem resposta do banco" : "Verificando conexão"} />
          <HealthRow icon={<ServerCog className="h-4 w-4" />} label="Processador de músicas" state={workerState} detail={data?.worker?.last_seen_at ? `Último sinal há ${data.worker.age_seconds ?? 0}s · ${data.worker.details?.activity ?? data.worker.status ?? "ativo"}` : "Nenhum sinal recebido ainda"} />
          <HealthRow icon={<Cloud className="h-4 w-4" />} label="Armazenamento de músicas" state={r2State} stateLabel={r2State === "unknown" ? r2.label : undefined} detail={r2.detail} wrapDetail />
          <HealthRow icon={<HardDrive className="h-4 w-4" />} label="Filas" state={queueState} detail={data?.imports ? `Importação: ${data.imports.queued} na fila, ${data.imports.running} processando, ${data.imports.with_errors} com erro · Limpeza: ${data.storage_cleanup.queued} na fila, ${data.storage_cleanup.with_errors} com erro` : "Aguardando métricas"} />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-border pt-3">
          <UpdatedAt value={data?.generated_at ?? health.dataUpdatedAt} loading={health.isFetching} />
          <Button variant="ghost" size="sm" onClick={() => health.refetch()} disabled={health.isFetching}>Atualizar</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
