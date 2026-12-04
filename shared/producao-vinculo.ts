/**
 * De qual atividade ATUAL um lançamento de produção é.
 *
 * O lançamento guarda `activityId`, mas esse id pode ser de uma versão antiga da
 * EAP: quando a EAP é reimportada, as atividades ganham ids novos e o id antigo
 * deixa de existir no plano vigente. Na AURORA são 10 lançamentos nessa situação
 * — o painel somava o avanço pelo **código** da EAP (e mostrava 15,1%), enquanto
 * o EVM somava pelo **id** e via 0% / EV R$ 0,00.
 *
 * Regra única, igual à da grade:
 * 1. id de atividade do escopo atual manda;
 * 2. id de versão antiga é reencontrado pelo **código** da EAP;
 * 3. sem correspondência, o id original é mantido (o motor ignora o que está
 *    fora do escopo, mas o lançamento não desaparece do mapa);
 * 4. sem id e sem código não há como saber — fica de fora.
 *
 * Código duplicado não é adivinhado: melhor não somar do que somar na errada.
 */
export function resolverAtividadeDaProducao(
  activityId: number | null,
  codigoEap: string | null | undefined,
  idsAtuais: ReadonlySet<number>,
  idPorCodigo: ReadonlyMap<string, number>
): number | null {
  if (activityId != null && idsAtuais.has(activityId)) return activityId;
  const codigo = (codigoEap ?? "").trim();
  if (codigo) {
    const porCodigo = idPorCodigo.get(codigo);
    if (porCodigo != null) return porCodigo;
  }
  return activityId;
}

/**
 * Índice `código → id` das atividades atuais. Código repetido é descartado:
 * melhor não somar do que somar duas vezes na atividade errada.
 */
export function indexarAtividadesPorCodigo(
  atividades: ReadonlyArray<{ id: number; wbsCode: string | null | undefined }>
): Map<string, number> {
  const indice = new Map<string, number>();
  const duplicados = new Set<string>();
  for (const atividade of atividades) {
    const codigo = (atividade.wbsCode ?? "").trim();
    if (!codigo) continue;
    if (indice.has(codigo)) {
      duplicados.add(codigo);
      continue;
    }
    indice.set(codigo, atividade.id);
  }
  for (const codigo of duplicados) indice.delete(codigo);
  return indice;
}

/**
 * Mapa `id antigo → id atual`, pelo código da EAP.
 *
 * Vale para tudo que nasce preso a uma atividade: produção, relato de prazo,
 * compromisso semanal. Quando o plano é reaberto e as atividades ganham ids
 * novos, o histórico continua apontando para os ids velhos — e as telas que
 * filtram por id PERDEM o histórico inteiro (11 relatos e 15 compromissos da
 * obra 35 sumiram quando a versão foi reaberta para informar o local).
 */
export function mapearIdsPorCodigo(
  anteriores: readonly { id: number; wbsCode: string | null }[],
  atuais: readonly { id: number; wbsCode: string | null }[],
): Map<number, number> {
  const idPorCodigo = indexarAtividadesPorCodigo(atuais);
  const mapa = new Map<number, number>();
  for (const anterior of anteriores) {
    const codigo = (anterior.wbsCode ?? "").trim();
    if (!codigo) continue;
    const atual = idPorCodigo.get(codigo);
    if (atual != null && atual !== anterior.id) mapa.set(anterior.id, atual);
  }
  return mapa;
}

/**
 * Indica quando há lançamentos que ainda podem ser apontados para o plano atual.
 * Tanto códigos preservados entre versões quanto códigos sem correspondência
 * precisam aparecer na revisão; a rotina de revínculo informa os não resolvidos.
 */
export function temLancamentoRevinculavel(
  vinculos: ReadonlyArray<"atual" | "versao_anterior" | "perdido">
): boolean {
  return vinculos.some(vinculo => vinculo !== "atual");
}

/**
 * Aponta cada lançamento para a atividade da versão CORRENTE do plano.
 *
 * O servidor já resolve o id pelo código (`activityAtualId`); quem soma avanço
 * físico precisa usar esse id, senão um lançamento digitado na versão anterior
 * da EAP — reaproveitado pela grade pelo código — fica invisível e o painel
 * conclui "sem produção" com 45,2% medidos.
 *
 * O que não tem correspondência (`activityAtualId` nulo) continua como está: o
 * motor ignora, mas o lançamento não desaparece da tela.
 */
export function lancamentosDaVersaoAtual<
  T extends { activityId: number; activityAtualId?: number | null; vinculo?: string }
>(lancamentos: readonly T[]): T[] {
  return lancamentos.map(lancamento => lancamento.activityAtualId == null
    ? lancamento
    : { ...lancamento, activityId: lancamento.activityAtualId, vinculo: "atual" });
}
