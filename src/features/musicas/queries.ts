import { supabase } from "@/lib/supabase";

export type PaginatedResult<T> = {
  rows: T[];
  total: number;
};

export type PageParams = {
  page: number;
  pageSize: number;
};

/* -------------------------------- Rótulos -------------------------------- */

export const PLAYLIST_STATUSES = [
  { value: "draft", label: "Aguardando link" },
  { value: "pending", label: "Pendente" },
  { value: "approved", label: "Aprovada" },
  { value: "rejected", label: "Rejeitada" },
] as const;

export const PLAYLIST_TYPES = [
  { value: "principal", label: "Principal" },
  { value: "secondary", label: "Secundária" },
] as const;

export type PlaylistApproval = "draft" | "pending" | "approved" | "rejected";
export type PlaylistImportStatus = "not_started" | "processing" | "success" | "failed";
export type PlaylistType = "principal" | "secondary";

export function playlistStatusLabel(v: string) {
  return PLAYLIST_STATUSES.find((s) => s.value === v)?.label ?? v;
}
export function playlistTypeLabel(v: string) {
  return PLAYLIST_TYPES.find((t) => t.value === v)?.label ?? v;
}

/* --------------------------------- Dados --------------------------------- */

export type DownloadStatus = "queued" | "running" | "done" | "partial" | "error";

export type DownloadJob = {
  status: DownloadStatus;
  operational_status:
    | "queued"
    | "processing"
    | "waiting_provider"
    | "waiting_review"
    | "completed"
    | "completed_with_issues"
    | "failed"
    | "cancelled";
  total: number;
  completed: number;
  failed: number;
  error: string | null;
  error_code: string | null;
  error_message: string | null;
  error_details: Record<string, unknown> | null;
  last_error_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  next_attempt_at: string | null;
  provider_defer_count: number;
  provider_first_deferred_at: string | null;
  provider_deferred_seconds: number;
  provider_resume_at: string | null;
};

export type Playlist = {
  id: string;
  name: string;
  type: PlaylistType;
  approval_status: PlaylistApproval;
  import_status: PlaylistImportStatus;
  source_url: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  rejection_reason: string | null;
  error_message: string | null;
  error_code: string | null;
  error_details: Record<string, unknown> | null;
  last_error_at: string | null;
  import_error_acknowledged_at: string | null;
  import_started_at: string | null;
  import_finished_at: string | null;
  operator_name: string | null;
  unit_name: string | null;
  unit_city: string | null;
  unit_state: string | null;
  download: DownloadJob | null;
};

export type PlaylistFilters = PageParams & {
  search?: string;
  operatorId?: string | null;
  status?: "all" | string;
  type?: "all" | string;
  platform?: "all" | string;
  startAt?: string;
  endAt?: string | null;
};

export type PlaylistStats = {
  pending: number;
  approved: number;
  rejected: number;
  importFailed: number;
  today: number;
  week: number;
};

export type PlaylistAdminNote = {
  id: string;
  playlist_id: string;
  version: number;
  content: string;
  created_by_admin_id: string;
  created_by_name: string | null;
  created_at: string;
  created?: boolean;
};

function pageRange(page: number, pageSize: number) {
  const from = Math.max(0, page - 1) * pageSize;
  return { from, to: from + pageSize - 1 };
}

function importStatusFromDownload(download: DownloadJob | null): PlaylistImportStatus {
  if (!download) return "not_started";
  if (download.status === "queued" || download.status === "running") return "processing";
  if (download.status === "done") return "success";
  if (download.status === "partial" || download.status === "error") return "failed";
  return "not_started";
}

