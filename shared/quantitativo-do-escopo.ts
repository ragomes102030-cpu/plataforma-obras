import {
  classificarServico,
  normalizarQuantidade,
  normalizarUnidade,
  type UnidadeDeEap,
} from "./extracao-planta";

/**
 * QUANTITATIVO LIDO DO ESCOPO NÃO É QUANTITATIVO INVENTADO.
 *
 * A proposta de EAP nascia com sete fases e nenhuma unidade/quantidade. O
 * engenheiro via "7 aguardando unidade/quantidade" na governança, abria
 * Atividades e digitava de novo o que o próprio escopo já dizia ("fundação em
 * sapatas de concreto armado (12 m³)"). O dado existia e não chegava onde
 * precisava — e corrigir depois de aprovar abria versão nova por um dado que já
 * podia estar certo na proposta.
 *
 * O que esta rotina faz: lê o texto do escopo, acha as grandezas DECLARADAS
 * (número + unidade escrita no texto) e associa cada trecho à fase cujas
 * palavras ele contém. Nada é estimado: trecho sem número explícito não gera
 * quantidade, unidade diferente não entra na soma e empate entre unidades deixa
 * a fase em branco.
 */
export type QuantitativoLidoDoEscopo = {
  trecho: string;
  grupo: string;
  unidade: UnidadeDeEap;
  quantidade: number;
};

/** Número + unidade escritos no texto. "12 m³", "120 m²", "24 pontos", "6 un". */
const GRANDEZA = /(\d{1,3}(?:\.\d{3})*(?:,\d+)?|\d+(?:[.,]\d+)?)\s*(m²|m2|m³|m3|m?l\b|un\b|und\b|unidades?\b|pç\b|pt\b|pontos?\b|vb\b|verba\b|cj\b|conj(?:unto)?s?\b|kg\b|quilos?\b)/gi;

const normalizar = (texto: string) => texto
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase();

/**
 * Radical no começo de palavra. `includes` cru fazia "infraestrutura" conter
 * "estrutura" — e a fase de fundação puxava a laje para a conta.
 */
function contemRadical(texto: string, radical: string): boolean {
  return new RegExp(`(^|[^a-z])${radical}`).test(texto);
}

function segmentosDoTexto(descricao: string): string[] {
  return descricao
    .split(/[;\n•·]|\.\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/g)
    .map(segmento => segmento.trim())
    .filter(segmento => segmento.length > 2);
}

/**
 * Devolve uma entrada por trecho com grandeza declarada. Trechos sem número
 * ficam fora — a ausência é informação, não zero.
 */
export function lerQuantitativosDoEscopo(descricao: string | null | undefined): QuantitativoLidoDoEscopo[] {
  const texto = (descricao ?? "").trim();
  if (!texto) return [];
  const lidos: QuantitativoLidoDoEscopo[] = [];
  for (const segmento of segmentosDoTexto(texto)) {
    const classificacao = classificarServico(segmento);
    if (!classificacao) continue;
    GRANDEZA.lastIndex = 0;
    let encontrado: RegExpExecArray | null;
    while ((encontrado = GRANDEZA.exec(segmento)) != null) {
      const unidade = normalizarUnidade(encontrado[2]);
      const quantidade = normalizarQuantidade(encontrado[1]);
      if (!unidade || quantidade == null || quantidade <= 0) continue;
      lidos.push({ trecho: segmento, grupo: classificacao.grupo, unidade, quantidade });
    }
  }
  return lidos;
}

/**
 * Radicais que ligam o trecho do escopo à fase macro da proposta.
 *
 * Radicais (sem a vogal final) porque o texto do engenheiro varia entre
 * singular e plural: "fundação", "fundações". A ligação é pelo TEXTO do trecho,
 * não pelo grupo do dicionário: "fundação em sapatas de concreto armado" é
 * classificado como Estrutura (o termo mais longo vence), mas a grandeza
 * declarada ali é da fundação — quem decide é a palavra escrita junto do
 * número.
 */
const FASES_DA_PROPOSTA: ReadonlyArray<{ id: string; termos: readonly string[] }> = [
  { id: "preliminar", termos: ["preliminar", "implantac", "canteir", "mobilizac", "tapum", "ligac"] },
  { id: "infraestrutura", termos: ["fundac", "sapat", "estac", "radier", "baldram", "infraestrutur", "escavac", "aterr"] },
  { id: "estrutura", termos: ["estrutur", "laj", "pilar", "vig", "concret"] },
  { id: "vedacao", termos: ["vedac", "alvenari", "pared", "tijol", "bloco ceramic", "drywall"] },
  { id: "instalacoes", termos: ["instalac", "eletric", "hidraul", "esgot", "agua fri", "pont"] },
  { id: "acabamentos", termos: ["acabament", "revestiment", "pintur", "esquadri", "forr", "gess", "rodape", "piso", "porcelanat", "azulej"] },
  { id: "cobertura", termos: ["cobertur", "telh", "impermeabilizac", "calh"] },
  // "Comissionamento, documentação e entrega" é fechamento administrativo e
  // verificação: a metragem de limpeza final não é quantidade de entrega. Ela
  // fica em branco para o engenheiro decidir, em vez de virar 60 m² de entrega.
  { id: "entrega", termos: ["comissionament", "documentac", "testes finais", "as built"] },
];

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
 * Regra determinística: somam-se os trechos da fase na unidade com MAIS trechos
 * declarados. Unidade minoritária não entra na soma e é devolvida em
 * `foraDaSoma` — o engenheiro vê que existe e decide. Empate entre unidades (ou
 * nenhum trecho) devolve `null`: a fase fica em branco em vez de receber um
 * número plausível.
 */
export function quantitativoDaFase(
  nomeDaFase: string,
  lidos: readonly QuantitativoLidoDoEscopo[]
): QuantitativoDaFase | null {
  if (lidos.length === 0) return null;
  const fase = normalizar(nomeDaFase);
  // Todas as fases compatíveis, não só a primeira: "Estrutura e fundações" cobre
  // as duas, e é justamente essa mistura que precisa aparecer como empate.
  const termosDaFase = FASES_DA_PROPOSTA
    .filter(candidata => candidata.termos.some(termo => contemRadical(fase, termo)))
    .flatMap(candidata => candidata.termos);
  if (termosDaFase.length === 0) return null;
  const daFase = lidos.filter(item =>
    termosDaFase.some(termo => contemRadical(normalizar(item.trecho), termo)));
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
