import { errorMessage } from "@/lib/errors";
import { useEffect, useMemo, useState } from "react";
import { useMusicMutations } from "./useMusicMutations";
import { LibraryStatCards, RequestFilterBar, RequestStatCards } from "./RequestsToolbar";
import { ConfirmActionDialog, LibraryUploadDialog, ReviewDecisionDialog } from "./MusicasDialogs";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { RefreshCw, Inbox, Loader2, Library, Pencil, Trash2, Archive, HardDrive, Activity } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { countPlaylistStats, getMusicStorageOverview, listMusicStorageDeletionJobs, listOrphanedMusicTracks, listOperatorMusicLibraryPage, listPlaylistAdminNotes, listPlaylists, listAudioProcessingTracks, savePlaylistAdminNote, type MusicLibraryPlaylist, type MusicTrack, type OperatorMusicLibrary, type OperatorRequestHistory, type Playlist } from "./queries";
import { useAuth } from "@/features/auth/AuthProvider";
import { getIntegrationStatus } from "@/features/integracao/queries";
import { ExportCsvButton, PaginationFooter, ErrorState, RetryButton } from "@/components/shared";
import { buildPeriodRange, todayInput, type PeriodPreset } from "@/lib/period";
import { useDebounce } from "@/hooks/useDebounce";
import { detectPlatform } from "./components";
import { PLAYLIST_EXPORT_COLUMNS, playlistRefreshActive, operatorTotals, LEGACY_PLAYLIST_NOTES_KEY, readLegacyPlaylistNotes } from "./helpers";
import { AudioProcessingSection } from "./AudioProcessingSection";
import { MusicStorageSection } from "./MusicStorageSection";
import { MusicLibrarySection } from "./MusicLibrarySection";
import { OperatorLibraryPanel } from "./OperatorLibraryPanel";
import { PlaylistList, PlaylistCardSkeleton, EmptyState } from "./PlaylistList";
import { DetailPanel } from "./DetailPanel";


/* --------------------------------- Página --------------------------------- */

