import { normalizarQuantidade, normalizarUnidade, type UnidadeDeEap } from "./extracao-planta";

/**
 * QUANTITATIVO DECLARADO NO ESCOPO — LIDO DO TRECHO, NÃO DO NÚMERO MAIS PRÓXIMO.
 *
 * No teste ao vivo de 07/12/2026 (obra 49) a proposta gravou:
 *   • "Infraestrutura e fundações" → 480 m² (a área da obra) quando o escopo dizia
 *     "fundação em sapatas de concreto armado (36 m³)";
 *   • "Instalações prediais"       → 260 m² (a metragem da alvenaria) quando o
 *     escopo dizia "instalações elétricas (48 pontos); hidrossanitárias (12)".
 *
 * Causa: o par número+unidade era casado com a fase pela DISTÂNCIA no texto e
 * pela unidade, sem olhar QUAL serviço o par representa — e a fase sem par
 * recebia a área do escopo como estimativa, só que área não mede sapata nem
 * ponto elétrico.
 *
 * Regra daqui em diante: cada trecho do escopo é classificado na FASE pelo
 * serviço que ele descreve (radical mais longo vence; empate fica com o que
 * aparece primeiro no texto) e só entra na fase correspondente. Unidade
 * diferente não é somada; empate deixa a fase EM BRANCO — o engenheiro preenche
 * na revisão da proposta, que já tem as colunas UN./QTDE.
 */
export type QuantitativoLidoDoEscopo = {
  trecho: string;
  unidade: UnidadeDeEap;
  quantidade: number;
};

