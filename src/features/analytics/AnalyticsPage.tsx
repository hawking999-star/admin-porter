import { useMemo, useState, type ReactNode } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3, Download, Loader2, RotateCcw, RotateCw } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmptyState, ErrorState, PeriodFilter, RetryButton, StatCard, StatusBreakdown } from "@/components/shared";
import { csvLine, downloadCsvLines } from "@/lib/csv";
import { cn } from "@/lib/utils";
import { todayInput, type PeriodPreset } from "@/lib/period";
import { useUrlFilterPatch, useUrlFilterState } from "@/hooks/useUrlFilterState";
import { errorMessage } from "@/lib/errors";
import { resetStatistics, type StatisticsResetCategory } from "@/lib/statistics";
import { unitLabel } from "@/lib/unit-label";
import {
  buildPeriodRange,
  fetchAnalyticsDashboard,
  formatBucket,
  formatDateTime,
  formatPercent,
  formatSeconds,
  type AnalyticsDashboard,
  type AnalyticsMetrics,
  type ShiftFilter,
} from "./queries";

const TOP_LIST_LIMIT = 5;
const RESET_OPTIONS: Array<{ value: StatisticsResetCategory; label: string; description: string }> = [
  { value: "sessions", label: "Sessões e tempos", description: "Sessões, tempo online, ocioso e em atendimento." },
  { value: "calls", label: "Ligações atendidas", description: "Contagem de ligações atendidas pelos Operadores." },
  { value: "challenges", label: "Desafios", description: "Recebidos, respondidos, aproveitamento e ranking." },
  { value: "attention", label: "Atenção operacional", description: "Ocorrências de ociosidade e bloqueios." },
];

const METRICS = [
  { key: "online_seconds", label: "Conectado", color: "var(--status-online)" },
  { key: "call_seconds", label: "Em atendimento", color: "var(--status-call)" },
  { key: "idle_seconds", label: "Ocioso", color: "var(--status-idle)" },
] as const;
type TimeMetric = (typeof METRICS)[number]["key"];

function isHourly(points: AnalyticsDashboard["timeseries"]) {
  return points.length > 1 && Date.parse(points[1].bucket_start) - Date.parse(points[0].bucket_start) < 86_400_000;
}

function rowUnit(row: { unit_name: string | null; unit_city?: string | null; unit_state?: string | null; unit_code?: string | null }) {
  return unitLabel({ name: row.unit_name, city: row.unit_city, state: row.unit_state, code: row.unit_code });
}

function exportReport(data: AnalyticsDashboard) {
  const hourly = isHourly(data.timeseries);
  downloadCsvLines(`relatorio-porter-music-${todayInput()}`, [
    csvLine(["Resumo"]),
    csvLine(["Métrica", "Valor"]),
    ...metricCards(data.metrics).map((metric) => csvLine([metric.label, metric.value])),
    "",
    csvLine(["Tempo por período"]),
    csvLine(["Período", "Sessões", ...METRICS.map((metric) => metric.label)]),
    ...data.timeseries.map((point) => csvLine([formatBucket(point.bucket_start, hourly), point.sessions, ...METRICS.map((metric) => formatSeconds(point[metric.key]))])),
    "",
    csvLine(["Condomínios"]),
    csvLine(["Condomínio", "Operadores ativos", "Sessões", "Tempo conectado", "Tempo ocioso", "Tempo em atendimento", "Desafios respondidos", "Taxa de acerto"]),
    ...data.condominiums.map((row) => csvLine([row.unit_name, row.active_operators, row.sessions, formatSeconds(row.online_seconds), formatSeconds(row.idle_seconds), formatSeconds(row.call_seconds), row.challenges_answered, formatPercent(row.challenge_accuracy_rate)])),
    "",
    csvLine(["Melhores em desafios"]),
    csvLine(["Operador", "Condomínio", "Respondidos", "Acertos", "Aproveitamento", "Último desafio"]),
    ...data.ranking.rows.map((row) => csvLine([row.operator_name, rowUnit(row), row.challenges_answered, row.challenges_correct, formatPercent(row.challenge_accuracy_rate), formatDateTime(row.last_challenge_at)])),
    "",
    csvLine(["Mais ociosos"]),
    csvLine(["Operador", "Condomínio", "Tempo ocioso", "Desafios não respondidos a tempo", "Última vez"]),
    ...data.attention_ranking.idle.map((row) => csvLine([row.operator_name, rowUnit(row), formatSeconds(row.idle_seconds), row.idle_events, formatDateTime(row.last_idle_at)])),
    "",
    csvLine(["Mais bloqueados"]),
    csvLine(["Operador", "Condomínio", "Bloqueios", "Tempo bloqueado", "Último bloqueio"]),
    ...data.attention_ranking.blocked.map((row) => csvLine([row.operator_name, rowUnit(row), row.block_count, formatSeconds(row.blocked_seconds), formatDateTime(row.last_block_at)])),
  ]);
}

