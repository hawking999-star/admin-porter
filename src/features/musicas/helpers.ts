import { toast } from "sonner";
import { unitLabel } from "@/lib/unit-label";
import { type MusicLibraryPlaylist, type OperatorMusicLibrary, type Playlist } from "./queries";
import type { CsvColumn } from "@/lib/csv";

export const PLAYLIST_EXPORT_COLUMNS: CsvColumn<Playlist>[] = [
  { header: "playlist", value: (row) => row.name },
  { header: "operador", value: (row) => row.operator_name },
  { header: "condominio", value: (row) => row.unit_name },
  { header: "tipo", value: (row) => row.type },
  { header: "aprovacao", value: (row) => row.approval_status },
  { header: "importacao", value: (row) => row.import_status },
  { header: "enviada_em", value: (row) => row.submitted_at },
  { header: "erro", value: (row) => row.error_message },
  { header: "origem", value: (row) => row.source_url },
];


/* --------------------------------- Helpers -------------------------------- */

export function unitText(p: Playlist) {
  return unitLabel({ name: p.unit_name, city: p.unit_city, state: p.unit_state });
}


export function operatorUnitText(operator: OperatorMusicLibrary) {
  return unitLabel({ name: operator.unit_name, city: operator.unit_city, state: operator.unit_state });
}


export function fmtDate(iso: string | null) {
  if (!iso) return "—";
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


export function relOrDate(iso: string | null) {
  if (!iso) return "—";
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `há ${d}d`;
  return fmtDate(iso);
}


export function fmtDuration(ms: number | null) {
  if (ms == null || !Number.isFinite(ms)) return "—";
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}


export function sourceResourceLabel(url: string | null) {
  try {
    const path = new URL(url ?? "").pathname.toLowerCase();
    if (path.includes("/playlist")) return "Playlist";
    if (path.includes("/album")) return "Álbum";
    if (path.includes("/track")) return "Música";
    if (path.includes("/watch") || path.includes("youtu.be")) return "Vídeo";
  } catch {
    // A fila também exibe links históricos que podem não obedecer ao parser novo.
  }
  return null;
}


export function generalStatusLabel(status: string | null | undefined) {
  return {
    pending: "Pendente",
    analyzing: "Analisando",
    waiting_review: "Aguardando revisão",
    approved: "Aprovada",
    processing: "Processando",
    partially_completed: "Parcialmente concluída",
    completed: "Concluída",
    rejected: "Rejeitada",
    superseded: "Substituída",
    failed: "Falha geral",
  }[status ?? ""] ?? status ?? "—";
}


export function durationText(ms: number | null) {
  if (!ms || ms <= 0) return "—";
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}


const TRACK_STATUS_PT: Record<string, string> = {
  ready: "Pronta",
  available: "Disponível",
  processing: "Processando",
  pending: "Pendente",
  failed: "Falhou",
  unavailable: "Indisponível",
  archived: "Arquivada",
};


export function trackStatusLabel(status: string | null | undefined) {
  if (!status) return "—";
  return TRACK_STATUS_PT[status] ?? status.replace(/_/g, " ");
}


export function playlistLibraryError(p: MusicLibraryPlaylist): string | null {
  const code = typeof p.latest_job?.error_code === "string" ? p.latest_job.error_code : null;
  const jobMessage = typeof p.latest_job?.error_message === "string" ? p.latest_job.error_message : null;
  return p.error_message?.trim() || friendlyImportMessage(code, jobMessage);
}


function latestLibraryJobStatus(p: MusicLibraryPlaylist): string | null {
  return typeof p.latest_job?.status === "string" ? p.latest_job.status : null;
}


export function playlistRefreshActive(p: MusicLibraryPlaylist): boolean {
  const status = latestLibraryJobStatus(p);
  return (p.pending_upload_count ?? 0) > 0
    || p.import_status === "processing"
    || status === "queued"
    || status === "running";
}


export function playlistRefreshFailed(p: MusicLibraryPlaylist): boolean {
  const status = latestLibraryJobStatus(p);
  return (status === "partial" || status === "error") && (p.track_count ?? p.tracks.length) > 0;
}


export function operatorTotals(operator: OperatorMusicLibrary) {
  const principal = operator.playlists.filter((p) => p.type === "principal").length;
  const secondary = operator.playlists.filter((p) => p.type === "secondary").length;
  const tracks = operator.playlists.reduce((sum, p) => sum + (p.track_count ?? p.tracks.length), 0);
  const refreshFailed = operator.playlists.filter(playlistRefreshFailed).length;
  const hardFailed = operator.playlists.filter(
    (p) => p.import_status === "failed" && !playlistRefreshFailed(p),
  ).length;
  const failed = refreshFailed + hardFailed;
  const processing = operator.playlists.filter(playlistRefreshActive).length;
  return { principal, secondary, tracks, failed, hardFailed, refreshFailed, processing };
}


export function operatorLibraryUpdatedAt(operator: OperatorMusicLibrary): string {
  const candidates: unknown[] = [operator.updated_at];
  for (const playlist of operator.playlists) {
    candidates.push(
      playlist.updated_at,
      playlist.import_finished_at,
      playlist.latest_job?.updated_at,
      playlist.latest_job?.finished_at,
    );
  }

  let latest = operator.updated_at;
  let latestTime = Date.parse(latest);
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const candidateTime = Date.parse(candidate);
    if (Number.isFinite(candidateTime) && (!Number.isFinite(latestTime) || candidateTime > latestTime)) {
      latest = candidate;
      latestTime = candidateTime;
    }
  }
  return latest;
}


