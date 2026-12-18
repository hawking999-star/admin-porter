import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/features/auth/AuthProvider";
import { errorMessage } from "@/lib/errors";
import { unitLabel, type UnitLabelInput } from "@/lib/unit-label";
import { cn } from "@/lib/utils";
import { bulkUpdateChallenges, getEffectiveChallengeRules, listDeliveryChallenges } from "./queries";
import { describeDelivery } from "./delivery";

const MANAGE_ROLES = new Set(["superadmin", "operations_manager", "challenge_manager"]);
const BULK_LIMIT = 500;

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`;
}

export function ChallengeDeliveryPanel({
  units,
  unitsReady,
  onChanged,
}: {
  units: Array<UnitLabelInput & { id: string }>;
  unitsReady: boolean;
  onChanged: () => void;
}) {
  const { adminUser } = useAuth();
  const [confirm, setConfirm] = useState<"resume" | "pause" | null>(null);
  const challenges = useQuery({ queryKey: ["challenges", "delivery"], queryFn: listDeliveryChallenges, staleTime: 15_000, refetchInterval: 60_000 });
  const delivery = useMemo(
    () => describeDelivery(challenges.data ?? [], units.map((unit) => ({ id: unit.id, name: unitLabel(unit) }))),
    [challenges.data, units],
  );

  // Com um único condomínio envolvido dá para mostrar as regras exatas antes de confirmar.
  const inactiveScopes = [...new Set((challenges.data ?? []).filter((item) => item.status === "inactive").map((item) => item.unit_id))];
  const scope = inactiveScopes.length === 1 ? inactiveScopes[0] : undefined;
  const rules = useQuery({
    queryKey: ["challenge-rules", "effective", scope],
    queryFn: () => getEffectiveChallengeRules(scope ?? null),
    enabled: confirm === "resume" && scope !== undefined,
  });

  const mutation = useMutation({
    mutationFn: async (action: "resume" | "pause") => {
      const ids = action === "resume" ? delivery.inactiveIds : delivery.activeIds;
      for (let start = 0; start < ids.length; start += BULK_LIMIT) {
        await bulkUpdateChallenges({ challengeIds: ids.slice(start, start + BULK_LIMIT), status: action === "resume" ? "active" : "inactive" });
      }
      return ids.length;
    },
    onSuccess: (count, action) => {
      toast.success(`${count} ${count === 1 ? "desafio" : "desafios"} ${action === "resume" ? (count === 1 ? "reativado" : "reativados") : (count === 1 ? "pausado" : "pausados")}.`);
      setConfirm(null);
    },
    onError: (error) => toast.error("Não foi possível alterar os desafios", { description: errorMessage(error) }),
    onSettled: onChanged,
  });

  if (challenges.isLoading || !unitsReady) return <Skeleton className="mb-5 h-20" />;
  if (challenges.isError || delivery.state === "empty") return null;

  const canManage = Boolean(adminUser && MANAGE_ROLES.has(adminUser.role));
  const { state, activeIds, inactiveIds, stoppedSince, unitsWithout } = delivery;
  const since = stoppedSince ? ` desde ${new Date(stoppedSince).toLocaleDateString("pt-BR")}` : "";
  const many = (count: number, one: string, other: string) => `${count} ${count === 1 ? one : other}`;

  const title = {
    stopped: "Os operadores não estão recebendo desafios",
    partial: "Parte dos condomínios não recebe desafios",
    running: "Os operadores estão recebendo desafios",
  }[state];
  const detail = state === "stopped"
    ? inactiveIds.length
      ? `${many(inactiveIds.length, "desafio está inativo", "desafios estão inativos")}${since}. Eles só voltam quando alguém reativar.`
      : activeIds.length
        ? "Os desafios ativos pertencem a condomínios desativados."
        : "Só há rascunhos ou desafios arquivados. Ative pelo menos um para começar."
    : state === "partial"
      ? `Sem desafio ativo em ${unitsWithout.slice(0, 3).map((unit) => unit.name).join(", ")}${unitsWithout.length > 3 ? ` e mais ${unitsWithout.length - 3}` : ""}.`
      : `${many(activeIds.length, "desafio ativo", "desafios ativos")}${inactiveIds.length ? ` e ${many(inactiveIds.length, "pausado", "pausados")}` : ""}. Os horários e intervalos seguem as regras de cada condomínio.`;

  return (
    <section
      className={cn(
        "mb-5 flex flex-col gap-4 rounded-lg border px-5 py-4 sm:flex-row sm:items-center sm:justify-between",
        state === "running" ? "border-border" : "border-warning/50 bg-warning/10",
      )}
      aria-labelledby="entrega-desafios"
    >
      <div className="flex min-w-0 gap-3">
        <span className={cn("mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full", state === "running" ? "bg-status-online" : "bg-status-idle")} aria-hidden="true" />
        <div className="min-w-0">
          <h2 id="entrega-desafios" className="font-semibold text-foreground">{title}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{detail}</p>
        </div>
      </div>
      {canManage && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {inactiveIds.length > 0 && (
            <Button size="sm" variant={state === "stopped" ? "default" : "outline"} onClick={() => setConfirm("resume")}>
              <Play /> Reativar {inactiveIds.length === 1 ? "o desafio" : `os ${inactiveIds.length}`}
            </Button>
          )}
          {activeIds.length > 0 && (
            <Button size="sm" variant="outline" onClick={() => setConfirm("pause")}><Pause /> Pausar todos</Button>
          )}
        </div>
      )}

      <AlertDialog open={confirm !== null} onOpenChange={(open) => { if (!open && !mutation.isPending) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "pause" ? `Pausar ${many(activeIds.length, "desafio", "desafios")}?` : `Reativar ${many(inactiveIds.length, "desafio", "desafios")}?`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                {confirm === "pause" ? (
                  <>
                    <p>Nenhum operador receberá desafios novos até você reativar.</p>
                    <p>Quem estiver com um desafio aberto na tela ainda pode responder.</p>
                  </>
                ) : (
                  <>
                    <p>Quem está com o app aberto volta a receber no próximo intervalo, sem precisar sair e entrar de novo. Ninguém é desconectado.</p>
                    {rules.data ? (
                      <p>
                        Regras atuais: um desafio a cada {duration(rules.data.min_interval_seconds)} a {duration(rules.data.max_interval_seconds)},{" "}
                        {duration(rules.data.response_seconds)} para responder e bloqueio de {rules.data.error_block_seconds.map(duration).join(", ")} por erro.
                        Para mudar, cancele e abra Regras antes.
                      </p>
                    ) : (
                      <p>Confira os intervalos e bloqueios em Regras antes de reativar.</p>
                    )}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={mutation.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (confirm) mutation.mutate(confirm);
              }}
            >
              {mutation.isPending && <Loader2 className="animate-spin" />}
              {confirm === "pause" ? "Pausar todos" : "Reativar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
