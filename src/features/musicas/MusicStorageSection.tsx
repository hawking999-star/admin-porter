import { Music, RefreshCw, CheckCircle2, AlertTriangle, Trash2, HardDrive } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { type MusicStorageOverview, type MusicStorageDeletionJob, type OrphanedMusicTrack } from "./queries";
import { StatCard, ErrorState, RetryButton } from "@/components/shared";
import { relOrDate, formatBytes } from "./helpers";


export function MusicStorageSection({
  overview,
  tracks,
  deletionJobs,
  loading,
  error,
  refreshing,
  retrying,
  onRefresh,
  onCleanup,
  onRetryFailed,
}: {
  overview: MusicStorageOverview | null;
  tracks: OrphanedMusicTrack[];
  deletionJobs: MusicStorageDeletionJob[];
  loading: boolean;
  error: Error | null;
  refreshing: boolean;
  retrying: boolean;
  onRefresh: () => void;
  onCleanup: () => void;
  onRetryFailed: () => void;
}) {
  const failedMeasurements = overview?.failed_measurements ?? 0;
  const waitingMeasurement = Boolean(
    overview && overview.measured_tracks + failedMeasurements < overview.total_tracks,
  );
  const failedJobs = deletionJobs.filter((job) => job.status === "error");

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div>
          <h2 className="font-display text-lg font-semibold">Armazenamento de músicas</h2>
          <p className="text-sm text-muted-foreground">
            Uso do bucket R2 e faixas que não pertencem mais a nenhuma playlist.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /> Atualizar
          </Button>
          {failedJobs.length > 0 && (
            <Button variant="outline" size="sm" onClick={onRetryFailed} disabled={retrying}>
              <RefreshCw className={cn("h-4 w-4", retrying && "animate-spin")} /> Reprocessar falhas
            </Button>
          )}
          <Button size="sm" variant="destructive" onClick={onCleanup} disabled={!overview?.orphaned_tracks}>
            <Trash2 className="h-4 w-4" /> Limpar sem playlist
          </Button>
        </div>
      </div>

      {error ? (
        <Card className="shadow-sm">
          <ErrorState
            title="Não foi possível carregar o armazenamento."
            description={error.message}
            action={<RetryButton onClick={onRefresh} disabled={refreshing} />}
          />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              icon={<HardDrive className="h-5 w-5" />}
              iconClassName="bg-primary/10 text-primary"
              label="Uso medido no R2"
              value={overview ? formatBytes(overview.used_bytes) : ""}
              hint={failedMeasurements
                ? `${failedMeasurements} arquivo(s) ausente(s) ou inacessível(eis)`
                : waitingMeasurement
                  ? `${overview?.measured_tracks ?? 0} de ${overview?.total_tracks ?? 0} faixas medidas`
                  : "Todos os arquivos atuais medidos"}
              loading={loading}
            />
            <StatCard
              icon={<Music className="h-5 w-5" />}
              iconClassName="bg-success/25 text-success-foreground"
              label="Faixas vinculadas"
              value={overview?.linked_tracks ?? 0}
              hint="Em pelo menos uma playlist"
              loading={loading}
            />
            <StatCard
              icon={<AlertTriangle className="h-5 w-5" />}
              iconClassName="bg-warning/20 text-warning-foreground"
              label="Sem playlist"
              value={overview?.orphaned_tracks ?? 0}
              hint="Disponíveis para limpeza segura"
              loading={loading}
            />
            <StatCard
              icon={<Trash2 className="h-5 w-5" />}
              iconClassName="bg-muted text-muted-foreground"
              label="Na fila de limpeza"
              value={overview?.queued_deletions ?? 0}
              hint={failedJobs.length ? `${failedJobs.length} com erro — veja abaixo` : "Aguardando o Worker R2"}
              loading={loading}
            />
          </div>

          {deletionJobs.length > 0 && (
            <Card className="overflow-hidden border-border shadow-sm">
              <div className="flex flex-col gap-2 border-b border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-semibold">Fila de limpeza R2</h3>
                  <p className="text-xs text-muted-foreground">Acompanhe tentativas e reenvie falhas sem apagar o histórico das solicitações.</p>
                </div>
                {failedJobs.length > 0 && <span className="text-sm font-medium text-destructive">{failedJobs.length} com erro</span>}
              </div>
              <div className="divide-y divide-border">
                {deletionJobs.map((job) => (
                  <div key={job.id} className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium">{job.title}</p>
                        <span className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          job.status === "error" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
                        )}>
                          {job.status === "error" ? "Falha" : job.status === "running" ? "Processando" : "Na fila"}
                        </span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{job.artist ?? "Artista não informado"} · tentativa {job.attempts}</p>
                      {job.last_error && (
                        <p className="mt-1 line-clamp-2 text-xs text-destructive" title={job.last_error}>
                          {job.last_error.includes("playlist_request_tracks")
                            ? "O histórico da solicitação ainda referencia esta faixa. A recuperação preservará o histórico."
                            : job.last_error}
                        </p>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">Atualizado {relOrDate(job.updated_at)}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {waitingMeasurement && (
            <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning-foreground">
              O Worker está medindo os arquivos existentes no R2. O total exibido acima soma apenas os objetos já confirmados.
            </div>
          )}

          {failedMeasurements > 0 && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {failedMeasurements} faixa(s) disponível(eis) apontam para arquivos ausentes ou inacessíveis no R2.
              Elas não entram no uso medido e precisam de recuperação de origem antes de serem reproduzidas.
            </div>
          )}

          <Card className="overflow-hidden shadow-sm">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
              <div>
                <h3 className="font-semibold">Faixas sem playlist</h3>
                <p className="text-xs text-muted-foreground">Amostra de até 50 faixas que podem ser enviadas para a fila de limpeza.</p>
              </div>
              <span className="text-sm text-muted-foreground">{overview?.orphaned_tracks ?? 0} encontradas</span>
            </div>
            {loading ? (
              <div className="space-y-3 p-4">
                {Array.from({ length: 3 }).map((_, index) => <Skeleton key={index} className="h-12 w-full" />)}
              </div>
            ) : tracks.length ? (
              <div className="divide-y divide-border">
                {tracks.map((track) => (
                  <div key={track.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{track.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{track.artist ?? "Artista não informado"} · {track.storage_object_key}</p>
                    </div>
                    <span className="shrink-0 text-sm text-muted-foreground">
                      {track.size_bytes == null ? "Aguardando medição" : formatBytes(track.size_bytes)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-6 py-12 text-center">
                <CheckCircle2 className="mx-auto h-8 w-8 text-success-foreground" />
                <p className="mt-3 font-medium">Nenhuma faixa sem playlist</p>
                <p className="mt-1 text-sm text-muted-foreground">O acervo atual está todo alocado em playlists.</p>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
