import { cpmResultadoAusente } from "@shared/posicao-no-plano";

export type AtividadeComCpm = {
  cpmCalculatedAt: Date | string | null;
  updatedAt: Date | string | null;
  // Obrigatórios (podem ser nulos): o CPM está vigente quando o resultado
  // derivado existe. Quem monta o registro sem esses campos recebe erro de tipo.
  earlyStart: number | null;
  earlyFinish: number | null;
};

/** Impede que uma data da grade seja apresentada como prazo calculado e aprovado. */
export function avaliarPrazoDashboard(input: {
  fim: string | null;
  eapApproved: boolean;
  atividades: AtividadeComCpm[];
}) {
  if (!input.fim) return { confiavel: false, motivo: "Sem data no cronograma" };

  // "Pendente ou desatualizado" = sem resultado derivado. Não é carimbo de
  // tempo: o trigger de `updated_at` grava em qualquer UPDATE, e a produção
  // registra avanço na atividade — o painel abria em "PLANO NÃO CALCULADO"
  // depois de cada dia de campo, com o CPM íntegro.
  const cpmPendente = input.atividades.length === 0 ||
    input.atividades.some(atividade => cpmResultadoAusente(atividade));

  const motivos = [
    ...(!input.eapApproved ? ["EAP em elaboração"] : []),
    ...(cpmPendente ? ["CPM pendente ou desatualizado"] : []),
  ];
  return {
    confiavel: motivos.length === 0,
    motivo: motivos.length ? motivos.join(" · ") : "CPM atual e EAP aprovada; confira a baseline",
  };
}
