import { classificarServico, normalizarUnidade, type UnidadeDeEap } from "./extracao-planta";

/**
 * PRODUTIVIDADE PROVISÓRIA POR SERVIÇO.
 *
 * A planta dá quantidade, não prazo. Para a obra sair do desenho e chegar ao
 * cronograma, alguém precisa dizer quantos m² de alvenaria uma equipe faz por
 * dia. Estes índices são a resposta PADRÃO do sistema — provisórios, na faixa
 * usual de obra de pequeno porte, e substituíveis:
 *
 * - o índice é por EQUIPE/dia, não por pessoa;
 * - a duração calculada é arredondada para cima e nunca menor que 1 dia;
 * - a tela marca o valor como provisório e o engenheiro pode corrigir a
 *   produtividade da atividade — ao corrigir, o cálculo deixa de ser palpite;
 * - grupo sem índice (verba, serviço não classificado) NÃO recebe duração: o
 *   sistema prefere a pendência a inventar um número redondo.
 */

export type IndiceProvisorio = {
  grupo: string;
  unidade: UnidadeDeEap;
  /** Quantidade que uma equipe executa por dia útil. */
  porDia: number;
  /** Faixa usual, para a tela explicar de onde veio o número. */
  faixa: string;
  referencia: string;
};

const REFERENCIA = "Índice provisório de prática de obra (equipe padrão). Confirme com o seu histórico antes de aprovar a baseline.";

export const INDICES_PROVISORIOS: readonly IndiceProvisorio[] = [
  { grupo: "Serviços preliminares", unidade: "m²", porDia: 60, faixa: "40 a 80 m²/dia", referencia: REFERENCIA },
  { grupo: "Movimento de terra", unidade: "m³", porDia: 30, faixa: "20 a 40 m³/dia", referencia: REFERENCIA },
  { grupo: "Fundação", unidade: "m³", porDia: 8, faixa: "6 a 10 m³/dia", referencia: REFERENCIA },
  { grupo: "Estrutura", unidade: "m³", porDia: 6, faixa: "4 a 8 m³/dia", referencia: REFERENCIA },
  { grupo: "Alvenaria", unidade: "m²", porDia: 12, faixa: "10 a 15 m²/dia", referencia: REFERENCIA },
  { grupo: "Revestimentos", unidade: "m²", porDia: 15, faixa: "12 a 20 m²/dia", referencia: REFERENCIA },
  { grupo: "Pintura", unidade: "m²", porDia: 40, faixa: "30 a 50 m²/dia", referencia: REFERENCIA },
  { grupo: "Cobertura e impermeabilização", unidade: "m²", porDia: 25, faixa: "20 a 30 m²/dia", referencia: REFERENCIA },
  { grupo: "Esquadrias", unidade: "un", porDia: 3, faixa: "2 a 4 un/dia", referencia: REFERENCIA },
  { grupo: "Louças e metais", unidade: "un", porDia: 4, faixa: "3 a 6 un/dia", referencia: REFERENCIA },
  { grupo: "Instalações elétricas", unidade: "pt", porDia: 6, faixa: "4 a 8 pontos/dia", referencia: REFERENCIA },
  { grupo: "Instalações hidrossanitárias", unidade: "pt", porDia: 5, faixa: "4 a 7 pontos/dia", referencia: REFERENCIA },
];

const porGrupo = new Map(INDICES_PROVISORIOS.map(indice => [indice.grupo, indice]));

/**
 * Índice do serviço, a partir do nome da atividade ou do grupo da EAP.
 * Devolve `null` quando o grupo não tem índice — e aí a duração NÃO é sugerida.
 */
export function produtividadeProvisoriaDoServico(
  rotulo: string,
  unidade?: UnidadeDeEap | string | null,
): IndiceProvisorio | null {
  const classificacao = classificarServico(rotulo);
  const grupo = classificacao?.grupo ?? rotulo.trim();
  const indice = porGrupo.get(grupo);
  if (!indice) return null;
  if (unidade) {
    const normalizada = normalizarUnidade(String(unidade));
    if (normalizada && normalizada !== indice.unidade) return null;
  }
  return indice;
}

/** Duração em dias úteis: quantidade ÷ produtividade, arredondada para cima. */
export function duracaoProvisoria(quantidade: number | null | undefined, porDia: number): number | null {
  if (quantidade == null || !Number.isFinite(quantidade) || quantidade <= 0) return null;
  if (!Number.isFinite(porDia) || porDia <= 0) return null;
  // Milésimos inteiros, como no resto do planejamento, para não ganhar um dia
  // por imprecisão binária.
  const q = Math.round(quantidade * 1000);
  const p = Math.round(porDia * 1000);
  return Math.max(1, Math.floor(q / p) + (q % p === 0 ? 0 : 1));
}