export async function listPlaylists(filters: PlaylistFilters): Promise<PaginatedResult<Playlist>> {
  const { from, to } = pageRange(filters.page, filters.pageSize);
  const term = filters.search?.trim();

  let query = supabase
    .from("playlists")
    .select(
      "id, name, type, approval_status, import_status, source_url, submitted_at, reviewed_at, reviewed_by_admin_id, rejection_reason, error_message, error_code, error_details, last_error_at, import_error_acknowledged_at, import_started_at, import_finished_at, created_at, operators(display_name), units(name, city, state), reviewed_by:admin_users!playlists_reviewed_by_admin_id_fkey(display_name), download_jobs(mode, status, operational_status, total, completed, failed, error, error_code, error_message, error_details, last_error_at, started_at, finished_at, next_attempt_at, provider_defer_count, provider_first_deferred_at, provider_deferred_seconds, provider_resume_at, created_at)",
      { count: "exact" },
    )
    .order("submitted_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });

  if (filters.status === "import_failed") query = query.eq("import_status", "failed").is("import_error_acknowledged_at", null);
  if (filters.operatorId) query = query.eq("created_by_operator_id", filters.operatorId);
  if (filters.status && filters.status !== "all" && filters.status !== "import_failed") {
    query = query.eq("approval_status", filters.status);
  }
  if (filters.type && filters.type !== "all") query = query.eq("type", filters.type);
  if (filters.platform === "spotify") query = query.ilike("source_url", "%://open.spotify.com/%");
  if (filters.platform === "youtube") {
    query = query.or(
      "source_url.ilike.%://youtube.com/%,source_url.ilike.%://www.youtube.com/%,source_url.ilike.%://music.youtube.com/%,source_url.ilike.%://youtu.be/%",
    );
  }
  if (filters.startAt) query = query.gte("submitted_at", filters.startAt);
  if (filters.endAt) query = query.lte("submitted_at", filters.endAt);
  if (term) {
    const clean = term.replace(/[%,()]/g, "");
    if (clean) {
      const pattern = `%${clean}%`;
      query = query.or(
        `source_url.ilike.${pattern},approval_status.ilike.${pattern},import_status.ilike.${pattern},rejection_reason.ilike.${pattern},error_message.ilike.${pattern},error_code.ilike.${pattern}`,
      );
    }
  }

  const { data, error, count } = await query.range(from, to);
  if (error) throw error;

  const playlistIds = (data ?? []).map((playlist: any) => playlist.id as string);
  const snapshotsByPlaylist = new Map<string, PlaylistRequestDetail["operational"]>();
  if (playlistIds.length > 0) {
    const { data: snapshots, error: snapshotError } = await supabase.rpc(
      "admin_playlist_import_snapshots",
      { p_playlist_ids: playlistIds },
    );
    if (snapshotError) throw snapshotError;
    for (const snapshot of Array.isArray(snapshots) ? snapshots : []) {
      const typed = snapshot as PlaylistRequestDetail["operational"];
      snapshotsByPlaylist.set(typed.playlist_id, typed);
    }
  }

  const rows = (data ?? []).map((p: any) => {
    // Trocas manuais criam jobs single_track. Uma falha pontual nelas não pode
    // substituir o resultado nem o selo da importação da playlist inteira.
    const jobs = Array.isArray(p.download_jobs)
      ? p.download_jobs.filter((job: any) => job.mode !== "single_track")
      : [];
    const latest = jobs
      .slice()
      .sort((a: any, b: any) => (a.created_at < b.created_at ? 1 : -1))[0];
    const snapshot = snapshotsByPlaylist.get(p.id);
    const effectiveDownload = latest
      ? {
          ...latest,
          status: snapshot?.legacy_status ?? latest.status,
          operational_status: snapshot?.state ?? latest.operational_status,
          total: snapshot?.progress.total ?? latest.total,
          completed: snapshot
            ? snapshot.state === "waiting_provider"
              ? snapshot.progress.processed
              : snapshot.progress.completed
            : latest.completed,
          failed: snapshot ? snapshot.summary.failed + snapshot.summary.not_found : latest.failed,
          next_attempt_at: snapshot ? snapshot.next_attempt_at : latest.next_attempt_at,
          provider_defer_count: snapshot?.defer_count ?? latest.provider_defer_count,
          provider_first_deferred_at: snapshot?.first_deferred_at ?? latest.provider_first_deferred_at,
          provider_deferred_seconds: snapshot?.deferred_seconds ?? latest.provider_deferred_seconds,
          error_details: {
            ...(latest.error_details ?? {}),
            ...(snapshot ? { effective_summary: snapshot.summary } : {}),
          },
        }
      : null;
    return {
      id: p.id,
      name: p.name,
      type: p.type,
      approval_status: p.approval_status,
      source_url: p.source_url ?? null,
      submitted_at: p.submitted_at ?? null,
      reviewed_at: p.reviewed_at ?? null,
      reviewed_by_name: p.reviewed_by?.display_name ?? null,
      rejection_reason: p.rejection_reason ?? null,
      error_message: p.error_message ?? null,
      error_code: p.error_code ?? null,
      error_details: p.error_details ?? null,
      last_error_at: p.last_error_at ?? null,
      import_error_acknowledged_at: p.import_error_acknowledged_at ?? null,
      import_started_at: p.import_started_at ?? null,
      import_finished_at: p.import_finished_at ?? null,
      operator_name: p.operators?.display_name ?? null,
      unit_name: p.units?.name ?? null,
      unit_city: p.units?.city ?? null,
      unit_state: p.units?.state ?? null,
      download: effectiveDownload
        ? {
            status: effectiveDownload.status,
            operational_status: effectiveDownload.operational_status ?? (
              effectiveDownload.status === "running" ? "processing"
                : effectiveDownload.status === "done" ? "completed"
                  : effectiveDownload.status === "partial" ? "completed_with_issues"
                    : effectiveDownload.status === "error" ? "failed" : "queued"
            ),
            total: effectiveDownload.total ?? 0,
            completed: effectiveDownload.completed ?? 0,
            failed: effectiveDownload.failed ?? 0,
            error: effectiveDownload.error ?? null,
            error_code: effectiveDownload.error_code ?? null,
            error_message: effectiveDownload.error_message ?? null,
            error_details: effectiveDownload.error_details ?? null,
            last_error_at: effectiveDownload.last_error_at ?? null,
            started_at: effectiveDownload.started_at ?? null,
            finished_at: effectiveDownload.finished_at ?? null,
            next_attempt_at: effectiveDownload.next_attempt_at ?? null,
            provider_defer_count: effectiveDownload.provider_defer_count ?? 0,
            provider_first_deferred_at: effectiveDownload.provider_first_deferred_at ?? null,
            provider_deferred_seconds: effectiveDownload.provider_deferred_seconds ?? 0,
            provider_resume_at: effectiveDownload.provider_resume_at ?? null,
          }
        : null,
      import_status: snapshot
        ? snapshot.state === "completed" ? "success"
          : snapshot.state === "completed_with_issues" || snapshot.state === "failed" ? "failed"
            : "processing"
        : p.import_status ?? importStatusFromDownload(
        latest
          ? {
              status: latest.status,
              operational_status: latest.operational_status ?? "queued",
              total: latest.total ?? 0,
              completed: latest.completed ?? 0,
              failed: latest.failed ?? 0,
              error: latest.error ?? null,
              error_code: latest.error_code ?? null,
              error_message: latest.error_message ?? null,
              error_details: latest.error_details ?? null,
              last_error_at: latest.last_error_at ?? null,
              started_at: latest.started_at ?? null,
              finished_at: latest.finished_at ?? null,
              next_attempt_at: latest.next_attempt_at ?? null,
              provider_defer_count: latest.provider_defer_count ?? 0,
              provider_first_deferred_at: latest.provider_first_deferred_at ?? null,
              provider_deferred_seconds: latest.provider_deferred_seconds ?? 0,
              provider_resume_at: latest.provider_resume_at ?? null,
            }
          : null,
      ),
    };
  });

  return { rows, total: count ?? 0 };
}

export async function countPlaylistStats(): Promise<PlaylistStats> {
  const startToday = new Date();
  startToday.setHours(0, 0, 0, 0);
  const startWeek = new Date();
  startWeek.setDate(startWeek.getDate() - 7);

  const [pending, approved, rejected, importFailed, today, week] = await Promise.all([
    supabase.from("playlists").select("id", { count: "exact", head: true }).eq("approval_status", "pending"),
    supabase.from("playlists").select("id", { count: "exact", head: true }).eq("approval_status", "approved"),
    supabase.from("playlists").select("id", { count: "exact", head: true }).eq("approval_status", "rejected"),
    supabase.from("playlists").select("id", { count: "exact", head: true }).eq("import_status", "failed").is("import_error_acknowledged_at", null),
    supabase.from("playlists").select("id", { count: "exact", head: true }).gte("submitted_at", startToday.toISOString()),
    supabase.from("playlists").select("id", { count: "exact", head: true }).gte("submitted_at", startWeek.toISOString()),
  ]);

  const error = pending.error ?? approved.error ?? rejected.error ?? importFailed.error ?? today.error ?? week.error;
  if (error) throw error;

  return {
    pending: pending.count ?? 0,
    approved: approved.count ?? 0,
    rejected: rejected.count ?? 0,
    importFailed: importFailed.count ?? 0,
    today: today.count ?? 0,
    week: week.count ?? 0,
  };
}

export async function listPlaylistAdminNotes(playlistId: string): Promise<PlaylistAdminNote[]> {
  const { data, error } = await supabase.rpc("admin_list_playlist_notes", {
    p_playlist: playlistId,
    p_limit: 20,
  });
  if (error) throw error;
  return (data ?? []) as PlaylistAdminNote[];
}

export async function savePlaylistAdminNote(
  playlistId: string,
  content: string,
): Promise<PlaylistAdminNote> {
  const { data, error } = await supabase.rpc("admin_save_playlist_note", {
    p_playlist: playlistId,
    p_content: content,
  });
  if (error) throw error;

  const saved = (data as PlaylistAdminNote[] | null)?.[0];
  if (!saved) throw new Error("PLAYLIST_NOTE_SAVE_EMPTY_RESPONSE");
  return saved;
}

export async function reviewPlaylist(
  id: string,
  action: "approve" | "reject",
  reason?: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_review_playlist", {
    p_playlist: id,
    p_action: action,
    p_reason: action === "reject" ? reason ?? null : null,
  });
  if (error) throw error;
}