/** Número + unidade escritos no texto. "36 m³", "260 m²", "48 pontos", "14 unidades". */
const GRANDEZA = /(\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(m²|m2|m³|m3|ml|un|und|unidades?|pç|pt|pontos?|pto|vb|verba|conjuntos?|cj|conj|kg|quilos?)(?![a-zà-ú0-9])/gi;

const normalizar = (texto: string) => texto
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase();

/** Radical no começo de palavra: "infraestrutura" não contém "estrutura". */
function posicaoDoRadical(texto: string, radical: string): number {
  const encontrado = new RegExp(`(^|[^a-z])${radical}`).exec(texto);
  return encontrado ? encontrado.index : -1;
}

function segmentosDoTexto(descricao: string): string[] {
  return descricao
    // A vírgula também separa serviços ("loja de 96 m², com alvenaria 120 m²"),
    // mas não pode cortar número ("1.200,50"). Por isso só quebra quando a
    // vírgula é seguida de palavra.
    .split(/[;\n•·]|,(?=\s*[A-Za-zÀ-ú])|\.\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/g)
    .map(segmento => segmento.trim())
    .filter(segmento => segmento.length > 2);
}

/** Uma entrada por trecho com grandeza declarada. Trecho sem número fica fora. */
export function lerQuantitativosDoEscopo(descricao: string | null | undefined): QuantitativoLidoDoEscopo[] {
  const texto = (descricao ?? "").trim();
  if (!texto) return [];
  const lidos: QuantitativoLidoDoEscopo[] = [];
  for (const segmento of segmentosDoTexto(texto)) {
    GRANDEZA.lastIndex = 0;
    let encontrado: RegExpExecArray | null;
    while ((encontrado = GRANDEZA.exec(segmento)) != null) {
      const unidade = normalizarUnidade(encontrado[2]);
      const quantidade = normalizarQuantidade(encontrado[1]);
      if (!unidade || quantidade == null || quantidade <= 0) continue;
      lidos.push({ trecho: segmento, unidade, quantidade });
    }
  }
  return lidos;
}

/** Radicais que ligam o trecho do escopo à fase macro da proposta. */
const FASES_DA_PROPOSTA: ReadonlyArray<{ id: string; termos: readonly string[] }> = [
  { id: "preliminar", termos: ["preliminar", "implantac", "canteir", "mobilizac", "tapum"] },
  { id: "infraestrutura", termos: ["fundac", "sapat", "estac", "radier", "baldram", "infraestrutur", "escavac", "aterr"] },
  { id: "estrutura", termos: ["estrutur", "laj", "pilar", "vig", "concret"] },
  { id: "vedacao", termos: ["vedac", "alvenari", "pared", "tijol", "bloco ceramic", "drywall"] },
  { id: "instalacoes", termos: ["instalac", "eletric", "hidrossanitar", "hidraul", "esgot", "agua fri", "pont"] },
  // Acabamento é decomposto porque uma fase pode nomear SÓ um deles
  // ("Esquadrias e pintura") e outra agregar todos ("Acabamentos e componentes
  // internos"). Sem a distinção, as duas fases recebiam a mesma soma.
  { id: "revestimentos", termos: ["revestiment", "piso", "porcelanat", "azulej", "forr", "gess", "rodape"] },
  { id: "pintura", termos: ["pintur"] },
  { id: "esquadrias", termos: ["esquadri", "porta", "janela", "vidro", "loucas", "metais"] },
  { id: "cobertura", termos: ["cobertur", "telh", "impermeabilizac", "calh"] },
  // Encerramento é fechamento administrativo e verificação: a metragem da
  // limpeza não é quantidade de entrega. Fica em branco para o engenheiro decidir.
  { id: "entrega", termos: ["comissionament", "documentac", "testes finais", "as built"] },
];

/**
 * Fase genérica de acabamento agrega os serviços internos quando o nome não diz
 * qual deles ("Acabamentos e componentes internos"). Quando diz ("Esquadrias e
 * pintura"), vale o que está escrito.
 */
const AGREGADORES: ReadonlyArray<{ id: string; termos: readonly string[]; agrega: readonly string[] }> = [
  { id: "acabamentos", termos: ["acabament", "componente interno"], agrega: ["revestimentos", "pintura", "esquadrias"] },
];

/** Fase do trecho: radical mais longo vence; empate fica com o que vem antes. */
function faseDoTrecho(trecho: string): string | null {
  const texto = normalizar(trecho);
  let melhor: { id: string; tamanho: number; posicao: number } | null = null;
  for (const fase of FASES_DA_PROPOSTA) {
    for (const termo of fase.termos) {
      const posicao = posicaoDoRadical(texto, termo);
      if (posicao < 0) continue;
      const candidato = { id: fase.id, tamanho: termo.length, posicao };
      if (
        melhor == null
        || candidato.tamanho > melhor.tamanho
        || (candidato.tamanho === melhor.tamanho && candidato.posicao < melhor.posicao)
      ) {
        melhor = candidato;
      }
    }
  }
  return melhor?.id ?? null;
}

/** Fases que um nome de fase da proposta cobre (pode casar mais de um radical). */
function fasesDoNome(nomeDaFase: string): string[] {
  const fase = normalizar(nomeDaFase);
  const especificas = FASES_DA_PROPOSTA
    .filter(candidata => candidata.termos.some(termo => posicaoDoRadical(fase, termo) >= 0))
    .map(candidata => candidata.id);
  const genericas = AGREGADORES
    .filter(agregador => agregador.termos.some(termo => posicaoDoRadical(fase, termo) >= 0));
  if (!genericas.length) return especificas;
  // Nome genérico soma os serviços internos; nome específico respeita o que diz.
  const agregadas = genericas.flatMap(agregador => agregador.agrega);
  return especificas.length ? especificas : [...new Set(agregadas)];
}

export type QuantitativoDaFase = {
  unidade: UnidadeDeEap;
  quantidade: number;
  /** Trechos que entraram na soma, para a tela poder mostrar a origem. */
  trechos: string[];
  /** Serviços da mesma fase declarados em outra unidade e fora da soma. */
  foraDaSoma: string[];
};

/**
 * Quantidade declarada no escopo para uma fase da proposta.
 *
 * Somam-se os trechos da fase na unidade com MAIS trechos declarados. A unidade
 * minoritária não entra na soma e é devolvida em `foraDaSoma`. Empate entre
 * unidades (ou nenhum trecho) devolve `null` — a fase fica em branco em vez de
 * receber um número plausível.
 */
export function quantitativoDaFase(
  nomeDaFase: string,
  lidos: readonly QuantitativoLidoDoEscopo[]
): QuantitativoDaFase | null {
  if (lidos.length === 0) return null;
  const fases = fasesDoNome(nomeDaFase);
  if (fases.length === 0) return null;
  const daFase = lidos.filter(item => {
    const fase = faseDoTrecho(item.trecho);
    return fase != null && fases.includes(fase);
  });
  if (daFase.length === 0) return null;

  const porUnidade = new Map<UnidadeDeEap, QuantitativoLidoDoEscopo[]>();
  for (const item of daFase) {
    porUnidade.set(item.unidade, [...(porUnidade.get(item.unidade) ?? []), item]);
  }
  const ordenadas = [...porUnidade.entries()].sort((a, b) => b[1].length - a[1].length);
  const [vencedora, vencedores] = ordenadas[0]!;
  if (ordenadas.length > 1 && ordenadas[1]![1].length === vencedores.length) return null;

  const quantidade = Math.round(vencedores.reduce((total, item) => total + item.quantidade, 0) * 1000) / 1000;
  if (!(quantidade > 0)) return null;
  return {
    unidade: vencedora,
    quantidade,
    trechos: vencedores.map(item => item.trecho),
    foraDaSoma: daFase.filter(item => item.unidade !== vencedora).map(item => item.trecho),
  };
}
