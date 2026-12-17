import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { getPlaylistPolicy, setPlaylistPolicy, clearPlaylistPolicyOverride } from "./queries";
import { useAuth } from "@/features/auth/AuthProvider";
import { listUnits } from "@/features/condominios/queries";


export function PlaylistPolicyCard() {
  const qc = useQueryClient();
  const { adminUser } = useAuth();
  const [policyParams, setPolicyParams] = useSearchParams();
  const [unitId, setUnitId] = useState(() => policyParams.get("policy_unit") || "global");
  const [principal, setPrincipal] = useState("220");
  const [secondary, setSecondary] = useState("2");
  const unitsQuery = useQuery({
    queryKey: ["playlist-policy-units"],
    queryFn: () => listUnits({ page: 1, pageSize: 1000, active: "active" }),
    staleTime: 60_000,
  });
  const policyQuery = useQuery({
    queryKey: ["playlist-policy", unitId],
    queryFn: () => getPlaylistPolicy(unitId === "global" ? null : unitId),
    staleTime: 30_000,
  });
  const [policyDirty, setPolicyDirty] = useState(false);
  useEffect(() => {
    if (!policyQuery.data || policyDirty) return;
    setPrincipal(String(policyQuery.data.effective_policy.principal_track_limit));
    setSecondary(String(policyQuery.data.effective_policy.secondary_playlist_limit));
  }, [policyQuery.data, policyDirty]);
  const saveMutation = useMutation({
    mutationFn: async () => {
      const scope = unitId === "global" ? null : unitId;
      const expectedPrincipal = Number(principal), expectedSecondary = Number(secondary);
      await setPlaylistPolicy({ unitId: scope, principalTrackLimit: expectedPrincipal,
        secondaryPlaylistLimit: expectedSecondary });
      const saved = await getPlaylistPolicy(scope);
      if (saved.effective_policy.principal_track_limit !== expectedPrincipal ||
          saved.effective_policy.secondary_playlist_limit !== expectedSecondary) {
        throw new Error("A leitura após salvar não confirmou os limites. Seus valores foram mantidos para tentar novamente.");
      }
      return saved;
    },
    onSuccess: async (saved) => {
      qc.setQueryData(["playlist-policy", unitId], saved);
      setPrincipal(String(saved.effective_policy.principal_track_limit));
      setSecondary(String(saved.effective_policy.secondary_playlist_limit));
      setPolicyDirty(false);
      await qc.invalidateQueries({ queryKey: ["playlist-policy"] });
      toast.success("Política de playlists atualizada");
    },
    onError: (error: unknown) => toast.error("Não foi possível atualizar a política", { description: errorMessage(error) }),
  });
  const clearMutation = useMutation({
    mutationFn: async () => {
      await clearPlaylistPolicyOverride(unitId);
      const saved = await getPlaylistPolicy(unitId);
      if (saved.unit_override !== null) throw new Error("A remoção da exceção não foi confirmada. Tente novamente.");
      return saved;
    },
    onSuccess: async (saved) => {
      qc.setQueryData(["playlist-policy", unitId], saved);
      setPolicyDirty(false);
      await qc.invalidateQueries({ queryKey: ["playlist-policy"] });
      toast.success("A unidade voltou a usar a regra global");
    },
    onError: (error: unknown) => toast.error("Não foi possível remover a exceção", { description: errorMessage(error) }),
  });
  const canEdit = adminUser?.role === "superadmin" && policyQuery.data?.can_edit === true;
  const valid = Number.isInteger(Number(principal)) && Number(principal) >= 1 && Number(principal) <= 400
    && Number.isInteger(Number(secondary)) && Number(secondary) >= 0 && Number(secondary) <= 10;
  return (
    <Card className="p-5 shadow-sm">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">Política de playlists</h3>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              {policyQuery.data?.effective_policy.source === "unit" ? "Exceção da unidade" : "Regra global"}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">O App recebe estes limites no catálogo. Playlists acima do novo limite continuam tocando, mas não aceitam novas inclusões.</p>
        </div>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Escopo
          <select className="h-10 min-w-64 rounded-md border border-input bg-background px-3 text-sm text-foreground" value={unitId} disabled={saveMutation.isPending || clearMutation.isPending} onChange={(event) => {
            const nextUnit = event.target.value;
            setPolicyDirty(false);
            setUnitId(nextUnit);
            setPolicyParams((current) => {
              const next = new URLSearchParams(current);
              if (nextUnit === "global") next.delete("policy_unit");
              else next.set("policy_unit", nextUnit);
              return next;
            }, { replace: true });
          }}>
            <option value="global">Global (todas as unidades)</option>
            {(unitsQuery.data?.rows ?? []).map((unit) => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Músicas na Principal
          <Input type="number" min={1} max={400} value={principal} onChange={(event) => { setPolicyDirty(true); setPrincipal(event.target.value); }} className="w-40" disabled={!canEdit || saveMutation.isPending || clearMutation.isPending || policyQuery.isLoading} />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Playlists secundárias
          <Input type="number" min={0} max={10} value={secondary} onChange={(event) => { setPolicyDirty(true); setSecondary(event.target.value); }} className="w-40" disabled={!canEdit || saveMutation.isPending || clearMutation.isPending || policyQuery.isLoading} />
        </label>
        {canEdit ? <div className="flex gap-2">
          {unitId !== "global" && policyQuery.data?.unit_override ? <Button variant="outline" onClick={() => clearMutation.mutate()} disabled={clearMutation.isPending || saveMutation.isPending}>Usar global</Button> : null}
          <Button onClick={() => saveMutation.mutate()} disabled={!valid || saveMutation.isPending || clearMutation.isPending || policyQuery.isLoading || policyQuery.isError}><Save className="h-4 w-4" /> {saveMutation.isPending ? "Confirmando…" : "Salvar"}</Button>
        </div> : <span className="pb-2 text-xs text-muted-foreground">Somente Super Admin edita</span>}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">Limites técnicos fixos: 400 faixas por cópia, 10 secundárias, 960 segundos e 40 MiB por arquivo.</p>
      {policyQuery.isError ? <p role="alert" className="mt-2 text-sm text-destructive">Não foi possível carregar a política. Atualize a página para tentar novamente.</p> : null}
    </Card>
  );
}