export async function retryPlaylistImport(id: string): Promise<void> {
  const { error } = await supabase.rpc("admin_retry_playlist_import", {
    p_playlist: id,
  });
  if (error) throw error;
}

export type PlaylistRequestItemStatus =
  | "pending"
  | "resolving"
  | "resolved"
  | "review_recommended"
  | "processing"
  | "completed"
  | "not_found"
  | "failed"
  | "skipped"
  | "duplicate"
  | "duration_exceeded"
  | "playlist_limit_exceeded";

export type PlaylistRequestDetailItem = {
  id: string;
  position: number;
  status: PlaylistRequestItemStatus;
  spotify_track_id: string | null;
  spotify_url: string | null;
  title: string | null;
  artists: string[];
  album: string | null;
  duration_ms: number | null;
  youtube_url: string | null;
  youtube_video_id: string | null;
  youtube_title: string | null;
  youtube_artist: string | null;
  youtube_channel: string | null;
  youtube_duration_ms: number | null;
  duration_difference_ms: number | null;
  match_confidence: number | null;
  review_reason: string | null;
  operator_message: string | null;
  error_message: string | null;
};

export type PlaylistRequestDetail = {
  request: {
    id: string;
    status: string;
    general_status:
      | "pending"
      | "analyzing"
      | "waiting_review"
      | "approved"
      | "processing"
      | "partially_completed"
      | "completed"
      | "rejected"
      | "failed"
      | null;
    original_url: string | null;
    normalized_url: string | null;
    source_type: "youtube" | "spotify" | null;
    source_resource_type: "track" | "album" | "playlist" | "video" | null;
    source_resource_id: string | null;
    created_at: string | null;
    rejection_reason: string | null;
    operator_message: string | null;
    operator_messages: string[];
    technical_error: {
      code: string | null;
      summary: string | null;
      details: Record<string, unknown> | null;
    } | null;
  };
  playlist: { id: string; name: string; type: string; approval_status: string; import_status: string };
  operator: { name: string | null };
  unit: { name: string | null; city: string | null; state: string | null };
  summary: Record<"total" | "resolved" | "review_recommended" | "not_found" | "duplicate" | "duration_exceeded" | "playlist_limit_exceeded" | "failed", number>;
  items: PlaylistRequestDetailItem[];
  operational: {
    playlist_id: string;
    request_id: string | null;
    job_id: string | null;
    state: DownloadJob["operational_status"];
    legacy_status: DownloadStatus | null;
    progress: { completed: number; processed: number; total: number };
    summary: {
      total: number;
      processed: number;
      imported: number;
      failed: number;
      not_found: number;
      review: number;
      skipped: number;
      active: number;
    };
    provider: {
      name: string;
      status: "healthy" | "degraded" | "blocked" | "probing";
      error_code: string | null;
      message: string | null;
      next_probe_at: string | null;
      last_success_at: string | null;
    };
    next_attempt_at: string | null;
    defer_count: number;
    first_deferred_at: string | null;
    deferred_seconds: number;
    permissions: { can_retry: boolean; can_upload: boolean };
  };
};

