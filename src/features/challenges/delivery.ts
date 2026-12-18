export type DeliveryChallenge = {
  id: string;
  status: string;
  unit_id: string | null;
  updated_at: string | null;
};

export type ChallengeDelivery = {
  /** running: todos recebem; partial: há condomínio sem desafio; stopped: ninguém recebe. */
  state: "empty" | "stopped" | "partial" | "running";
  activeIds: string[];
  /** Só os inativos: rascunho e arquivado nunca voltam com "Reativar todos". */
  inactiveIds: string[];
  stoppedSince: string | null;
  unitsWithout: Array<{ id: string; name: string }>;
};

/** Diz se os Operadores estão de fato recebendo desafios. */
export function describeDelivery(
  challenges: DeliveryChallenge[],
  units: Array<{ id: string; name: string }>,
): ChallengeDelivery {
  const active = challenges.filter((challenge) => challenge.status === "active");
  const inactive = challenges.filter((challenge) => challenge.status === "inactive");
  const general = active.some((challenge) => challenge.unit_id === null);
  const covered = new Set(active.map((challenge) => challenge.unit_id));
  const unitsWithout = general ? [] : units.filter((unit) => !covered.has(unit.id));
  const reachesSomeone = general || units.length === 0 ? active.length > 0 : unitsWithout.length < units.length;
  const lastPause = inactive.map((challenge) => challenge.updated_at ?? "").sort().pop();

  return {
    state: challenges.length === 0 ? "empty" : !reachesSomeone ? "stopped" : unitsWithout.length ? "partial" : "running",
    activeIds: active.map((challenge) => challenge.id),
    inactiveIds: inactive.map((challenge) => challenge.id),
    stoppedSince: lastPause || null,
    unitsWithout,
  };
}