export function MusicasPage() {
  const qc = useQueryClient();
  const { adminUser } = useAuth();
  const canReprocessAudio = adminUser?.role === "superadmin";
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedStatus = searchParams.get("status");
  const requestedPeriod = searchParams.get("period");
  const initialStatus = ["pending", "approved", "rejected", "import_failed"].includes(requestedStatus ?? "")
    ? requestedStatus as string
    : "all";
  const initialPeriod = ["7d", "30d", "90d", "custom"].includes(requestedPeriod ?? "")
    ? requestedPeriod as PeriodPreset
    : "7d";
  const requestedArea = searchParams.get("area");
  const [activeArea, setActiveArea] = useState<"requests" | "library" | "processing" | "storage">(
    requestedArea === "library" || requestedArea === "processing" || requestedArea === "storage" ? requestedArea : "requests",
  );
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [librarySearch, setLibrarySearch] = useState("");
  const [processingSearch, setProcessingSearch] = useState("");
  const [processingStatus, setProcessingStatus] = useState("all");
  const [processingPage, setProcessingPage] = useState(1);
  const [processingPageSize, setProcessingPageSize] = useState(25);
  const [requestsPage, setRequestsPage] = useState(1);
  const [libraryPage, setLibraryPage] = useState(1);
  const [requestsPageSize, setRequestsPageSize] = useState(25);
  const [libraryPageSize, setLibraryPageSize] = useState(25);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [typeFilter, setTypeFilter] = useState(searchParams.get("type") ?? "all");
  const [platformFilter, setPlatformFilter] = useState(searchParams.get("platform") ?? "all");
  const [dateFilter, setDateFilter] = useState<PeriodPreset>(initialPeriod);
  const [customFrom, setCustomFrom] = useState(searchParams.get("from") ?? todayInput());
  const [customTo, setCustomTo] = useState(searchParams.get("to") ?? todayInput());
  const [operatorRequestFilter, setOperatorRequestFilter] = useState<string | null>(null);
  const debouncedSearch = useDebounce(search, 350);
  const debouncedLibrarySearch = useDebounce(librarySearch, 350);
  const debouncedProcessingSearch = useDebounce(processingSearch, 350);
  const requestPeriodRange = useMemo(
    () => {
      const range = buildPeriodRange(dateFilter, customFrom, customTo);
      // Presets ficam abertos até o momento de cada consulta. Fixar o fim no
      // mount fazia solicitações novas só aparecerem depois de recarregar/login.
      return dateFilter === "custom" ? range : { ...range, endAt: null };
    },
    [dateFilter, customFrom, customTo],
  );

  const [detailId, setDetailId] = useState<string | null>(null);
  const [selectedOperatorId, setSelectedOperatorId] = useState<string | null>(null);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<MusicLibraryPlaylist | null>(null);
  const [renameName, setRenameName] = useState("");
  const [removeTrackTarget, setRemoveTrackTarget] = useState<{
    playlist: MusicLibraryPlaylist;
    track: MusicTrack;
  } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<MusicLibraryPlaylist | null>(null);
  const [reimportRequestTarget, setReimportRequestTarget] = useState<OperatorRequestHistory | null>(null);
  const [clearRequestsTarget, setClearRequestsTarget] = useState<OperatorMusicLibrary | null>(null);
  const [libraryUploadTarget, setLibraryUploadTarget] = useState<MusicLibraryPlaylist | null>(null);
  const [confirmState, setConfirmState] = useState<{ id: string; action: "approve" | "reject" } | null>(
    null,
  );
  const [noteDraft, setNoteDraft] = useState("");
  const [storageCleanupOpen, setStorageCleanupOpen] = useState(false);

  useEffect(() => {
    const entries = Object.entries(readLegacyPlaylistNotes());
    if (entries.length === 0) {
      localStorage.removeItem(LEGACY_PLAYLIST_NOTES_KEY);
      return;
    }

    let cancelled = false;
    void Promise.allSettled(
      entries.map(([playlistId, content]) => savePlaylistAdminNote(playlistId, content)),
    ).then((results) => {
      if (cancelled) return;

      const failed = Object.fromEntries(
        entries.filter((_, index) => results[index]?.status === "rejected"),
      );
      const migratedCount = entries.length - Object.keys(failed).length;

      if (Object.keys(failed).length === 0) localStorage.removeItem(LEGACY_PLAYLIST_NOTES_KEY);
      else localStorage.setItem(LEGACY_PLAYLIST_NOTES_KEY, JSON.stringify(failed));

      if (migratedCount > 0) {
        qc.invalidateQueries({ queryKey: ["playlist-admin-notes"] });
        toast.success(`${migratedCount} observação(ões) antiga(s) migrada(s) para o Supabase`);
      }
      if (Object.keys(failed).length > 0) {
        toast.warning("Algumas observações antigas ainda não puderam ser migradas");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [qc]);

  useEffect(() => {
    setRequestsPage(1);
  }, [debouncedSearch, statusFilter, typeFilter, platformFilter, dateFilter, customFrom, customTo, operatorRequestFilter]);

  useEffect(() => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      const sync = (key: string, value: string, fallback: string) => value === fallback ? next.delete(key) : next.set(key, value);
      sync("q", search.trim(), "");
      sync("type", typeFilter, "all");
      sync("platform", platformFilter, "all");
      sync("area", activeArea, "requests");
      if (dateFilter === "custom") {
        next.set("from", customFrom);
        next.set("to", customTo);
      } else {
        next.delete("from");
        next.delete("to");
      }
      return next;
    }, { replace: true });
  }, [activeArea, customFrom, customTo, dateFilter, platformFilter, search, setSearchParams, typeFilter]);

  useEffect(() => {
    setLibraryPage(1);
  }, [debouncedLibrarySearch]);

  useEffect(() => {
    setProcessingPage(1);
  }, [debouncedProcessingSearch, processingStatus]);

  const { data, isLoading, isError, error, refetch, isFetching, isPlaceholderData } = useQuery({
    queryKey: [
      "playlists",
      requestsPage,
      requestsPageSize,
      debouncedSearch,
      statusFilter,
      typeFilter,
      platformFilter,
      dateFilter,
      requestPeriodRange.startAt,
      requestPeriodRange.endAt,
      operatorRequestFilter,
    ],
    queryFn: () =>
      listPlaylists({
        page: requestsPage,
        pageSize: requestsPageSize,
        search: debouncedSearch,
        operatorId: operatorRequestFilter,
        status: statusFilter,
        type: typeFilter,
        platform: platformFilter,
        startAt: requestPeriodRange.startAt,
        endAt: requestPeriodRange.endAt,
    }),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    enabled: activeArea === "requests",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: (query) => {
      const rows = query.state.data?.rows;
      const active = rows?.some(
        (p) =>
          p.import_status === "processing" ||
          p.download?.status === "queued" ||
          p.download?.status === "running",
      );
      return active ? 5000 : 15000;
    },
  });
  const statsQuery = useQuery({
    queryKey: ["playlist-stats"],
    queryFn: countPlaylistStats,
    staleTime: 30_000,
  });
  const libraryQuery = useQuery({
    queryKey: ["music-library", libraryPage, libraryPageSize, debouncedLibrarySearch],
    queryFn: () =>
      listOperatorMusicLibraryPage({
        page: libraryPage,
        pageSize: libraryPageSize,
        search: debouncedLibrarySearch,
    }),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    enabled: activeArea === "library",
    refetchInterval: (query) => {
      const rows = query.state.data?.rows;
      const active = rows?.some((operator) =>
        operator.playlists.some(playlistRefreshActive),
      );
      return active ? 5000 : false;
    },
  });
  const storageOverviewQuery = useQuery({
    queryKey: ["music-storage-overview"],
    queryFn: getMusicStorageOverview,
    staleTime: 30_000,
    enabled: activeArea === "storage",
    refetchInterval: (query) => Number(query.state.data?.queued_deletions ?? 0) > 0 ? 5000 : false,
  });
  const orphanedTracksQuery = useQuery({
    queryKey: ["orphaned-music-tracks"],
    queryFn: listOrphanedMusicTracks,
    staleTime: 30_000,
    enabled: activeArea === "storage",
  });
  const storageDeletionJobsQuery = useQuery({
    queryKey: ["music-storage-deletion-jobs"],
    queryFn: listMusicStorageDeletionJobs,
    staleTime: 10_000,
    enabled: activeArea === "storage",
    refetchInterval: (query) => (query.state.data?.length ?? 0) > 0 ? 5000 : false,
  });
  const audioProcessingQuery = useQuery({
    queryKey: ["audio-processing-v2", processingPage, processingPageSize, debouncedProcessingSearch, processingStatus],
    queryFn: () => listAudioProcessingTracks({
      page: processingPage,
      pageSize: processingPageSize,
      search: debouncedProcessingSearch,
      status: processingStatus,
    }),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    enabled: activeArea === "processing",
    refetchInterval: (query) => query.state.data?.rows.some((row) => ["queued", "processing"].includes(row.queue_status)) ? 5000 : false,
  });
  const processingHealthQuery = useQuery({
    queryKey: ["integration-status"],
    queryFn: getIntegrationStatus,
    staleTime: 15_000,
    enabled: activeArea === "processing",
    refetchInterval: 60_000,
  });
  const playlistNotesQuery = useQuery({
    queryKey: ["playlist-admin-notes", detailId],
    queryFn: () => listPlaylistAdminNotes(detailId!),
    enabled: Boolean(detailId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!detailId || !playlistNotesQuery.data) return;
    setNoteDraft(playlistNotesQuery.data[0]?.content ?? "");
  }, [detailId, playlistNotesQuery.data]);

  const toggle = (cur: string, val: string, set: (v: string) => void) =>
    set(cur === val ? "all" : val);
  const changeStatusFilter = (value: string) => {
    setStatusFilter(value);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value === "all") next.delete("status");
      else next.set("status", value);
      return next;
    }, { replace: true });
  };
  const changeDateFilter = (value: PeriodPreset) => {
    setDateFilter(value);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value === "7d") next.delete("period");
      else next.set("period", value);
      return next;
    }, { replace: true });
  };
  const requestHasFilters =
    Boolean(debouncedSearch.trim()) ||
    statusFilter !== "all" ||
    typeFilter !== "all" ||
    platformFilter !== "all" ||
    dateFilter !== "7d" ||
    Boolean(operatorRequestFilter);
  const clearRequestFilters = () => {
    setSearch("");
    setStatusFilter("all");
    setTypeFilter("all");
    setPlatformFilter("all");
    setDateFilter("7d");
    setOperatorRequestFilter(null);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("status");
      next.delete("period");
      return next;
    }, { replace: true });
  };

  const { storageCleanupMutation, storageRetryMutation, audioReprocessMutation, audioBatchMutation, mutation, retryMutation, reimportRequestMutation, acknowledgeImportErrorMutation, renameMutation, removeTrackMutation, archiveMutation, clearRequestsMutation, libraryUploadMutation, noteMutation } = useMusicMutations({
    closeStorageCleanup: () => setStorageCleanupOpen(false),
    closeReview: () => setConfirmState(null),
    closeReimport: () => setReimportRequestTarget(null),
    closeRename: () => {
      setRenameTarget(null);
      setRenameName("");
    },
    closeRemoveTrack: () => setRemoveTrackTarget(null),
    closeArchive: () => {
      setArchiveTarget(null);
      setSelectedPlaylistId(null);
    },
    closeClearRequests: () => setClearRequestsTarget(null),
    closeUpload: () => setLibraryUploadTarget(null),
    setNoteDraft,
  });

  const playlists = data?.rows ?? [];
  const playlistsTotal = data?.total ?? 0;
  const withPlatform = useMemo(
    () => playlists.map((p) => ({ p, platform: detectPlatform(p.source_url) })),
    [playlists],
  );
  const filtered = withPlatform;
  const stats = statsQuery.data ?? {
    pending: 0,
    approved: 0,
    rejected: 0,
    importFailed: 0,
    today: 0,
    week: 0,
  };

  const libraryStats = useMemo(() => {
    const rows = libraryQuery.data?.rows ?? [];
    return {
      operators: libraryQuery.data?.total ?? 0,
      withPlaylists: rows.filter((operator) => operator.playlists.length > 0).length,
      totalTracks: rows.reduce((sum, operator) => sum + operatorTotals(operator).tracks, 0),
      failedImports: rows.reduce((sum, operator) => sum + operatorTotals(operator).failed, 0),
    };
  }, [libraryQuery.data]);

  const operators = libraryQuery.data?.rows ?? [];
  const operatorsTotal = libraryQuery.data?.total ?? 0;
  const activeRefreshing = activeArea === "requests"
    ? isFetching
    : activeArea === "library"
      ? libraryQuery.isFetching
      : activeArea === "processing"
        ? audioProcessingQuery.isFetching || processingHealthQuery.isFetching
        : storageOverviewQuery.isFetching || orphanedTracksQuery.isFetching || storageDeletionJobsQuery.isFetching;
  const refreshActiveArea = () => {
    if (activeArea === "requests") {
      void refetch();
      return;
    }
    if (activeArea === "library") {
      void libraryQuery.refetch();
      return;
    }
    if (activeArea === "processing") {
      void audioProcessingQuery.refetch();
      void processingHealthQuery.refetch();
      return;
    }
    void storageOverviewQuery.refetch();
    void orphanedTracksQuery.refetch();
    void storageDeletionJobsQuery.refetch();
  };

  const detail = useMemo(
    () => playlists.find((p) => p.id === detailId) ?? null,
    [playlists, detailId],
  );
  const selectedOperator = useMemo(
    () => operators.find((operator) => operator.id === selectedOperatorId) ?? null,
    [operators, selectedOperatorId],
  );
  const confirmPlaylist = useMemo(
    () => playlists.find((p) => p.id === confirmState?.id) ?? null,
    [playlists, confirmState],
  );

  const openDetail = (p: Playlist) => {
    setNoteDraft("");
    setDetailId(p.id);
  };

  const askApprove = (id: string) => setConfirmState({ id, action: "approve" });
  const askReject = (id: string) => setConfirmState({ id, action: "reject" });

  return (
    <>
      <PageHeader
        title="Músicas"
        description="Central de aprovação das playlists enviadas pelos operadores."
        action={
          <>
            {activeArea === "requests" && <ExportCsvButton filename="playlists-filtradas" rows={playlists} columns={PLAYLIST_EXPORT_COLUMNS} fetchPage={(page, pageSize) => listPlaylists({ page, pageSize, search: debouncedSearch, operatorId: operatorRequestFilter, status: statusFilter, type: typeFilter, platform: platformFilter, startAt: requestPeriodRange.startAt, endAt: requestPeriodRange.endAt })} />}
            <Button
              variant="outline"
              size="sm"
              onClick={refreshActiveArea}
              disabled={activeRefreshing}
            >
              <RefreshCw className={cn("h-4 w-4", activeRefreshing && "animate-spin")} />
              Atualizar
            </Button>
          </>
        }
      />

      <div className="mb-5 inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-card p-1 shadow-sm">
        <AreaButton
          active={activeArea === "requests"}
          icon={<Inbox className="h-4 w-4" />}
          onClick={() => setActiveArea("requests")}
        >
          Solicitações de playlists
        </AreaButton>
        <AreaButton
          active={activeArea === "library"}
          icon={<Library className="h-4 w-4" />}
          onClick={() => setActiveArea("library")}
        >
          Biblioteca dos Operadores
        </AreaButton>
        <AreaButton
          active={activeArea === "processing"}
          icon={<Activity className="h-4 w-4" />}
          onClick={() => setActiveArea("processing")}
        >
          Processamento
        </AreaButton>
        <AreaButton
          active={activeArea === "storage"}
          icon={<HardDrive className="h-4 w-4" />}
          onClick={() => setActiveArea("storage")}
        >
          Armazenamento
        </AreaButton>
      </div>

      {activeArea === "requests" ? (
        <>
      <RequestStatCards
        stats={stats}
        loading={statsQuery.isLoading}
        statusFilter={statusFilter}
        onToggleStatus={(value) => toggle(statusFilter, value, changeStatusFilter)}
      />
      <RequestFilterBar
        search={search}
        onSearchChange={setSearch}
        shownCount={filtered.length}
        total={playlistsTotal}
        hasFilters={requestHasFilters}
        onClearFilters={clearRequestFilters}
        typeFilter={typeFilter}
        onToggleType={(value) => toggle(typeFilter, value, setTypeFilter)}
        platformFilter={platformFilter}
        onTogglePlatform={(value) => toggle(platformFilter, value, setPlatformFilter)}
        dateFilter={dateFilter}
        customFrom={customFrom}
        customTo={customTo}
        onDateFilterChange={changeDateFilter}
        onCustomFromChange={setCustomFrom}
        onCustomToChange={setCustomTo}
      />

      {/* Lista */}
      {isError ? (
        <Card className="shadow-sm">
          <ErrorState
            title="Não foi possível carregar as solicitações."
            description={errorMessage(error)}
            action={<RetryButton onClick={() => refetch()} disabled={isFetching} />}
          />
        </Card>
      ) : isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <PlaylistCardSkeleton key={i} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState onRefresh={() => refetch()} refreshing={isFetching} />
      ) : (
        <PlaylistList
          items={filtered}
          busy={mutation.isPending || retryMutation.isPending}
          onOpen={openDetail}
          onApprove={askApprove}
          onReject={askReject}
          onRetry={(id) => retryMutation.mutate({ id })}
          onAcknowledgeError={(id) => acknowledgeImportErrorMutation.mutate(id)}
        />
      )}

      {!isError && (
        <PaginationFooter
          page={requestsPage}
          pageSize={requestsPageSize}
          total={playlistsTotal}
          isLoading={isLoading || isFetching}
          onPageChange={setRequestsPage}
          onPageSizeChange={(value) => {
            setRequestsPageSize(value);
            setRequestsPage(1);
          }}
        />
      )}

        </>
      ) : activeArea === "library" ? (
        <>
        <LibraryStatCards stats={libraryStats} pageOnly={operatorsTotal > operators.length} loading={libraryQuery.isLoading} />
        <MusicLibrarySection
          operators={operators}
          search={librarySearch}
          page={libraryPage}
          pageSize={libraryPageSize}
          total={operatorsTotal}
          loading={libraryQuery.isLoading}
          error={libraryQuery.error as Error | null}
          refreshing={libraryQuery.isFetching}
          busy={
            renameMutation.isPending ||
            removeTrackMutation.isPending ||
            archiveMutation.isPending ||
            retryMutation.isPending ||
            reimportRequestMutation.isPending
          }
          onSearchChange={setLibrarySearch}
          onPageChange={setLibraryPage}
          onPageSizeChange={(value) => {
            setLibraryPageSize(value);
            setLibraryPage(1);
          }}
          onRefresh={() => libraryQuery.refetch()}
          onOpenOperator={(operator) => {
            setSelectedOperatorId(operator.id);
            setSelectedPlaylistId(operator.playlists[0]?.id ?? null);
          }}
          onViewRequests={(operator) => {
            setSearch("");
            setOperatorRequestFilter(operator.id);
            setActiveArea("requests");
          }}
        />
        </>
      ) : activeArea === "processing" ? (
        <AudioProcessingSection
          tracks={audioProcessingQuery.data?.rows ?? []}
          total={audioProcessingQuery.data?.total ?? 0}
          health={processingHealthQuery.data ?? null}
          search={processingSearch}
          status={processingStatus}
          page={processingPage}
          pageSize={processingPageSize}
          loading={audioProcessingQuery.isLoading || processingHealthQuery.isLoading}
          error={(audioProcessingQuery.error ?? processingHealthQuery.error) as Error | null}
          refreshing={audioProcessingQuery.isFetching || processingHealthQuery.isFetching}
          reprocessing={audioReprocessMutation.isPending}
          batching={audioBatchMutation.isPending}
          canReprocess={canReprocessAudio}
          onSearchChange={setProcessingSearch}
          onStatusChange={setProcessingStatus}
          onPageChange={setProcessingPage}
          onPageSizeChange={(value) => { setProcessingPageSize(value); setProcessingPage(1); }}
          onRefresh={refreshActiveArea}
          onReprocess={(trackId) => audioReprocessMutation.mutate(trackId)}
          onBatch={(limit) => audioBatchMutation.mutate(limit)}
        />
      ) : (
        <MusicStorageSection
          overview={storageOverviewQuery.data ?? null}
          tracks={orphanedTracksQuery.data ?? []}
          deletionJobs={storageDeletionJobsQuery.data ?? []}
          loading={storageOverviewQuery.isLoading || orphanedTracksQuery.isLoading || storageDeletionJobsQuery.isLoading}
          error={(storageOverviewQuery.error ?? orphanedTracksQuery.error ?? storageDeletionJobsQuery.error) as Error | null}
          refreshing={storageOverviewQuery.isFetching || orphanedTracksQuery.isFetching || storageDeletionJobsQuery.isFetching}
          retrying={storageRetryMutation.isPending}
          onRefresh={refreshActiveArea}
          onCleanup={() => setStorageCleanupOpen(true)}
          onRetryFailed={() => storageRetryMutation.mutate()}
        />
      )}

      {/* Drawer de detalhes */}
      <Sheet open={Boolean(detailId)} onOpenChange={(o) => !o && setDetailId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {!detail && (isLoading || isPlaceholderData) && (
            <div className="flex min-h-48 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando detalhes da solicitação...
            </div>
          )}
          {!detail && !isLoading && !isPlaceholderData && (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-4 text-center text-sm text-muted-foreground">
              <p>
                Esta solicitação não aparece mais com os filtros atuais. Ela pode ter mudado de status ou estar fora do
                período selecionado.
              </p>
              <Button variant="outline" size="sm" onClick={() => setDetailId(null)}>
                Fechar
              </Button>
            </div>
          )}
          {detail && (
            <DetailPanel
              p={detail}
              platform={detectPlatform(detail.source_url)}
              note={noteDraft}
              notes={playlistNotesQuery.data ?? []}
              notesLoading={playlistNotesQuery.isLoading}
              notesError={playlistNotesQuery.isError}
              onNoteChange={setNoteDraft}
              onRetryNotes={() => playlistNotesQuery.refetch()}
              onSaveNote={() => noteMutation.mutate({ id: detail.id, content: noteDraft })}
              noteSaving={noteMutation.isPending}
              busy={mutation.isPending || retryMutation.isPending}
              onApprove={() => askApprove(detail.id)}
              onReject={() => askReject(detail.id)}
              onRetry={() => retryMutation.mutate({ id: detail.id })}
              onAcknowledgeError={() => acknowledgeImportErrorMutation.mutate(detail.id)}
            />
          )}
        </SheetContent>
      </Sheet>

      {/* Biblioteca de um operador */}
      <Sheet open={Boolean(selectedOperatorId)} onOpenChange={(o) => !o && setSelectedOperatorId(null)}>
        <SheetContent className="w-[calc(100vw-1rem)] overflow-x-hidden overflow-y-auto p-4 sm:max-w-6xl sm:p-6">
          {selectedOperator && (
            <OperatorLibraryPanel
              operator={selectedOperator}
              selectedPlaylistId={selectedPlaylistId}
              busy={
                renameMutation.isPending ||
                removeTrackMutation.isPending ||
                archiveMutation.isPending ||
                retryMutation.isPending ||
                reimportRequestMutation.isPending ||
                clearRequestsMutation.isPending ||
                libraryUploadMutation.isPending
              }
              onSelectPlaylist={setSelectedPlaylistId}
              onRename={(playlist) => {
                setRenameTarget(playlist);
                setRenameName(playlist.name);
              }}
              onRetry={(playlist) => retryMutation.mutate({ id: playlist.id })}
              onReimportRequest={setReimportRequestTarget}
              onClearRequests={() => setClearRequestsTarget(selectedOperator)}
              onUpload={setLibraryUploadTarget}
              onReview={(playlist) => {
                setSelectedOperatorId(null);
                setOperatorRequestFilter(selectedOperator.id);
                setActiveArea("requests");
                setDetailId(playlist.id);
              }}
              onArchive={setArchiveTarget}
              onRemoveTrack={(playlist, track) => setRemoveTrackTarget({ playlist, track })}
            />
          )}
        </SheetContent>
      </Sheet>

      <ConfirmActionDialog
        open={Boolean(clearRequestsTarget)}
        onClose={() => setClearRequestsTarget(null)}
        title="Limpar solicitações concluídas?"
        description={`As solicitações de ${clearRequestsTarget?.display_name ?? "este operador"} deixarão de aparecer no Admin e no App. O histórico técnico e a auditoria serão preservados no banco. Solicitações ainda pendentes não serão removidas.`}
        confirmLabel="Limpar solicitações"
        confirmIcon={<Trash2 className="h-4 w-4" />}
        destructive
        pending={clearRequestsMutation.isPending}
        disabled={!clearRequestsTarget}
        onConfirm={() => clearRequestsTarget && clearRequestsMutation.mutate(clearRequestsTarget)}
      />

      <LibraryUploadDialog
        key={libraryUploadTarget?.id ?? "upload-closed"}
        target={libraryUploadTarget}
        pending={libraryUploadMutation.isPending}
        onClose={() => setLibraryUploadTarget(null)}
        onSubmit={(files) => libraryUploadTarget && libraryUploadMutation.mutate({ target: libraryUploadTarget, files })}
      />

      <ConfirmActionDialog
        open={Boolean(reimportRequestTarget)}
        onClose={() => setReimportRequestTarget(null)}
        title="Reupar este envio?"
        description="A Playlist principal ativa será importada novamente a partir deste link histórico. Os demais envios e suas músicas preservadas continuarão salvos."
        confirmLabel="Confirmar reupload"
        pending={reimportRequestMutation.isPending}
        disabled={!reimportRequestTarget}
        onConfirm={() => reimportRequestTarget && reimportRequestMutation.mutate(reimportRequestTarget.id)}
      >
        {reimportRequestTarget?.source_url && (
          <p className="break-all rounded-md bg-muted p-3 text-xs text-muted-foreground">
            {reimportRequestTarget.source_url}
          </p>
        )}
      </ConfirmActionDialog>

      <ConfirmActionDialog
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title="Renomear playlist"
        description="O novo nome aparece na biblioteca musical do operador."
        confirmLabel="Salvar nome"
        confirmIcon={<Pencil className="h-4 w-4" />}
        pending={renameMutation.isPending}
        disabled={!renameName.trim()}
        onConfirm={() => renameTarget && renameMutation.mutate({ id: renameTarget.id, name: renameName.trim() })}
      >
        <Input value={renameName} onChange={(e) => setRenameName(e.target.value)} maxLength={80} autoFocus />
      </ConfirmActionDialog>

      <ConfirmActionDialog
        open={Boolean(removeTrackTarget)}
        onClose={() => setRemoveTrackTarget(null)}
        title="Remover música da playlist"
        description="A faixa sai desta playlist, mas o arquivo importado não é apagado do armazenamento."
        confirmLabel="Remover"
        confirmIcon={<Trash2 className="h-4 w-4" />}
        destructive
        pending={removeTrackMutation.isPending}
        onConfirm={() =>
          removeTrackTarget &&
          removeTrackMutation.mutate({ playlistTrackId: removeTrackTarget.track.playlist_track_id })
        }
      >
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{removeTrackTarget?.track.title ?? "—"}</p>
          <p className="text-muted-foreground">
            {removeTrackTarget?.playlist.name ?? "Playlist"} · {removeTrackTarget?.track.artist ?? "artista não informado"}
          </p>
        </div>
      </ConfirmActionDialog>

      <ConfirmActionDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        title="Arquivar playlist secundária"
        description="A playlist deixa de aparecer na biblioteca ativa. A playlist principal não pode ser arquivada por aqui."
        confirmLabel="Arquivar"
        confirmIcon={<Archive className="h-4 w-4" />}
        destructive
        pending={archiveMutation.isPending}
        disabled={archiveTarget?.type !== "secondary"}
        onConfirm={() => archiveTarget && archiveMutation.mutate({ id: archiveTarget.id })}
      >
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{archiveTarget?.name ?? "—"}</p>
          <p className="text-muted-foreground">{archiveTarget?.track_count ?? 0} músicas</p>
        </div>
      </ConfirmActionDialog>

      <ConfirmActionDialog
        open={storageCleanupOpen}
        onClose={() => setStorageCleanupOpen(false)}
        title="Limpar faixas sem playlist"
        description="As faixas listadas serão desativadas e enviadas para a fila protegida de exclusão no R2. Cada exclusão é verificada novamente pelo Worker antes de remover o arquivo."
        confirmLabel="Enviar para limpeza"
        confirmIcon={<Trash2 className="h-4 w-4" />}
        destructive
        pending={storageCleanupMutation.isPending}
        onConfirm={() => storageCleanupMutation.mutate()}
      >
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning-foreground">
          Essa ação não remove músicas vinculadas a playlists. A execução depende do Worker de importação estar ativo.
        </div>
      </ConfirmActionDialog>

      <ReviewDecisionDialog
        key={confirmState ? `${confirmState.action}-${confirmState.id}` : "review-closed"}
        action={confirmState?.action ?? null}
        playlist={confirmPlaylist}
        pending={mutation.isPending}
        onClose={() => setConfirmState(null)}
        onConfirm={(reason) =>
          confirmState && mutation.mutate({ id: confirmState.id, action: confirmState.action, reason })
        }
      />
    </>
  );
}


function AreaButton({
  active,
  icon,
  onClick,
  children,
}: {
  active: boolean;
  icon: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors",
        active
          ? "bg-background text-foreground shadow-sm ring-1 ring-border"
          : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
      )}
    >
      {icon}
      {children}
    </button>
  );
}