export async function getPlaylistRequestDetail(playlistId: string): Promise<PlaylistRequestDetail | null> {
  const { data, error } = await supabase.rpc("admin_playlist_request_detail", { p_playlist_id: playlistId });
  if (error) throw error;
  return (data as PlaylistRequestDetail | null) ?? null;
}

type PreparedMusicUpload = {
  session_id: string;
  upload_url: string;
  expires_at: string;
  required_headers: Record<string, string>;
};

type QueuedMusicUpload = {
  task_id: string;
  status: "queued";
};

function audioUploadMime(file: File): string {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (extension === "mp3") return "audio/mpeg";
  if (extension === "m4a") return "audio/mp4";
  if (extension === "aac") return "audio/aac";
  if (extension === "ogg" || extension === "opus") return "audio/ogg";
  if (extension === "webm") return "audio/webm";
  if (extension === "wav") return "audio/wav";
  if (extension === "flac") return "audio/flac";
  return file.type || "application/octet-stream";
}

export async function uploadPlaylistRequestItem(
  itemId: string,
  file: File,
  rightsStatement: string,
): Promise<void> {
  return uploadMusicFile({ item_id: itemId }, file, rightsStatement);
}

async function uploadMusicFile(
  target: { item_id: string } | { playlist_id: string },
  file: File,
  rightsStatement: string,
): Promise<void> {
  const { data, error } = await supabase.functions.invoke<PreparedMusicUpload>("music-upload", {
    body: {
      action: "prepare",
      ...target,
      filename: file.name,
      mime: audioUploadMime(file),
      size_bytes: file.size,
      rights_statement: rightsStatement,
    },
  });
  if (error) throw error;
  if (!data?.session_id || !data.upload_url) throw new Error("MUSIC_UPLOAD_PREPARE_INVALID_RESPONSE");

  let uploaded = false;
  try {
    const response = await fetch(data.upload_url, {
      method: "PUT",
      headers: data.required_headers,
      body: file,
    });
    uploaded = response.ok;
  } catch {
    uploaded = false;
  }

  if (!uploaded) {
    const form = new FormData();
    form.append("action", "direct_upload");
    if ("item_id" in target) form.append("item_id", target.item_id);
    else form.append("playlist_id", target.playlist_id);
    form.append("rights_statement", rightsStatement);
    form.append("mime", audioUploadMime(file));
    form.append("file", file, file.name);
    const { data: queued, error: directError } = await supabase.functions.invoke<QueuedMusicUpload>("music-upload", { body: form });
    if (directError) {
      const context = (directError as { context?: unknown }).context;
      if (context instanceof Response) {
        const payload = await context.clone().json().catch(() => null) as
          | { error?: string; diagnostic?: string }
          | null;
        if (payload?.error || payload?.diagnostic) {
          throw new Error([payload.error, payload.diagnostic].filter(Boolean).join(": "));
        }
      }
      throw directError;
    }
    if (!queued?.task_id || queued.status !== "queued") throw new Error("MUSIC_UPLOAD_QUEUE_INVALID_RESPONSE");
    return;
  }

  const { data: queued, error: completeError } = await supabase.functions.invoke<QueuedMusicUpload>("music-upload", {
    body: { action: "complete", session_id: data.session_id },
  });
  if (completeError) throw completeError;
  if (!queued?.task_id || queued.status !== "queued") throw new Error("MUSIC_UPLOAD_QUEUE_INVALID_RESPONSE");
}

