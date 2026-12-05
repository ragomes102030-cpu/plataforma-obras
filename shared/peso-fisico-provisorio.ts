import { classificarServico, normalizarUnidade, type UnidadeDeEap } from "./extracao-planta";

/**
 * ESFORÇO PROVISÓRIO PARA COMPOR O PESO FÍSICO.
 *
 * Peso físico é participação no TRABALHO da obra, não prazo e não preço. A conta
 * defensável é homem-hora: um serviço pesa o quanto consome de mão de obra.
 * Quantidade já existe (levantada da planta ou da planilha); o que falta é o
 * coeficiente de esforço por unidade.
 *
 * Os índices abaixo são PROVISÓRIOS — faixa de prática de obra de pequeno porte,
 * por unidade executada — e existem para o engenheiro não digitar 19 pesos à mão.
 * Cada peso gerado leva a memória de cálculo no próprio registro, e o conjunto
 * ainda passa pela aprovação dele: propor não é aprovar.
 */

export type IndiceDeEsforco = {
  grupo: string;
  unidade: UnidadeDeEap;
  /** Homem-hora por unidade executada. */
  hhPorUnidade: number;
  referencia: string;
};

const REFERENCIA = "Índice provisório de esforço (hh por unidade). Confirme com o seu histórico antes de aprovar os pesos.";

export const INDICES_DE_ESFORCO: readonly IndiceDeEsforco[] = [
  { grupo: "Serviços preliminares", unidade: "m²", hhPorUnidade: 0.35, referencia: REFERENCIA },
  { grupo: "Movimento de terra", unidade: "m³", hhPorUnidade: 1.2, referencia: REFERENCIA },
  { grupo: "Fundação", unidade: "m³", hhPorUnidade: 6, referencia: REFERENCIA },
  { grupo: "Estrutura", unidade: "m³", hhPorUnidade: 12, referencia: REFERENCIA },
  // Forma de madeira (m²) e armação de aço (kg): sem estes dois, a estrutura medida fora do volume ficava sem peso.
  { grupo: "Estrutura", unidade: "m²", hhPorUnidade: 1.2, referencia: REFERENCIA },
  { grupo: "Estrutura", unidade: "kg", hhPorUnidade: 0.08, referencia: REFERENCIA },
  { grupo: "Alvenaria", unidade: "m²", hhPorUnidade: 0.55, referencia: REFERENCIA },
  { grupo: "Alvenaria", unidade: "ml", hhPorUnidade: 0.35, referencia: REFERENCIA },
  { grupo: "Revestimentos", unidade: "m²", hhPorUnidade: 0.45, referencia: REFERENCIA },
  { grupo: "Revestimentos", unidade: "ml", hhPorUnidade: 0.3, referencia: REFERENCIA },
  { grupo: "Revestimentos", unidade: "un", hhPorUnidade: 1.5, referencia: REFERENCIA },
  { grupo: "Pintura", unidade: "m²", hhPorUnidade: 0.15, referencia: REFERENCIA },
  { grupo: "Cobertura e impermeabilização", unidade: "m²", hhPorUnidade: 0.3, referencia: REFERENCIA },
  { grupo: "Cobertura e impermeabilização", unidade: "ml", hhPorUnidade: 0.6, referencia: REFERENCIA },
  { grupo: "Esquadrias", unidade: "un", hhPorUnidade: 3, referencia: REFERENCIA },
  // Vidro e fachada de alumínio são medidos em m², não em unidade.
  { grupo: "Esquadrias", unidade: "m²", hhPorUnidade: 0.8, referencia: REFERENCIA },
  { grupo: "Louças e metais", unidade: "un", hhPorUnidade: 2, referencia: REFERENCIA },
  { grupo: "Instalações elétricas", unidade: "pt", hhPorUnidade: 2.5, referencia: REFERENCIA },
  // Quadro de distribuição é unidade, não ponto: tem montagem própria.
  { grupo: "Instalações elétricas", unidade: "un", hhPorUnidade: 8, referencia: REFERENCIA },
  // Eletroduto e cabo por metro linear.
  { grupo: "Instalações elétricas", unidade: "ml", hhPorUnidade: 0.4, referencia: REFERENCIA },
  { grupo: "Instalações hidrossanitárias", unidade: "pt", hhPorUnidade: 3.5, referencia: REFERENCIA },
  { grupo: "Instalações hidrossanitárias", unidade: "un", hhPorUnidade: 4, referencia: REFERENCIA },
  // Tubulação por metro linear.
  { grupo: "Instalações hidrossanitárias", unidade: "ml", hhPorUnidade: 0.5, referencia: REFERENCIA },
  // Fechamento da obra: limpeza fina, testes finais e entrega. Sem este índice
  // as duas últimas folhas da reforma ficavam sem peso e o avanço físico nunca
  // fechava 100%.
  { grupo: "Limpeza e entrega", unidade: "m²", hhPorUnidade: 0.1, referencia: REFERENCIA },
  // Teste final por ponto de verificação.
  { grupo: "Limpeza e entrega", unidade: "pt", hhPorUnidade: 2, referencia: REFERENCIA },
];

