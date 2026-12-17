import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { dismissSkippedTrack, enqueueTrackReplacement, type Playlist } from "./queries";
import { friendlyImportMessage, type SkippedTrack, importReport, fmtDur, isUnavailableCode } from "./helpers";


/** Diálogo p/ trocar UMA faixa indisponível colando outra URL do YouTube. */
function ReplaceTrackDialog({
  playlistId,
  target,
  onClose,
}: {
  playlistId: string;
  target: SkippedTrack | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (target) setUrl("");
  }, [target]);

  const mutation = useMutation({
    mutationFn: () => enqueueTrackReplacement(playlistId, url.trim(), target?.youtube_id ?? null),
    onSuccess: () => {
      toast.success("Substituição enfileirada", {
        description: "A nova versão será baixada e entrará na mesma posição da faixa anterior.",
      });
      qc.invalidateQueries();
      onClose();
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível enfileirar", { description: errorMessage(err) });
    },
  });

  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) mutation.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>Trocar faixa</DialogTitle>
            <DialogDescription>
              {target?.title ? `Substituir "${target.title}". ` : ""}
              Cole a URL do YouTube da versão que deve entrar no lugar. Ela é baixada e ligada à
              playlist, sem mexer nas outras faixas.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-4">
            <label htmlFor="replace_url" className="text-xs font-medium text-muted-foreground">
              URL do YouTube
            </label>
            <Input
              id="replace_url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=..."
              autoComplete="off"
              required
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={mutation.isPending || !url.trim()}>
              {mutation.isPending ? "Enfileirando..." : "Trocar faixa"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}


/** Relatório por-música: separa "indisponível" (neutro) de "falha" real (vermelho). */
export function ImportReport({ playlist }: { playlist: Playlist }) {
  const qc = useQueryClient();
  const { summary, skipped } = importReport(playlist);
  const [replaceTarget, setReplaceTarget] = useState<SkippedTrack | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    setDismissedIds(new Set());
  }, [playlist.id]);

  const dismiss = useMutation({
    mutationFn: (youtubeId: string) => dismissSkippedTrack(playlist.id, youtubeId),
    onMutate: (youtubeId) => {
      setDismissedIds((current) => new Set(current).add(youtubeId));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["playlists"] });
      qc.invalidateQueries({ queryKey: ["playlist-stats"] });
      toast.success("Faixa dispensada");
    },
    onError: (err: unknown, youtubeId) => {
      setDismissedIds((current) => {
        const next = new Set(current);
        next.delete(youtubeId);
        return next;
      });
      toast.error("Não foi possível dispensar", { description: errorMessage(err) });
    },
  });
  const visibleSkipped = skipped.filter((t) => !t.youtube_id || !dismissedIds.has(t.youtube_id));
  if (!visibleSkipped.length) return null;
  const unavailable = visibleSkipped.filter((t) => isUnavailableCode(t.code));
  const errors = visibleSkipped.filter((t) => !isUnavailableCode(t.code));
  const hasErrors = errors.length > 0;
  return (
    <div
      className={`mt-2 rounded-md border p-2.5 text-xs ${
        hasErrors ? "border-destructive/20 bg-destructive/5" : "border-warning/25 bg-warning/10"
      }`}
    >
      <p className={`mb-1.5 font-semibold ${hasErrors ? "text-destructive" : "text-warning-foreground"}`}>
        Relatório de importação
        {summary ? ` — ${summary.imported ?? summary.completed ?? 0} de ${summary.total ?? "?"} importadas` : ""}
        {summary?.excluded_by_limit ? ` · ${summary.excluded_by_limit} fora do limite da principal` : ""}
        {(summary?.not_found ?? unavailable.length) ? ` · ${summary?.not_found ?? unavailable.length} não encontrada(s)` : ""}
        {(summary?.failed ?? errors.length) ? ` · ${summary?.failed ?? errors.length} com falha` : ""}
      </p>
      <ul className="space-y-1">
        {visibleSkipped.map((t, i) => {
          const permanent = isUnavailableCode(t.code);
          return (
            <li key={t.youtube_id ?? i} className="flex items-start gap-1.5">
              <AlertTriangle
                className={`mt-0.5 h-3 w-3 shrink-0 ${permanent ? "text-warning-foreground" : "text-destructive"}`}
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-foreground">{t.title || t.youtube_id || "faixa"}</span>
                {fmtDur(t.duration_seconds) && (
                  <span className="text-muted-foreground"> · {fmtDur(t.duration_seconds)}</span>
                )}
                <span className={permanent ? "text-muted-foreground" : "text-destructive"}>
                  {" "}
                  — {friendlyImportMessage(t.code, t.reason) || "Motivo não informado."}
                </span>
              </span>
              {t.youtube_id && (
                <span className="ml-1 flex shrink-0 items-start gap-1">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setReplaceTarget(t);
                    }}
                    className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-muted"
                  >
                    Trocar
                  </button>
                  <button
                    type="button"
                    disabled={dismiss.isPending}
                    onClick={(event) => {
                      event.stopPropagation();
                      dismiss.mutate(t.youtube_id!);
                    }}
                    className="rounded border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted disabled:opacity-50"
                    title="Remover este aviso do relatório"
                  >
                    Remover aviso
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <ReplaceTrackDialog
        playlistId={playlist.id}
        target={replaceTarget}
        onClose={() => setReplaceTarget(null)}
      />
    </div>
  );
}
