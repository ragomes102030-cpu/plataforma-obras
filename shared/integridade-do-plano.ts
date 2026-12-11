import { normalizarUnidade } from "./extracao-planta";

/**
 * O PLANO AUDITA A SI MESMO (11/12/2026).
 *
 * Cada defeito abaixo já apareceu na prática e só foi descoberto por acidente:
 *
 *  • unidade fora do vocabulário ("m2" ao lado de "m²") — 47 atividades da obra
 *    26; a régua do avanço compara normalizado, mas filtro, agrupamento e o
 *    seletor da tela ficavam com duas grafias da mesma unidade;
 *  • lançamento com unidade diferente da atividade — fica FORA do avanço sem
 *    avisar quem lançou;
 *  • lançamento acima do planejado — 110% de um serviço não é medição, é erro de
 *    digitação ou de unidade;
 *  • produção numa atividade sem unidade planejada — o % Real não tem divisor;
 *  • relato de prazo duplicado na mesma data — dois estados "vigentes" para o
 *    mesmo dia (aconteceu quando rodei a mesma simulação três vezes);
 *  • pesos que não fecham 100% e CPM inválido — o painel publica número errado.
 *
 * A função é pura: recebe o que foi lido e devolve achados. Quem chama decide o
 * que fazer — a tela mostra, o engenheiro corrige.
 */

export type AchadoDeIntegridade = {
  tipo:
    | "unidade_fora_do_vocabulario"
    | "lancamento_divergente"
    | "acima_do_planejado"
    | "producao_sem_unidade"
    | "relato_duplicado"
    | "peso_fora_de_100"
    | "cpm_invalido";
  severidade: "critico" | "atencao";
  mensagem: string;
  /** Códigos EAP afetados (até 8, para a tela não virar lista telefônica). */
  codigos: string[];
  /** Quantos casos existem no total (pode ser maior que `codigos.length`). */
  total: number;
};

export type AtividadeParaAuditar = {
  id: number;
  wbsCode: string | null;
  name: string;
  unit: string | null;
  plannedQuantity: number | null;
  physicalWeight: number | null;
  physicalWeightApprovedAt: Date | string | null;
  exemplo?: number | null;
};

export type LancamentoParaAuditar = {
  activityId: number;
  measurementUnit: string;
  quantity: number | string;
  status: string;
  exemplo?: number | null;
};

export type RelatoParaAuditar = {
  activityId: number;
  positionDate: string;
  vigente: boolean;
};

export type EntradaDaAuditoria = {
  atividades: readonly AtividadeParaAuditar[];
  lancamentos: readonly LancamentoParaAuditar[];
  relatos: readonly RelatoParaAuditar[];
  cpmValido: boolean;
};

export type ResultadoDaAuditoria = {
  achados: AchadoDeIntegridade[];
  total: number;
  criticos: number;
  /** Frase de uma linha para o cabeçalho da tela; `null` quando está limpo. */
  resumo: string | null;
};

const VOCABULARIO = new Set(["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"]);

/** Unidade canônica, ou `null` quando não é unidade do plano. */
function canonica(unidade: string | null | undefined): string | null {
  const normalizada = normalizarUnidade(unidade);
  if (normalizada) return normalizada;
  const texto = String(unidade ?? "").trim();
  return VOCABULARIO.has(texto) ? texto : null;
}

const listaDeCodigos = (codigos: string[], limite = 8): string[] =>
  codigos.filter(Boolean).slice(0, limite);

