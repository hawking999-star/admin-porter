import { UPLOAD_RIGHTS_DECLARATION } from "./MusicasDialogs";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { archiveSecondaryPlaylist, acknowledgePlaylistImportError, clearOperatorPlaylistRequests, removePlaylistTrack, renameMusicPlaylist, queueOrphanedMusicDeletions, retryMusicStorageDeletionJobs, enqueueAudioReprocess, enqueueAudioRevision3Batch, reimportPlaylistRequest, retryPlaylistImport, uploadMusicFilesToPlaylist, reviewPlaylist, savePlaylistAdminNote, type MusicLibraryPlaylist, type OperatorMusicLibrary, type PlaylistAdminNote } from "./queries";

/** Ações (mutations) da tela de Músicas. Os callbacks em `ui` fecham diálogos após sucesso. */
export function useMusicMutations(ui: {
  closeStorageCleanup: () => void;
  closeReview: () => void;
  closeReimport: () => void;
  closeRename: () => void;
  closeRemoveTrack: () => void;
  closeArchive: () => void;
  closeClearRequests: () => void;
  closeUpload: () => void;
  setNoteDraft: (value: string) => void;
}) {
  const qc = useQueryClient();
  const invalidateMusic = () => {
    qc.invalidateQueries({ queryKey: ["playlists"] });
    qc.invalidateQueries({ queryKey: ["playlist-stats"] });
    qc.invalidateQueries({ queryKey: ["music-library"] });
    qc.invalidateQueries({ queryKey: ["music-storage-overview"] });
    qc.invalidateQueries({ queryKey: ["orphaned-music-tracks"] });
    qc.invalidateQueries({ queryKey: ["music-storage-deletion-jobs"] });
  };

  const storageCleanupMutation = useMutation({
    mutationFn: queueOrphanedMusicDeletions,
    onSuccess: (queued) => {
      invalidateMusic();
      ui.closeStorageCleanup();
      toast.success(queued ? `${queued} faixa(s) enviada(s) para limpeza` : "Nenhuma faixa sem playlist para limpar");
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível agendar a limpeza", { description: errorMessage(err) });
    },
  });

  const storageRetryMutation = useMutation({
    mutationFn: retryMusicStorageDeletionJobs,
    onSuccess: (requeued) => {
      invalidateMusic();
      toast.success(requeued ? `${requeued} exclusão(ões) reenfileirada(s)` : "Nenhuma exclusão com erro para reenfileirar");
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível reenfileirar as exclusões", { description: errorMessage(err) });
    },
  });
  const audioReprocessMutation = useMutation({
    mutationFn: enqueueAudioReprocess,
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ["audio-processing-v2"] });
      toast.success(result.queued ? "Faixa enviada para reprocessamento audio-v2" : "Faixa preservada e marcada como pendente");
    },
    onError: (err: unknown) => toast.error("Não foi possível reprocessar a faixa", { description: errorMessage(err) }),
  });
  const audioBatchMutation = useMutation({
    mutationFn: enqueueAudioRevision3Batch,
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ["audio-processing-v2"] });
      if (result.status === "waiting_cleanup") {
        toast.info("Aguardando a fila de exclusão esvaziar", {
          description: `${result.pending_deletions ?? 0} objeto(s) antigo(s) ainda aguardam limpeza segura.`,
        });
      } else if (result.status === "waiting_batch") {
        toast.info("O lote atual ainda está em processamento", {
          description: `${result.active_remediations ?? 0} faixa(s) continuam ativas.`,
        });
      } else {
        toast.success(`${result.queued} faixa(s) adicionada(s) ao lote da revisão 3`);
      }
    },
    onError: (err: unknown) => toast.error("Não foi possível iniciar o lote", { description: errorMessage(err) }),
  });

  const mutation = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: "approve" | "reject"; reason?: string }) =>
      reviewPlaylist(id, action, reason),
    onSuccess: (_d, vars) => {
      invalidateMusic();
      toast.success(vars.action === "approve" ? "Playlist aprovada" : "Playlist rejeitada");
      ui.closeReview();
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível salvar", {
        description: errorMessage(err, "Erro ao salvar. Atualize a lista e tente novamente."),
      });
      invalidateMusic();
    },
  });

  const retryMutation = useMutation({
    mutationFn: ({ id }: { id: string }) => retryPlaylistImport(id),
    onSuccess: () => {
      invalidateMusic();
      toast.success("Importação reenfileirada");
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Erro ao reenfileirar importação";
      toast.error("Não foi possível tentar novamente", { description: msg });
      invalidateMusic();
    },
  });

  const reimportRequestMutation = useMutation({
    mutationFn: (id: string) => reimportPlaylistRequest(id),
    onSuccess: () => {
      invalidateMusic();
      ui.closeReimport();
      toast.success("Envio reenfileirado para importação");
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Erro ao reimportar envio";
      toast.error("Não foi possível reimportar este envio", { description: msg });
      invalidateMusic();
    },
  });

  const acknowledgeImportErrorMutation = useMutation({
    mutationFn: (id: string) => acknowledgePlaylistImportError(id),
    onSuccess: () => {
      invalidateMusic();
      toast.success("Erro de importação confirmado");
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível confirmar o erro", { description: errorMessage(err) });
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => renameMusicPlaylist(id, name),
    onSuccess: () => {
      invalidateMusic();
      toast.success("Playlist renomeada");
      ui.closeRename();
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Erro ao renomear playlist";
      toast.error("Não foi possível renomear", { description: msg });
    },
  });

  const removeTrackMutation = useMutation({
    mutationFn: ({ playlistTrackId }: { playlistTrackId: string }) => removePlaylistTrack(playlistTrackId),
    onSuccess: () => {
      invalidateMusic();
      toast.success("Música removida da playlist");
      ui.closeRemoveTrack();
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Erro ao remover música";
      toast.error("Não foi possível remover", { description: msg });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id }: { id: string }) => archiveSecondaryPlaylist(id),
    onSuccess: () => {
      invalidateMusic();
      toast.success("Playlist secundária arquivada");
      ui.closeArchive();
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Erro ao arquivar playlist";
      toast.error("Não foi possível arquivar", { description: msg });
    },
  });

  const clearRequestsMutation = useMutation({
    mutationFn: (operator: OperatorMusicLibrary) =>
      clearOperatorPlaylistRequests(operator.id),
    onSuccess: (result) => {
      invalidateMusic();
      ui.closeClearRequests();
      toast.success(
        result.cleared_count > 0
          ? `${result.cleared_count} solicitação(ões) removida(s) da visualização`
          : "Nenhuma solicitação concluída para limpar",
        result.pending_preserved > 0
          ? { description: `${result.pending_preserved} solicitação(ões) pendente(s) foram preservadas.` }
          : undefined,
      );
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível limpar as solicitações", { description: errorMessage(err) });
    },
  });

  const libraryUploadMutation = useMutation({
    mutationFn: async ({ target, files }: { target: MusicLibraryPlaylist; files: File[] }) => {
      if (files.length === 0) throw new Error("Selecione os arquivos e confirme a autorização de uso.");
      return uploadMusicFilesToPlaylist(target.id, files, UPLOAD_RIGHTS_DECLARATION);
    },
    onSuccess: (queued) => {
      invalidateMusic();
      ui.closeUpload();
      toast.success("Enviado para processamento", {
        description: `${queued} arquivo(s) entrou(aram) na fila. A biblioteca será atualizada automaticamente quando o worker concluir.`,
      });
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível enviar todos os arquivos", { description: errorMessage(err) });
      invalidateMusic();
    },
  });

  const noteMutation = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      savePlaylistAdminNote(id, content),
    onSuccess: (saved, vars) => {
      qc.setQueryData<PlaylistAdminNote[]>(["playlist-admin-notes", vars.id], (current = []) => {
        if (saved.created === false) return current;
        return [saved, ...current.filter((note) => note.id !== saved.id)].slice(0, 20);
      });
      void qc.invalidateQueries({ queryKey: ["playlist-admin-notes", vars.id] });
      ui.setNoteDraft(saved.content);
      toast.success(saved.created === false ? "Observação já estava atualizada" : "Observação salva no histórico");
    },
    onError: (err: unknown) => {
      toast.error("Não foi possível salvar as observações", { description: errorMessage(err) });
    },
  });

  return { invalidateMusic, storageCleanupMutation, storageRetryMutation, audioReprocessMutation, audioBatchMutation, mutation, retryMutation, reimportRequestMutation, acknowledgeImportErrorMutation, renameMutation, removeTrackMutation, archiveMutation, clearRequestsMutation, libraryUploadMutation, noteMutation };
}
