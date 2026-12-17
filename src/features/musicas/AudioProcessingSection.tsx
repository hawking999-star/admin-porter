import { healthStateLabel } from "@/lib/operational";
import { Search, Music, RefreshCw, Loader2, Activity, Cloud, ServerCog, Database } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { type AudioProcessingTrack } from "./queries";
import { getIntegrationStatus } from "@/features/integracao/queries";
import { PaginationFooter, StatCard, ErrorState, RetryButton } from "@/components/shared";
import { FilterChip } from "./components";
import { relOrDate, fmtDuration, formatBytes, AUDIO_PROCESSING_STATUS } from "./helpers";
import { PlaylistPolicyCard } from "./PlaylistPolicyCard";


export function AudioProcessingSection({
  tracks, total, health, search, status, page, pageSize, loading, error, refreshing,
  reprocessing, batching, canReprocess, onSearchChange, onStatusChange, onPageChange,
  onPageSizeChange, onRefresh, onReprocess, onBatch,
}: {
  tracks: AudioProcessingTrack[];
  total: number;
  health: Awaited<ReturnType<typeof getIntegrationStatus>> | null;
  search: string;
  status: string;
  page: number;
  pageSize: number;
  loading: boolean;
  error: Error | null;
  refreshing: boolean;
  reprocessing: boolean;
  batching: boolean;
  canReprocess: boolean;
  onSearchChange: (value: string) => void;
  onStatusChange: (value: string) => void;
  onPageChange: (value: number) => void;
  onPageSizeChange: (value: number) => void;
  onRefresh: () => void;
  onReprocess: (trackId: string) => void;
  onBatch: (limit: 10 | 25) => void;
}) {
  const provider = health?.music_import?.provider;
  const statusOptions = ["all", "queued", "processing", "validated", "legacy_reviewed", "failed", "pending"];
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold">Processamento de áudio</h2>
          <p className="text-sm text-muted-foreground">Fila audio-v2, qualidade técnica e troca atômica dos arquivos em produção.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReprocess ? <>
            <Button variant="outline" size="sm" onClick={() => onBatch(10)} disabled={batching || reprocessing}>
              {batching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Music className="h-4 w-4" />} Canário (10)
            </Button>
            <Button variant="outline" size="sm" onClick={() => onBatch(25)} disabled={batching || reprocessing}>
              Lote (25)
            </Button>
          </> : null}
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /> Atualizar
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={<ServerCog className="h-5 w-5" />} iconClassName={health?.worker?.state === "healthy" ? "bg-success/25 text-success-foreground" : "bg-warning/20 text-warning-foreground"} label="Worker" value={health?.worker?.state === "healthy" ? "Online" : healthStateLabel(health?.worker?.state)} hint={health?.worker?.last_seen_at ? `Heartbeat ${relOrDate(health.worker.last_seen_at)}` : "Sem heartbeat"} loading={loading} />
        <StatCard icon={<Activity className="h-5 w-5" />} iconClassName={provider?.status === "healthy" ? "bg-success/25 text-success-foreground" : "bg-warning/20 text-warning-foreground"} label="Fornecedor" value={healthStateLabel(provider?.status)} hint={provider?.error_message ?? "YouTube e resolução de fontes"} loading={loading} />
        <StatCard icon={<Cloud className="h-5 w-5" />} iconClassName={health?.r2?.state === "healthy" ? "bg-success/25 text-success-foreground" : "bg-warning/20 text-warning-foreground"} label="Cloudflare R2" value={healthStateLabel(health?.r2?.state)} hint={health?.r2?.message ?? "Armazenamento dos arquivos"} loading={loading} />
        <StatCard icon={<Database className="h-5 w-5" />} iconClassName={health?.database_connected ? "bg-success/25 text-success-foreground" : "bg-warning/20 text-warning-foreground"} label="Gateway/API" value={health?.database_connected ? "Conectado" : "Verificando"} hint="Contrato autenticado do processamento" loading={loading} />
      </div>

      <PlaylistPolicyCard />

      <Card className="overflow-hidden shadow-sm">
        <div className="space-y-3 border-b border-border p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-64 flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => onSearchChange(event.target.value)} placeholder="Buscar música ou artista..." className="pl-9" />
            </div>
            <span className="text-sm text-muted-foreground">{total} faixas</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {statusOptions.map((option) => (
              <FilterChip key={option} active={status === option} onClick={() => onStatusChange(option)}>
                {option === "all" ? "Todos" : AUDIO_PROCESSING_STATUS[option]}
              </FilterChip>
            ))}
          </div>
        </div>

        {error ? (
          <ErrorState title="Não foi possível carregar o processamento." description={error.message} action={<RetryButton onClick={onRefresh} disabled={refreshing} />} />
        ) : loading ? (
          <div className="space-y-3 p-4">{Array.from({ length: 5 }).map((_, index) => <Skeleton key={index} className="h-24 w-full" />)}</div>
        ) : tracks.length ? (
          <div className="divide-y divide-border">
            {tracks.map((track) => {
              const failed = track.queue_status === "failed";
              const active = track.queue_status === "queued" || track.queue_status === "processing";
              return (
                <div key={track.id} className="space-y-3 px-4 py-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-medium">{track.title}</p>
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", failed ? "bg-destructive/10 text-destructive" : active ? "bg-warning/15 text-warning-foreground" : "bg-success/20 text-success-foreground")}>{AUDIO_PROCESSING_STATUS[track.queue_status] ?? track.queue_status}</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", track.standard_compliant ? "bg-success/20 text-success-foreground" : "bg-muted text-muted-foreground")}>
                          {track.standard_compliant ? "Padrão Opus conforme" : `Revisão ${track.processing_revision || 0}`}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">{track.artist ?? "Artista não informado"} · atualizado {relOrDate(track.queue_updated_at ?? track.updated_at)}</p>
                    </div>
                    {canReprocess ? (
                      <Button size="sm" variant="outline" disabled={reprocessing || track.queue_status === "processing"} onClick={() => onReprocess(track.id)}>
                        <RefreshCw className={cn("h-4 w-4", reprocessing && "animate-spin")} /> Reprocessar
                      </Button>
                    ) : <span className="text-xs text-muted-foreground">Somente leitura</span>}
                  </div>
                  <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 xl:grid-cols-4">
                    <span>Formato: {track.standard_compliant ? "Opus 192 kbps VBR · 48 kHz · Estéreo · −18 LUFS · −2 dBTP" : `${(track.codec ?? track.mime_type ?? "—").toUpperCase()} · ${track.bitrate ? `${Math.round(track.bitrate / 1000)} kbps` : "bitrate —"}`}</span>
                    <span>Áudio: {track.sample_rate ? `${track.sample_rate} Hz` : "—"} · {track.channels ?? "—"} canal(is) · {fmtDuration(track.duration_ms)}</span>
                    <span>Nível: {track.loudness_lufs == null ? "LUFS —" : `${Number(track.loudness_lufs).toFixed(1)} LUFS`} · {track.true_peak_dbfs == null ? "peak —" : `${Number(track.true_peak_dbfs).toFixed(1)} dBTP`} · ganho {track.loudness_gain_db == null ? "—" : `${Number(track.loudness_gain_db).toFixed(1)} dB`}</span>
                    <span>Arquivo: {track.size_bytes == null ? "—" : formatBytes(track.size_bytes)} · tentativa {track.attempts}</span>
                  </div>
                  <p className="truncate font-mono text-[11px] text-muted-foreground" title={track.storage_object_key}>R2: {track.storage_object_key} · SHA-256 {track.content_hash ? `${track.content_hash.slice(0, 12)}…` : "—"}</p>
                  {failed && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{track.error_code ?? "AUDIO_PROCESSING_FAILED"}: {track.error_message ?? "Falha sem detalhes."}</p>}
                  {(track.queue_status === "legacy_reviewed" || (track.queue_status === "pending" && track.error_code === "SOURCE_UNAVAILABLE")) && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Fonte original indisponível: o arquivo atual foi preservado e continuará pendente até voltar a ficar acessível.</p>}
                </div>
              );
            })}
          </div>
        ) : <div className="px-6 py-12 text-center text-sm text-muted-foreground">Nenhuma faixa encontrada para estes filtros.</div>}
      </Card>
      <PaginationFooter page={page} pageSize={pageSize} total={total} isLoading={loading || refreshing} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} />
    </div>
  );
}
