import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CheckCircle2,
  Check,
  ClipboardCopy,
  Database,
  HardDrive,
  ServerCog,
  Cloud,
  RefreshCw,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ErrorState, RetryButton, StatCard, UpdatedAt } from "@/components/shared";
import { cn } from "@/lib/utils";
import { describeR2Health } from "@/lib/r2-health";
import { parseMusicUrl } from "@/lib/music-url";
import {
  acknowledgeImportError,
  getIntegrationStatus,
  listPendingImportErrors,
  resumeMusicProvider,
  retryImport,
  type IntegrationQueueStatus,
  type PendingImportError,
} from "./queries";

function formatDate(value: string | null) {
  if (!value) return "Sem atividade registrada";
  return new Date(value).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(seconds: number | null | undefined) {
  if (!seconds || seconds < 1) return "—";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}min`;
}

function providerStatusLabel(status: "healthy" | "degraded" | "blocked" | "probing") {
  return {
    healthy: "disponível",
    degraded: "instável",
    blocked: "pausado",
    probing: "verificando",
  }[status];
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Não foi possível concluir a ação.";
}

function isRetryable(error: PendingImportError, providerHealthy: boolean) {
  return error.approval_status === "approved"
    && providerHealthy
    && Boolean(error.source_url && parseMusicUrl(error.source_url));
}

function buildErrorReport(errors: PendingImportError[]) {
  const generatedAt = new Date().toLocaleString("pt-BR");
  const sections = errors.map((error, index) => [
    `${index + 1}. Playlist: ${error.playlist_name}`,
    `Operador: ${error.operator_name ?? "não informado"}`,
    `Condomínio: ${error.unit_name ?? "não informado"}`,
    `Data da falha: ${formatDate(error.last_error_at)}`,
    `Código: ${error.error_code ?? "não informado"}`,
    `Mensagem: ${error.error_message ?? "motivo técnico não informado"}`,
    `Origem: ${error.source_url ?? "não informada"}`,
    error.error_details ? `Detalhes: ${JSON.stringify(error.error_details)}` : null,
  ].filter(Boolean).join("\n")).join("\n\n");

  return [
    "PORTER MUSIC — RELATÓRIO DE ERROS DE IMPORTAÇÃO",
    `Gerado em: ${generatedAt}`,
    `Erros pendentes: ${errors.length}`,
    "",
    sections,
  ].join("\n");
}

function QueueCard({ title, description, queue, icon }: {
  title: string;
  description: string;
  queue: IntegrationQueueStatus;
  icon: React.ReactNode;
}) {
  const hasError = queue.with_errors > 0;
  const isWorking = queue.running > 0 || queue.queued > 0;
  const label = hasError ? "Atenção necessária" : isWorking ? "Em processamento" : "Sem pendências";

  return (
    <Card className="p-5 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{icon}</div>
          <div>
            <h2 className="font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        <span className={cn(
          "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium",
          hasError ? "bg-destructive/10 text-destructive" : isWorking ? "bg-warning/15 text-warning-foreground" : "bg-success/20 text-success-foreground",
        )}>{label}</span>
      </div>
      <div className="mt-5 grid grid-cols-3 gap-2">
        <QueueMetric label="Na fila" value={queue.queued} />
        <QueueMetric label="Processando" value={queue.running} />
        <QueueMetric label="Com erro" value={queue.with_errors} danger={hasError} />
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Última atividade: {formatDate(queue.last_activity_at)}</p>
    </Card>
  );
}

function QueueMetric({ label, value, danger = false }: { label: string; value: React.ReactNode; danger?: boolean }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-lg font-semibold tabular-nums", danger && "text-destructive")}>{value}</p>
    </div>
  );
}

export function IntegracaoPage() {
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ["integration-status"],
    queryFn: getIntegrationStatus,
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const errorsQuery = useQuery({
    queryKey: ["integration-import-errors"],
    queryFn: listPendingImportErrors,
    staleTime: 15_000,
    refetchInterval: (query) => (query.state.data?.length ?? 0) > 0 ? 30_000 : 120_000,
    refetchIntervalInBackground: false,
  });
  const refresh = () => {
    void statusQuery.refetch();
    void errorsQuery.refetch();
  };
  const invalidate = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["integration-status"] }),
    queryClient.invalidateQueries({ queryKey: ["integration-import-errors"] }),
    queryClient.invalidateQueries({ queryKey: ["playlists"] }),
  ]);
  const acknowledgeMutation = useMutation({
    mutationFn: acknowledgeImportError,
    onSuccess: async () => {
      await invalidate();
      toast.success("Erro marcado como tratado");
    },
    onError: (error: unknown) => toast.error("Não foi possível marcar como tratado", { description: errorMessage(error) }),
  });
  const retryMutation = useMutation({
    mutationFn: retryImport,
    onSuccess: async () => {
      await invalidate();
      toast.success("Importação reenfileirada");
    },
    onError: (error: unknown) => toast.error("Não foi possível reenfileirar", { description: errorMessage(error) }),
  });
  const providerMutation = useMutation({
    mutationFn: resumeMusicProvider,
    onSuccess: async () => {
      await invalidate();
      toast.success("Teste do canário solicitado", { description: "Os jobs só voltarão à fila quando o YouTube for validado." });
    },
    onError: (error: unknown) => toast.error("Não foi possível solicitar o teste", { description: errorMessage(error) }),
  });
  const status = statusQuery.data;
  const r2 = describeR2Health(status);
  const importHealth = status?.music_import;
  const errors = errorsQuery.data ?? [];
  const isRefreshing = statusQuery.isFetching || errorsQuery.isFetching;

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(buildErrorReport(errors));
      toast.success("Relatório copiado");
    } catch {
      toast.error("Não foi possível copiar o relatório");
    }
  };

  return (
    <>
      <PageHeader
        title="Integrações"
        description="Acompanhe as filas que conectam o painel, o importador e o armazenamento de músicas."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <UpdatedAt value={status?.generated_at ?? statusQuery.dataUpdatedAt} loading={isRefreshing} />
            <Button variant="outline" size="sm" onClick={refresh} disabled={isRefreshing}>
              <RefreshCw className={cn("h-4 w-4", isRefreshing && "animate-spin")} /> Atualizar
            </Button>
          </div>
        }
      />

      {statusQuery.isError ? (
        <Card className="shadow-sm">
          <ErrorState
            title="Não foi possível consultar as integrações."
            description={errorMessage(statusQuery.error)}
            action={<RetryButton onClick={refresh} disabled={isRefreshing} />}
          />
        </Card>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard icon={<Database className="h-5 w-5" />} iconClassName="bg-success/25 text-success-foreground" label="Supabase" value={status?.database_connected ? "Conectado" : "Verificando"} hint="Leitura autenticada pelo painel" loading={statusQuery.isLoading} />
            <StatCard icon={<ServerCog className="h-5 w-5" />} iconClassName={status?.worker?.state === "healthy" ? "bg-success/25 text-success-foreground" : "bg-warning/20 text-warning-foreground"} label="Worker" value={status?.worker?.state === "healthy" ? "Online" : status?.worker?.state === "offline" ? "Offline" : "Verificando"} hint={status?.worker?.last_seen_at ? `Heartbeat há ${status.worker.age_seconds ?? 0}s` : "Aguardando heartbeat"} loading={statusQuery.isLoading} />
            <StatCard icon={<Cloud className="h-5 w-5" />} iconClassName={r2.state === "healthy" ? "bg-success/25 text-success-foreground" : r2.state === "unknown" ? "bg-muted text-muted-foreground" : "bg-warning/20 text-warning-foreground"} label="Cloudflare R2" value={r2.label} hint={<span title={r2.detail}>{r2.detail}</span>} loading={statusQuery.isLoading} />
            <StatCard icon={<TriangleAlert className="h-5 w-5" />} iconClassName="bg-warning/20 text-warning-foreground" label="Falhas de importação" value={status?.imports.with_errors ?? 0} hint="Erros pendentes de tratamento" loading={statusQuery.isLoading} />
            <StatCard icon={<HardDrive className="h-5 w-5" />} iconClassName="bg-primary/10 text-primary" label="Limpeza no R2" value={status?.storage_cleanup.queued ?? 0} hint="Arquivos aguardando remoção segura" loading={statusQuery.isLoading} />
          </div>

          {importHealth && (
            <Card className="p-5 shadow-sm">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold">Importador resiliente</h2>
                    <span className="rounded-full bg-muted px-2.5 py-1 font-mono text-xs text-muted-foreground">{importHealth.backend}</span>
                    <span className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-medium",
                      importHealth.provider.status === "healthy" ? "bg-success/20 text-success-foreground" : "bg-warning/15 text-warning-foreground",
                    )}>YouTube: {providerStatusLabel(importHealth.provider.status)}</span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Worker {status.worker.details.version ?? "sem versão"} · réplica {status.worker.details.instance_id ?? "não informada"} · alvo {importHealth.limits.worker_replica_target} réplicas
                  </p>
                  <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
                    O importador reaproveita primeiro as faixas já existentes no R2. Uploads autorizados continuam disponíveis; o YouTube é usado apenas para itens ausentes e é verificado automaticamente antes de novas tentativas.
                  </p>
                  {importHealth.provider.error_message && <p className="mt-2 text-sm text-warning-foreground">{importHealth.provider.error_message}</p>}
                  {importHealth.provider.status !== "healthy" && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Circuito indisponível há {formatDuration(importHealth.provider.circuit_open_seconds)}
                    </p>
                  )}
                </div>
                <Button variant="outline" size="sm" onClick={() => providerMutation.mutate()} disabled={providerMutation.isPending || importHealth.provider.status === "probing"}>
                  <RefreshCw className={cn("h-4 w-4", (providerMutation.isPending || importHealth.provider.status === "probing") && "animate-spin")} /> Verificar YouTube agora
                </Button>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
                <QueueMetric label="Playlists ativas" value={importHealth.active_playlists} />
                <QueueMetric label="Fila controle" value={importHealth.queues.control.queue_length} />
                <QueueMetric label="Idade controle" value={formatDuration(importHealth.queues.control.oldest_msg_age_sec)} />
                <QueueMetric label="Fila faixas" value={importHealth.queues.tracks.queue_length} />
                <QueueMetric label="Idade faixas" value={formatDuration(importHealth.queues.tracks.oldest_msg_age_sec)} />
                <QueueMetric label="Playlists pausadas" value={importHealth.paused_playlists} danger={importHealth.paused_playlists > 0} />
                <QueueMetric label="Revisão" value={importHealth.tasks.waiting_review} />
                <QueueMetric label="Dead letters" value={importHealth.tasks.dead_letter} danger={importHealth.tasks.dead_letter > 0} />
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Limites: {importHealth.limits.active_playlists} playlists · 1 faixa/playlist · {importHealth.limits.youtube_global} YouTube globais · {importHealth.limits.uploads_global} uploads · início a cada {importHealth.limits.youtube_spacing_seconds}s
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Último teste aprovado: {formatDate(importHealth.provider.last_success_at)} · última falha: {formatDate(importHealth.provider.last_failure_at)} · próxima verificação automática: {formatDate(importHealth.provider.next_probe_at)}
              </p>
            </Card>
          )}

          {status && (
            <div className="grid gap-5 xl:grid-cols-2">
              <QueueCard title="Importação de playlists" description="Jobs enviados para o Worker baixar e registrar músicas." queue={status.imports} icon={<RefreshCw className="h-5 w-5" />} />
              <QueueCard title="Limpeza de armazenamento" description="Faixas sem playlist aguardando validação e exclusão no R2." queue={status.storage_cleanup} icon={<HardDrive className="h-5 w-5" />} />
            </div>
          )}

          {errorsQuery.isError ? (
            <Card className="shadow-sm">
              <ErrorState title="Não foi possível carregar os erros de importação." description={errorMessage(errorsQuery.error)} action={<RetryButton onClick={() => errorsQuery.refetch()} disabled={errorsQuery.isFetching} />} />
            </Card>
          ) : errors.length > 0 ? (
            <Card className="overflow-hidden shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-5">
                <div>
                  <h2 className="font-semibold">Tratamento de erros de importação</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Confirme itens já tratados para retirá-los da fila ou reenfileire importações elegíveis. Casos complexos podem ser copiados para o desenvolvedor.</p>
                </div>
                <Button variant="outline" size="sm" onClick={copyReport}>
                  <ClipboardCopy className="h-4 w-4" /> Copiar relatório ({errors.length})
                </Button>
              </div>
              <div className="divide-y divide-border">
                {errors.map((error) => {
                  const providerHealthy = importHealth?.provider.status === "healthy";
                  const retryable = isRetryable(error, providerHealthy);
                  const busy = acknowledgeMutation.isPending || retryMutation.isPending;
                  return (
                    <div key={error.playlist_id} className="p-5">
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-medium">{error.playlist_name}</h3>
                            {error.error_code && <span className="rounded bg-destructive/10 px-2 py-0.5 font-mono text-xs text-destructive">{error.error_code}</span>}
                          </div>
                          <p className="mt-1 break-words text-sm text-destructive">{error.error_message ?? "Motivo técnico não informado pelo backend."}</p>
                          <p className="mt-2 text-xs text-muted-foreground">Operador: {error.operator_name ?? "não informado"} · Condomínio: {error.unit_name ?? "não informado"} · Falha: {formatDate(error.last_error_at)}</p>
                          {error.source_url && <p className="mt-1 break-all text-xs text-muted-foreground">Origem: {error.source_url}</p>}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          {retryable && <Button size="sm" variant="outline" onClick={() => retryMutation.mutate(error.playlist_id)} disabled={busy}><RotateCcw className="h-4 w-4" /> Reenfileirar</Button>}
                          {!providerHealthy && <span className="self-center text-xs text-warning-foreground">Retry do YouTube bloqueado até o canário passar</span>}
                          <Button size="sm" variant="outline" onClick={() => acknowledgeMutation.mutate(error.playlist_id)} disabled={busy}><Check className="h-4 w-4" /> Marcar como tratado</Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          ) : !errorsQuery.isLoading ? (
            <div className="flex items-center gap-2 rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success-foreground">
              <CheckCircle2 className="h-4 w-4" /> Nenhum erro de importação pendente neste momento.
            </div>
          ) : null}

          {!statusQuery.isLoading && status && status.imports.running === 0 && status.imports.queued === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
              <CheckCircle2 className="h-4 w-4 text-success-foreground" /> Nenhuma importação em processamento neste momento.
            </div>
          )}
        </div>
      )}
    </>
  );
}
