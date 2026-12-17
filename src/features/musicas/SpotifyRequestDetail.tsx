import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { RefreshCw, ExternalLink, Check, X, Upload, Loader2, AlertTriangle, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { unitLabel } from "@/lib/unit-label";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { acceptPlaylistRequestItems, getPlaylistRequestDetail, managePlaylistRequestItem, uploadPlaylistRequestItem, type Playlist, type PlaylistRequestDetailItem } from "./queries";
import { fmtDate, fmtDuration, generalStatusLabel, repairBackendText } from "./helpers";
import { InfoRow } from "./DetailPanel";


/* ------------------------------- Drawer detalhe --------------------------- */

export function SpotifyRequestDetail({ p, onApprove }: { p: Playlist; onApprove: () => void }) {
  const qc = useQueryClient();
  const [reviewOnly, setReviewOnly] = useState(false);
  const [selectedReviewItemIds, setSelectedReviewItemIds] = useState<string[]>([]);
  const [replacement, setReplacement] = useState<PlaylistRequestDetailItem | null>(null);
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [uploadTarget, setUploadTarget] = useState<PlaylistRequestDetailItem | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const detailQuery = useQuery({
    queryKey: [
      "playlist-request-detail",
      p.id,
      p.download?.status ?? null,
      p.download?.completed ?? 0,
      p.download?.failed ?? 0,
      p.download?.finished_at ?? null,
    ],
    queryFn: () => getPlaylistRequestDetail(p.id),
    enabled: Boolean(p.source_url),
    staleTime: 10_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: (query) => {
      const detail = query.state.data;
      const itemStillActive = detail?.items.some(
        (item) =>
          item.status === "processing"
          || (
            item.status === "review_recommended"
            && (!item.youtube_url || !item.youtube_video_id)
          ),
      );
      const jobIsActive =
        p.download?.status === "queued" || p.download?.status === "running";
      return itemStillActive || jobIsActive ? 5000 : false;
    },
  });

  const itemMutation = useMutation({
    mutationFn: ({ action, item, url }: { action: "ignore" | "replace_youtube" | "retry"; item: PlaylistRequestDetailItem; url?: string }) =>
      managePlaylistRequestItem(detailQuery.data!.request.id, action, item.id, url),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["playlist-request-detail", p.id] }),
        qc.invalidateQueries({ queryKey: ["playlists"] }),
      ]);
      if (variables.action === "replace_youtube") setReplacement(null);
      toast.success(
        variables.action === "ignore"
          ? "Faixa ignorada"
          : variables.action === "replace_youtube"
            ? "Substituição enfileirada"
            : "Faixa reenfileirada",
        variables.action === "replace_youtube"
          ? { description: "A nova versão entrará na mesma posição da faixa anterior." }
          : undefined,
      );
    },
    onError: (error: unknown) => toast.error("Não foi possível atualizar a faixa", { description: errorMessage(error) }),
  });

  const acceptMutation = useMutation({
    mutationFn: (itemIds: string[]) =>
      acceptPlaylistRequestItems(detailQuery.data!.request.id, itemIds),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["playlist-request-detail", p.id] });
      qc.invalidateQueries({ queryKey: ["playlists"] });
      setSelectedReviewItemIds([]);
      toast.success(
        result.queued === 1
          ? "Música aceita e adicionada à fila"
          : `${result.queued} músicas aceitas e adicionadas à fila`,
      );
    },
    onError: (error: unknown) =>
      toast.error("Não foi possível usar as músicas selecionadas", {
        description: errorMessage(error),
      }),
  });

  const uploadMutation = useMutation({
    mutationFn: () => {
      if (!uploadTarget || !uploadFile || !rightsConfirmed) throw new Error("Confirme o arquivo e a autorização de uso.");
      return uploadPlaylistRequestItem(
        uploadTarget.id,
        uploadFile,
        "Declaro que possuo autorização para enviar e usar este áudio nesta playlist.",
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["playlist-request-detail", p.id] });
      qc.invalidateQueries({ queryKey: ["playlists"] });
      setUploadTarget(null);
      setUploadFile(null);
      setRightsConfirmed(false);
      toast.success("Enviado para processamento", { description: "O worker vai validar e converter o áudio antes de vinculá-lo." });
    },
    onError: (error: unknown) => toast.error("Não foi possível enviar o arquivo", { description: errorMessage(error) }),
  });

  if (detailQuery.isLoading) return <Skeleton className="mt-5 h-36 w-full" />;
  if (detailQuery.isError || !detailQuery.data) {
    return <p className="mt-5 text-sm text-muted-foreground">Não foi possível carregar os itens desta solicitação.</p>;
  }

  const detail = detailQuery.data;
  const items = reviewOnly ? detail.items.filter((item) => item.status === "review_recommended") : detail.items;
  const selectableReviewItems = detail.items.filter(
    (item) => item.status === "review_recommended" && Boolean(item.youtube_url),
  );
  const allReviewItemsSelected =
    selectableReviewItems.length > 0
    && selectableReviewItems.every((item) => selectedReviewItemIds.includes(item.id));
  const summary = detail.summary;
  const metric = (label: string, value: number) => (
    <div key={label} className="rounded-md border border-border bg-muted/30 px-2 py-1.5 text-center">
      <p className="text-base font-semibold">{value}</p><p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  );

  return (
    <section className="mt-5 space-y-4 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Solicitação de músicas</p>
          <p className="text-sm font-medium">Origem: {detail.request.source_type === "spotify" ? "Spotify" : "YouTube"} · Tipo: {detail.request.source_resource_type ?? "—"}</p>
        </div>
        {p.approval_status === "pending" && (
          <Button size="sm" onClick={onApprove}>
            <Check className="h-4 w-4" /> Aprovar todas as resolvidas
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm">
        <InfoRow label="Operador" value={detail.operator.name ?? p.operator_name ?? "—"} />
        <InfoRow label="Condomínio" value={unitLabel(detail.unit)} />
        <InfoRow label="Playlist de destino" value={detail.playlist.name} />
        <InfoRow label="Status geral" value={generalStatusLabel(detail.request.general_status)} />
      </div>
      {detail.operational?.state === "waiting_provider" && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning-foreground">
          <p className="font-medium">Aguardando recuperação do YouTube · {detail.operational.progress.processed}/{detail.operational.progress.total || "?"}</p>
          <p className="mt-1 text-xs">
            {detail.operational.provider.next_probe_at
              ? `Próxima verificação: ${fmtDate(detail.operational.provider.next_probe_at)}.`
              : "O trabalho saiu da fila quente até o canário passar ou um administrador retomar."}
            {" "}Você pode concluir as faixas pendentes com arquivos próprios autorizados.
          </p>
        </div>
      )}
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Link original</p>
        <p className="break-all text-xs text-muted-foreground">{detail.request.original_url ?? "—"}</p>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {metric("Total", summary.total)}
        {metric("Resolvidas", summary.resolved)}
        {metric("Revisar", summary.review_recommended)}
        {metric("Não encontradas", summary.not_found)}
        {metric("Duplicadas", summary.duplicate)}
        {metric("> 16 min", summary.duration_exceeded)}
        {metric("Fora do limite", summary.playlist_limit_exceeded)}
        {metric("Falhas", summary.failed)}
      </div>

      {(detail.request.operator_messages ?? []).length > 0 && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-3">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-warning-foreground">
            Atenção
          </p>
          <ul className="space-y-1 text-sm text-warning-foreground">
            {(detail.request.operator_messages ?? []).map((message) => (
              <li key={message}>{repairBackendText(message)}</li>
            ))}
          </ul>
        </div>
      )}

      {detail.request.technical_error && (
        <details className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer font-semibold uppercase tracking-wide">
            Diagnóstico técnico do Admin
          </summary>
          <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap">
            {JSON.stringify(detail.request.technical_error, null, 2)}
          </pre>
        </details>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Faixas ({items.length})</p>
        <Button size="sm" variant={reviewOnly ? "default" : "outline"} onClick={() => setReviewOnly((value) => !value)}>
          <AlertTriangle className="h-4 w-4" /> Revisar sinalizadas
        </Button>
      </div>
      {selectableReviewItems.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
            <Checkbox
              checked={allReviewItemsSelected}
              onCheckedChange={(checked) =>
                setSelectedReviewItemIds(
                  checked ? selectableReviewItems.map((item) => item.id) : [],
                )
              }
              disabled={acceptMutation.isPending}
              aria-label="Selecionar todas as músicas sinalizadas"
            />
            Selecionar todas as sinalizadas
          </label>
          <Button
            size="sm"
            onClick={() => acceptMutation.mutate(selectedReviewItemIds)}
            disabled={selectedReviewItemIds.length === 0 || acceptMutation.isPending}
          >
            {acceptMutation.isPending
              ? <Loader2 className="h-4 w-4 animate-spin" />
              : <Check className="h-4 w-4" />}
            Usar selecionadas ({selectedReviewItemIds.length})
          </Button>
        </div>
      )}
      <div className="space-y-2">
        {items.map((item) => {
          const review = item.status === "review_recommended";
          const itemIsProcessing = item.status === "processing";
          const canUseCurrentResult =
            Boolean(item.youtube_url)
            && detail.operational?.provider.status === "healthy"
            && !itemIsProcessing
            && !itemMutation.isPending
            && !acceptMutation.isPending;
          const canUploadItem = Boolean(detail.operational?.permissions.can_upload)
            && !itemIsProcessing
            && !["completed", "duplicate", "skipped"].includes(item.status);
          const selectedForReview = selectedReviewItemIds.includes(item.id);
          return (
            <div key={item.id} className={cn("rounded-lg border p-3", review ? "border-warning/40 bg-warning/5" : "border-border bg-muted/20")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  {review && item.youtube_url && (
                    <Checkbox
                      className="mt-1"
                      checked={selectedForReview}
                      onCheckedChange={(checked) =>
                        setSelectedReviewItemIds((current) =>
                          checked
                            ? [...new Set([...current, item.id])]
                            : current.filter((id) => id !== item.id),
                        )
                      }
                      disabled={acceptMutation.isPending}
                      aria-label={`Selecionar ${item.title ?? "faixa sem título"}`}
                    />
                  )}
                  <div className="min-w-0">
                    <p className="font-medium">{item.position}. {item.title ?? "Faixa sem título"}</p>
                    <p className="text-xs text-muted-foreground">{item.artists.join(", ") || "Artista não informado"} · {fmtDuration(item.duration_ms)}</p>
                  </div>
                </div>
                <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", review ? "bg-warning/15 text-warning-foreground" : "bg-muted text-muted-foreground")}>
                  {review
                    ? "Revisão recomendada"
                    : itemIsProcessing
                      ? "Substituição em andamento"
                      : item.status}
                </span>
              </div>
              <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
                <p>Resultado no YouTube: <span className="text-foreground">{item.youtube_title ?? item.youtube_video_id ?? "não encontrado"}</span></p>
                <p>Canal: {item.youtube_channel ?? "não informado"} · Diferença: {item.duration_difference_ms == null ? "—" : `${Math.round(item.duration_difference_ms / 1000)}s`}</p>
                {item.operator_message && <p className="text-warning-foreground">{repairBackendText(item.operator_message)}</p>}
                {item.review_reason && (
                  <p className="text-muted-foreground">Detalhe da divergência: {repairBackendText(item.review_reason)}</p>
                )}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {item.youtube_url && <Button size="sm" variant="outline" asChild><a href={item.youtube_url} target="_blank" rel="noreferrer noopener"><ExternalLink className="h-3.5 w-3.5" /> YouTube</a></Button>}
                <Button
                  size="sm"
                  variant={item.status === "failed" || item.status === "not_found" ? "default" : "outline"}
                  onClick={() => { setReplacement(item); setYoutubeUrl(item.youtube_url ?? ""); }}
                  disabled={itemIsProcessing || itemMutation.isPending || detail.operational?.provider.status !== "healthy"}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {item.youtube_url ? "Substituir resultado" : "Escolher música no YouTube"}
                </Button>
                {canUploadItem && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setUploadTarget(item);
                      setUploadFile(null);
                      setRightsConfirmed(false);
                    }}
                    disabled={uploadMutation.isPending}
                  >
                    <Upload className="h-3.5 w-3.5" /> Enviar arquivo próprio
                  </Button>
                )}
                {review ? (
                  <Button
                    size="sm"
                    onClick={() => acceptMutation.mutate([item.id])}
                    disabled={!canUseCurrentResult}
                  >
                    <Check className="h-3.5 w-3.5" /> Usar esta música
                  </Button>
                ) : item.youtube_url ? (
                  <Button size="sm" variant="outline" onClick={() => itemMutation.mutate({ action: "retry", item })} disabled={!canUseCurrentResult}>
                    <RefreshCw className="h-3.5 w-3.5" /> Tentar novamente
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" className="text-destructive" onClick={() => itemMutation.mutate({ action: "ignore", item })} disabled={itemIsProcessing || itemMutation.isPending}>
                  <X className="h-3.5 w-3.5" /> Ignorar faixa
                </Button>
              </div>
            </div>
          );
        })}
        {items.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma faixa sinalizada para revisão.</p>}
      </div>

      <Dialog open={Boolean(replacement)} onOpenChange={(open) => !open && setReplacement(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Substituir resultado do YouTube</DialogTitle><DialogDescription>Informe um link de vídeo do YouTube. A validação é feita no backend antes de reenfileirar a faixa.</DialogDescription></DialogHeader>
          <Input value={youtubeUrl} onChange={(event) => setYoutubeUrl(event.target.value)} placeholder="https://www.youtube.com/watch?v=..." />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReplacement(null)}>Cancelar</Button>
            <Button disabled={!replacement || !youtubeUrl.trim() || itemMutation.isPending} onClick={() => replacement && itemMutation.mutate({ action: "replace_youtube", item: replacement, url: youtubeUrl })}>
              {itemMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Validar e reenfileirar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(uploadTarget)}
        onOpenChange={(open) => {
          if (!open && !uploadMutation.isPending) {
            setUploadTarget(null);
            setUploadFile(null);
            setRightsConfirmed(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enviar arquivo próprio</DialogTitle>
            <DialogDescription>
              {uploadTarget?.title ? `Substituir “${uploadTarget.title}”. ` : ""}
              Aceita MP3, M4A/AAC, OGG/Opus, WebM, WAV ou FLAC de até 40 MB e 16 minutos. O worker valida o conteúdo real e padroniza em Opus VBR 192 kbps, 48 kHz, estéreo, −18 LUFS e −2 dBTP.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <Input
              type="file"
              accept=".mp3,.m4a,.aac,.ogg,.opus,.webm,.wav,.flac,audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/webm,audio/wav,audio/flac"
              disabled={uploadMutation.isPending}
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                if (file && file.size > 40 * 1024 * 1024) {
                  event.target.value = "";
                  setUploadFile(null);
                  toast.error("Arquivo acima de 40 MB");
                  return;
                }
                setUploadFile(file);
              }}
            />
            <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-sm">
              <Checkbox
                className="mt-0.5"
                checked={rightsConfirmed}
                onCheckedChange={(checked) => setRightsConfirmed(checked === true)}
                disabled={uploadMutation.isPending}
              />
              <span>Declaro que possuo autorização para enviar e usar este áudio nesta playlist. Esta declaração ficará registrada na auditoria.</span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={uploadMutation.isPending} onClick={() => setUploadTarget(null)}>Cancelar</Button>
            <Button
              disabled={!uploadFile || !rightsConfirmed || uploadMutation.isPending}
              onClick={() => uploadMutation.mutate()}
            >
              {uploadMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {uploadMutation.isPending ? "Enviando..." : "Enviar e validar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