function metricCards(metrics: AnalyticsMetrics) {
  return [
    { label: "Operadores que trabalharam", value: metrics.active_operators },
    { label: "Sessões", value: metrics.total_sessions.toLocaleString("pt-BR") },
    { label: "Tempo conectado", value: formatSeconds(metrics.online_seconds) },
    { label: "Tempo em atendimento", value: formatSeconds(metrics.call_seconds) },
    { label: "Ligações atendidas", value: metrics.answered_calls.toLocaleString("pt-BR") },
    { label: "Tempo ocioso", value: formatSeconds(metrics.idle_seconds) },
    {
      label: "Desafios respondidos",
      value: formatPercent(metrics.challenge_response_rate),
      hint: metrics.challenges_received ? `${metrics.challenges_answered} de ${metrics.challenges_received}` : "Nenhum desafio no período",
    },
    {
      label: "Acertos nos desafios",
      value: formatPercent(metrics.challenge_accuracy_rate),
      hint: metrics.challenges_answered ? "Entre os respondidos" : "Nenhuma resposta no período",
    },
  ];
}

function TimeChart({ points }: { points: AnalyticsDashboard["timeseries"] }) {
  const [metricKey, setMetricKey] = useState<TimeMetric>("online_seconds");
  const metric = METRICS.find((item) => item.key === metricKey) ?? METRICS[0];
  const hourly = isHourly(points);
  const chartData = points.map((point) => ({ label: formatBucket(point.bucket_start, hourly), hours: point[metricKey] / 3600 }));
  const empty = chartData.every((point) => point.hours === 0);

  return (
    <section className="min-w-0" aria-labelledby="tempo-titulo">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="tempo-titulo" className="text-lg font-semibold text-foreground">Horas por {hourly ? "hora" : "dia"}</h2>
        <div className="flex gap-1" role="group" aria-label="Escolher o tempo do gráfico">
          {METRICS.map((item) => (
            <Button key={item.key} size="sm" variant={item.key === metricKey ? "secondary" : "ghost"} aria-pressed={item.key === metricKey} onClick={() => setMetricKey(item.key)}>
              {item.label}
            </Button>
          ))}
        </div>
      </div>
      {empty ? (
        <p className="flex h-[280px] items-center justify-center text-sm text-muted-foreground">Nenhum tempo registrado com esses filtros.</p>
      ) : (
        <div className="mt-4 h-[280px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ left: 0, right: 0, top: 8, bottom: 0 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={{ stroke: "var(--input)" }} minTickGap={24} />
              <YAxis width={44} tick={{ fontSize: 12, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickFormatter={(value) => `${Number(value).toLocaleString("pt-BR")} h`} />
              <Tooltip
                cursor={{ fill: "var(--muted)" }}
                contentStyle={{ borderRadius: 8, border: "1px solid var(--border)", fontSize: 13, boxShadow: "none" }}
                itemStyle={{ color: "var(--foreground)" }}
                formatter={(value) => [formatSeconds(Number(value) * 3600), metric.label]}
              />
              <Bar dataKey="hours" name={metric.label} fill={metric.color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

/** Tabela de ranking do relatório: primeira coluna é o nome, as demais são números. */
function ReportTable({ columns, rows }: { columns: string[]; rows: Array<{ id: string; cells: ReactNode[] }> }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            {columns.map((column) => <th key={column} scope="col" className="py-2 pr-4 font-normal">{column}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-border last:border-0">
              {row.cells.map((cell, index) => (
                <td key={columns[index]} className={index === 0 ? "py-2.5 pr-4 font-medium text-foreground" : "py-2.5 pr-4 text-foreground"}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReportSection({ title, description, action, children }: { title: string; description: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-10">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function AnalyticsPage() {
  const queryClient = useQueryClient();
  const patchFilters = useUrlFilterPatch();
  const [period, setPeriod] = useUrlFilterState<PeriodPreset>("period", "7d", ["7d", "30d", "90d", "custom"]);
  const [customFrom, setCustomFrom] = useUrlFilterState("from", todayInput());
  const [customTo, setCustomTo] = useUrlFilterState("to", todayInput());
  const [unitId] = useUrlFilterState("unit", "all");
  const [operatorId, setOperatorId] = useUrlFilterState("operator", "all");
  const [shift, setShift] = useUrlFilterState<ShiftFilter>("shift", "all");
  const [attentionMode, setAttentionMode] = useState<"idle" | "blocked">("idle");
  const [resetOpen, setResetOpen] = useState(false);
  const [resetCategories, setResetCategories] = useState<StatisticsResetCategory[]>(
    RESET_OPTIONS.map((option) => option.value),
  );

  const resetMutation = useMutation({
    mutationFn: (categories: StatisticsResetCategory[]) => resetStatistics(categories),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["analytics-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["overview"] }),
      ]);
      setResetOpen(false);
      toast.success("Estatísticas selecionadas zeradas. O histórico foi preservado para auditoria.");
    },
    onError: (error) => toast.error(errorMessage(error, "Não foi possível zerar as estatísticas.")),
  });

  const query = useQuery({
    queryKey: ["analytics-dashboard", period, customFrom, customTo, unitId, operatorId, shift],
    queryFn: () => {
      const currentRange = buildPeriodRange(period, customFrom, customTo);
      return fetchAnalyticsDashboard({
        startAt: currentRange.startAt,
        endAt: currentRange.endAt,
        unitId,
        operatorId,
        shift,
        rankingPage: 1,
        rankingPageSize: TOP_LIST_LIMIT,
      });
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    placeholderData: keepPreviousData,
  });

  const data = query.data;
  const hasAnyOperationalData = Boolean(
    data &&
      (data.metrics.total_sessions > 0 ||
        data.metrics.online_seconds > 0 ||
        data.condominiums.some((row) => row.sessions > 0) ||
        data.ranking.rows.some((row) => row.challenges_answered > 0)),
  );
  const units = data?.filter_options.units ?? [];
  const operators = data?.filter_options.operators.filter((op) => unitId === "all" || op.unit_id === unitId) ?? [];
  const shifts = data?.filter_options.shifts ?? [];
  const selectedUnitName = units.find((unit) => unit.id === unitId)?.name;
  const topCondominiums = useMemo(() => {
    return [...(data?.condominiums ?? [])]
      .sort((a, b) => {
        return (
          b.sessions - a.sessions ||
          b.online_seconds - a.online_seconds ||
          b.active_operators - a.active_operators ||
          a.unit_name.localeCompare(b.unit_name, "pt-BR")
        );
      })
      .slice(0, TOP_LIST_LIMIT);
  }, [data?.condominiums]);
  const operatorRankingDescription =
    `Os cinco maiores aproveitamentos${unitId === "all" ? "" : ` em ${selectedUnitName ?? "condomínio selecionado"}`}. No empate, vence quem respondeu mais.`;
  const attentionRows = data?.attention_ranking[attentionMode] ?? [];

  return (
    <>
      <PageHeader
        title="Relatórios"
        description={
          data?.statistics_reset_at
            ? `Sessões, atendimentos e desafios do período. Contagem iniciada em ${formatDateTime(data.statistics_reset_at)}.`
            : "Sessões, atendimentos e desafios do período. O tempo conectado conta só até o último sinal do app."
        }
        action={
          <>
            <Button variant="ghost" size="sm" disabled={resetMutation.isPending} onClick={() => setResetOpen(true)}>
              {resetMutation.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />}
              Zerar estatísticas
            </Button>
            <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}>
              <RotateCw className={cn(query.isFetching && "animate-spin")} />
              Atualizar
            </Button>
            <Button size="sm" onClick={() => data && exportReport(data)} disabled={!data || query.isFetching}>
              <Download />
              Exportar CSV
            </Button>
          </>
        }
      />

      <Dialog open={resetOpen} onOpenChange={(open) => !resetMutation.isPending && setResetOpen(open)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Escolha quais estatísticas zerar</DialogTitle>
            <DialogDescription>
              O reset é não destrutivo: os relatórios passam a contar a partir de agora e o histórico permanece na Auditoria. Condomínios e usuários nunca são alterados.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            {RESET_OPTIONS.map((option) => {
              const checked = resetCategories.includes(option.value);
              return (
                <label key={option.value} className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 hover:bg-muted/40">
                  <Checkbox
                    checked={checked}
                    onCheckedChange={(next) => {
                      setResetCategories((current) =>
                        next ? [...new Set([...current, option.value])] : current.filter((value) => value !== option.value),
                      );
                    }}
                    aria-label={`Zerar ${option.label}`}
                  />
                  <span>
                    <span className="block text-sm font-semibold">{option.label}</span>
                    <span className="block text-xs text-muted-foreground">{option.description}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetOpen(false)} disabled={resetMutation.isPending}>Cancelar</Button>
            <Button
              variant="destructive"
              disabled={!resetCategories.length || resetMutation.isPending}
              onClick={() => resetMutation.mutate(resetCategories)}
            >
              {resetMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              Zerar selecionadas
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <div className="z-20 mb-6 border-b border-border bg-card py-3 sm:sticky sm:top-0">
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            <PeriodFilter
              value={period}
              customFrom={customFrom}
              customTo={customTo}
              onValueChange={setPeriod}
              onCustomFromChange={setCustomFrom}
              onCustomToChange={setCustomTo}
            />

            <Select
              value={unitId}
              // Trocar de condomínio desfaz um Operador que não pertence a ele, senão tudo aparecia zerado.
              onValueChange={(value) => patchFilters({ unit: value === "all" ? null : value, operator: null })}
            >
              <SelectTrigger className="h-10 rounded-lg">
                <SelectValue placeholder="Condomínio" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os condomínios</SelectItem>
                {units.map((unit) => (
                  <SelectItem key={unit.id} value={unit.id}>
                    {unit.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={operatorId} onValueChange={setOperatorId}>
              <SelectTrigger className="h-10 rounded-lg">
                <SelectValue placeholder="Operador" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os Operadores</SelectItem>
                {operators.map((operator) => (
                  <SelectItem key={operator.id} value={operator.id}>
                    {operator.registered_name ?? "Operador sem nome cadastral"}
                    {operator.username ? ` · @${operator.username}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select value={shift} onValueChange={(value) => setShift(value as ShiftFilter)}>
              <SelectTrigger className="h-10 rounded-lg">
                <SelectValue placeholder="Turno" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os turnos</SelectItem>
                <SelectItem value="day">Diurno</SelectItem>
                <SelectItem value="night">Noturno</SelectItem>
                <SelectItem value="other">Outro</SelectItem>
                {shifts
                  .filter((option) => !["day", "night", "other"].includes(option.value))
                  .map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
      </div>

      {query.isError ? (
        <ErrorState
          title="Não foi possível carregar os relatórios."
          description={errorMessage(query.error)}
          action={<RetryButton onClick={() => query.refetch()} disabled={query.isFetching} />}
        />
      ) : query.isLoading || !data ? (
        <ReportSkeleton />
      ) : (
        <div className={cn(query.isPlaceholderData && "opacity-60")} aria-busy={query.isFetching}>
          <div className="mb-8 grid grid-cols-2 gap-3 xl:grid-cols-4">
            {metricCards(data.metrics).map((card) => <StatCard key={card.label} label={card.label} value={card.value} hint={card.hint} />)}
          </div>

          {!hasAnyOperationalData && (
            <EmptyState
              icon={<BarChart3 className="h-6 w-6" />}
              title="Ninguém trabalhou nesse período."
              description="Escolha um período maior ou limpe os filtros de condomínio, operador e turno."
            />
          )}

          <div className="grid gap-10 xl:grid-cols-[minmax(0,1.9fr)_minmax(280px,1fr)]">
            <TimeChart points={data.timeseries} />
            <section aria-labelledby="status-titulo">
              <h2 id="status-titulo" className="mb-4 text-lg font-semibold text-foreground">Agora</h2>
              <StatusBreakdown items={data.status_breakdown} />
            </section>
          </div>

          <ReportSection title="Condomínios com mais uso" description="Os cinco com mais sessões e tempo conectado.">
            {topCondominiums.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">Nenhum condomínio com dados nesses filtros.</p>
            ) : (
              <ReportTable
                columns={["Condomínio", "Operadores", "Sessões", "Conectado", "Ocioso", "Em atendimento", "Desafios respondidos", "Acertos"]}
                rows={topCondominiums.map((row) => ({
                  id: row.unit_id,
                  cells: [row.unit_name, row.active_operators, row.sessions, formatSeconds(row.online_seconds), formatSeconds(row.idle_seconds), formatSeconds(row.call_seconds), row.challenges_answered, formatPercent(row.challenge_accuracy_rate)],
                }))}
              />
            )}
          </ReportSection>

          <ReportSection title="Melhores em desafios" description={operatorRankingDescription}>
            {data.ranking.rows.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">Nenhum desafio respondido nesses filtros.</p>
            ) : (
              <ReportTable
                columns={["Operador", "Condomínio", "Respondidos", "Acertos", "Aproveitamento", "Último desafio"]}
                rows={data.ranking.rows.map((row) => ({
                  id: row.operator_id,
                  cells: [row.operator_name, rowUnit(row), row.challenges_answered, row.challenges_correct, formatPercent(row.challenge_accuracy_rate), formatDateTime(row.last_challenge_at)],
                }))}
              />
            )}
          </ReportSection>

          <ReportSection
            title="Pontos de atenção"
            description={attentionMode === "idle" ? "Quem somou mais tempo ocioso." : "Quem recebeu mais bloqueios."}
            action={
              <div className="flex gap-1" role="group" aria-label="Alternar ranking de atenção">
                <Button size="sm" variant={attentionMode === "idle" ? "secondary" : "ghost"} aria-pressed={attentionMode === "idle"} onClick={() => setAttentionMode("idle")}>Mais ociosos</Button>
                <Button size="sm" variant={attentionMode === "blocked" ? "secondary" : "ghost"} aria-pressed={attentionMode === "blocked"} onClick={() => setAttentionMode("blocked")}>Mais bloqueados</Button>
              </div>
            }
          >
            {attentionRows.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">{attentionMode === "idle" ? "Ninguém ficou ocioso nesses filtros." : "Nenhum bloqueio nesses filtros."}</p>
            ) : (
              <ReportTable
                columns={attentionMode === "idle"
                  ? ["Operador", "Condomínio", "Tempo ocioso", "Desafios perdidos", "Última vez"]
                  : ["Operador", "Condomínio", "Bloqueios", "Tempo bloqueado", "Última vez"]}
                rows={attentionRows.map((row) => ({
                  id: row.operator_id,
                  cells: attentionMode === "idle"
                    ? [row.operator_name, rowUnit(row), formatSeconds(row.idle_seconds), row.idle_events, formatDateTime(row.last_idle_at)]
                    : [row.operator_name, rowUnit(row), row.block_count, formatSeconds(row.blocked_seconds), formatDateTime(row.last_block_at)],
                }))}
              />
            )}
          </ReportSection>
        </div>
      )}
    </>
  );
}

function ReportSkeleton() {
  return (
    <div aria-busy="true" aria-label="Carregando relatórios">
      <div className="mb-8 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {Array.from({ length: 8 }).map((_, index) => <Skeleton key={index} className="h-[92px]" />)}
      </div>
      <Skeleton className="h-[320px]" />
    </div>
  );
}
