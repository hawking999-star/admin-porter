import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, Loader2, LockOpen, MessageSquare, Music, Radio, RotateCw, Shield } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { PeriodFilter } from "@/components/shared";
import { buildPeriodRange, todayInput, type PeriodPreset } from "@/lib/period";
import { effectiveStatisticsStart, fetchStatisticsResetInfo } from "@/lib/statistics";
import { listUnitOptions } from "@/features/usuarios/queries";
import { unitLabel } from "@/lib/unit-label";
import { useUrlFilterState, useUrlFilterPatch } from "@/hooks/useUrlFilterState";
import { useAuth } from "@/features/auth/AuthProvider";
import { errorMessage } from "@/lib/errors";
import { ActionCenter } from "./ActionCenter";
import { PresenceBoard } from "./PresenceBoard";
import {
  STATUS_ORDER,
  fetchDailySummary,
  fetchOperatorStates,
  fetchOverviewActionCenter,
  fetchOverviewCounts,
  fetchRecentActivity,
  fmtRelative,
  recoverStuckOperatorCall,
  type ActivityKind,
  type AttentionOperator,
  type DailyMetric,
  type RecentActivity,
} from "./queries";

const ACTIVITY_ICON: Record<ActivityKind, ReactNode> = {
  session: <Radio />,
  feedback: <MessageSquare />,
  playlist: <Music />,
  audit: <Shield />,
};