const WINDOWS_1252_BYTES = new Map<number, number>([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84],
  [0x2026, 0x85], [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88],
  [0x2030, 0x89], [0x0160, 0x8a], [0x2039, 0x8b], [0x0152, 0x8c],
  [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92], [0x201c, 0x93],
  [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b],
  [0x0153, 0x9c], [0x017e, 0x9e], [0x0178, 0x9f],
]);


export function repairBackendText(value?: string | null): string {
  if (!value) return value ?? "";
  let result = value;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (![...result].some((char) => [0xc2, 0xc3, 0xe2].includes(char.charCodeAt(0)))) break;
    const bytes: number[] = [];
    let valid = true;
    for (const char of result) {
      const code = char.charCodeAt(0);
      const byte = code <= 0xff ? code : WINDOWS_1252_BYTES.get(code);
      if (byte == null) {
        valid = false;
        break;
      }
      bytes.push(byte);
    }
    if (!valid) break;
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
      if (decoded === result) break;
      result = decoded;
    } catch {
      break;
    }
  }
  return result;
}


const FRIENDLY_IMPORT_MESSAGES: Record<string, string> = {
  SPOTIFY_PLAYLIST_EMPTY: "A playlist do Spotify não possui músicas disponíveis.",
  PLAYLIST_EMPTY: "A playlist não possui músicas disponíveis.",
  SPOTIFY_LINK_UNAVAILABLE: "O link do Spotify não está mais disponível.",
  SPOTIFY_MATCH_NOT_FOUND: "Não foi possível localizar esta música no YouTube.",
  IMPORTED_WITH_UNAVAILABLE: "Não foi possível localizar algumas músicas no YouTube.",
  REVIEW_RECOMMENDED: "Esta música parece ser uma versão diferente e precisa de revisão.",
  TRACK_DURATION_LIMIT_EXCEEDED: "A música ultrapassa a duração máxima de 16 minutos.",
  PLAYLIST_LIMIT_EXCEEDED: "O limite de músicas da playlist principal deste operador foi atingido.",
  PLAYLIST_LIMIT_REACHED: "O limite de músicas da playlist principal deste operador foi atingido.",
  SPOTIFY_RESOLVER_UNAVAILABLE: "O serviço de importação está temporariamente indisponível.",
  SPOTIFY_RESOLVE_TIMEOUT: "O serviço de importação está temporariamente indisponível.",
  IMPORT_TIMEOUT: "O serviço de importação está temporariamente indisponível.",
  REQUEST_TIMEOUT: "O serviço de importação está temporariamente indisponível.",
  WORKER_STALE_TIMEOUT: "O serviço de importação está temporariamente indisponível.",
  WORKER_ENV_MISSING: "O serviço de importação está temporariamente indisponível.",
  SUPABASE_PERMISSION_DENIED: "O serviço de importação está temporariamente indisponível.",
  SUPABASE_ERROR: "O serviço de importação está temporariamente indisponível.",
  R2_ACCESS_DENIED: "O serviço de importação está temporariamente indisponível.",
  R2_STORAGE_CAPACITY_LIMIT: "O armazenamento atingiu o teto operacional configurado.",
  R2_ERROR: "O serviço de importação está temporariamente indisponível.",
  YOUTUBE_COOKIES_MISSING: "A sessão do YouTube não está configurada. Use upload autorizado ou atualize a credencial.",
  YOUTUBE_COOKIES_INVALID: "A sessão do YouTube expirou. Atualize a credencial; a fila será retomada automaticamente.",
  YOUTUBE_TOKEN_PROVIDER_UNAVAILABLE: "O YouTube está indisponível para o importador.",
  TRACK_NOT_AVAILABLE: "A versão anterior desta faixa foi removida. Tente novamente para baixar a substituta.",
  IMPORTER_ERROR: "O serviço de importação está temporariamente indisponível.",
};


const YOUTUBE_PAUSE_CODES = new Set([
  "YOUTUBE_COOKIES_MISSING",
  "YOUTUBE_COOKIES_INVALID",
  "YOUTUBE_TOKEN_PROVIDER_UNAVAILABLE",
]);


export function friendlyImportMessage(code?: string | null, fallback?: string | null): string | null {
  if (code && FRIENDLY_IMPORT_MESSAGES[code]) return FRIENDLY_IMPORT_MESSAGES[code];
  return repairBackendText(fallback?.trim()) || null;
}


