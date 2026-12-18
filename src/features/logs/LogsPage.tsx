import { errorMessage } from "@/lib/errors";
import type { ReactNode } from "react";
import { useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, RotateCw, ScrollText, Music, Radio, Activity, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ExportCsvButton, StatCard, StatusBadge, EmptyState, ErrorState, RetryButton, PaginationFooter } from "@/components/shared";
import type { CsvColumn } from "@/lib/csv";
import { useDebounce } from "@/hooks/useDebounce";
import { useUrlFilterState, useUrlFilterPatch } from "@/hooks/useUrlFilterState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  countLogLevels,
  fetchLogs,
  categoryLabel,
  fmtLogDate,
  fmtLogRelative,
  LOG_CATEGORIES,
  LOG_LEVELS,
  type LogCursor,
  type LogEntry,
  type LogCategory,
  type LogLevel,
} from "./queries";

const LEVEL_META: Record<LogLevel, { label: string; tone: "neutral" | "warning" | "danger" }> = {
  info: { label: "Info", tone: "neutral" },
  warning: { label: "Aviso", tone: "warning" },
  error: { label: "Erro", tone: "danger" },
};

const CATEGORY_ICON: Record<LogCategory, ReactNode> = {
  sessao: <Radio className="h-3.5 w-3.5 text-muted-foreground" />,
  status: <Activity className="h-3.5 w-3.5 text-muted-foreground" />,
  importacao: <Music className="h-3.5 w-3.5 text-muted-foreground" />,
  evento: <Info className="h-3.5 w-3.5 text-muted-foreground" />,
};

const LOG_EXPORT_COLUMNS: CsvColumn<LogEntry>[] = [
  { header: "data", value: (row) => row.occurred_at },
  { header: "categoria", value: (row) => categoryLabel(row.category) },
  { header: "nivel", value: (row) => LEVEL_META[row.level].label },
  { header: "operador", value: (row) => row.actor },
  { header: "titulo", value: (row) => row.title },
  { header: "detalhe", value: (row) => row.detail },
];

