/**
 * Estado do CPM que o Gantt tem permissão de sinalizar como válido.
 * O conjunto completo precisa estar calculado e não pode ter a rede alterada
 * depois. Critério alinhado ao gate de captura da baseline.
 *
 * "Alterado depois" NÃO é carimbo de tempo: existe um trigger em
 * `schedule_activities` que carimba `updatedAt` em qualquer UPDATE, inclusive a
 * gravação de avanço. Comparar `cpmCalculatedAt < updatedAt` fazia o Gantt
 * esconder o caminho crítico e o painel abrir em "ETAPA BLOQUEADA" sempre que a
 * produção era lançada. O sinal correto é o resultado derivado ausente —
 * `earlyStart`/`earlyFinish` limpos, que é o que `markCpmStaleForVersion` faz
 * quando duração, data ou dependência mudam.
 */
import { cpmResultadoAusente } from "./posicao-no-plano";

export type RegistroCpm = {
  durationDays: number | string | null;
  cpmCalculatedAt: string | Date | null;
  // Obrigatórios (podem ser nulos): quem monta o registro sem os campos
  // derivados recebe erro de tipo em vez de uma obra inteira "desatualizada".
  earlyStart: number | null;
  earlyFinish: number | null;
};

export function avaliarCpmGantt(registros: readonly RegistroCpm[]) {
  const invalidas = registros.filter(a => !Number.isFinite(Number(a.durationDays)) || Number(a.durationDays) < 1).length;
  const semCalculo = registros.filter(a => a.cpmCalculatedAt === null ||
    !Number.isFinite(new Date(a.cpmCalculatedAt).getTime())).length;
  const desatualizadas = registros.filter(a =>
    a.cpmCalculatedAt !== null &&
    Number.isFinite(new Date(a.cpmCalculatedAt).getTime()) &&
    cpmResultadoAusente(a)
  ).length;
  return {
    valido: registros.length > 0 && invalidas === 0 && semCalculo === 0 && desatualizadas === 0,
    total: registros.length,
    duracoesInvalidas: invalidas,
    semCalculo,
    desatualizadas,
  };
}
