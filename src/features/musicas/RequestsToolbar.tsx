import { AlertTriangle, CheckCircle2, Clock, Library, Music, Search, Users, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PeriodFilter, StatCard } from "@/components/shared";
import type { PeriodPreset } from "@/lib/period";
import { FilterChip, SpotifyIcon } from "./components";
import type { PlaylistStats } from "./queries";

/** Cards de resumo das solicitações (clique filtra a lista por status). */
export function RequestStatCards({
  stats,
  loading,
  statusFilter,
  onToggleStatus,
}: {
  stats: PlaylistStats;
  loading: boolean;
  statusFilter: string;
  onToggleStatus: (status: string) => void;
}) {
  const cards = [
    { status: "pending", label: "Pendentes", value: stats.pending, hint: "Aguardando aprovação", icon: Clock, tone: "bg-warning/20 text-warning-foreground" },
    { status: "approved", label: "Aprovadas", value: stats.approved, hint: `${stats.today} enviadas hoje`, icon: CheckCircle2, tone: "bg-success/30 text-success-foreground" },
    { status: "rejected", label: "Rejeitadas", value: stats.rejected, icon: XCircle, tone: "bg-destructive/10 text-destructive" },
    { status: "import_failed", label: "Importações com erro", value: stats.importFailed, icon: AlertTriangle, tone: "bg-destructive/10 text-destructive" },
  ];
  return (
    <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map(({ status, label, value, hint, icon: Icon, tone }) => (
        <StatCard
          key={status}
          icon={<Icon className="h-5 w-5" />}
          iconClassName={tone}
          label={label}
          value={value}
          hint={hint}
          active={statusFilter === status}
          onClick={() => onToggleStatus(status)}
          loading={loading}
        />
      ))}
    </div>
  );
}

/** Busca e filtros rápidos (tipo, plataforma e período) das solicitações. */
export function RequestFilterBar({
  search,
  onSearchChange,
  shownCount,
  total,
  hasFilters,
  onClearFilters,
  typeFilter,
  onToggleType,
  platformFilter,
  onTogglePlatform,
  dateFilter,
  customFrom,
  customTo,
  onDateFilterChange,
  onCustomFromChange,
  onCustomToChange,
}: {
  search: string;
  onSearchChange: (value: string) => void;
  shownCount: number;
  total: number;
  hasFilters: boolean;
  onClearFilters: () => void;
  typeFilter: string;
  onToggleType: (value: string) => void;
  platformFilter: string;
  onTogglePlatform: (value: string) => void;
  dateFilter: PeriodPreset;
  customFrom: string;
  customTo: string;
  onDateFilterChange: (value: PeriodPreset) => void;
  onCustomFromChange: (value: string) => void;
  onCustomToChange: (value: string) => void;
}) {
  return (
    <div className="sticky top-3 z-20 mb-4 space-y-3 rounded-xl border border-border/80 bg-card/95 p-3 shadow-sm backdrop-blur-sm">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-global-search
            placeholder="Buscar por operador, condomínio, link, status, erro..."
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="h-10 rounded-lg pl-9"
          />
        </div>
        <span className="ml-auto text-sm text-muted-foreground">
          {shownCount} de {total}
        </span>
        {hasFilters && (
          <Button variant="outline" size="sm" onClick={onClearFilters}>
            Limpar filtros
          </Button>
        )}
      </div>

      {/* Status é filtrado pelos cards; aqui ficam só tipo, plataforma e período */}
      <div className="flex flex-wrap items-center gap-1.5">
        <FilterChip active={typeFilter === "principal"} onClick={() => onToggleType("principal")}>
          Principal
        </FilterChip>
        <FilterChip active={typeFilter === "secondary"} onClick={() => onToggleType("secondary")}>
          Secundária
        </FilterChip>

        <span className="mx-1.5 h-5 w-px bg-border" />

        <FilterChip active={platformFilter === "youtube"} onClick={() => onTogglePlatform("youtube")} icon={<Music />}>
          YouTube
        </FilterChip>
        <FilterChip active={platformFilter === "spotify"} onClick={() => onTogglePlatform("spotify")} icon={<SpotifyIcon />}>
          Spotify
        </FilterChip>

        <span className="mx-1.5 h-5 w-px bg-border" />

        <PeriodFilter
          value={dateFilter}
          customFrom={customFrom}
          customTo={customTo}
          onValueChange={onDateFilterChange}
          onCustomFromChange={onCustomFromChange}
          onCustomToChange={onCustomToChange}
          className="min-w-48"
        />
      </div>
    </div>
  );
}

/** Cards de resumo da biblioteca. Contagens por operador refletem só a página carregada. */
export function LibraryStatCards({
  stats,
  pageOnly,
  loading,
}: {
  stats: { operators: number; withPlaylists: number; totalTracks: number; failedImports: number };
  pageOnly: boolean;
  loading: boolean;
}) {
  const pageHint = pageOnly ? "Nesta página" : undefined;
  return (
    <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard icon={<Users className="h-5 w-5" />} iconClassName="bg-primary/10 text-primary" label="Operadores" value={stats.operators} loading={loading} />
      <StatCard icon={<Library className="h-5 w-5" />} iconClassName="bg-secondary/10 text-secondary" label="Com playlists" value={stats.withPlaylists} hint={pageHint} loading={loading} />
      <StatCard icon={<Music className="h-5 w-5" />} iconClassName="bg-success/25 text-success-foreground" label="Músicas importadas" value={stats.totalTracks} hint={pageHint} loading={loading} />
      <StatCard icon={<AlertTriangle className="h-5 w-5" />} iconClassName="bg-destructive/10 text-destructive" label="Importações com erro" value={stats.failedImports} hint={pageHint} loading={loading} />
    </div>
  );
}