export function LogsPage() {
  const patchFilters = useUrlFilterPatch();
  const qc = useQueryClient();
  const [search, setSearch] = useUrlFilterState("q", "");
  const [actor, setActor] = useUrlFilterState("actor", "");
  const [category, setCategory] = useUrlFilterState<LogCategory | "all">("category", "all");
  const [level, setLevel] = useUrlFilterState<LogLevel | "all">("level", "all");
  const [dateFrom, setDateFrom] = useUrlFilterState("from", "");
  const [dateTo, setDateTo] = useUrlFilterState("to", "");
  const [pageSize, setPageSize] = useState(25);
  const debouncedSearch = useDebounce(search, 350);
  const debouncedActor = useDebounce(actor, 350);

  const filterKey = [debouncedSearch, debouncedActor, category, level, dateFrom, dateTo, pageSize].join("\u0000");
  // Uma posição por página já aberta; trocar de filtro recomeça a lista.
  const [position, setPosition] = useState(() => ({ filterKey, until: new Date().toISOString(), cursors: [{}] as LogCursor[] }));
  const restart = () => setPosition({ filterKey, until: new Date().toISOString(), cursors: [{}] });
  if (position.filterKey !== filterKey) restart();
  const page = position.cursors.length;

  const filters = {
    pageSize,
    search: debouncedSearch,
    actor: debouncedActor,
    category,
    level,
    dateFrom,
    dateTo,
    until: position.until,
  };
  const { data, isLoading, isError, error, isFetching } = useQuery({
    queryKey: ["logs", "page", position],
    queryFn: () => fetchLogs({ ...filters, cursor: position.cursors[position.cursors.length - 1] }),
    staleTime: 20_000,
    placeholderData: keepPreviousData,
  });
  const levels = useQuery({
    queryKey: ["logs", "levels", debouncedSearch, debouncedActor, category, dateFrom, dateTo, position.until],
    queryFn: () => countLogLevels({ ...filters, level: "all" }),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });

  const changePage = (target: number) => {
    if (target < page) setPosition((current) => ({ ...current, cursors: current.cursors.slice(0, target) }));
    else if (target > page && data) setPosition((current) => ({ ...current, cursors: [...current.cursors, data.next] }));
  };
  // Exporta em sequência, continuando de onde o lote anterior parou.
  const exportPage = () => {
    let cursor: LogCursor = {};
    return async (_page: number, size: number) => {
      const result = await fetchLogs({ ...filters, pageSize: size, cursor });
      cursor = result.next;
      return result;
    };
  };

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const hasFilters =
    Boolean(debouncedSearch.trim()) ||
    Boolean(debouncedActor.trim()) ||
    category !== "all" ||
    level !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const clearFilters = () => {
    patchFilters({ q: null, actor: null, category: null, level: null, from: null, to: null });
  };

  const refresh = () => {
    restart();
    void qc.invalidateQueries({ queryKey: ["logs"] });
  };

  return (
    <>
      <PageHeader
        title="Logs do sistema"
        description="Entradas e saídas do app, mudanças de status, importações e atendimentos, do mais novo para o mais antigo."
        action={
          <>
            <ExportCsvButton filename="logs-filtrados" rows={rows} columns={LOG_EXPORT_COLUMNS} fetchPage={exportPage()} />
            <Button variant="outline" size="sm" onClick={refresh} disabled={isFetching}>
              <RotateCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
              Atualizar
            </Button>
          </>
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {(["error", "warning", "info"] as const).map((item) => (
          <StatCard
            key={item}
            label={{ error: "Erros", warning: "Avisos", info: "Informações" }[item]}
            value={(levels.data?.[item] ?? 0).toLocaleString("pt-BR")}
            loading={levels.isLoading}
            active={level === item}
            onClick={() => setLevel(level === item ? "all" : item)}
          />
        ))}
      </div>

      <div className="sticky top-0 z-20 mb-4 flex flex-wrap items-center gap-2.5 border-b border-border bg-card py-3">
        <div className="relative w-full max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-global-search
            placeholder="Buscar por motivo, evento ou erro"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-10 rounded-lg pl-9"
          />
        </div>

        <div className="relative w-full max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Nome do operador"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            className="h-10 rounded-lg pl-9"
          />
        </div>

        <Select value={category} onValueChange={(value) => setCategory(value as LogCategory | "all")}>
          <SelectTrigger className="h-10 w-[190px] rounded-lg">
            <SelectValue placeholder="Tipo/evento" />
          </SelectTrigger>
          <SelectContent>
            {LOG_CATEGORIES.map((c) => (
              <SelectItem key={c.value} value={c.value}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={level} onValueChange={(value) => setLevel(value as LogLevel | "all")}>
          <SelectTrigger className="h-10 w-[170px] rounded-lg">
            <SelectValue placeholder="Severidade" />
          </SelectTrigger>
          <SelectContent>
            {LOG_LEVELS.map((l) => (
              <SelectItem key={l.value} value={l.value}>
                {l.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="h-10 w-[150px] rounded-lg"
          aria-label="Data inicial"
        />
        <Input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="h-10 w-[150px] rounded-lg"
          aria-label="Data final"
        />

        {hasFilters && (
          <Button variant="outline" onClick={clearFilters}>
            Limpar filtros
          </Button>
        )}

        {data && <span className="ml-auto text-sm text-muted-foreground">{total.toLocaleString("pt-BR")} registros</span>}
      </div>

      {isError ? (
        <Card className="shadow-sm">
          <ErrorState
            title="Não foi possível carregar os logs."
            description={errorMessage(error)}
            action={<RetryButton onClick={refresh} disabled={isFetching} />}
          />
        </Card>
      ) : (
        <Card className="overflow-hidden shadow-sm">
          <div className="max-h-[620px] overflow-auto">
            <Table className="min-w-[760px]">
              <TableHeader className="sticky top-0 z-10 bg-card">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-[130px]">Quando</TableHead>
                  <TableHead className="w-[140px]">Categoria</TableHead>
                  <TableHead>Descrição</TableHead>
                  <TableHead className="w-[110px]">Nível</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading &&
                  Array.from({ length: 8 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell colSpan={4}>
                        <Skeleton className="h-6 w-full" />
                      </TableCell>
                    </TableRow>
                  ))}

                {!isLoading && rows.length === 0 && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={4}>
                      <EmptyState
                        icon={<ScrollText className="h-6 w-6" />}
                        title="Nenhum registro encontrado."
                        description={
                          hasFilters
                            ? "Ajuste ou limpe os filtros para ampliar a busca."
                            : "Aguarde novos eventos da operação."
                        }
                        action={
                          hasFilters ? (
                            <Button variant="outline" size="sm" onClick={clearFilters}>
                              Limpar filtros
                            </Button>
                          ) : undefined
                        }
                      />
                    </TableCell>
                  </TableRow>
                )}

                {!isLoading &&
                  rows.map((l: LogEntry) => (
                    <TableRow key={l.id}>
                      <TableCell className="align-top text-muted-foreground" title={fmtLogDate(l.occurred_at)}>
                        <span className="text-sm">{fmtLogRelative(l.occurred_at)}</span>
                      </TableCell>
                      <TableCell className="align-top">
                        <span className="inline-flex items-center gap-1.5 text-sm">
                          {CATEGORY_ICON[l.category]}
                          {categoryLabel(l.category)}
                        </span>
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="text-sm font-medium text-foreground">{l.title}</div>
                        {l.detail && <div className="mt-0.5 text-xs text-muted-foreground">{l.detail}</div>}
                      </TableCell>
                      <TableCell className="align-top">
                        <StatusBadge tone={LEVEL_META[l.level].tone} label={LEVEL_META[l.level].label} dot={false} />
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}

      {!isError && (
        <PaginationFooter
          page={page}
          pageSize={pageSize}
          total={total}
          isLoading={isLoading || isFetching}
          onPageChange={changePage}
          onPageSizeChange={setPageSize}
        />
      )}
    </>
  );
}