export function auditarIntegridadeDoPlano(entrada: EntradaDaAuditoria): ResultadoDaAuditoria {
  const achados: AchadoDeIntegridade[] = [];
  const reais = entrada.atividades.filter(atividade => Number(atividade.exemplo ?? 0) !== 1);
  const porId = new Map(reais.map(atividade => [atividade.id, atividade]));
  const confirmados = entrada.lancamentos.filter(lancamento =>
    lancamento.status === "confirmada" && Number(lancamento.exemplo ?? 0) !== 1);

  // 1. Unidade fora do vocabulário.
  const foraDoVocabulario = reais.filter(atividade =>
    String(atividade.unit ?? "").trim() !== "" && !VOCABULARIO.has(String(atividade.unit).trim()));
  if (foraDoVocabulario.length) {
    const grafias = [...new Set(foraDoVocabulario.map(atividade => String(atividade.unit).trim()))];
    achados.push({
      tipo: "unidade_fora_do_vocabulario",
      severidade: "atencao",
      mensagem:
        `${foraDoVocabulario.length} atividade(s) com unidade escrita fora do vocabulário (${grafias.join(", ")}). `
        + "A conta do avanço aceita, mas o filtro e o seletor da tela ficam com duas grafias da mesma unidade.",
      codigos: listaDeCodigos(foraDoVocabulario.map(atividade => String(atividade.wbsCode ?? atividade.id))),
      total: foraDoVocabulario.length,
    });
  }

  // 2. Lançamento com unidade diferente da atividade (fica fora do avanço).
  const divergentes = confirmados.filter(lancamento => {
    const atividade = porId.get(lancamento.activityId);
    if (!atividade) return false;
    return canonica(lancamento.measurementUnit) !== canonica(atividade.unit);
  });
  if (divergentes.length) {
    achados.push({
      tipo: "lancamento_divergente",
      severidade: "critico",
      mensagem:
        `${divergentes.length} lançamento(s) com unidade diferente da atividade: eles NÃO entram no avanço `
        + "enquanto a unidade não bater.",
      codigos: listaDeCodigos(divergentes.map(lancamento => String(porId.get(lancamento.activityId)?.wbsCode ?? lancamento.activityId))),
      total: divergentes.length,
    });
  }

  // 3. Lançamento acima do planejado.
  const executado = new Map<number, number>();
  for (const lancamento of confirmados) {
    executado.set(lancamento.activityId, (executado.get(lancamento.activityId) ?? 0) + Number(lancamento.quantity));
  }
  const acimaDoPlanejado = reais.filter(atividade => {
    const planejado = Number(atividade.plannedQuantity ?? 0);
    const feito = executado.get(atividade.id) ?? 0;
    return planejado > 0 && feito > planejado + 0.01;
  });
  if (acimaDoPlanejado.length) {
    achados.push({
      tipo: "acima_do_planejado",
      severidade: "critico",
      mensagem:
        `${acimaDoPlanejado.length} atividade(s) com medição acima do quantitativo planejado. `
        + "Medição acima de 100% é erro de quantidade ou de unidade, não execução.",
      codigos: listaDeCodigos(acimaDoPlanejado.map(atividade => String(atividade.wbsCode ?? atividade.id))),
      total: acimaDoPlanejado.length,
    });
  }

  // 4. Produção numa atividade sem unidade planejada.
  const semUnidade = reais.filter(atividade =>
    !String(atividade.unit ?? "").trim() && (executado.get(atividade.id) ?? 0) > 0);
  if (semUnidade.length) {
    achados.push({
      tipo: "producao_sem_unidade",
      severidade: "critico",
      mensagem:
        `${semUnidade.length} atividade(s) têm produção e nenhuma unidade planejada: sem unidade não existe divisor para o % Real.`,
      codigos: listaDeCodigos(semUnidade.map(atividade => String(atividade.wbsCode ?? atividade.id))),
      total: semUnidade.length,
    });
  }

  // 5. Relato de prazo duplicado na mesma data (dois estados vigentes no dia).
  const porAtividadeEData = new Map<string, number>();
  for (const relato of entrada.relatos) {
    if (!relato.vigente) continue;
    const chave = `${relato.activityId}|${String(relato.positionDate).slice(0, 10)}`;
    porAtividadeEData.set(chave, (porAtividadeEData.get(chave) ?? 0) + 1);
  }
  const duplicados = [...porAtividadeEData.entries()].filter(([, quantidade]) => quantidade > 1);
  if (duplicados.length) {
    achados.push({
      tipo: "relato_duplicado",
      severidade: "critico",
      mensagem:
        `${duplicados.length} dia(s) com mais de um relato de prazo vigente para a mesma atividade. `
        + "Dois estados no mesmo dia: o resumo de prazo lê um e o histórico mostra outro.",
      codigos: listaDeCodigos(duplicados.map(([chave]) => {
        const atividadeId = Number(chave.split("|")[0]);
        return String(porId.get(atividadeId)?.wbsCode ?? atividadeId);
      })),
      total: duplicados.length,
    });
  }

  // 6. Pesos que não fecham 100%.
  const somaPesos = reais.reduce((total, atividade) => total + Number(atividade.physicalWeight ?? 0), 0);
  const comPeso = reais.filter(atividade => Number(atividade.physicalWeight ?? 0) > 0).length;
  if (reais.length > 0 && comPeso > 0 && Math.abs(somaPesos - 100) > 0.01) {
    achados.push({
      tipo: "peso_fora_de_100",
      severidade: "critico",
      mensagem:
        `Os pesos físicos somam ${somaPesos.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}%, não 100%. `
        + "O painel e a Curva S publicariam percentual errado.",
      codigos: [],
      total: 1,
    });
  }

  // 7. CPM inválido.
  if (reais.length > 0 && !entrada.cpmValido) {
    achados.push({
      tipo: "cpm_invalido",
      severidade: "atencao",
      mensagem:
        "O CPM não está válido e atualizado para a versão em vigor: datas, folgas e caminho crítico desatualizados.",
      codigos: [],
      total: 1,
    });
  }

  const criticos = achados.filter(achado => achado.severidade === "critico").length;
  return {
    achados,
    total: achados.reduce((total, achado) => total + achado.total, 0),
    criticos,
    resumo: achados.length === 0
      ? null
      : criticos > 0
        ? `${criticos} problema(s) crítico(s) e ${achados.length - criticos} aviso(s) de integridade do plano.`
        : `${achados.length} aviso(s) de integridade do plano, nenhum crítico.`,
  };
}
