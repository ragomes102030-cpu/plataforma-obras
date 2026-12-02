import { cpmResultadoAusente } from "./posicao-no-plano";

export type CpmFreshnessActivity = {
  durationDays: number | string | null;
  cpmCalculatedAt: Date | string | null;
  // Obrigatórios (podem ser nulos): força quem monta o registro a trazer os
  // campos derivados, em vez de deixar o campo faltante virar "desatualizado".
  earlyStart: number | null;
  earlyFinish: number | null;
};

/**
 * Um CPM persistido está vigente quando toda atividade calculável tem resultado
 * e a rede não mudou depois do cálculo.
 *
 * "Mudou depois" é medido pelo resultado derivado ausente (`earlyStart` /
 * `earlyFinish` limpos por `markCpmStaleForVersion`), NÃO por carimbo de tempo:
 * o trigger de `updated_at` grava em qualquer UPDATE, inclusive na produção, e
 * comparar `cpmCalculatedAt < updatedAt` invalidava o cronograma inteiro a cada
 * lançamento de campo.
 */
export function isStoredCpmCurrent(activities: CpmFreshnessActivity[]): boolean {
  const valid = activities.filter(activity => Number(activity.durationDays) >= 1);
  if (!valid.length) return false;
  return valid.every(activity => {
    if (!activity.cpmCalculatedAt) return false;
    return !cpmResultadoAusente(activity);
  });
}
