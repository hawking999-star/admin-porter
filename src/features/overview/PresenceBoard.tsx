import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2, LockOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  STATUS_ORDER,
  attentionReasonLabel,
  capitalizeName,
  deriveAttention,
  fmtDuration,
  fmtRelative,
  statusLabel,
  type AttentionOperator,
  type OperatorStatusRow,
} from "./queries";

/** Cores dos status sobre o fundo azul-marinho. */
const BOARD_DOT: Record<string, string> = {
  active: "bg-success",
  in_call: "bg-board-call",
  idle: "bg-board-idle",
  blocked: "bg-board-blocked",
  outside_shift: "bg-board-muted",
  offline: "bg-board-line",
};

const OFFLINE_PREVIEW = 6;

function presenceDetail(row: OperatorStatusRow): string {
  if (row.status !== "offline") {
    const since = row.status === "in_call" ? row.call_started_at ?? row.effective_at : row.effective_at;
    return `${statusLabel(row.status)} há ${fmtDuration(since)}`;
  }
  const last = row.offline_reason === "logged_out" ? row.effective_at : row.last_signal_at ?? row.effective_at;
  if (!last) return "Nunca entrou";
  return row.offline_reason === "no_signal" ? `Sem sinal, visto ${fmtRelative(last)}` : `Visto ${fmtRelative(last)}`;
}

function OperatorSeat({
  row,
  attention,
  canRecoverCalls,
  recovering,
  onRecoverCall,
}: {
  row: OperatorStatusRow;
  attention: AttentionOperator | undefined;
  canRecoverCalls: boolean;
  recovering: boolean;
  onRecoverCall: (operator: AttentionOperator) => void;
}) {
  const offline = row.status === "offline";
  const canRecover = canRecoverCalls && attention?.reasons.includes("long_call");
  const name = capitalizeName(row.registered_name);

  return (
    <li className="flex items-center gap-2 border-t border-board-line py-2.5">
      <Link
        to={`/usuarios?q=${encodeURIComponent(row.username ?? row.registered_name)}`}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success"
      >
        <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", BOARD_DOT[row.status] ?? "bg-board-muted")} aria-hidden="true" />
        <span className="min-w-0">
          <span className={cn("block truncate text-sm font-medium", offline ? "text-board-muted" : "text-board-foreground")}>{name}</span>
          <span className={cn("block truncate text-xs", attention ? "text-board-idle" : "text-board-muted")}>
            {attention ? attentionReasonLabel(attention) : presenceDetail(row)}
          </span>
          {row.unit_label && <span className="block truncate text-xs text-board-muted">{row.unit_label}</span>}
        </span>
      </Link>
      {canRecover && attention && (
        <Button
          type="button"
          size="sm"
          className="h-8 shrink-0 bg-board-foreground text-board hover:bg-success hover:text-board"
          disabled={recovering}
          aria-label={`Destravar atendimento de ${name}`}
          onClick={() => onRecoverCall(attention)}
        >
          {recovering ? <Loader2 className="animate-spin" /> : <LockOpen />}
          Destravar
        </Button>
      )}
    </li>
  );
}

/**
 * Quem está na portaria agora. Os números, a barra e a lista saem das mesmas
 * linhas, então nunca se contradizem.
 */
