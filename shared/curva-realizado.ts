/**
 * A CURVA REALIZADA É DATADA PELA PRODUÇÃO, NÃO PELO CRONOGRAMA.
 *
 * Até 22/10/2026 o "realizado" da Curva S era o planejado multiplicado pelo
 * `% concluído` de cada atividade, espalhado dentro da janela PLANEJADA dela.
 * Na AURORA TESTE 10 atividades estavam em 100% (4.500 m² de alvenaria
 * confirmados em outubro), mas o CPM as coloca mais adiante no calendário — a
 * curva respondia "Realizado acumulado: 0,0%" para uma obra que já tinha
 * serviço feito. Pior: quem lança atrasado via o realizado "voltar no tempo".
 *
 * Aqui o realizado de um dia é o quanto de peso da obra foi confirmado ATÉ
 * aquele dia, pela data do lançamento de produção. É a definição que o
 * engenheiro usa na reunião: "até o dia 22 eu tinha 12% executado".
 *
 * Chave de identidade: o código EAP (`codigo`). É a mesma chave do motor
 * planejado (shared/curva-fisica.ts): o id interno muda quando o plano é
 * refeito; o código EAP não.
 */

export type EntradaRealizada = {
  /** Código da EAP da atividade (1.2.3). `null` quando o vínculo se perdeu. */
  codigo: string | null;
  quantidade: number;
  /** Data do lançamento, "YYYY-MM-DD". */
  data: string;
};

export type PesoDaAtividade = {
  /** Peso da atividade no valor da obra, em %. */
  peso: number;
  /** Quantidade planejada, na mesma unidade do lançamento. */
  planejado: number;
};

export type PontoRealizado = {
  /** Dia no eixo do cronograma (0 = início da obra). */
  dia: number;
  /** % acumulado da obra até esse dia. */
  percentual: number;
};

export type EntradaDeProducaoParaCurva = {
  codigo: string | null;
  quantidade: number | string | null;
  status: string;
  exemplo?: number | null;
  unidadeCompativel?: boolean | null;
};

export type AtividadePlanejadaParaCurva = {
  codigo: string | null;
  planejado: number | string | null;
};

export type SituacaoDaCurva = "antes_do_inicio" | "sem_medicao" | "adiantado" | "no_prazo" | "atrasado";

/**
 * Percentual real por código EAP, sempre derivado de produção confirmada,
 * compatível com a unidade planejada e que não seja exemplo QA.
 *
 * Atividades sem medição não entram no mapa: ausência de registro não significa
 * execução zero. O excedente não ultrapassa 100% no percentual exibido.
 */
export function calcularProgressoRealPorCodigo(
  entradas: EntradaDeProducaoParaCurva[],
  atividades: AtividadePlanejadaParaCurva[],
): Map<string, number> {
  const quantidadeRealPorCodigo = new Map<string, number>();
  for (const entrada of entradas) {
    const codigo = entrada.codigo?.trim();
    const quantidade = Number(entrada.quantidade ?? 0);
    if (
      !codigo ||
      entrada.status !== "confirmada" ||
      Number(entrada.exemplo ?? 0) === 1 ||
      entrada.unidadeCompativel !== true ||
      !Number.isFinite(quantidade) ||
      quantidade <= 0
    ) continue;
    quantidadeRealPorCodigo.set(codigo, (quantidadeRealPorCodigo.get(codigo) ?? 0) + quantidade);
  }

  const progressoPorCodigo = new Map<string, number>();
  for (const atividade of atividades) {
    const codigo = atividade.codigo?.trim();
    const planejado = Number(atividade.planejado ?? 0);
    const realizado = codigo ? quantidadeRealPorCodigo.get(codigo) : undefined;
    if (!codigo || realizado == null || !Number.isFinite(planejado) || planejado <= 0) continue;
    progressoPorCodigo.set(codigo, Math.min(100, Math.max(0, (realizado / planejado) * 100)));
  }
  return progressoPorCodigo;
}

export function avaliarSituacaoCurva(input: {
  antesDoInicio: boolean;
  temRealizadoAteHoje: boolean;
  planejado: number;
  realizado: number;
  tolerancia?: number;
}): { status: SituacaoDaCurva; desvio: number | null } {
  if (input.antesDoInicio) return { status: "antes_do_inicio", desvio: null };
  if (!input.temRealizadoAteHoje) return { status: "sem_medicao", desvio: null };

  const desvio = input.realizado - input.planejado;
  const tolerancia = input.tolerancia ?? 0.5;
  return {
    status: desvio > tolerancia ? "adiantado" : desvio < -tolerancia ? "atrasado" : "no_prazo",
    desvio,
  };
}

/**
 * Acumula os lançamentos confirmados por dia e devolve a série do realizado.
 *
 * Regras:
 *  - lançamento sem código (vínculo perdido) não inventa progresso;
 *  - quantidade acima do planejado é limitada a 100% da atividade (o excedente
 *    aparece no saldo, não na curva);
 *  - dia negativo (lançamento anterior ao início do cronograma) cai no dia 0.
 *  - o teto de 100% é cumulativo por código EAP — a mesma regra do motor
 *    planejado (shared/curva-fisica.ts): dois lançamentos de 60% da mesma
 *    atividade somam 100%, não 120%.
 */
export function acumularRealizado(
  entradas: EntradaRealizada[],
  pesos: Map<string, PesoDaAtividade>,
  diaDe: (data: string) => number
): PontoRealizado[] {
  const porDia = new Map<number, number>();
  const totaisPorCodigo = new Map<string, number>();

  for (const entrada of entradas) {
    if (!entrada.codigo) continue;
    const peso = pesos.get(entrada.codigo);
    if (!peso || peso.peso <= 0 || !(peso.planejado > 0)) continue;
    const anterior = totaisPorCodigo.get(entrada.codigo) ?? 0;
    const atual = Math.min(peso.planejado, anterior + entrada.quantidade);
    totaisPorCodigo.set(entrada.codigo, atual);
    const fracao = Math.max(0, (atual - anterior) / peso.planejado);
    const dia = Math.max(0, diaDe(entrada.data));
    porDia.set(dia, (porDia.get(dia) ?? 0) + fracao * peso.peso);
  }

  const dias = [...porDia.keys()].sort((a, b) => a - b);
  const pontos: PontoRealizado[] = [{ dia: 0, percentual: 0 }];
  let acumulado = 0;
  for (const dia of dias) {
    acumulado += porDia.get(dia) ?? 0;
    const ultimo = pontos[pontos.length - 1];
    if (ultimo.dia === dia) {
      ultimo.percentual = Math.min(100, acumulado);
    } else {
      pontos.push({ dia, percentual: Math.min(100, acumulado) });
    }
  }
  return pontos;
}

/** % realizado acumulado até `dia` (último ponto não posterior a ele). */
export function realizadoNoDia(pontos: PontoRealizado[], dia: number): number {
  let valor = 0;
  for (const ponto of pontos) {
    if (ponto.dia > dia) break;
    valor = ponto.percentual;
  }
  return valor;
}
