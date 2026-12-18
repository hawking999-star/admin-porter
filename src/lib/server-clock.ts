/**
 * Diferença entre o relógio deste computador e o do servidor.
 * Sem isso, um PC com a hora errada mostraria todo mundo offline (ou online).
 */
let offsetMs: number | null = null;

export function noteServerTime(iso: string | null | undefined): void {
  const server = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isFinite(server)) offsetMs = server - Date.now();
}

export function hasServerTime(): boolean {
  return offsetMs !== null;
}

export function serverNow(): number {
  return Date.now() + (offsetMs ?? 0);
}