export function PresenceBoard({
  rows,
  status,
  onStatusChange,
  loading,
  error,
  canRecoverCalls,
  recoveringOperatorId,
  onRecoverCall,
}: {
  /** Operadores do condomínio escolhido, antes do filtro de status. */
  rows: OperatorStatusRow[];
  status: string;
  onStatusChange: (status: string) => void;
  loading: boolean;
  error: boolean;
  canRecoverCalls: boolean;
  recoveringOperatorId: string | null;
  onRecoverCall: (operator: AttentionOperator) => void;
}) {
  const [showAllOffline, setShowAllOffline] = useState(false);
  const attention = useMemo(() => new Map(deriveAttention(rows).map((item) => [item.operator_id, item])), [rows]);
  const counts = useMemo(
    () => STATUS_ORDER.map((key) => ({ key: key as string, label: statusLabel(key), count: rows.filter((row) => row.status === key).length })),
    [rows],
  );
  const connected = rows.filter((row) => row.status !== "offline").length;

  const visible = rows
    .filter((row) => status === "all" || (status === "attention" ? attention.has(row.operator_id) : row.status === status))
    .sort(
      (a, b) =>
        Number(attention.has(b.operator_id)) - Number(attention.has(a.operator_id)) ||
        STATUS_ORDER.indexOf(a.status as (typeof STATUS_ORDER)[number]) - STATUS_ORDER.indexOf(b.status as (typeof STATUS_ORDER)[number]) ||
        a.registered_name.localeCompare(b.registered_name, "pt-BR"),
    );
  const offlineTotal = visible.filter((row) => row.status === "offline").length;
  const hiddenOffline = showAllOffline || status !== "all" ? 0 : Math.max(0, offlineTotal - OFFLINE_PREVIEW);
  const shown = hiddenOffline ? visible.slice(0, visible.length - hiddenOffline) : visible;

  const chip = (key: string, label: string, count: number, dot?: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={status === key}
      onClick={() => onStatusChange(status === key ? "all" : key)}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-2 rounded-full px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success",
        status === key ? "bg-board-foreground text-board" : "text-board-foreground hover:bg-board-line",
      )}
    >
      {dot && <span className={cn("h-2 w-2 rounded-full", dot, key === "offline" && "ring-1 ring-board-muted")} aria-hidden="true" />}
      {label}
      <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );

  return (
    <section className="mb-8 rounded-2xl bg-board p-5 text-board-foreground sm:p-7" aria-labelledby="presenca-titulo" aria-busy={loading}>
      <h2 id="presenca-titulo" className="text-2xl font-semibold leading-tight sm:text-[32px] sm:leading-10">
        {loading
          ? "Verificando quem está online…"
          : error && !rows.length
            ? "Não foi possível verificar quem está online"
            : connected === 0
              ? "Ninguém conectado agora"
              : `${connected} ${connected === 1 ? "operador conectado" : "operadores conectados"} agora`}
      </h2>
      <p className="mt-1 text-sm text-board-muted">
        {rows.length > 0 && `De ${rows.length} que já entraram no app. `}
        Quem fica 5 minutos sem dar sinal sai da lista de conectados.
      </p>

      {rows.length > 0 && (
        <>
          <div className="mt-5 flex h-3 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={counts.map((item) => `${item.label}: ${item.count}`).join(", ")}>
            {counts.filter((item) => item.count > 0).map((item) => (
              <span key={item.key} className={BOARD_DOT[item.key]} style={{ flexGrow: item.count, flexBasis: 0 }} />
            ))}
          </div>
          <div className="-ml-3 mt-3 flex flex-wrap gap-1">
            {counts.map((item) => chip(item.key, item.label, item.count, BOARD_DOT[item.key]))}
            {attention.size > 0 && chip("attention", "Precisam de atenção", attention.size)}
          </div>

          {shown.length === 0 ? (
            <p className="mt-5 border-t border-board-line pt-5 text-sm text-board-muted">
              {status === "attention" ? "Ninguém precisa de atenção agora." : `Nenhum operador com o status ${statusLabel(status).toLowerCase()}.`}
            </p>
          ) : (
            <ul className="mt-5 grid gap-x-8 sm:max-h-[420px] sm:grid-cols-2 sm:overflow-y-auto sm:pr-3 xl:grid-cols-3">
              {shown.map((row) => (
                <OperatorSeat
                  key={row.operator_id}
                  row={row}
                  attention={attention.get(row.operator_id)}
                  canRecoverCalls={canRecoverCalls}
                  recovering={recoveringOperatorId === row.operator_id}
                  onRecoverCall={onRecoverCall}
                />
              ))}
            </ul>
          )}
          {hiddenOffline > 0 && (
            <button
              type="button"
              onClick={() => setShowAllOffline(true)}
              className="mt-3 cursor-pointer rounded-sm text-sm text-board-foreground underline underline-offset-4 hover:text-success focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-success"
            >
              Mostrar mais {hiddenOffline} offline
            </button>
          )}
        </>
      )}
    </section>
  );
}
