import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Check, Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { playlistTypeLabel, type MusicLibraryPlaylist, type Playlist } from "./queries";
import { unitText } from "./helpers";

const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
export const UPLOAD_RIGHTS_DECLARATION =
  "Declaro que possuo autorização para enviar e usar estes áudios nesta playlist.";

/** Diálogo de confirmação padrão (cancelar + ação). */
export function ConfirmActionDialog({
  open,
  onClose,
  title,
  description,
  children,
  confirmLabel,
  confirmIcon,
  destructive = false,
  pending,
  disabled = false,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  confirmIcon?: ReactNode;
  destructive?: boolean;
  pending: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={pending || disabled}
            onClick={onConfirm}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : confirmIcon}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Envio de arquivos para uma playlist da biblioteca.
 * Use com key={target?.id} para que arquivos e declaração sejam zerados a cada abertura.
 */
export function LibraryUploadDialog({
  target,
  pending,
  onClose,
  onSubmit,
}: {
  target: MusicLibraryPlaylist | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (files: File[]) => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar músicas para {target?.name ?? "a playlist"}</DialogTitle>
          <DialogDescription>
            Selecione arquivos MP3, M4A/AAC, OGG/Opus, WebM, WAV ou FLAC. Cada arquivo pode ter até 40 MB e 16 minutos; o worker padroniza em Opus VBR 192 kbps, 48 kHz, estéreo, −18 LUFS e −2 dBTP.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <Input
            type="file"
            multiple
            accept=".mp3,.m4a,.aac,.ogg,.opus,.webm,.wav,.flac,audio/mpeg,audio/mp4,audio/aac,audio/ogg,audio/webm,audio/wav,audio/flac"
            disabled={pending}
            onChange={(event) => {
              const selected = Array.from(event.target.files ?? []);
              const oversized = selected.find((file) => file.size > MAX_UPLOAD_BYTES);
              if (oversized) {
                event.target.value = "";
                setFiles([]);
                toast.error(`${oversized.name} ultrapassa 40 MB`);
                return;
              }
              setFiles(selected);
            }}
          />
          {files.length > 0 && (
            <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-muted/20 p-3 text-sm">
              <p className="mb-2 font-medium">{files.length} arquivo(s) selecionado(s)</p>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {files.map((file) => (
                  <li key={`${file.name}-${file.size}`} className="flex justify-between gap-3">
                    <span className="truncate">{file.name}</span>
                    <span className="shrink-0">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="flex items-start gap-2 rounded-lg border border-border bg-muted/20 p-3 text-sm">
            <Checkbox
              className="mt-0.5"
              checked={rightsConfirmed}
              onCheckedChange={(checked) => setRightsConfirmed(checked === true)}
              disabled={pending}
            />
            <span>{UPLOAD_RIGHTS_DECLARATION} A declaração ficará registrada na auditoria.</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            disabled={files.length === 0 || !rightsConfirmed || pending}
            onClick={() => onSubmit(files)}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {pending ? "Enviando arquivos..." : `Enviar ${files.length || ""} arquivo(s)`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Aprovar ou rejeitar uma solicitação de playlist.
 * Use com key na ação/id para zerar o motivo a cada abertura.
 */
export function ReviewDecisionDialog({
  action,
  playlist,
  pending,
  onClose,
  onConfirm,
}: {
  action: "approve" | "reject" | null;
  playlist: Playlist | null;
  pending: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
}) {
  const [reason, setReason] = useState("");

  return (
    <Dialog open={Boolean(action)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        {action === "approve" ? (
          <>
            <DialogHeader>
              <DialogTitle>Aprovar playlist</DialogTitle>
              <DialogDescription>
                A playlist de {playlist?.operator_name ?? "—"} ficará ativa para o operador no app.
              </DialogDescription>
            </DialogHeader>
            <div className="min-w-0 max-w-full rounded-lg border border-border bg-muted/40 p-3 text-sm">
              <p className="mb-1 truncate font-medium">
                {playlist ? playlistTypeLabel(playlist.type) : ""} · {unitText(playlist ?? ({} as Playlist))}
              </p>
              <p className="min-w-0 truncate text-muted-foreground" title={playlist?.source_url ?? undefined}>
                {playlist?.source_url ?? "sem link"}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button disabled={pending} onClick={() => onConfirm()}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                Confirmar aprovação
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Rejeitar playlist</DialogTitle>
              <DialogDescription>
                Escreva o motivo. O operador verá essa mensagem e poderá enviar um novo link.
              </DialogDescription>
            </DialogHeader>
            <div className="py-1">
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Ex.: o link não abre / conteúdo não permitido..."
                rows={3}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                variant="destructive"
                disabled={pending || !reason.trim()}
                onClick={() => onConfirm(reason.trim())}
              >
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                Confirmar rejeição
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
