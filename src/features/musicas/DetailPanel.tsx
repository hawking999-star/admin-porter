import { RefreshCw, ExternalLink, Copy, Check, X, Building2, Save, Loader2, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { playlistTypeLabel, type Playlist, type PlaylistAdminNote } from "./queries";
import { OperatorAvatar, StatusPill, platformMeta, buildEmbed, type Platform } from "./components";
import { unitText, fmtDate, playlistImportError, playlistImportPauseMessage, isImportErrorAcknowledged, technicalErrorText, copy } from "./helpers";
import { ImportReport } from "./ImportReport";
import { ImportPill } from "./PlaylistList";
import { SpotifyRequestDetail } from "./SpotifyRequestDetail";


export function DetailPanel({
  p,
  platform,
  note,
  notes,
  notesLoading,
  notesError,
  onNoteChange,
  onSaveNote,
  onRetryNotes,
  noteSaving,
  busy,
  onApprove,
  onReject,
  onRetry,
  onAcknowledgeError,
}: {
  p: Playlist;
  platform: Platform;
  note: string;
  notes: PlaylistAdminNote[];
  notesLoading: boolean;
  notesError: boolean;
  onNoteChange: (v: string) => void;
  onSaveNote: () => void;
  onRetryNotes: () => void;
  noteSaving: boolean;
  busy: boolean;
  onApprove: () => void;
  onReject: () => void;
  onRetry: () => void;
  onAcknowledgeError: () => void;
}) {
  const embed = buildEmbed(p.source_url, platform);
  const m = platformMeta(platform);
  // Decisão é definitiva: só uma playlist "pendente" pode ser aprovada/rejeitada.
  const canApprove = p.approval_status === "pending";
  const canReject = p.approval_status === "pending";
  const canRetry = p.approval_status === "approved"
    && p.import_status === "failed"
    && p.download?.operational_status !== "waiting_provider";
  const canAcknowledgeError = p.import_status === "failed" && !isImportErrorAcknowledged(p);
  const importError = playlistImportError(p);
  const technicalError = technicalErrorText(p);
  const pauseMessage = playlistImportPauseMessage(p);

  return (
    <div className="flex h-full flex-col">
      <SheetHeader className="text-left">
        <div className="flex items-center gap-3">
          <OperatorAvatar name={p.operator_name} className="h-12 w-12 text-sm" />
          <div className="min-w-0">
            <SheetTitle className="truncate">{p.operator_name ?? "—"}</SheetTitle>
            <SheetDescription className="flex items-center gap-1">
              <Building2 className="h-3.5 w-3.5" /> {unitText(p)}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
          {playlistTypeLabel(p.type)}
        </span>
        <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1", m.bg, m.fg, m.ring)}>
          {m.icon({ className: cn("size-3.5", m.fg) })} {m.label}
        </span>
        <StatusPill status={p.approval_status} />
        <ImportPill p={p} />
      </div>

      {/* Link completo */}
      <div className="mt-5">
        <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Link enviado</p>
        {p.source_url ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-2.5">
            <span className={cn("shrink-0", m.fg)}>{m.icon({ className: cn("size-4", m.fg) })}</span>
            <span className="min-w-0 flex-1 break-all text-sm">{p.source_url}</span>
            <button
              type="button"
              title="Copiar"
              onClick={() => copy(p.source_url!)}
              className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Copy className="h-4 w-4" />
            </button>
            {platform !== "invalid" && (
              <a
                href={p.source_url}
                target="_blank"
                rel="noreferrer noopener"
                title="Abrir"
                className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">O operador ainda não enviou um link.</p>
        )}
      </div>

      <SpotifyRequestDetail p={p} onApprove={onApprove} />

      {pauseMessage && (
        <div className="mt-5 flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm text-warning-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{pauseMessage}</span>
        </div>
      )}

      {(canAcknowledgeError || p.approval_status === "rejected") && (
        <div className="mt-5 rounded-lg border border-border bg-muted/30 p-3">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Motivo
          </p>
          {p.approval_status === "rejected" ? (
            <p className="text-sm text-destructive">
              {p.rejection_reason?.trim() || "Motivo da rejeição não informado."}
            </p>
          ) : (
            <>
              <p className="text-sm text-destructive">
                Falha ao importar: {importError || "motivo técnico não informado pelo backend"}
              </p>
              <Button size="sm" variant="outline" className="mt-3" onClick={onAcknowledgeError} disabled={busy}>
                <Check className="h-4 w-4" /> OK, marcar como resolvido
              </Button>
              {!isImportErrorAcknowledged(p) && <ImportReport playlist={p} />}
              {technicalError && (
                <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap rounded-md bg-background p-2 text-xs text-muted-foreground">
                  {technicalError}
                </pre>
              )}
            </>
          )}
        </div>
      )}

      {p.import_status === "success" && (
        <div className="mt-5">
          <ImportReport playlist={p} />
        </div>
      )}

      {/* Preview */}
      {embed && (
        <div className="mt-5">
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prévia</p>
          <div className="overflow-hidden rounded-lg border border-border">
            <iframe
              src={embed}
              title="Prévia da playlist"
              className="h-[152px] w-full"
              loading="lazy"
              allow="encrypted-media"
              referrerPolicy="no-referrer"
            />
          </div>
        </div>
      )}

      {/* Histórico */}
      <div className="mt-5">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Histórico</p>
        <ol className="space-y-3 border-l border-border pl-4">
          <TimelineItem color="bg-primary" label="Link enviado" date={p.submitted_at} empty="Ainda não enviado" />
          {p.approval_status === "approved" && (
            <TimelineItem color="bg-success" label="Aprovada" date={p.reviewed_at} />
          )}
          {p.approval_status === "rejected" && (
            <TimelineItem
              color="bg-destructive"
              label="Rejeitada"
              date={p.reviewed_at}
              note={p.rejection_reason}
            />
          )}
        </ol>
      </div>

      <div className="mt-5">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Auditoria</p>
        <div className="grid gap-2 text-sm">
          <InfoRow label="Solicitada em" value={fmtDate(p.submitted_at)} />
          <InfoRow label="Revisada em" value={fmtDate(p.reviewed_at)} />
          <InfoRow label="Revisada por" value={p.reviewed_by_name ?? "—"} />
          <InfoRow label="Importação iniciada" value={fmtDate(p.import_started_at ?? p.download?.started_at ?? null)} />
          <InfoRow label="Importação finalizada" value={fmtDate(p.import_finished_at ?? p.download?.finished_at ?? null)} />
          <InfoRow label="Último erro" value={fmtDate(p.last_error_at ?? p.download?.last_error_at ?? null)} />
        </div>
      </div>

      <PlaylistNotesEditor
        note={note}
        notes={notes}
        loading={notesLoading}
        error={notesError}
        saving={noteSaving}
        onChange={onNoteChange}
        onSave={onSaveNote}
        onRetry={onRetryNotes}
      />

      {/* Ações */}
      {(canApprove || canReject || canRetry) && (
        <div className="mt-auto flex gap-2 pt-6">
          {canReject && (
            <Button variant="outline" className="flex-1 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={onReject}>
              <X className="h-4 w-4" /> Rejeitar
            </Button>
          )}
          {canApprove && (
            <Button className="flex-1" disabled={busy} onClick={onApprove}>
              <Check className="h-4 w-4" /> Aprovar
            </Button>
          )}
          {canRetry && (
            <Button className="flex-1" variant="outline" disabled={busy} onClick={onRetry}>
              <RefreshCw className="h-4 w-4" /> Tentar importar novamente
            </Button>
          )}
        </div>
      )}
    </div>
  );
}


function PlaylistNotesEditor({
  note,
  notes,
  loading,
  error,
  saving,
  onChange,
  onSave,
  onRetry,
}: {
  note: string;
  notes: PlaylistAdminNote[];
  loading: boolean;
  error: boolean;
  saving: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
  onRetry: () => void;
}) {
  const current = notes[0] ?? null;
  const unchanged = note.trim() === (current?.content ?? "");

  return (
    <section className="mt-5 rounded-lg border border-border bg-muted/20 p-3">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Observações internas
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Compartilhadas somente entre administradores e registradas para auditoria.
          </p>
        </div>
        {current && (
          <span className="shrink-0 rounded-full bg-background px-2 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
            Versão {current.version}
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex min-h-24 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Carregando observações...
        </div>
      ) : error ? (
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <p>Não foi possível carregar as observações compartilhadas.</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" /> Tentar novamente
          </Button>
        </div>
      ) : (
        <>
          <Textarea
            value={note}
            onChange={(event) => onChange(event.target.value)}
            placeholder="Registre contexto útil para os outros administradores..."
            rows={4}
            maxLength={5000}
            disabled={saving}
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{note.length.toLocaleString("pt-BR")}/5.000 caracteres</span>
            <Button size="sm" variant="outline" onClick={onSave} disabled={saving || unchanged}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? "Salvando..." : note.trim() ? "Salvar nova versão" : "Limpar observação"}
            </Button>
          </div>

          {current && (
            <p className="mt-2 text-xs text-muted-foreground">
              Última alteração por <span className="font-medium text-foreground">{current.created_by_name ?? "Administrador"}</span>
              {" · "}{fmtDate(current.created_at)}
            </p>
          )}

          {notes.length > 0 && (
            <details className="mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer select-none text-xs font-medium text-foreground">
                Histórico de versões ({notes.length} {notes.length === 1 ? "versão" : "versões"})
              </summary>
              <ol className="mt-3 space-y-3">
                {notes.map((entry, index) => (
                  <li key={entry.id} className="rounded-md border border-border bg-background p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">
                        Versão {entry.version}{index === 0 ? " · atual" : ""}
                      </span>
                      <span>{fmtDate(entry.created_at)}</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{entry.created_by_name ?? "Administrador"}</p>
                    <p className={cn("mt-2 whitespace-pre-wrap break-words text-sm", !entry.content && "italic text-muted-foreground")}>
                      {entry.content || "Observação removida nesta versão."}
                    </p>
                  </li>
                ))}
              </ol>
            </details>
          )}
        </>
      )}
    </section>
  );
}


export function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 pb-1 last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium text-foreground">{value}</span>
    </div>
  );
}


function TimelineItem({
  color,
  label,
  date,
  note,
  empty,
}: {
  color: string;
  label: string;
  date: string | null;
  note?: string | null;
  empty?: string;
}) {
  return (
    <li className="relative">
      <span className={cn("absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-background", color)} />
      <p className="text-sm font-medium text-foreground">{label}</p>
      <p className="text-xs text-muted-foreground">{date ? fmtDate(date) : empty ?? "—"}</p>
      {note && <p className="mt-0.5 text-xs italic text-muted-foreground">“{note}”</p>}
    </li>
  );
}
