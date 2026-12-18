/* ========================================================================== *
 * Presença real dos Operadores.
 *
 * O app confirma a sessão a cada 60 s. Quando o computador é desligado, dorme
 * ou perde a internet, ninguém avisa o servidor e o último status fica gravado.
 * Por isso o status gravado só vale enquanto a sessão estiver dentro do prazo e
 * tiver dado sinal há pouco tempo. A mesma regra existe no banco, em
 * private.operator_session_is_live.
 * ========================================================================== */

/** Tempo sem sinal do app até o Operador deixar de aparecer como online. */
export const PRESENCE_TIMEOUT_MS = 5 * 60_000;

export type PresenceSession = {
  status: string | null;
  started_at: string | null;
  expires_at: string | null;
  last_heartbeat_at: string | null;
};

export type OfflineReason = "logged_out" | "expired" | "no_signal";

export type Presence = {
  /** Status para exibir: o gravado quando há sinal, ou "offline". */
  status: string;
  /** Por que está offline, quando o status gravado dizia outra coisa. */
  offlineReason: OfflineReason | null;
  lastSignalAt: string | null;
};

export function resolvePresence(
  recordedStatus: string | null | undefined,
  session: PresenceSession | null | undefined,
  now: number,
): Presence {
  const lastSignalAt = session?.last_heartbeat_at ?? session?.started_at ?? null;
  const offline = (offlineReason: OfflineReason): Presence => ({ status: "offline", offlineReason, lastSignalAt });

  // Sessão que venceu: vale o último sinal, não a hora em que o servidor a encerrou.
  if (!recordedStatus || recordedStatus === "offline") return offline(session?.status === "expired" ? "expired" : "logged_out");
  if (!session) return offline("no_signal");
  if (session.status !== "active") return offline(session.status === "expired" ? "expired" : "logged_out");

  const expiresAt = session.expires_at ? Date.parse(session.expires_at) : Number.NaN;
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return offline("expired");

  const signalAt = lastSignalAt ? Date.parse(lastSignalAt) : Number.NaN;
  if (!Number.isFinite(signalAt) || now - signalAt >= PRESENCE_TIMEOUT_MS) return offline("no_signal");

  return { status: recordedStatus, offlineReason: null, lastSignalAt };
}