export async function uploadMusicFilesToPlaylist(
  playlistId: string,
  files: File[],
  rightsStatement: string,
): Promise<number> {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(2, files.length) }, async () => {
    while (cursor < files.length) {
      const index = cursor;
      cursor += 1;
      await uploadMusicFile({ playlist_id: playlistId }, files[index], rightsStatement);
    }
  });
  await Promise.all(workers);
  return files.length;
}

export async function managePlaylistRequestItem(
  requestId: string,
  action: "ignore" | "replace_youtube" | "retry",
  itemId: string,
  youtubeUrl?: string,
): Promise<void> {
  const { error } = await supabase.rpc("admin_manage_playlist_request_item", {
    p_request_id: requestId,
    p_action: action,
    p_item_id: itemId,
    p_youtube_url: youtubeUrl ?? null,
  });
  if (error) throw error;
}

export type AcceptPlaylistRequestItemsResult = {
  queued: number;
  job_ids: string[];
};

export async function acceptPlaylistRequestItems(
  requestId: string,
  itemIds: string[],
): Promise<AcceptPlaylistRequestItemsResult> {
  const { data, error } = await supabase.rpc("admin_accept_playlist_request_items", {
    p_request_id: requestId,
    p_item_ids: itemIds,
  });
  if (error) throw error;
  return (data as AcceptPlaylistRequestItemsResult | null) ?? { queued: 0, job_ids: [] };
}

