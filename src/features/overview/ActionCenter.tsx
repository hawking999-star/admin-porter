import type { ReactNode } from "react";
import { MessageSquare, Music, ServerCog } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/shared";
import { serverNow } from "@/lib/server-clock";
import {
  fmtDuration,
  fmtRelative,
  minutesSince,
  type OverviewActionCenter as OverviewActionCenterData,
  type OverviewPendingAction,
} from "./queries";

type SlaState = {
  label: string;
  detail: string;
  tone: "success" | "warning" | "danger";
};

const SLA_MINUTES = {
  playlist: { target: 4 * 60, critical: 24 * 60 },
  feedback: { target: 24 * 60, critical: 72 * 60 },
} as const;

function durationFromMinutes(minutes: number): string {
  const reference = new Date(serverNow() - Math.max(0, minutes) * 60_000).toISOString();
  return fmtDuration(reference);
}

function slaState(item: OverviewPendingAction): SlaState {
  const age = minutesSince(item.occurred_at) ?? 0;
  const limits = SLA_MINUTES[item.kind];
  if (age >= limits.critical) {
    return {
      label: "Crítico",
      detail: `Prazo vencido há ${durationFromMinutes(age - limits.target)}`,
      tone: "danger",
    };
  }
  if (age >= limits.target) {
    return {
      label: "Atenção",
      detail: `Prazo vencido há ${durationFromMinutes(age - limits.target)}`,
      tone: "warning",
    };
  }
  return {
    label: "No prazo",
    detail: `${durationFromMinutes(limits.target - age)} para o fim do prazo`,
    tone: "success",
  };
}

function ActionRow({
  icon,
  title,
  badge,
  children,
  actionLabel,
  to,
  primary,
}: {
  icon: ReactNode;
  title: string;
  badge: ReactNode;
  children: ReactNode;
  actionLabel: string;
  to: string;
  primary: boolean;
}) {
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 border-t border-border py-4 first:border-t-0 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
      <span className="self-start pt-0.5 text-muted-foreground [&_svg]:size-[18px]" aria-hidden="true">{icon}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {badge}
        </div>
        <div className="mt-1 text-sm text-muted-foreground">{children}</div>
      </div>
      <Button asChild size="sm" variant={primary ? "default" : "outline"} className="col-start-2 justify-self-start sm:col-start-3">
        <Link to={to}>{actionLabel}</Link>
      </Button>
    </li>
  );
}

function PendingRow({
  icon,
  noun,
  count,
  item,
  emptyTitle,
  emptyText,
  actionLabel,
  to,
}: {
  icon: ReactNode;
  noun: [singular: string, plural: string];
  count: number | null;
  item: OverviewPendingAction | null;
  emptyTitle: string;
  emptyText: string;
  actionLabel: string;
  to: string;
}) {
  const state = item ? slaState(item) : null;
  const who = [item?.operator_name, item?.unit_label].filter(Boolean).join(", ");

  return (
    <ActionRow
      icon={icon}
      title={item ? (count == null ? noun[1] : `${count} ${count === 1 ? noun[0] : noun[1]}`) : emptyTitle}
      badge={state && <StatusBadge tone={state.tone} label={state.label} dot={false} />}
      actionLabel={actionLabel}
      to={to}
      primary={state !== null && state.tone !== "success"}
    >
      {item && state ? (
        <>
          <p className="truncate text-foreground">{item.title}</p>
          <p className="truncate">{who && `${who}. `}Esperando há {fmtDuration(item.occurred_at)}. {state.detail}.</p>
        </>
      ) : (
        <p>{emptyText}</p>
      )}
    </ActionRow>
  );
}

function ImportsRow({ data }: { data: OverviewActionCenterData["imports"] }) {
  const active = data.queued + data.running;
  const inactiveMinutes = minutesSince(data.last_activity_at);
  const possiblyStalled = active > 0 && (inactiveMinutes == null || inactiveMinutes >= 15);
  const hasErrors = data.with_errors > 0;

  return (
    <ActionRow
      icon={<ServerCog />}
      title={
        hasErrors
          ? `${data.with_errors} ${data.with_errors === 1 ? "importação com falha" : "importações com falha"}`
          : possiblyStalled
            ? "Fila de importação pode estar parada"
            : active > 0
              ? "Importando músicas"
              : "Importações em dia"
      }
      badge={
        hasErrors
          ? <StatusBadge tone="danger" label="Falha" dot={false} />
          : possiblyStalled && <StatusBadge tone="warning" label="Atenção" dot={false} />
      }
      actionLabel={hasErrors ? "Ver falhas" : "Ver integrações"}
      to="/integracao"
      primary={hasErrors || possiblyStalled}
    >
      <p>
        {data.queued} na fila e {data.running} em andamento. Última atividade {data.last_activity_at ? fmtRelative(data.last_activity_at) : "não informada"}.
      </p>
    </ActionRow>
  );
}

export function ActionCenter({
  data,
  pendingFeedback,
  pendingPlaylists,
  loading,
  error,
}: {
  data: OverviewActionCenterData | undefined;
  pendingFeedback: number;
  pendingPlaylists: number | null;
  loading: boolean;
  error: boolean;
}) {
  return (
    <section id="central-de-acao" className="min-w-0 scroll-mt-6" aria-labelledby="central-de-acao-title">
      <h2 id="central-de-acao-title" className="text-lg font-semibold text-foreground">Esperando por você</h2>

      {loading ? (
        <div className="mt-3 space-y-3">
          {Array.from({ length: 3 }).map((_, index) => <Skeleton key={index} className="h-16" />)}
        </div>
      ) : error || !data ? (
        <p className="mt-3 text-sm text-muted-foreground">Não foi possível carregar as pendências. Use Atualizar para tentar de novo.</p>
      ) : (
        <ul className="mt-1">
          <PendingRow icon={<Music />} noun={["playlist para revisar", "playlists para revisar"]} count={pendingPlaylists} item={data.oldest_playlist} emptyTitle="Playlists revisadas" emptyText="Nenhuma playlist espera aprovação." actionLabel="Abrir playlists" to={data.oldest_playlist ? "/musicas?status=pending&period=90d" : "/musicas"} />
          <PendingRow icon={<MessageSquare />} noun={["feedback novo", "feedbacks novos"]} count={pendingFeedback} item={data.oldest_feedback} emptyTitle="Feedbacks respondidos" emptyText="Nenhum feedback novo." actionLabel="Abrir feedbacks" to={data.oldest_feedback ? "/feedback?status=new" : "/feedback"} />
          <ImportsRow data={data.imports} />
        </ul>
      )}
    </section>
  );
}
