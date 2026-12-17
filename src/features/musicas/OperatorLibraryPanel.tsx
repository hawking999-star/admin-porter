import { useEffect, useState } from "react";
import { RefreshCw, ExternalLink, Copy, Upload, AlertTriangle, UserRound, Library, Pencil, Trash2, Archive, ListOrdered, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { playlistTypeLabel, type MusicLibraryPlaylist, type MusicTrack, type OperatorMusicLibrary, type OperatorRequestHistory } from "./queries";
import { OperatorAvatar, StatusPill, detectPlatform, platformMeta } from "./components";
import { operatorUnitText, relOrDate, durationText, trackStatusLabel, playlistLibraryError, playlistRefreshActive, playlistRefreshFailed, operatorTotals, copy } from "./helpers";
import { MiniMetric } from "./MusicLibrarySection";
import { IconAction } from "./PlaylistList";


export function OperatorLibraryPanel({
  operator,
  selectedPlaylistId,
  busy,
  onSelectPlaylist,
  onRename,
  onRetry,
  onReimportRequest,
  onClearRequests,
  onUpload,
  onReview,
  onArchive,
  onRemoveTrack,
}: {
  operator: OperatorMusicLibrary;
  selectedPlaylistId: string | null;
  busy: boolean;
  onSelectPlaylist: (id: string) => void;
  onRename: (playlist: MusicLibraryPlaylist) => void;
  onRetry: (playlist: MusicLibraryPlaylist) => void;
  onReimportRequest: (request: OperatorRequestHistory) => void;
  onClearRequests: () => void;
  onUpload: (playlist: MusicLibraryPlaylist) => void;
  onReview: (playlist: MusicLibraryPlaylist) => void;
  onArchive: (playlist: MusicLibraryPlaylist) => void;
  onRemoveTrack: (playlist: MusicLibraryPlaylist, track: MusicTrack) => void;
}) {
  const totals = operatorTotals(operator);
  const principalRequestHistory = operator.request_history.filter((item) => item.type === "principal");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const selectedPlaylist =
    operator.playlists.find((playlist) => playlist.id === selectedPlaylistId) ?? operator.playlists[0] ?? null;
  const selectedRequest =
    operator.request_history.find((request) => request.id === selectedRequestId) ?? null;

  useEffect(() => {
    setSelectedRequestId(null);
  }, [operator.id]);

  return (
    <div className="flex h-full flex-col">
      <SheetHeader className="text-left">
        <div className="flex items-center gap-3">
          <OperatorAvatar name={operator.display_name} className="h-12 w-12 text-sm" />
          <div className="min-w-0">
            <SheetTitle className="truncate">{operator.display_name}</SheetTitle>
            <SheetDescription className="flex flex-wrap items-center gap-1">
              <UserRound className="h-3.5 w-3.5" />
              {operator.username ? `@${operator.username}` : "sem usuário"} · {operatorUnitText(operator)}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <MiniMetric label="Playlists" value={operator.playlists.length} />
        <MiniMetric label="Principal" value={totals.principal} />
        <MiniMetric label="Secundárias" value={totals.secondary} />
        <MiniMetric label="Músicas" value={totals.tracks} />
      </div>

      <div className="mt-5 grid min-w-0 gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Library className="h-4 w-4" />
            Playlists
          </div>
          {operator.playlists.length === 0 ? (
            <Card className="p-4 text-sm text-muted-foreground">Nenhuma playlist ativa para este operador.</Card>
          ) : (
            <div className="space-y-2">
              {operator.playlists.map((playlist) => (
                <button
                  key={playlist.id}
                  type="button"
                  onClick={() => {
                    setSelectedRequestId(null);
                    onSelectPlaylist(playlist.id);
                  }}
                  className={cn(
                    "w-full rounded-lg border p-3 text-left transition-colors",
                    selectedPlaylist?.id === playlist.id
                      ? "border-primary bg-primary/5"
                      : "border-border bg-background hover:border-primary/50",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold">{playlist.name}</span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {playlistTypeLabel(playlist.type)}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{playlist.track_count} no App</span>
                    <span>·</span>
                    <ImportStatusText playlist={playlist} />
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="pt-2">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <History className="h-4 w-4" />
                Solicitações da Principal
              </div>
              {principalRequestHistory.length > 0 && (
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-destructive" onClick={onClearRequests} disabled={busy}>
                  <Trash2 className="h-3.5 w-3.5" /> Limpar
                </Button>
              )}
            </div>
            <RequestHistoryList
              history={principalRequestHistory}
              selectedRequestId={selectedRequestId}
              busy={busy}
              onSelect={setSelectedRequestId}
              onReimport={onReimportRequest}
            />
          </div>
        </div>

        {selectedRequest ? (
          <RequestHistoryDetail
            request={selectedRequest}
            busy={busy}
            onReimport={() => onReimportRequest(selectedRequest)}
          />
        ) : selectedPlaylist ? (
          <PlaylistLibraryDetail
            playlist={selectedPlaylist}
            busy={busy}
            onRename={() => onRename(selectedPlaylist)}
            onRetry={() => onRetry(selectedPlaylist)}
            onUpload={() => onUpload(selectedPlaylist)}
            onReview={() => onReview(selectedPlaylist)}
            onArchive={() => onArchive(selectedPlaylist)}
            onRemoveTrack={(track) => onRemoveTrack(selectedPlaylist, track)}
          />
        ) : (
          <Card className="flex min-h-[240px] min-w-0 items-center justify-center p-6 text-sm text-muted-foreground">
            Selecione uma playlist para ver as músicas.
          </Card>
        )}
      </div>
    </div>
  );
}


function ImportStatusText({ playlist }: { playlist: MusicLibraryPlaylist }) {
  if (playlistRefreshActive(playlist)) return <span className="text-primary">Atualizando</span>;
  if (playlistRefreshFailed(playlist)) {
    return <span className="text-warning-foreground">Biblioteca ok · atualização falhou</span>;
  }
  if (playlist.import_status === "failed") return <span className="text-destructive">Importação falhou</span>;
  if (playlist.import_status === "success") return <span className="text-success-foreground">Importada</span>;
  return <span>Importação não iniciada</span>;
}


function RequestHistoryList({
  history,
  selectedRequestId,
  busy,
  onSelect,
  onReimport,
}: {
  history: OperatorRequestHistory[];
  selectedRequestId: string | null;
  busy: boolean;
  onSelect: (id: string) => void;
  onReimport: (request: OperatorRequestHistory) => void;
}) {
  if (history.length === 0) {
    return <Card className="p-3 text-xs text-muted-foreground">Nenhuma solicitação da Principal.</Card>;
  }
  return (
    <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
      {history.map((item) => (
        <div
          key={item.id}
          className={cn(
            "rounded-lg border p-2.5 text-xs transition-colors",
            selectedRequestId === item.id ? "border-primary bg-primary/5" : "border-border bg-muted/20",
          )}
        >
          <button type="button" className="w-full text-left" onClick={() => onSelect(item.id)}>
            <div className="flex items-center justify-between gap-2">
              <span className="truncate font-medium">{item.name}</span>
              <StatusPill status={item.approval_status} />
            </div>
            <p className="mt-1 text-muted-foreground">
              {item.track_count} músicas · {relOrDate(item.submitted_at)}
            </p>
            {(item.rejection_reason || item.error_message) && (
              <p className="mt-1 line-clamp-2 text-destructive">
                {item.rejection_reason || item.error_message}
              </p>
            )}
          </button>
          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/70 pt-2">
            <button
              type="button"
              className="min-w-0 truncate text-left text-primary hover:underline"
              onClick={() => onSelect(item.id)}
            >
              Ver músicas deste envio
            </button>
            {item.approval_status === "approved" && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 shrink-0 px-2 text-xs"
                disabled={busy}
                onClick={() => onReimport(item)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reupar
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}


function RequestHistoryDetail({
  request,
  busy,
  onReimport,
}: {
  request: OperatorRequestHistory;
  busy: boolean;
  onReimport: () => void;
}) {
  return (
    <Card className="min-w-0 overflow-hidden p-4 shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border pb-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-lg font-semibold">Envio da Playlist principal</h3>
            <StatusPill status={request.approval_status} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Enviado {relOrDate(request.submitted_at)} · {request.track_count} músicas preservadas
          </p>
          {request.source_url && (
            <p className="mt-2 break-all text-sm text-muted-foreground">{request.source_url}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {request.source_url && (
            <>
              <IconAction title="Abrir link do envio" onClick={() => window.open(request.source_url!, "_blank", "noopener,noreferrer")}>
                <ExternalLink className="h-4 w-4" />
              </IconAction>
              <IconAction title="Copiar link do envio" onClick={() => copy(request.source_url!)}>
                <Copy className="h-4 w-4" />
              </IconAction>
            </>
          )}
          {request.approval_status === "approved" && (
            <Button size="sm" variant="outline" onClick={onReimport} disabled={busy}>
              <RefreshCw className="h-4 w-4" />
              Reupar este envio
            </Button>
          )}
        </div>
      </div>

      {(request.rejection_reason || request.error_message) && (
        <div className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive ring-1 ring-destructive/20">
          {request.rejection_reason || request.error_message}
        </div>
      )}

      <div className="mt-4">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <ListOrdered className="h-4 w-4" />
          Músicas preservadas neste envio
        </div>
        {request.tracks.length === 0 ? (
          <Card className="p-6 text-center text-sm text-muted-foreground">
            Nenhuma música foi preservada para este envio.
          </Card>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <div className="max-h-[min(520px,55vh)] overflow-y-auto">
              <table className="w-full table-fixed text-sm">
                <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th className="w-12 px-3 py-2 text-left">#</th>
                    <th className="px-3 py-2 text-left">Música</th>
                    <th className="hidden w-24 px-3 py-2 text-left sm:table-cell">Duração</th>
                    <th className="w-20 px-3 py-2 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {request.tracks.map((track, index) => (
                    <tr key={track.playlist_track_id} className="border-t border-border">
                      <td className="px-3 py-2 text-muted-foreground">{index + 1}</td>
                      <td className="min-w-0 px-3 py-2">
                        <p className="line-clamp-2 break-words font-medium" title={track.title}>{track.title}</p>
                        <p className="truncate text-xs text-muted-foreground" title={track.artist ?? undefined}>
                          {track.artist ?? "artista não informado"}
                        </p>
                      </td>
                      <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">{durationText(track.duration_ms)}</td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          {track.source_url && (
                            <IconAction title="Abrir origem" onClick={() => window.open(track.source_url!, "_blank", "noopener,noreferrer")}>
                              <ExternalLink className="h-4 w-4" />
                            </IconAction>
                          )}
                          {track.public_url && (
                            <IconAction title="Copiar URL" onClick={() => copy(track.public_url!)}>
                              <Copy className="h-4 w-4" />
                            </IconAction>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}


function PlaylistLibraryDetail({
  playlist,
  busy,
  onRename,
  onRetry,
  onUpload,
  onReview,
  onArchive,
  onRemoveTrack,
}: {
  playlist: MusicLibraryPlaylist;
  busy: boolean;
  onRename: () => void;
  onRetry: () => void;
  onUpload: () => void;
  onReview: () => void;
  onArchive: () => void;
  onRemoveTrack: (track: MusicTrack) => void;
}) {
  const platform = detectPlatform(playlist.source_url);
  const meta = platformMeta(platform);
  const canRetry = playlist.approval_status === "approved";
  const canArchive = playlist.type === "secondary";
  const error = playlistLibraryError(playlist);

  return (
    <Card className="min-w-0 overflow-hidden p-4 shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border pb-4 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-display text-lg font-semibold">{playlist.name}</h3>
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {playlistTypeLabel(playlist.type)}
            </span>
            <ImportStatusText playlist={playlist} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Revisão {playlist.revision}</span>
            <span>·</span>
            <span>Atualizada {relOrDate(playlist.updated_at)}</span>
            <span>·</span>
            <span>{playlist.track_count} músicas disponíveis no App</span>
            {(playlist.pending_upload_count ?? 0) > 0 && (
              <><span>·</span><span>{playlist.pending_upload_count} upload(s) processando</span></>
            )}
          </div>
          {playlist.source_url && (
            <div className="mt-2 flex min-w-0 items-center gap-1.5 text-sm">
              <span className={cn("shrink-0", meta.fg)}>{meta.icon({ className: cn("size-4", meta.fg) })}</span>
              <span className="truncate" title={playlist.source_url}>{playlist.source_url}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {playlist.source_url && (
            <>
              <IconAction title="Abrir link" onClick={() => window.open(playlist.source_url!, "_blank", "noopener,noreferrer")}>
                <ExternalLink className="h-4 w-4" />
              </IconAction>
              <IconAction title="Copiar link" onClick={() => copy(playlist.source_url!)}>
                <Copy className="h-4 w-4" />
              </IconAction>
            </>
          )}
          <Button size="sm" variant="outline" onClick={onRename} disabled={busy}>
            <Pencil className="h-4 w-4" />
            Renomear
          </Button>
          <Button size="sm" variant="outline" onClick={onRetry} disabled={busy || !canRetry}>
            <RefreshCw className="h-4 w-4" />
            Reimportar
          </Button>
          <Button size="sm" variant="outline" onClick={onUpload} disabled={busy}>
            <Upload className="h-4 w-4" />
            Enviar músicas
          </Button>
          {canArchive && (
            <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={onArchive} disabled={busy}>
              <Archive className="h-4 w-4" />
              Arquivar
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-3 flex flex-col gap-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive ring-1 ring-destructive/20 sm:flex-row sm:items-center sm:justify-between">
          <p><span className="font-semibold">Falha ao importar: </span>{error}</p>
          <Button size="sm" variant="outline" className="shrink-0" onClick={onReview} disabled={busy}>
            <AlertTriangle className="h-3.5 w-3.5" /> Ver e resolver pendências
          </Button>
        </div>
      )}

      <div className="mt-4">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <ListOrdered className="h-4 w-4" />
          Músicas da playlist
        </div>
        {playlist.tracks.length === 0 ? (
          <Card className="p-6 text-center text-sm text-muted-foreground">
            Nenhuma música importada nesta playlist.
          </Card>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border">
            <div className="max-h-[min(520px,55vh)] overflow-y-auto">
              <table className="w-full table-fixed text-sm">
                <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th className="w-12 px-3 py-2 text-left">#</th>
                    <th className="px-3 py-2 text-left">Música</th>
                    <th className="hidden w-24 px-3 py-2 text-left sm:table-cell">Duração</th>
                    <th className="hidden w-24 px-3 py-2 text-left xl:table-cell">Status</th>
                    <th className="w-28 px-3 py-2 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {playlist.tracks.map((track, index) => (
                    <tr key={track.playlist_track_id} className="border-t border-border">
                      <td className="px-3 py-2 text-muted-foreground">{index + 1}</td>
                      <td className="min-w-0 px-3 py-2">
                        <p className="line-clamp-2 break-words font-medium" title={track.title}>{track.title}</p>
                        <p className="truncate text-xs text-muted-foreground" title={track.artist ?? undefined}>
                          {track.artist ?? "artista não informado"}
                          <span className="sm:hidden"> · {durationText(track.duration_ms)}</span>
                        </p>
                      </td>
                      <td className="hidden px-3 py-2 text-muted-foreground sm:table-cell">{durationText(track.duration_ms)}</td>
                      <td className="hidden px-3 py-2 text-muted-foreground xl:table-cell">{trackStatusLabel(track.status)}</td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          {track.source_url && (
                            <IconAction title="Abrir origem" onClick={() => window.open(track.source_url!, "_blank", "noopener,noreferrer")}>
                              <ExternalLink className="h-4 w-4" />
                            </IconAction>
                          )}
                          {track.public_url && (
                            <IconAction title="Copiar URL" onClick={() => copy(track.public_url!)}>
                              <Copy className="h-4 w-4" />
                            </IconAction>
                          )}
                          <IconAction title="Remover da playlist" onClick={() => onRemoveTrack(track)}>
                            <Trash2 className="h-4 w-4" />
                          </IconAction>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
