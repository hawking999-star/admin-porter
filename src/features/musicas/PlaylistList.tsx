import { useMemo, useState } from "react";
import { Music, RefreshCw, ExternalLink, Copy, Check, X, Eye, Clock, ListMusic, Building2, Inbox, Download, Loader2, AlertTriangle, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { playlistTypeLabel, type Playlist } from "./queries";
import { PlatformIcon, StatusPill, platformMeta, type Platform } from "./components";
import { unitText, relOrDate, sourceResourceLabel, playlistImportError, playlistImportPauseMessage, isImportErrorAcknowledged, copy } from "./helpers";
import { ImportReport } from "./ImportReport";


/* --------------------------- Lista agrupada ------------------------------- */

type PlaylistListItem = { p: Playlist; platform: Platform };


/**
 * Lista otimizada para não "lotar": agrupa por condomínio e recolhe num único
 * bloco as playlists que ainda aguardam o operador enviar o link (sem link),
 * que antes ocupavam um card inteiro cada.
 */
export function PlaylistList({
  items,
  busy,
  onOpen,
  onApprove,
  onReject,
  onRetry,
  onAcknowledgeError,
}: {
  items: PlaylistListItem[];
  busy: boolean;
  onOpen: (p: Playlist) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onRetry: (id: string) => void;
  onAcknowledgeError: (id: string) => void;
}) {
  const [showAwaiting, setShowAwaiting] = useState(false);
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(() => new Set());
  // Secundárias não recebem link (o operador monta com músicas da principal),
  // então não entram na fila de "aguardando o operador enviar o link".
  const awaiting = useMemo(
    () => items.filter((x) => !x.p.source_url && x.p.type !== "secondary"),
    [items],
  );
  const groups = useMemo(() => {
    const map = new Map<string, PlaylistListItem[]>();
    for (const it of items) {
      if (!it.p.source_url) continue;
      const key = unitText(it.p) || "Sem condomínio";
      const arr = map.get(key);
      if (arr) arr.push(it);
      else map.set(key, [it]);
    }
    return Array.from(map.entries());
  }, [items]);

  return (
    <div className="space-y-6">
      {groups.map(([unit, list]) => {
        const collapsed = collapsedUnits.has(unit);
        return (
          <section key={unit} className="space-y-3">
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => setCollapsedUnits((current) => {
                const next = new Set(current);
                if (next.has(unit)) next.delete(unit);
                else next.add(unit);
                return next;
              })}
              className="flex w-full items-center gap-2 rounded-md px-1 py-1 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-muted/40"
            >
              <Building2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{unit}</span>
              <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-normal normal-case">
                {list.length}
              </span>
              <ChevronDown className={cn("ml-auto h-4 w-4 shrink-0 transition-transform", !collapsed && "rotate-180")} />
            </button>
            {!collapsed && (
              <div className="space-y-3">
                {list.map(({ p, platform }) => (
                  <PlaylistCard
                    key={p.id}
                    p={p}
                    platform={platform}
                    busy={busy}
                    onOpen={() => onOpen(p)}
                    onApprove={() => onApprove(p.id)}
                    onReject={() => onReject(p.id)}
                    onRetry={() => onRetry(p.id)}
                    onAcknowledgeError={() => onAcknowledgeError(p.id)}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {awaiting.length > 0 && (
        <section className="space-y-2">
          <button
            type="button"
            onClick={() => setShowAwaiting((v) => !v)}
            className="flex w-full items-center gap-2 rounded-lg border border-dashed border-border bg-muted/20 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40"
          >
            <Music className="h-3.5 w-3.5 shrink-0" />
            {awaiting.length} playlist(s) aguardando o operador enviar o link
            <ChevronDown className={cn("ml-auto h-4 w-4 transition-transform", showAwaiting && "rotate-180")} />
          </button>
          {showAwaiting && (
            <div className="space-y-2">
              {awaiting.map(({ p }) => (
                <CompactAwaitingRow key={p.id} p={p} onOpen={() => onOpen(p)} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}


function CompactAwaitingRow({ p, onOpen }: { p: Playlist; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-left text-sm transition-colors hover:border-primary/50"
    >
      <Music className="h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">{p.operator_name ?? "—"}</span>
        <span className="text-muted-foreground">
          {" · "}
          {playlistTypeLabel(p.type)}
          {" · "}
          {unitText(p)}
        </span>
      </span>
      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
        Aguardando envio
      </span>
    </button>
  );
}


/* ------------------------------ Card horizontal --------------------------- */

function PlaylistCard({
  p,
  platform,
  busy,
  onOpen,
  onApprove,
  onReject,
  onRetry,
  onAcknowledgeError,
}: {
  p: Playlist;
  platform: Platform;
  busy: boolean;
  onOpen: () => void;
  onApprove: () => void;
  onReject: () => void;
  onRetry: () => void;
  onAcknowledgeError: () => void;
}) {
  const m = platformMeta(platform);
  // Decisão é definitiva: só uma playlist "pendente" pode ser aprovada/rejeitada.
  const canApprove = p.approval_status === "pending";
  const canReject = p.approval_status === "pending";
  const canRetry = p.approval_status === "approved" && p.import_status === "failed";
  const canAcknowledgeError = p.import_status === "failed" && !isImportErrorAcknowledged(p);
  const importError = playlistImportError(p);
  const pauseMessage = playlistImportPauseMessage(p);
  const stop = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    fn();
  };

  return (
    <Card
      onClick={onOpen}
      className={cn(
        "group flex cursor-pointer flex-col items-start gap-4 p-4 shadow-sm sm:flex-row sm:items-center",
        "transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/60 hover:shadow-md",
      )}
    >
      <PlatformIcon platform={platform} />

      <div className="min-w-0 flex-1">
        {/* topo: operador + tipo + condomínio */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 break-words text-[15px] font-semibold text-foreground">{p.operator_name ?? "—"}</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
            {playlistTypeLabel(p.type)}
          </span>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Building2 className="h-3.5 w-3.5" />
            {unitText(p)}
          </span>
          {platform !== "invalid" && (
            <>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                Origem: {platformMeta(platform).label}
              </span>
              {sourceResourceLabel(p.source_url) && (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  Tipo: {sourceResourceLabel(p.source_url)}
                </span>
              )}
            </>
          )}
        </div>

        {/* destaque: o link */}
        <div className="mt-1.5">
          {p.source_url ? (
            <div className="flex min-w-0 items-center gap-1.5">
              <span className={cn("shrink-0", m.fg)}>{m.icon({ className: cn("size-4", m.fg) })}</span>
              <span className="truncate text-sm font-medium text-foreground" title={p.source_url}>
                {p.source_url}
              </span>
              {platform === "invalid" && (
                <span className="shrink-0 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-semibold text-destructive ring-1 ring-destructive/20">
                  Link inválido
                </span>
              )}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-border">
              <Music className="h-3.5 w-3.5" /> Sem link
            </span>
          )}
        </div>

        {/* rodapé: status + data + download */}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StatusPill status={p.approval_status} />
          <span className="text-xs text-muted-foreground">· {relOrDate(p.submitted_at)}</span>
          <ImportPill p={p} />
        </div>

        {canAcknowledgeError && (
          <div className="mt-2 flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive ring-1 ring-destructive/20">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="font-semibold">Falha ao importar: </span>
              {importError || "motivo técnico não informado pelo backend"}
            </span>
          </div>
        )}

        {pauseMessage && (
          <div className="mt-2 flex items-start gap-1.5 rounded-md bg-warning/10 px-2.5 py-1.5 text-xs text-warning-foreground ring-1 ring-warning/20">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{pauseMessage}</span>
          </div>
        )}

        {/* Relatório: null quando não há faixas puladas; neutro p/ indisponíveis */}
        {!isImportErrorAcknowledged(p) && <ImportReport playlist={p} />}

        {/* Motivo da rejeição — bem visível */}
        {p.approval_status === "rejected" && (
          <div className="mt-2 flex items-start gap-1.5 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive ring-1 ring-destructive/20">
            <X className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <span className="font-semibold">Motivo: </span>
              {p.rejection_reason?.trim() || "não informado"}
            </span>
          </div>
        )}
      </div>

      {/* ações */}
      <div className="flex w-full shrink-0 flex-wrap items-center justify-end gap-1 sm:w-auto">
        {p.source_url && platform !== "invalid" && (
          <IconAction title="Abrir link" onClick={stop(() => window.open(p.source_url!, "_blank", "noopener,noreferrer"))}>
            <ExternalLink className="h-4 w-4" />
          </IconAction>
        )}
        {p.source_url && (
          <IconAction title="Copiar link" onClick={stop(() => copy(p.source_url!))}>
            <Copy className="h-4 w-4" />
          </IconAction>
        )}
        <IconAction title="Detalhes" onClick={stop(onOpen)}>
          <Eye className="h-4 w-4" />
        </IconAction>
        {canReject && (
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={busy}
            onClick={stop(onReject)}
          >
            <X className="h-4 w-4" /> Rejeitar
          </Button>
        )}
        {canApprove && (
          <Button size="sm" disabled={busy} onClick={stop(onApprove)}>
            <Check className="h-4 w-4" /> Aprovar
          </Button>
        )}
        {canRetry && (
          <Button size="sm" variant="outline" disabled={busy} onClick={stop(onRetry)}>
            <RefreshCw className="h-4 w-4" /> Tentar importar novamente
          </Button>
        )}
        {canAcknowledgeError && (
          <Button size="sm" variant="outline" disabled={busy} onClick={stop(onAcknowledgeError)}>
            <Check className="h-4 w-4" /> OK
          </Button>
        )}
      </div>
    </Card>
  );
}


export function IconAction({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground",
        "cursor-pointer transition-colors hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}


/* ----------------------------- Selo de importação ------------------------- */

export function ImportPill({ p }: { p: Playlist }) {
  const download = p.download;
  if (!download && p.approval_status !== "approved") return null;
  if (p.import_status === "failed" && isImportErrorAcknowledged(p)) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-border">
        <Check className="h-3.5 w-3.5" /> Erro confirmado
      </span>
    );
  }
  if (!download) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground ring-1 ring-border">
        <Download className="h-3.5 w-3.5" /> Importação não iniciada
      </span>
    );
  }
  const { status, total, completed, failed } = download;

  const base =
    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1";

  if (download.operational_status === "waiting_provider") {
    return (
      <span className={cn(base, "bg-warning/15 text-warning-foreground ring-warning/40")}>
        <Clock className="h-3.5 w-3.5" /> Aguardando YouTube · {completed}/{total || "?"}
      </span>
    );
  }
  if (download.operational_status === "waiting_review") {
    return (
      <span className={cn(base, "bg-warning/15 text-warning-foreground ring-warning/40")}>
        <AlertTriangle className="h-3.5 w-3.5" /> Revisão necessária
      </span>
    );
  }

  if (status === "queued") {
    return (
      <span className={cn(base, "bg-muted text-muted-foreground ring-border")}>
        <Download className="h-3.5 w-3.5" /> Importação na fila
      </span>
    );
  }
  if (status === "running") {
    return (
      <span className={cn(base, "bg-primary/10 text-primary ring-primary/25")}>
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Importando {completed}
        {total ? `/${total}` : ""}
      </span>
    );
  }
  if (status === "done") {
    return (
      <span className={cn(base, "bg-success/25 text-success-foreground ring-success/40")}>
        <Download className="h-3.5 w-3.5" /> Importação concluída · {completed} músicas
      </span>
    );
  }
  if (status === "partial") {
    return (
      <span className={cn(base, "bg-warning/15 text-warning-foreground ring-warning/40")}>
        <AlertTriangle className="h-3.5 w-3.5" /> {completed} ok · {failed} falharam
      </span>
    );
  }
  // error
  return (
    <span className={cn(base, "bg-destructive/10 text-destructive ring-destructive/25")}>
      <AlertTriangle className="h-3.5 w-3.5" /> Importação falhou
    </span>
  );
}


/* ------------------------------ Skeleton / vazio -------------------------- */

export function PlaylistCardSkeleton() {
  return (
    <Card className="flex items-center gap-4 p-4 shadow-sm">
      <Skeleton className="h-11 w-11 rounded-xl" />
      <div className="flex-1 space-y-2.5">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-5 w-32 rounded-full" />
      </div>
      <Skeleton className="h-8 w-24 rounded-md" />
    </Card>
  );
}


export function EmptyState({ onRefresh, refreshing }: { onRefresh: () => void; refreshing: boolean }) {
  return (
    <Card className="flex flex-col items-center justify-center gap-4 px-6 py-16 text-center">
      <div className="relative">
        <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
          <ListMusic className="h-9 w-9 text-primary" />
        </div>
        <div className="absolute -bottom-1.5 -right-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-background ring-1 ring-border">
          <Inbox className="h-4 w-4 text-muted-foreground" />
        </div>
      </div>
      <div className="max-w-sm space-y-1">
        <p className="font-display text-lg font-semibold">Nenhuma playlist aguardando aprovação</p>
        <p className="text-sm text-muted-foreground">
          Quando um operador enviar uma playlist pelo app, ela aparecerá aqui.
        </p>
      </div>
      <Button variant="outline" onClick={onRefresh} disabled={refreshing}>
        <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} /> Atualizar lista
      </Button>
    </Card>
  );
}
