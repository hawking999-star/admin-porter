import { supabase } from "@/lib/supabase";

/* ========================================================================== *
 * Logs — feed de diagnóstico da operação (dados reais do Supabase).
 * Une: mudanças de status, sessões, importações de músicas e eventos.
 * Todas as leituras dependem das policies is_admin() já existentes.
 * ========================================================================== */

export type LogLevel = "info" | "warning" | "error";
export type LogCategory = "sessao" | "status" | "importacao" | "evento";

export type LogEntry = {
  id: string;
  category: LogCategory;
  level: LogLevel;
  occurred_at: string;
  actor: string | null;
  title: string;
  detail: string | null;
};

export type LogFilters = {
  pageSize: number;
  /** Quantas linhas de cada fonte as páginas anteriores já mostraram. */
  cursor?: LogCursor;
  /** Momento em que a lista foi aberta. */
  until?: string;
  search?: string;
  category?: LogCategory | "all";
  level?: LogLevel | "all";
  actor?: string;
  dateFrom?: string;
  dateTo?: string;
};

export type LogPage = {
  rows: LogEntry[];
  total: number;
  next: LogCursor;
};

export const LOG_CATEGORIES: { value: LogCategory | "all"; label: string }[] = [
  { value: "all", label: "Todas as categorias" },
  { value: "sessao", label: "Sessões" },
  { value: "status", label: "Status" },
  { value: "importacao", label: "Importações" },
  { value: "evento", label: "Eventos" },
];

export const LOG_LEVELS: { value: LogLevel | "all"; label: string }[] = [
  { value: "all", label: "Todos os níveis" },
  { value: "info", label: "Informação" },
  { value: "warning", label: "Aviso" },
  { value: "error", label: "Erro" },
];

const CATEGORY_PT: Record<LogCategory, string> = {
  sessao: "Sessão",
  status: "Status",
  importacao: "Importação",
  evento: "Evento",
};

export function categoryLabel(c: LogCategory): string {
  return CATEGORY_PT[c] ?? c;
}

/* ------------------------------- Helpers --------------------------------- */

const OP_STATUS_PT: Record<string, string> = {
  active: "Online",
  idle: "Ocioso",
  in_call: "Em atendimento",
  blocked: "Bloqueado",
  outside_shift: "Fora do turno",
  offline: "Offline",
};

function statusPT(s: string | null): string {
  return s ? OP_STATUS_PT[s] ?? s : "—";
}

function nameCap(n: string | null | undefined): string {
  if (!n) return "Operador";
  return n
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function fmtLogDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function fmtLogRelative(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return "agora";
  if (mins < 60) return `há ${mins} min`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `há ${h}h`;
  const d = Math.floor(h / 24);
  return `há ${d}d`;
}

const EVENT_PT: Record<string, string> = {
  "admin_operator_playlists_cleared": "Playlists do operador limpas pelo painel",
  "call.admin_forced_end": "Atendimento destravado pelo painel",
  "call.started": "Atendimento iniciado",
  "call.ended": "Atendimento encerrado",
  "session.started": "Sessão iniciada",
  "session.ended": "Sessão encerrada",
  "session.revoked": "Sessão encerrada à força",
  "playlist_changed": "Playlist alterada",
  "playlist_share_code_generated": "Código de compartilhamento gerado",
  "playlist_share_redeemed": "Playlist compartilhada recebida",
  "superadmin_playlist_copied": "Playlist copiada por superadministrador",
  "playlist.submitted": "Playlist enviada",
  "playlist.approved": "Playlist aprovada",
  "playlist.rejected": "Playlist rejeitada",
  "device.registered": "Dispositivo registrado",
  "operator.blocked": "Operador bloqueado",
};

const REASON_PT: Record<string, string> = {
  admin_audio_catalog_refresh: "Atualização do catálogo de áudio",
  admin_stuck_call_recovery: "Atendimento destravado pelo painel",
  app_return: "Retorno pelo app",
  blocked: "Bloqueio operacional",
  call_finished: "Atendimento encerrado",
  call_started: "Atendimento iniciado",
  challenge_abandoned: "Desafio abandonado",
  challenge_block_finished: "Fim do bloqueio de desafio",
  challenge_expired: "Desafio não respondido a tempo",
  challenge_idle_return: "Voltou da ociosidade",
  challenge_incorrect: "Resposta errada no desafio",
  challenge_outside_shift: "Fora do turno",
  challenge_state_synced: "Estado do desafio sincronizado",
  cleanup_test: "Limpeza de teste",
  diagnostic_probe_complete: "Diagnóstico concluído",
  duplicate_session: "Sessão duplicada",
  expired: "Sessão expirada",
  idle_timeout: "Tempo ocioso excedido",
  logout: "Logout",
  manual: "Ação manual",
  operator_logout: "Saída pelo app",
  outside_shift: "Fora do turno",
  outside_shift_reconciled: "Fora do turno",
  reconcile: "Sincronização com o app",
  session_expired: "Sessão vencida",
  session_start: "Entrada no app",
  superseded_by_new_login: "Novo login em outro computador",
  replaced_by_new_session: "Substituída por nova sessão",
  takeover: "Sessão assumida em outro dispositivo",
  timeout: "Tempo limite excedido",
};

const SOURCE_PT: Record<string, string> = {
  admin: "Painel administrativo",
  admin_panel: "Painel administrativo",
  app: "App do operador",
  backend: "Servidor",
  challenge_backend: "Desafios",
  microsip: "Telefone (MicroSIP)",
  reconcile: "Reconciliação automática",
  system: "Sistema",
  worker: "Worker de importação",
};

function labelFromRegistry(value: string | null | undefined, registry: Record<string, string>): string | null {
  if (!value) return null;
  const normalized = value.toLowerCase();
  return registry[normalized] ?? null;
}

function eventLabel(value: string): string {
  return labelFromRegistry(value, EVENT_PT) ?? "Evento operacional";
}

function reasonLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return labelFromRegistry(value, REASON_PT) ?? "Motivo operacional";
}

function sourceLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  return labelFromRegistry(value, SOURCE_PT) ?? "Origem operacional";
}

/* -------------------------------- Query ---------------------------------- *
 * Cada fonte é lida em ordem do mais novo para o mais antigo. A posição guarda
 * quantas linhas de cada fonte já apareceram, então juntar as listas não pula
 * nem repete registros, qualquer que seja a página.
 * ------------------------------------------------------------------------- */

type SourceKey = "status" | "session_start" | "session_end" | "session_expired" | "import" | "event";
export type LogCursor = Partial<Record<SourceKey, number>>;

type LogSource = {
  key: SourceKey;
  category: LogCategory;
  table: string;
  column: string;
  select: string;
  /** Tabela onde ficam os nomes do Operador, para o filtro por pessoa. */
  operatorTable: string;
  /** Restringe ao nível; devolve null quando a fonte nunca gera aquele nível. */
  level: (query: any, level: LogLevel) => any | null;
  base?: (query: any) => any;
  /** Colunas com códigos internos e suas traduções, para buscar em português. */
  codes: Array<[column: string, registry: Record<string, string>]>;
  text?: string[];
  map: (row: any) => LogEntry;
};

const operator = "operators!inner(display_name, registered_name)";
const who = (row: any) => nameCap(row.operators?.registered_name ?? row.operators?.display_name);
const reasonDetail = (code: string | null | undefined) => (code ? `Motivo: ${reasonLabel(code)}` : null);
const WARNING_EVENTS = ["call.admin_forced_end", "session.revoked"];

const IMPORT_STATUS_PT: Record<string, string> = {
  queued: "Importação na fila",
  running: "Importação em andamento",
  done: "Importação concluída",
  partial: "Importação parcial",
  error: "Falha na importação",
};