/** Enfileira a reimportação de UMA faixa (troca manual por outra URL do YouTube). */
export async function enqueueTrackReplacement(
  playlistId: string,
  sourceUrl: string,
  replaceYoutubeId?: string | null,
): Promise<string | null> {
  const { data, error } = await supabase.rpc("admin_enqueue_track_replacement", {
    p_playlist_id: playlistId,
    p_source_url: sourceUrl,
    p_replace_youtube_id: replaceYoutubeId ?? null,
  });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/** Dispensa uma faixa indisponível: tira ela do relatório de importação. */
export async function dismissSkippedTrack(playlistId: string, youtubeId: string): Promise<void> {
  const { error } = await supabase.rpc("admin_dismiss_skipped_track", {
    p_playlist_id: playlistId,
    p_youtube_id: youtubeId,
  });
  if (error) throw error;
}

export async function acknowledgePlaylistImportError(playlistId: string): Promise<void> {
  const { error } = await supabase.rpc("admin_acknowledge_playlist_import_error", {
    p_playlist_id: playlistId,
  });
  if (error) throw error;
}

export type MusicStorageOverview = {
  total_tracks: number;
  linked_tracks: number;
  orphaned_tracks: number;
  queued_deletions: number;
  failed_deletions: number;
  measured_tracks: number;
  failed_measurements: number;
  used_bytes: number;
  last_measured_at: string | null;
};

export type OrphanedMusicTrack = {
  id: string;
  title: string;
  artist: string | null;
  storage_object_key: string;
  size_bytes: number | null;
  created_at: string;
};

export async function getMusicStorageOverview(): Promise<MusicStorageOverview> {
  const { data, error } = await supabase.rpc("admin_music_storage_overview");
  if (error) throw error;
  const row = (data ?? {}) as Partial<MusicStorageOverview>;
  return {
    total_tracks: Number(row.total_tracks ?? 0),
    linked_tracks: Number(row.linked_tracks ?? 0),
    orphaned_tracks: Number(row.orphaned_tracks ?? 0),
    queued_deletions: Number(row.queued_deletions ?? 0),
    failed_deletions: Number(row.failed_deletions ?? 0),
    measured_tracks: Number(row.measured_tracks ?? 0),
    failed_measurements: Number(row.failed_measurements ?? 0),
    used_bytes: Number(row.used_bytes ?? 0),
    last_measured_at: row.last_measured_at ?? null,
  };
}

export async function listOrphanedMusicTracks(): Promise<OrphanedMusicTrack[]> {
  const { data, error } = await supabase.rpc("admin_list_orphaned_music_tracks", { p_limit: 50 });
  if (error) throw error;
  return (data ?? []) as OrphanedMusicTrack[];
}

export async function queueOrphanedMusicDeletions(): Promise<number> {
  const { data, error } = await supabase.rpc("admin_queue_orphaned_music_deletions");
  if (error) throw error;
  const result = (data ?? {}) as { queued?: unknown };
  return Number(result.queued ?? 0);
}

export type MusicStorageDeletionJob = {
  id: string;
  track_id: string;
  title: string;
  artist: string | null;
  storage_object_key: string;
  status: "queued" | "running" | "error" | string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string | null;
  created_at: string;
  updated_at: string;
};

export async function listMusicStorageDeletionJobs(): Promise<MusicStorageDeletionJob[]> {
  const { data, error } = await supabase.rpc("admin_list_storage_deletion_jobs", { p_limit: 50 });
  if (error) throw error;
  return (data ?? []) as MusicStorageDeletionJob[];
}

export async function retryMusicStorageDeletionJobs(): Promise<number> {
  const { data, error } = await supabase.rpc("admin_retry_storage_deletion_jobs");
  if (error) throw error;
  const result = (data ?? {}) as { requeued?: unknown };
  return Number(result.requeued ?? 0);
}

export type AudioQualityTrack = {
  id: string;
  title: string;
  artist: string | null;
  mime_type: string | null;
  codec: string | null;
  bitrate: number | null;
  sample_rate: number | null;
  channels: number | null;
  loudness_lufs: number | null;
  true_peak_dbfs: number | null;
  loudness_gain_db: number | null;
  source: string | null;
  processing_version: string;
  processing_revision: number;
  standard_compliant: boolean;
  target_bitrate: number | null;
  bitrate_mode: string | null;
  normalization_target_lufs: number | null;
  true_peak_target_dbtp: number | null;
  audit_status: string;
  storage_object_key: string;
  updated_at: string;
};

export type AudioProcessingTrack = AudioQualityTrack & {
  duration_ms: number | null;
  size_bytes: number | null;
  content_hash: string | null;
  public_url: string | null;
  queue_status: "queued" | "processing" | "validated" | "legacy_reviewed" | "failed" | "pending";
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  old_storage_object_key: string | null;
  new_storage_object_key: string | null;
  queue_created_at: string | null;
  queue_updated_at: string | null;
};

export async function listAudioProcessingTracks(input: {
  page: number;
  pageSize: number;
  search?: string;
  status?: string;
}): Promise<PaginatedResult<AudioProcessingTrack>> {
  const { data, error } = await supabase.rpc("admin_audio_processing_page", {
    p_search: input.search?.trim() || null,
    p_status: input.status && input.status !== "all" ? input.status : null,
    p_limit: input.pageSize,
    p_offset: (input.page - 1) * input.pageSize,
  });
  if (error) throw error;
  const payload = (data ?? {}) as { rows?: AudioProcessingTrack[]; total?: number };
  return { rows: Array.isArray(payload.rows) ? payload.rows : [], total: Number(payload.total ?? 0) };
}

export async function listAudioQualityTracks(): Promise<PaginatedResult<AudioQualityTrack>> {
  const { data, error } = await supabase.rpc("admin_audio_quality_page", { p_limit: 50, p_offset: 0 });
  if (error) throw error;
  const payload = (data ?? {}) as { rows?: AudioQualityTrack[]; total?: number };
  return { rows: Array.isArray(payload.rows) ? payload.rows : [], total: Number(payload.total ?? 0) };
}

export async function enqueueAudioReprocess(trackId: string): Promise<{ queued: boolean; status: string }> {
  const { data, error } = await supabase.rpc("admin_enqueue_audio_reprocess", { p_track_id: trackId });
  if (error) throw error;
  return data as { queued: boolean; status: string };
}

export type AudioRevision3BatchResult = {
  queued: number;
  status?: "waiting_cleanup" | "waiting_batch";
  pending_deletions?: number;
  active_remediations?: number;
  track_ids?: string[];
  batch_limit?: number;
};

export async function enqueueAudioRevision3Batch(limit: 10 | 25): Promise<AudioRevision3BatchResult> {
  const { data, error } = await supabase.rpc("admin_enqueue_audio_revision3_batch", { p_limit: limit });
  if (error) throw error;
  return data as AudioRevision3BatchResult;
}

export type PlaylistPolicy = {
  unit_id: string | null;
  global_policy: { principal_track_limit: number; secondary_playlist_limit: number };
  unit_override: { principal_track_limit: number; secondary_playlist_limit: number } | null;
  effective_policy: { principal_track_limit: number; secondary_playlist_limit: number; source: "default" | "global" | "unit" };
  can_edit: boolean;
};

export async function getPlaylistPolicy(unitId: string | null): Promise<PlaylistPolicy> {
  const { data, error } = await supabase.rpc("admin_get_playlist_policy", { p_unit_id: unitId });
  if (error) throw error;
  return data as PlaylistPolicy;
}

export async function setPlaylistPolicy(input: { unitId: string | null; principalTrackLimit: number; secondaryPlaylistLimit: number }): Promise<PlaylistPolicy> {
  const { data, error } = await supabase.rpc("admin_set_playlist_policy", {
    p_unit_id: input.unitId,
    p_principal_track_limit: input.principalTrackLimit,
    p_secondary_playlist_limit: input.secondaryPlaylistLimit,
  });
  if (error) throw error;
  return data as PlaylistPolicy;
}

export async function clearPlaylistPolicyOverride(unitId: string): Promise<PlaylistPolicy> {
  const { data, error } = await supabase.rpc("admin_clear_playlist_policy_override", { p_unit_id: unitId });
  if (error) throw error;
  return data as PlaylistPolicy;
}

export type MusicTrack = {
  playlist_track_id: string;
  track_id: string;
  position: number;
  title: string;
  artist: string | null;
  duration_ms: number | null;
  source_url: string | null;
  public_url: string | null;
  status: string;
  added_by_type: string | null;
  created_at: string | null;
  updated_at: string | null;
};

export type MusicLibraryPlaylist = {
  id: string;
  name: string;
  type: PlaylistType;
  status: string;
  approval_status: PlaylistApproval;
  import_status: PlaylistImportStatus;
  source_url: string | null;
  platform: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  import_started_at: string | null;
  import_finished_at: string | null;
  error_code: string | null;
  error_message: string | null;
  last_error_at: string | null;
  track_count: number;
  pending_upload_count?: number;
  latest_job: Record<string, unknown> | null;
  tracks: MusicTrack[];
};

export type OperatorRequestHistory = {
  id: string;
  playlist_id: string;
  name: string;
  type: PlaylistType;
  approval_status: PlaylistApproval | "superseded";
  import_status: PlaylistImportStatus;
  source_url: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  error_message: string | null;
  track_count: number;
  latest_job: Record<string, unknown> | null;
  tracks: MusicTrack[];
};

export type OperatorMusicLibrary = {
  id: string;
  display_name: string;
  username: string | null;
  email: string | null;
  active: boolean;
  role: string;
  unit_id: string;
  unit_name: string | null;
  unit_city: string | null;
  unit_state: string | null;
  updated_at: string;
  playlists: MusicLibraryPlaylist[];
  request_history: OperatorRequestHistory[];
};

export type MusicLibraryFilters = PageParams & {
  search?: string;
};

export async function listOperatorMusicLibrary(): Promise<OperatorMusicLibrary[]> {
  const { data, error } = await supabase.rpc("admin_music_library_page", {
    p_limit: 100,
    p_offset: 0,
    p_search: null,
  });
  if (error) throw error;
  const payload = (data ?? {}) as { rows?: unknown };
  return (Array.isArray(payload.rows) ? payload.rows : []) as OperatorMusicLibrary[];
}

export async function listOperatorMusicLibraryPage(
  filters: MusicLibraryFilters,
): Promise<PaginatedResult<OperatorMusicLibrary>> {
  const { data, error } = await supabase.rpc("admin_music_library_page", {
    p_limit: filters.pageSize,
    p_offset: Math.max(0, filters.page - 1) * filters.pageSize,
    p_search: filters.search?.trim() || null,
  });
  if (error) throw error;

  const payload = (data ?? {}) as { rows?: unknown; total?: unknown };
  return {
    rows: (Array.isArray(payload.rows) ? payload.rows : []) as OperatorMusicLibrary[],
    total: typeof payload.total === "number" ? payload.total : 0,
  };
}

export async function renameMusicPlaylist(id: string, name: string): Promise<void> {
  const { error } = await supabase.rpc("admin_rename_music_playlist", {
    p_playlist: id,
    p_name: name,
  });
  if (error) throw error;
}

export async function removePlaylistTrack(playlistTrackId: string): Promise<void> {
  const { error } = await supabase.rpc("admin_remove_playlist_track", {
    p_playlist_track: playlistTrackId,
  });
  if (error) throw error;
}

export async function archiveSecondaryPlaylist(id: string): Promise<void> {
  const { error } = await supabase.rpc("admin_archive_secondary_playlist", {
    p_playlist: id,
  });
  if (error) throw error;
}

export async function reimportPlaylistRequest(id: string): Promise<void> {
  const { error } = await supabase.rpc("admin_reimport_playlist_request", {
    p_request: id,
  });
  if (error) throw error;
}

export type ClearPlaylistRequestsResult = {
  success: boolean;
  cleared_count: number;
  pending_preserved: number;
};

export async function clearOperatorPlaylistRequests(
  operatorId: string,
  playlistId?: string | null,
): Promise<ClearPlaylistRequestsResult> {
  const { data, error } = await supabase.rpc("admin_clear_operator_playlist_requests", {
    p_operator_id: operatorId,
    p_playlist_id: playlistId ?? null,
  });
  if (error) throw error;
  return data as ClearPlaylistRequestsResult;
}