function ActivityPanel({ items, loading }: { items: RecentActivity[]; loading: boolean }) {
  return (
    <section className="min-w-0" aria-labelledby="atividade-titulo">
      <h2 id="atividade-titulo" className="text-lg font-semibold text-foreground">Atividade recente</h2>
      {loading ? (
        <div className="mt-3 space-y-3">
          {Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-9" />)}
        </div>
      ) : items.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">Nada aconteceu no período escolhido.</p>
      ) : (
        <ul className="mt-1 max-h-[360px] overflow-y-auto pr-1">
          {items.map((item) => (
            <li key={item.id} className="flex items-start gap-3 border-t border-border py-2.5 first:border-t-0">
              <span className="mt-0.5 shrink-0 text-muted-foreground [&_svg]:size-4" aria-hidden="true">{ACTIVITY_ICON[item.kind]}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-foreground">{item.title}</p>
                {item.detail && <p className="truncate text-xs text-muted-foreground">{item.detail}</p>}
              </div>
              <time dateTime={item.occurred_at} title={new Date(item.occurred_at).toLocaleString("pt-BR")} className="shrink-0 pt-0.5 text-xs text-muted-foreground">{fmtRelative(item.occurred_at)}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PeriodSummary({ metrics, loading }: { metrics: DailyMetric[]; loading: boolean }) {
  return (
    <section className="mb-8" aria-labelledby="resumo-titulo">
      <h2 id="resumo-titulo" className="text-lg font-semibold text-foreground">Resumo do período</h2>
      <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3 xl:grid-cols-6">
        {(loading ? Array.from({ length: 6 }, (_, index) => ({ label: String(index), value: null })) : metrics).map((metric) => (
          <div key={metric.label} className="flex flex-col-reverse justify-end bg-card px-4 py-3">
            <dt className="text-sm text-muted-foreground">{loading ? <Skeleton className="mt-1 h-4 w-24" /> : metric.label}</dt>
            <dd className="text-2xl font-semibold tabular-nums text-foreground">
              {loading ? <Skeleton className="h-8 w-12" /> : metric.value === null ? <span className="text-sm font-normal text-muted-foreground">Indisponível</span> : metric.value.toLocaleString("pt-BR")}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const CALL_RECOVERY_ROLES = new Set(["superadmin", "unit_manager", "operations_manager"]);

export function OverviewPage() {
  const patchFilters = useUrlFilterPatch();
  const queryClient = useQueryClient();
  const { adminUser } = useAuth();
  const [recoverTarget, setRecoverTarget] = useState<AttentionOperator | null>(null);
  const [unitFilter, setUnitFilter] = useUrlFilterState("unit", "all");
  const [statusFilter, setStatusFilter] = useUrlFilterState("status", "all", ["all", "attention", ...STATUS_ORDER]);
  const [period, setPeriod] = useUrlFilterState<PeriodPreset>("period", "7d", ["7d", "30d", "90d", "custom"]);
  const [customFrom, setCustomFrom] = useUrlFilterState("from", todayInput());
  const [customTo, setCustomTo] = useUrlFilterState("to", todayInput());
  const resetInfo = useQuery({ queryKey: ["overview", "statistics-reset"], queryFn: fetchStatisticsResetInfo, staleTime: 30_000 });
  const resetAt = resetInfo.data?.reset_at;
  // O período é calculado a cada consulta: fixar o fim ao abrir a página escondia o que aconteceu depois.
  const currentRange = () => {
    const range = buildPeriodRange(period, customFrom, customTo);
    return { since: effectiveStatisticsStart(range.startAt, range.endAt, resetAt), until: range.endAt };
  };
  const scopedUnitId = unitFilter === "all" ? undefined : unitFilter;

  const counts = useQuery({ queryKey: ["overview", "counts", resetAt, scopedUnitId], queryFn: () => fetchOverviewCounts(resetAt ?? undefined, scopedUnitId), staleTime: 15_000, refetchInterval: 30_000, enabled: resetInfo.isSuccess });
  const states = useQuery({
    queryKey: ["overview", "states"],
    queryFn: fetchOperatorStates,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  const units = useQuery({ queryKey: ["overview", "units"], queryFn: listUnitOptions, staleTime: 60_000 });
  const activity = useQuery({ queryKey: ["overview", "activity", period, customFrom, customTo, resetAt, scopedUnitId], queryFn: () => { const { since, until } = currentRange(); return fetchRecentActivity(since, until, scopedUnitId); }, staleTime: 15_000, refetchInterval: 60_000, enabled: resetInfo.isSuccess });
  const daily = useQuery({ queryKey: ["overview", "daily", period, customFrom, customTo, resetAt, scopedUnitId], queryFn: () => { const { since, until } = currentRange(); return fetchDailySummary(since, until, scopedUnitId); }, staleTime: 30_000, refetchInterval: 60_000, enabled: resetInfo.isSuccess });
  const actionCenter = useQuery({
    queryKey: ["overview", "action-center", scopedUnitId],
    queryFn: () => fetchOverviewActionCenter(scopedUnitId),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
  const recoverMutation = useMutation({
    mutationFn: (operator: AttentionOperator) =>
      recoverStuckOperatorCall(operator.operator_id, operator.state_revision),
    onSuccess: (result, operator) => {
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      setRecoverTarget(null);

      if (result.result === "already_resolved") {
        toast.info("Atendimento já encerrado", {
          description: `${operator.registered_name} não estava mais em atendimento. Os dados foram atualizados.`,
        });
        return;
      }

      toast.success("Operador destravado", {
        description: `${operator.registered_name} foi desconectado e precisará entrar novamente no app.`,
      });
    },
    onError: (error: unknown) => {
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      setRecoverTarget(null);
      toast.error("Não foi possível destravar o atendimento", {
        description: errorMessage(error),
      });
    },
  });

  const queries = [resetInfo, counts, states, units, activity, daily, actionCenter];
  const isFetching = queries.some((query) => query.isFetching);
  const isError = queries.some((query) => query.isError);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["overview"] });

  const rows = useMemo(
    () => (states.data ?? []).filter((row) => !scopedUnitId || row.unit_id === scopedUnitId),
    [scopedUnitId, states.data],
  );
  const hasFilters = unitFilter !== "all" || statusFilter !== "all" || period !== "7d";
  const canRecoverCalls = Boolean(adminUser?.role && CALL_RECOVERY_ROLES.has(adminUser.role));

  return (
    <>
      <PageHeader
        title="Visão geral"
        description="Quem está na portaria, o que espera por você e o que aconteceu no período."
        action={
          <>
            <Select value={unitFilter} onValueChange={setUnitFilter}>
              <SelectTrigger className="h-9 w-[230px] bg-card" aria-label="Condomínio">
                <SelectValue placeholder="Todos os condomínios" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os condomínios</SelectItem>
                {(units.data ?? []).map((unit) => <SelectItem key={unit.id} value={unit.id}>{unitLabel(unit)}</SelectItem>)}
              </SelectContent>
            </Select>
            <PeriodFilter
              value={period}
              customFrom={customFrom}
              customTo={customTo}
              onValueChange={setPeriod}
              onCustomFromChange={setCustomFrom}
              onCustomToChange={setCustomTo}
            />
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={() => patchFilters({ unit: null, status: null, period: null, from: null, to: null })}>
                Limpar filtros
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={refresh} disabled={isFetching}>
              <RotateCw className={cn(isFetching && "animate-spin")} />
              Atualizar
            </Button>
          </>
        }
      />

      {isError && (
        <div role="alert" className="mb-6 flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <p>
            <strong className="font-medium">Parte dos dados não carregou.</strong>{" "}
            Os números podem estar incompletos. Use Atualizar para tentar de novo.
          </p>
        </div>
      )}

      <PresenceBoard
        rows={rows}
        status={statusFilter}
        onStatusChange={(value) => setStatusFilter(value as typeof statusFilter)}
        loading={states.isLoading}
        error={states.isError}
        canRecoverCalls={canRecoverCalls}
        recoveringOperatorId={recoverMutation.isPending ? recoverMutation.variables?.operator_id ?? null : null}
        onRecoverCall={setRecoverTarget}
      />

      <div className="mb-8 grid gap-8 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <ActionCenter
          data={actionCenter.data}
          pendingFeedback={counts.data?.pendingFeedback ?? 0}
          pendingPlaylists={counts.data?.pendingPlaylists ?? null}
          loading={actionCenter.isLoading || counts.isLoading}
          error={actionCenter.isError}
        />
        <ActivityPanel items={activity.data ?? []} loading={activity.isLoading || resetInfo.isLoading} />
      </div>

      <PeriodSummary metrics={daily.data ?? []} loading={daily.isLoading || resetInfo.isLoading} />

      <AlertDialog
        open={Boolean(recoverTarget)}
        onOpenChange={(open) => {
          if (!open && !recoverMutation.isPending) setRecoverTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Destravar atendimento de {recoverTarget?.registered_name ?? "Operador"}?
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>Use esta ação apenas se o atendimento já terminou e o app permaneceu preso nesse estado.</p>
                <p>
                  A sessão operacional será revogada, o atendimento será encerrado no painel e o operador precisará entrar novamente no app.
                </p>
                <p className="font-medium text-foreground">O histórico e a auditoria da intervenção serão preservados.</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={recoverMutation.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={recoverMutation.isPending || !recoverTarget}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                if (recoverTarget) recoverMutation.mutate(recoverTarget);
              }}
            >
              {recoverMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <LockOpen className="h-4 w-4" />}
              Destravar e desconectar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