const SOURCES: LogSource[] = [
  {
    key: "status",
    category: "status",
    table: "operator_status_history",
    column: "occurred_at",
    select: `id, from_status, to_status, reason_code, source, occurred_at, ${operator}`,
    operatorTable: "operators",
    level: (query, level) =>
      level === "error" ? null : level === "warning" ? query.eq("to_status", "blocked") : query.neq("to_status", "blocked"),
    codes: [["to_status", OP_STATUS_PT], ["reason_code", REASON_PT], ["source", SOURCE_PT]],
    map: (row) => ({
      id: `st-${row.id}`,
      category: "status",
      level: row.to_status === "blocked" ? "warning" : "info",
      occurred_at: row.occurred_at,
      actor: who(row),
      title: row.from_status
        ? `${who(row)}: ${statusPT(row.from_status)} → ${statusPT(row.to_status)}`
        : `${who(row)} ficou ${statusPT(row.to_status)}`,
      detail: [reasonDetail(row.reason_code), row.source ? `Origem: ${sourceLabel(row.source)}` : null].filter(Boolean).join(" · ") || null,
    }),
  },
  {
    key: "session_start",
    category: "sessao",
    table: "operator_sessions",
    column: "started_at",
    select: `id, started_at, app_version, ${operator}`,
    operatorTable: "operators",
    level: (query, level) => (level === "info" ? query : null),
    codes: [],
    text: ["app_version"],
    map: (row) => ({
      id: `se-${row.id}`,
      category: "sessao",
      level: "info",
      occurred_at: row.started_at,
      actor: who(row),
      title: `${who(row)} entrou no app`,
      detail: row.app_version ? `App v${row.app_version}` : null,
    }),
  },
  {
    key: "session_end",
    category: "sessao",
    table: "operator_sessions",
    column: "ended_at",
    select: `id, status, ended_at, end_reason, ${operator}`,
    operatorTable: "operators",
    base: (query) => query.not("ended_at", "is", null),
    level: (query, level) =>
      level === "error" ? null : level === "warning" ? query.neq("status", "ended") : query.eq("status", "ended"),
    codes: [["end_reason", REASON_PT]],
    map: (row) => ({
      id: `sf-${row.id}`,
      category: "sessao",
      level: row.status === "ended" ? "info" : "warning",
      occurred_at: row.ended_at,
      actor: who(row),
      title: row.status === "ended" ? `${who(row)} saiu do app` : `${who(row)} teve a sessão encerrada`,
      detail: reasonDetail(row.end_reason),
    }),
  },
  {
    key: "session_expired",
    category: "sessao",
    table: "operator_sessions",
    column: "expires_at",
    select: `id, expires_at, last_heartbeat_at, ${operator}`,
    operatorTable: "operators",
    base: (query) => query.eq("status", "expired").is("ended_at", null),
    level: (query, level) => (level === "warning" ? query : null),
    codes: [["status", { expired: "sessão vencida sem saída expirada" }]],
    map: (row) => ({
      id: `sx-${row.id}`,
      category: "sessao",
      level: "warning",
      occurred_at: row.expires_at,
      actor: who(row),
      title: `A sessão de ${who(row)} venceu sem saída`,
      detail: row.last_heartbeat_at ? `Último sinal do app em ${fmtLogDate(row.last_heartbeat_at)}` : null,
    }),
  },
  {
    key: "import",
    category: "importacao",
    table: "download_jobs",
    column: "created_at",
    select: "id, status, total, completed, failed, error_message, error_code, created_at, finished_at, playlists!inner(name, operators!inner(display_name, registered_name))",
    operatorTable: "playlists.operators",
    level: (query, level) =>
      level === "error" ? query.eq("status", "error")
        : level === "warning" ? query.eq("status", "partial")
          : query.not("status", "in", "(error,partial)"),
    codes: [["status", IMPORT_STATUS_PT]],
    text: ["error_message", "error_code"],
    map: (row) => {
      const progress = row.total != null ? `${row.completed ?? 0} de ${row.total} faixas${row.failed ? `, ${row.failed} com falha` : ""}` : null;
      return {
        id: `jb-${row.id}`,
        category: "importacao",
        level: row.status === "error" ? "error" : row.status === "partial" ? "warning" : "info",
        occurred_at: row.created_at,
        actor: row.playlists?.operators ? who(row.playlists) : null,
        title: `${IMPORT_STATUS_PT[row.status] ?? "Importação"}: ${row.playlists?.name ?? "playlist"}`,
        detail: [row.error_message, progress].filter(Boolean).join(" · ") || null,
      };
    },
  },
  {
    key: "event",
    category: "evento",
    table: "operational_events",
    column: "occurred_at",
    select: `id, event_type, occurred_at, ${operator}`,
    operatorTable: "operators",
    level: (query, level) =>
      level === "error" ? null
        : level === "warning" ? query.in("event_type", WARNING_EVENTS)
          : query.not("event_type", "in", `(${WARNING_EVENTS.join(",")})`),
    codes: [["event_type", EVENT_PT]],
    map: (row) => ({
      id: `ev-${row.id}`,
      category: "evento",
      level: WARNING_EVENTS.includes(row.event_type) ? "warning" : "info",
      occurred_at: row.occurred_at,
      actor: who(row),
      title: eventLabel(row.event_type),
      detail: who(row),
    }),
  },
];

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function cleanTerm(value: string | undefined) {
  return value?.trim().replace(/[%,()"\\]/g, "") ?? "";
}

function applyFilters(source: LogSource, query: any, filters: LogFilters): any | null {
  let next = source.base ? source.base(query) : query;

  if (filters.level && filters.level !== "all") {
    next = source.level(next, filters.level);
    if (!next) return null;
  }
  if (filters.dateFrom) next = next.gte(source.column, new Date(`${filters.dateFrom}T00:00:00`).toISOString());
  if (filters.dateTo) next = next.lte(source.column, new Date(`${filters.dateTo}T23:59:59.999`).toISOString());
  // Fixa o topo da lista: registros novos não deslocam as páginas já abertas.
  if (filters.until) next = next.lte(source.column, filters.until);

  const actor = cleanTerm(filters.actor);
  if (actor) {
    next = next.or(`display_name.ilike.%${actor}%,registered_name.ilike.%${actor}%`, { referencedTable: source.operatorTable });
  }

  const term = cleanTerm(filters.search);
  if (term) {
    const conditions = (source.text ?? []).map((column) => `${column}.ilike.%${term}%`);
    for (const [column, registry] of source.codes) {
      const codes = Object.keys(registry).filter((code) => fold(registry[code]).includes(fold(term)) || code.includes(term.toLowerCase()));
      if (codes.length) conditions.push(`${column}.in.(${codes.map((code) => `"${code}"`).join(",")})`);
    }
    if (!conditions.length) return null;
    next = next.or(conditions.join(","));
  }
  return next;
}

function selectedSources(category: LogFilters["category"]) {
  return SOURCES.filter((source) => !category || category === "all" || source.category === category);
}

/** Junta listas já ordenadas e diz de onde a próxima página deve continuar. */
export function mergeLogPages(
  lists: Array<{ key: SourceKey; rows: LogEntry[] }>,
  cursor: LogCursor,
  pageSize: number,
): { rows: LogEntry[]; next: LogCursor } {
  const merged = lists
    .flatMap((list) => list.rows.map((row) => ({ key: list.key, row, time: Date.parse(row.occurred_at) })))
    .sort((a, b) => b.time - a.time)
    .slice(0, pageSize);
  const next = { ...cursor };
  for (const item of merged) next[item.key] = (next[item.key] ?? 0) + 1;
  return { rows: merged.map((item) => item.row), next };
}

export async function fetchLogs(filters: LogFilters): Promise<LogPage> {
  const cursor = filters.cursor ?? {};
  const results = await Promise.all(
    selectedSources(filters.category).map(async (source) => {
      const query = applyFilters(source, supabase.from(source.table).select(source.select, { count: "exact" }), filters);
      if (!query) return { key: source.key, rows: [] as LogEntry[], count: 0 };
      const from = cursor[source.key] ?? 0;
      const { data, error, count } = await query
        .order(source.column, { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + filters.pageSize - 1);
      // PGRST103: esta fonte já foi lida até o fim.
      if (error && error.code !== "PGRST103") throw error;
      return { key: source.key, rows: ((data ?? []) as any[]).map(source.map), count: count ?? from };
    }),
  );

  const { rows, next } = mergeLogPages(results, cursor, filters.pageSize);
  return { rows, next, total: results.reduce((total, result) => total + result.count, 0) };
}

/** Totais reais por nível, com os demais filtros aplicados. */
export async function countLogLevels(filters: LogFilters): Promise<Record<LogLevel, number>> {
  const count = async (level: LogLevel) => {
    const counts = await Promise.all(
      selectedSources(filters.category).map(async (source) => {
        const query = applyFilters(source, supabase.from(source.table).select(source.select, { count: "exact", head: true }), { ...filters, level });
        if (!query) return 0;
        const { error, count: total } = await query;
        if (error) throw error;
        return total ?? 0;
      }),
    );
    return counts.reduce((sum, value) => sum + value, 0);
  };
  const [info, warning, error] = await Promise.all([count("info"), count("warning"), count("error")]);
  return { info, warning, error };
}
