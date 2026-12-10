/**
 * RITMO DE EQUIPE NA LINHA DE BALANÇO (11/12/2026).
 *
 * A LOB compara RITMO, não data: a equipe que assenta alvenaria em 3 dias por
 * pavimento precisa que a do reboco leve 3 dias por pavimento também. Se a
 * sucessora é mais rápida, ela termina a própria unidade e FICA PARADA
 * esperando a predecessora — é o "risco de interferência" do Mattos (cap. 20.4).
 *
 * Até aqui a plataforma sabia o ritmo PLANEJADO (as datas das parcelas da LOB) e
 * não sabia de quem era. Com a equipe no lançamento do dia (#534) passou a
 * existir a outra metade: quantos dias a equipe levou e quanto entregou.
 *
 * Duas grandezas, com nomes que não se confundem:
 *  • `ritmoPlanejado` — dias por unidade física, das datas da LOB;
 *  • `ritmoMedido` — dias por unidade física NO RITMO DA EQUIPE, obtido das
 *    medições (dias ÷ quantidade entregue) trazido para a unidade física pelo
 *    planejado por unidade. Exige os quatro números; sem eles é `null`.
 * "Sem dado" não é zero: a tela diz o que falta em vez de inventar produtividade.
 */

export type OperacaoDaEquipe = {
  atividadeId: number;
  codigo: string;
  nome: string;
  unidade: string | null;
  /** Unidades físicas (pavimentos, blocos) que a operação percorre. */
  unidades: number;
  /** Datas planejadas da operação na LOB. */
  inicio: string;
  fim: string;
  /** Quantidade total planejada da atividade. */
  quantidadePlanejada?: number | null;
  /** Dias trabalhados e quantidade entregue, medidos. Opcionais. */
  diasTrabalhados?: number | null;
  quantidadeExecutada?: number | null;
};

export type RitmoDaOperacao = OperacaoDaEquipe & {
  /** Dias por unidade física, das datas planejadas. */
  ritmoPlanejado: number | null;
  /** Dias por unidade física no ritmo medido da equipe. */
  ritmoMedido: number | null;
  /** `ritmoMedido` acima/abaixo do planejado, em %. Positivo = mais lento. */
  desvioPercentual: number | null;
  /** Unidade/dia entregue pela equipe — leitura de produtividade, não de LOB. */
  produtividadeMedida: number | null;
};

export type AnaliseDeRitmo = {
  operacoes: RitmoDaOperacao[];
  /** Primeira operação em que a sucessora é mais rápida que a predecessora. */
  riscoDeEspera: { anterior: string; sucessora: string; diferencaDias: number } | null;
  /** Frase pronta para a tela; `null` quando o ritmo está equilibrado. */
  alerta: string | null;
};

const DIA = 86_400_000;

const numero = (valor: unknown): number => {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Dias corridos entre duas datas civis, inclusive as pontas. */
export function diasCorridos(inicio: string, fim: string): number | null {
  const a = Date.parse(`${String(inicio).slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(fim).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return Math.round((b - a) / DIA) + 1;
}

export function ritmoPlanejadoDaOperacao(operacao: OperacaoDaEquipe): number | null {
  if (!(numero(operacao.unidades) > 0)) return null;
  const dias = diasCorridos(operacao.inicio, operacao.fim);
  if (dias == null) return null;
  return Number((dias / numero(operacao.unidades)).toFixed(2));
}

/**
 * Dias por unidade física no ritmo que a equipe mostrou.
 *
 * `dias / quantidade` é dias por unidade de SERVIÇO; multiplicar pelo planejado
 * por unidade física converte para a mesma régua da LOB. Sem quantidade
 * planejada, ou sem medição, não há conversão honesta: devolve `null`.
 */
export function ritmoMedidoDaOperacao(operacao: OperacaoDaEquipe): number | null {
  const dias = numero(operacao.diasTrabalhados);
  const executada = numero(operacao.quantidadeExecutada);
  const planejada = numero(operacao.quantidadePlanejada);
  const unidades = numero(operacao.unidades);
  if (!(dias > 0) || !(executada > 0) || !(planejada > 0) || !(unidades > 0)) return null;
  const porUnidadeFisica = planejada / unidades;
  return Number(((dias / executada) * porUnidadeFisica).toFixed(2));
}

export function produtividadeMedidaDaOperacao(operacao: OperacaoDaEquipe): number | null {
  const dias = numero(operacao.diasTrabalhados);
  const executada = numero(operacao.quantidadeExecutada);
  if (!(dias > 0) || !(executada > 0)) return null;
  return Number((executada / dias).toFixed(3));
}

/**
 * Analisa a sequência de operações de UMA equipe, na ordem em que ela executa.
 *
 * A tolerância de 10% existe porque data de LOB é arredondada para dia: 3,4 e
 * 3,7 dias por unidade são o mesmo ritmo na prática, e acusar todos eles
 * transformaria o alerta em ruído que o engenheiro aprende a ignorar.
 */
export function analisarRitmoDaEquipe(
  operacoes: readonly OperacaoDaEquipe[],
  tolerancia = 0.1
): AnaliseDeRitmo {
  const calculadas: RitmoDaOperacao[] = operacoes.map(operacao => {
    const ritmoPlanejado = ritmoPlanejadoDaOperacao(operacao);
    const ritmoMedido = ritmoMedidoDaOperacao(operacao);
    const desvioPercentual = ritmoPlanejado != null && ritmoMedido != null && ritmoPlanejado > 0
      ? Number((((ritmoMedido - ritmoPlanejado) / ritmoPlanejado) * 100).toFixed(1))
      : null;
    return {
      ...operacao,
      ritmoPlanejado,
      ritmoMedido,
      desvioPercentual,
      produtividadeMedida: produtividadeMedidaDaOperacao(operacao),
    };
  });

  for (let i = 1; i < calculadas.length; i += 1) {
    const anterior = calculadas[i - 1]!;
    const sucessora = calculadas[i]!;
    if (anterior.ritmoPlanejado == null || sucessora.ritmoPlanejado == null) continue;
    // Sucessora MAIS RÁPIDA (menos dias por unidade) = a equipe chega antes e
    // espera. É o caso que o balanceamento precisa corrigir.
    const diferenca = anterior.ritmoPlanejado - sucessora.ritmoPlanejado;
    if (diferenca <= anterior.ritmoPlanejado * tolerancia) continue;
    const formatar = (valor: number) => valor.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
    return {
      operacoes: calculadas,
      riscoDeEspera: {
        anterior: anterior.codigo,
        sucessora: sucessora.codigo,
        diferencaDias: Number(diferenca.toFixed(2)),
      },
      alerta:
        `Ritmo desequilibrado: ${sucessora.codigo} anda ${formatar(sucessora.ritmoPlanejado)} dia(s) por unidade `
        + `e ${anterior.codigo} leva ${formatar(anterior.ritmoPlanejado)}. A equipe de ${sucessora.codigo} `
        + `termina ${formatar(diferenca)} dia(s) por unidade antes e fica esperando — `
        + `iguale os ritmos (mais gente na predecessora ou menos na sucessora) antes de aprovar a LOB.`,
    };
  }
  return { operacoes: calculadas, riscoDeEspera: null, alerta: null };
}