/**
 * Índice do serviço a partir do nome da atividade e da unidade.
 * `null` quando não há coeficiente — e aí o peso NÃO é estimado.
 */
export function esforcoProvisorioDoServico(
  rotulo: string,
  unidade: string | null | undefined,
): IndiceDeEsforco | null {
  const normalizada = normalizarUnidade(unidade ?? null);
  if (!normalizada) return null;
  const classificacao = classificarServico(rotulo);
  const grupo = classificacao?.grupo ?? rotulo.trim();
  return INDICES_DE_ESFORCO.find(indice => indice.grupo === grupo && indice.unidade === normalizada) ?? null;
}

/**
 * Pesos proporcionais ao esforço, em percentual que fecha exatamente 100.
 *
 * O resíduo do arredondamento vai para o maior peso: a soma conferida pelo
 * servidor precisa dar 100,00% sem sobra de dízima.
 */
export function pesosProporcionaisAoEsforco(
  itens: ReadonlyArray<{ id: number; esforco: number }>,
): Map<number, number> {
  const validos = itens.filter(item => Number.isFinite(item.esforco) && item.esforco > 0);
  const pesos = new Map<number, number>();
  if (validos.length === 0) return pesos;
  const total = validos.reduce((soma, item) => soma + item.esforco, 0);
  if (!(total > 0)) return pesos;

  const emMilesimos = validos.map(item => ({
    id: item.id,
    peso: Math.floor((item.esforco / total) * 100_000_000) / 1_000_000,
  }));
  const soma = emMilesimos.reduce((acc, item) => acc + item.peso, 0);
  const maior = emMilesimos.reduce((a, b) => (b.peso > a.peso ? b : a));
  maior.peso = Number((maior.peso + (100 - soma)).toFixed(6));

  for (const item of emMilesimos) pesos.set(item.id, item.peso);
  return pesos;
}

/** Texto de memória de cálculo que acompanha o peso aprovado. */
export function memoriaDoPeso(input: {
  quantidade: number;
  unidade: string;
  hhPorUnidade: number;
  esforco: number;
  esforcoTotal: number;
  peso: number;
}): string {
  const q = input.quantidade;
  const hh = input.esforco;
  return `${q} ${input.unidade} × ${input.hhPorUnidade} hh/unidade = ${hh.toFixed(2)} hh `
    + `de ${input.esforcoTotal.toFixed(2)} hh totais = ${input.peso.toFixed(4)}%. `
    + "Base: esforço de mão de obra por unidade executada (índice provisório do sistema).";
}

/**
 * PESO POR DURAÇÃO.
 *
 * Opção explícita do painel de planejamento para o serviço sem índice de esforço
 * (o caso típico é a Administração da obra: uma verba não tem hh por unidade,
 * mas ocupa a equipe enquanto dura). A duração vira esforço a uma equipe mínima
 * de 1 pessoa (8 hh/dia) — nunca um cálculo silencioso: o peso fica marcado
 * como "por duração" na memória e volta na resposta da proposta.
 */
export const HH_POR_DIA_PESO_POR_DURACAO = 8;

/** Esforço equivalente (hh) da duração em dias, a 1 pessoa × 8 hh/dia. */
export function esforcoPorDuracao(duracaoDias: number): number {
  return duracaoDias * HH_POR_DIA_PESO_POR_DURACAO;
}

/** Texto de memória de cálculo do peso por duração. */
export function memoriaDoPesoPorDuracao(input: {
  duracaoDias: number;
  esforco: number;
  esforcoTotal: number;
  peso: number;
}): string {
  const hh = input.esforco;
  return `Peso por duração: ${input.duracaoDias} dias × ${HH_POR_DIA_PESO_POR_DURACAO} hh/dia = ${hh.toFixed(2)} hh `
    + `de ${input.esforcoTotal.toFixed(2)} hh totais = ${input.peso.toFixed(4)}%. `
    + "Base: duração da atividade a 1 pessoa (opção explícita do painel; sem índice de esforço).";
}
