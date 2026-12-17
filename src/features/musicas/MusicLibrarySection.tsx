import { Search, RefreshCw, Eye, Library, History } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { type OperatorMusicLibrary } from "./queries";
import { PaginationFooter, ErrorState, RetryButton } from "@/components/shared";
import { OperatorAvatar } from "./components";
import { operatorUnitText, relOrDate, operatorTotals, operatorLibraryUpdatedAt } from "./helpers";
import { PlaylistCardSkeleton } from "./PlaylistList";


export function MusicLibrarySection({
  operators,
  search,
  page,
  pageSize,
  total,
  loading,
  error,
  refreshing,
  busy,
  onSearchChange,
  onPageChange,
  onPageSizeChange,
  onRefresh,
  onOpenOperator,
  onViewRequests,
}: {
  operators: OperatorMusicLibrary[];
  search: string;
  page: number;
  pageSize: number;
  total: number;
  loading: boolean;
  error: Error | null;
  refreshing: boolean;
  busy: boolean;
  onSearchChange: (value: string) => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
  onRefresh: () => void;
  onOpenOperator: (operator: OperatorMusicLibrary) => void;
  onViewRequests: (operator: OperatorMusicLibrary) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Buscar operador, usuário, email, condomínio ou playlist..."
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="h-10 rounded-lg pl-9"
          />
        </div>
        <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
          <RefreshCw className={cn("h-4 w-4", refreshing && "animate-spin")} />
          Atualizar biblioteca
        </Button>
      </div>

      {error ? (
        <Card className="shadow-sm">
          <ErrorState
            title="Não foi possível carregar a biblioteca."
            description={error.message}
            action={<RetryButton onClick={onRefresh} disabled={refreshing} />}
          />
        </Card>
      ) : loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <PlaylistCardSkeleton key={i} />
          ))}
        </div>
      ) : operators.length === 0 ? (
        <Card className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
          <Library className="h-10 w-10 text-muted-foreground" />
          <div>
            <p className="font-display text-lg font-semibold">Nenhum operador encontrado</p>
            <p className="text-sm text-muted-foreground">Ajuste a busca ou atualize a biblioteca.</p>
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {operators.map((operator) => (
            <OperatorLibraryCard
              key={operator.id}
              operator={operator}
              busy={busy}
              onOpen={() => onOpenOperator(operator)}
              onViewRequests={() => onViewRequests(operator)}
            />
          ))}
        </div>
      )}
      {!error && (
        <PaginationFooter
          page={page}
          pageSize={pageSize}
          total={total}
          isLoading={loading || refreshing}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </div>
  );
}


function OperatorLibraryCard({
  operator,
  busy,
  onOpen,
  onViewRequests,
}: {
  operator: OperatorMusicLibrary;
  busy: boolean;
  onOpen: () => void;
  onViewRequests: () => void;
}) {
  const totals = operatorTotals(operator);
  const status = totals.processing
    ? "Atualizando"
    : totals.refreshFailed
      ? "Biblioteca ok · atualização falhou"
      : totals.hardFailed
      ? "Com falhas"
      : operator.playlists.length
        ? "Biblioteca ok"
        : "Sem playlists";

  return (
    <Card className="flex flex-col gap-4 p-4 shadow-sm xl:flex-row xl:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <OperatorAvatar name={operator.display_name} className="h-12 w-12 shrink-0 text-sm" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-[15px] font-semibold">{operator.display_name}</p>
            <span className={cn(
              "rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1",
              operator.active
                ? "bg-success/20 text-success-foreground ring-success/30"
                : "bg-muted text-muted-foreground ring-border",
            )}>
              {operator.active ? "Ativo" : "Inativo"}
            </span>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {operator.username ? `@${operator.username}` : "sem usuário"} · {operatorUnitText(operator)}
          </p>
          <p className="truncate text-xs text-muted-foreground">{operator.email ?? "sem email"}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-5 xl:w-[560px] xl:shrink-0">
        <MiniMetric label="Principal" value={totals.principal} />
        <MiniMetric label="Secundárias" value={totals.secondary} />
        <MiniMetric label="Músicas" value={totals.tracks} />
        <MiniMetric label="Atualizado" value={relOrDate(operatorLibraryUpdatedAt(operator))} />
        <MiniMetric
          label="Status"
          value={status}
          tone={
            totals.hardFailed
              ? "danger"
              : totals.refreshFailed
                ? "warning"
                : totals.processing
                  ? "info"
                  : "default"
          }
        />
      </div>

      <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto xl:flex-col">
        <Button size="sm" onClick={onOpen} disabled={busy}>
          <Eye className="h-4 w-4" />
          Ver biblioteca
        </Button>
        <Button size="sm" variant="outline" onClick={onViewRequests}>
          <History className="h-4 w-4" />
          Ver solicitações
        </Button>
      </div>
    </Card>
  );
}


export function MiniMetric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number | string;
  tone?: "default" | "danger" | "warning" | "info";
}) {
  return (
    <div className="rounded-md border border-border bg-muted/30 px-2.5 py-2">
      <p className="truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p
        className={cn(
          "truncate text-sm font-semibold",
          tone === "danger" && "text-destructive",
          tone === "warning" && "text-warning-foreground",
          tone === "info" && "text-primary",
        )}
      >
        {value}
      </p>
    </div>
  );
}