export function playlistImportError(p: Playlist): string | null {
  const effectiveSummary = (p.download?.error_details as {
    effective_summary?: { failed?: number; not_found?: number };
  } | null)?.effective_summary;
  if (
    p.download?.operational_status === "completed_with_issues"
    && ((effectiveSummary?.failed ?? 0) > 0 || (effectiveSummary?.not_found ?? 0) > 0)
  ) {
    const failed = effectiveSummary?.failed ?? 0;
    const notFound = effectiveSummary?.not_found ?? 0;
    return `Concluída com pendências: ${failed} falha(s) e ${notFound} não encontrada(s).`;
  }
  return friendlyImportMessage(
    p.error_code || p.download?.error_code,
    p.error_message || p.download?.error_message || null,
  );
}


export function playlistImportPauseMessage(p: Playlist): string | null {
  const code = p.download?.error_code || p.error_code;
  if (p.download?.operational_status !== "waiting_provider" || !code || !YOUTUBE_PAUSE_CODES.has(code)) return null;
  const effectiveSummary = (p.download.error_details as {
    effective_summary?: { processed?: number };
  } | null)?.effective_summary;
  const progress = `${effectiveSummary?.processed ?? p.download.completed}/${p.download.total || "?"}`;
  const nextCheck = p.download.next_attempt_at
    ? ` Próxima verificação: ${fmtDate(p.download.next_attempt_at)}.`
    : " O trabalho saiu da fila quente até o canário passar ou um administrador retomar.";
  return `Aguardando recuperação confirmada do YouTube · ${progress}.${nextCheck} Você pode enviar um arquivo próprio autorizado.`;
}


export function isImportErrorAcknowledged(p: Playlist) {
  if (!p.import_error_acknowledged_at) return false;
  if (!p.last_error_at) return true;
  return new Date(p.import_error_acknowledged_at).getTime() >= new Date(p.last_error_at).getTime();
}


export function technicalErrorText(p: Playlist): string | null {
  const code = p.error_code || p.download?.error_code;
  const details = p.error_details || p.download?.error_details;
  const rawError = p.download?.error?.trim();
  const parts = [
    code ? `Código: ${code}` : null,
    rawError ? `Resumo técnico: ${rawError}` : null,
    details ? `Detalhes: ${JSON.stringify(details)}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join("\n") : null;
}


export type SkippedTrack = {
  item_id?: string;
  title?: string;
  reason?: string;
  code?: string;
  youtube_id?: string;
  duration_seconds?: number | null;
};


export function importReport(p: Playlist): {
  summary?: { total?: number; processed?: number; completed?: number; imported?: number; failed?: number; not_found?: number; excluded_by_limit?: number };
  skipped: SkippedTrack[];
} {
  const d = (p.error_details || p.download?.error_details) as
    | {
        summary?: { total?: number; completed?: number; failed?: number; excluded_by_limit?: number };
        effective_summary?: { total?: number; processed?: number; imported?: number; failed?: number; not_found?: number };
        effective_items?: SkippedTrack[];
        skipped?: SkippedTrack[];
      }
    | null
    | undefined;
  const skipped = Array.isArray(d?.effective_items)
    ? d.effective_items
    : Array.isArray(d?.skipped) ? d.skipped : [];
  return { summary: d?.effective_summary ?? d?.summary, skipped };
}


export function fmtDur(s?: number | null): string | null {
  if (s == null || Number.isNaN(s)) return null;
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}


// Motivos permanentes = "indisponível" (não é erro de sistema): mostra neutro.
const PERMANENT_SKIP_CODES = new Set([
  "YOUTUBE_GEO_BLOCKED",
  "YOUTUBE_FORMAT_UNAVAILABLE",
  "PLAYLIST_PRIVATE_OR_UNAVAILABLE",
  "TRACK_SIZE_LIMIT_EXCEEDED",
  "TRACK_DURATION_LIMIT_EXCEEDED",
  "TRACK_DURATION_UNKNOWN",
  "SPOTIFY_MATCH_NOT_FOUND",
  "PLAYLIST_LIMIT_EXCEEDED",
]);

export const isUnavailableCode = (code?: string) => !!code && PERMANENT_SKIP_CODES.has(code);


export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Link copiado");
  } catch {
    toast.error("Não foi possível copiar");
  }
}


export const LEGACY_PLAYLIST_NOTES_KEY = "ptm:playlist-notes";


export function readLegacyPlaylistNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LEGACY_PLAYLIST_NOTES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};

    return Object.fromEntries(
      Object.entries(parsed)
        .filter(([playlistId, content]) => playlistId.length > 0 && typeof content === "string" && content.trim().length > 0)
        .map(([playlistId, content]) => [playlistId, (content as string).slice(0, 5000)]),
    );
  } catch {
    return {};
  }
}


export function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let size = value / 1024;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${units[index]}`;
}


export const AUDIO_PROCESSING_STATUS: Record<string, string> = {
  queued: "Na fila",
  processing: "Processando",
  validated: "Validado",
  legacy_reviewed: "Legado revisado",
  failed: "Falhou",
  pending: "Pendente",
};
