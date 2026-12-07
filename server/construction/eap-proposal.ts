import type { ArquimedesEapProposal } from "../agent/core/types";

export type InitialEapProjectScope = {
  name?: string | null;
  descricao?: string | null;
  tipoDeObra?: string | null;
};

const BUILDING_CUE = /(edif[ií]cio|residencial|apartamento|multifamiliar|pavimento|anda(r|res)|torre|condom[ií]nio|pr[eé]dio|shopping|comercial)/i;
const INFRASTRUCTURE_CUE = /(pavimenta[cç][aã]o|infraestrutura vi[aá]ria|rodovia|estrada|saneamento|drenagem|rede de [aá]gua|rede de esgoto)/i;

function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Exclusões declaradas no escopo. A regra é conservadora de propósito: só olha
 * a cláusula explícita ("não inclui..., nem...", "sem...") e casa palavras
 * conhecidas. Fora dela, a palavra "estrutura" pode ser o próprio objeto da
 * obra, e não uma exclusão.
 */
const EXCLUSION_KEYS: Array<{ chave: string; padrao: RegExp }> = [
  { chave: "estrutura", padrao: /estrutur|funda[cç][aã]o|conten[cç][aã]o/ },
  { chave: "fachada", padrao: /fachada/ },
  { chave: "area comum", padrao: /area comum|condominio/ },
  { chave: "cobertura", padrao: /cobertura|telhado/ },
  { chave: "demolicoes", padrao: /demoli/ },
  { chave: "hidraulica", padrao: /hidr[au]|agua|esgoto/ },
  { chave: "eletrica", padrao: /eletric/ },
  { chave: "forros", padrao: /forro|gesso/ },
  { chave: "revestimentos", padrao: /revestimento|piso|parede/ },
  { chave: "esquadrias", padrao: /esquadria|mobiliario|marcenaria/ },
  { chave: "pintura", padrao: /pintura/ },
];

const EXCLUSION_LABELS: Record<string, string> = {
  estrutura: "estrutura",
  fachada: "fachada",
  "area comum": "área comum",
  cobertura: "cobertura",
  demolicoes: "demolições",
  hidraulica: "instalações hidráulicas",
  eletrica: "instalações elétricas",
  forros: "forros/gesso",
  revestimentos: "revestimentos",
  esquadrias: "esquadrias/mobiliário",
  pintura: "pintura",
};

export function extrairExclusoes(descricao: string | null | undefined): string[] {
  const texto = normalizar(descricao ?? "");
  const clausula =
    texto.match(/(nao (?:inclui|contempla|abrange|faz parte)[\s\S]*?)(?:\.|$)/)?.[1] ??
    texto.match(/(sem [\s\S]*?)(?:\.|$)/)?.[1] ??
    "";
  if (!clausula) return [];
  return EXCLUSION_KEYS.filter(item => item.padrao.test(clausula)).map(item => item.chave);
}

type UnidadeMedida = "m²" | "m³" | "m" | "un" | "pt" | "vb" | "conj" | "kg";

/**
 * Quantidade a partir do escopo: par número+unidade explícito no texto.
 *
 * Procura, perto das palavras da atividade, um número seguido de unidade do
 * vocabulário aceito pela proposta (m², m³, m, un, pt, vb, conj, kg). Números
 * em pt-BR: vírgula decimal e ponto de milhar (`1.200` = 1200; `1.200,50` =
 * 1200,5). Cada par vem com a distância até a palavra mais próxima: quando o
 * escopo cita a área total e a quantidade do serviço, o par do serviço é o
 * mais perto do nome da atividade. Sem par perto das palavras, devolve `[]`
 * — a estimativa pela área é o passo seguinte, não este.
 */
const UNIDADE_POR_TEXTO: Record<string, UnidadeMedida> = {
  "m²": "m²",
  m2: "m²",
  "m³": "m³",
  m3: "m³",
  metros: "m",
  metro: "m",
  m: "m",
  unidades: "un",
  unidade: "un",
  und: "un",
  un: "un",
  pontos: "pt",
  ponto: "pt",
  pto: "pt",
  pt: "pt",
  verba: "vb",
  vb: "vb",
  conjuntos: "conj",
  conjunto: "conj",
  conj: "conj",
  quilos: "kg",
  quilo: "kg",
  kg: "kg",
};

/**
 * Sinônimos de serviço para a busca de quantidades no escopo.
  *
   * A fase chama o serviço por um nome e o escopo por outro: "vedacao" no nome
    * da fase é "alvenaria" no escopo. Sem o sinônimo, o par explícito não é
     * encontrado e a fase cai na estimativa pela área.
      */
const SINONIMOS_QUANTIDADE: Record<string, string[]> = {
    vedacao: ["alvenaria"],
    alvenaria: ["vedacao"],
};

/**
 * Expande as palavras-chave da atividade com singulares e sinônimos.
  *
   * O escopo escreve o serviço no singular ("revestimento 60 m²") e a fase no
    * plural ("Revestimentos e acabamentos"): a busca por substring não casa o
     * plural com o singular, então o singular entra junto. A palavra original é
      * mantida - a expansão só acrescenta formas.
       */
function expandirPalavrasQuantidade(palavras: string[]): string[] {
    const expandidas = new Set<string>();
    for (const palavra of palavras) {
          const normalizada = normalizar(palavra);
          if (!normalizada) continue;
          expandidas.add(normalizada);
    let singular = normalizada;
      if (normalizada.endsWith("oes")) {
        singular = `${normalizada.slice(0, -3)}ao`;
      } else if (normalizada.endsWith("s")) {
        singular = normalizada.slice(0, -1);
      }
      expandidas.add(singular);
      for (const forma of [normalizada, singular]) {
        for (const sinonimo of SINONIMOS_QUANTIDADE[forma] ?? []) {
          expandidas.add(sinonimo);
        }
      }
    }
    return [...expandidas];
}

export function extrairQuantidadesDoEscopo(
  escopo: string | null | undefined,
  palavrasChave: string[]
): Array<{ valor: number; unidade: UnidadeMedida; trecho: string; distancia: number }> {
  const texto = escopo ?? "";
    const chaves = expandirPalavrasQuantidade(palavrasChave.map(palavra => normalizar(palavra)).filter(Boolean));
  if (!texto.trim() || chaves.length === 0) return [];
  const normalizado = normalizar(texto);
  const regex = /(\d+(?:\.\d{3})*(?:,\d+)?)\s*(m²|m³|m2|m3|metros?|m|unidades?|und|un|pontos?|pto|pt|verba|vb|conjuntos?|conj|quilos?|kg)(?![a-zà-ú0-9])/gi;
  const encontrados: Array<{ valor: number; unidade: UnidadeMedida; trecho: string; distancia: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(texto)) !== null) {
    const valor = Number(match[1].replace(/\./g, "").replace(",", "."));
    if (!Number.isFinite(valor) || valor <= 0) continue;
    const unidade = UNIDADE_POR_TEXTO[normalizar(match[2])];
    if (!unidade) continue;
    let distancia = Number.POSITIVE_INFINITY;
    for (const chave of chaves) {
      let indice = normalizado.indexOf(chave);
      while (indice !== -1) {
        distancia = Math.min(distancia, Math.abs(indice - match.index));
        indice = normalizado.indexOf(chave, indice + 1);
      }
    }
    if (distancia > 80) continue;
    encontrados.push({ valor, unidade, trecho: match[0], distancia });
  }
  return encontrados;
}

/**
 * Área total do escopo: o primeiro "N m²" associado à área, à unidade ou,
 * na falta de um, o primeiro "N m²" do texto. É a base da estimativa para os
 * serviços medidos em m² quando o escopo não traz a quantidade do serviço.
 */
export function extrairAreaDoEscopo(escopo: string | null | undefined): number | null {
  const texto = escopo ?? "";
  const candidatos = [
    /[aá]rea(?: total| constru[ií]da)?\s*(?:de\s*)?(\d+(?:\.\d{3})*(?:,\d+)?)\s*m²/i,
    /(?:loja|sala|apartamento|unidade|im[oó]vel)\s*(?:de\s*)?(\d+(?:\.\d{3})*(?:,\d+)?)\s*m²/i,
    /(\d+(?:\.\d{3})*(?:,\d+)?)\s*m²/i,
  ];
  for (const regex of candidatos) {
    const match = texto.match(regex);
    if (!match) continue;
    const valor = Number(match[1].replace(/\./g, "").replace(",", "."));
    if (Number.isFinite(valor) && valor > 0) return valor;
  }
  return null;
}

export type OrigemQuantidade = "escopo" | "estimativa" | "ausente";

/**
 * Quantidade da atividade a partir do escopo, em ordem:
 *
 * 1. par número+unidade explícito no escopo, perto do nome da atividade e na
 *    mesma unidade do serviço (confiança 0,9 — explícito, mas a proximidade
 *    pode atribuir errado);
 * 2. estimativa pela área do escopo, para serviços em m² (a origem vai em
 *    `evidence` e a confiança fica em branco de propósito: abaixo de 0,6 a
 *    aplicação recusaria a proposta sem aceite explícito de baixa confiança,
 *    e a estimativa é marcada em texto, no `rationale` e no `evidence`);
 * 3. sem base nenhuma: `null` com o motivo em `motivoSemQuantidade`, que a
 *    proposta repete no `rationale` — nunca inventada.
 */
export function quantidadeDaAtividade(
  atividade: AtividadeSpec,
  escopo: string | null | undefined
): {
  quantidade: number | null;
  evidence: string | null;
  confidence: number | null;
  origem: OrigemQuantidade;
  motivoSemQuantidade: string | null;
} {
  const unidade = atividade.unidade ?? null;
  if (!unidade) {
    return { quantidade: null, evidence: null, confidence: null, origem: "ausente", motivoSemQuantidade: "Serviço sem unidade de medição." };
  }
  const palavras = normalizar(atividade.nome)
    .split(/[^a-z0-9²³]+/)
    .filter(palavra => palavra.length > 2 && !["de", "do", "da", "dos", "das", "e", "em", "para", "com", "por"].includes(palavra));
  const pares = extrairQuantidadesDoEscopo(escopo, palavras)
    .filter(par => par.unidade === unidade)
    .sort((a, b) => a.distancia - b.distancia);
  if (pares.length > 0) {
    return { quantidade: pares[0].valor, evidence: `Escopo: "${pares[0].trecho}"`, confidence: 0.9, origem: "escopo", motivoSemQuantidade: null };
  }
  if (unidade === "m²") {
    const area = extrairAreaDoEscopo(escopo);
    if (area != null) {
      return { quantidade: area, evidence: `Estimativa pela área do escopo (${area} m²)`, confidence: null, origem: "estimativa", motivoSemQuantidade: null };
    }
  }
  return { quantidade: null, evidence: null, confidence: null, origem: "ausente", motivoSemQuantidade: "Quantidade não informada no escopo nem estimada pela área." };
}

/**
 * Unidade e quantidade de uma fase macro do template, a partir do escopo.
  *
   * A fase agrupa serviços, mas mede-se como eles: em m², pelo par explícito
    * do escopo ou pela área, e nunca em branco. A etapa de encerramento
     * mede-se por verba (1 vb). A origem vai em `evidence` e o motivo da
      * estimativa, no `rationale`, no mesmo padrão da reforma.
       */
function levantamentoDaFase(
    nome: string,
    rationale: string,
    escopo: string,
  ): {
    rationale: string;
    unit: "m²" | "vb";
    plannedQuantity: number | null;
    confidence?: number;
    evidence?: string;
} {
    if (/comissionamento|documenta[cç][aã]o|entrega|desmobiliza/i.test(nome)) {
          return {
                  rationale,
                  unit: "vb",
                  plannedQuantity: 1,
                  evidence: "Etapa de encerramento medida por verba (1 vb).",
          };
    }
    const levantamento = quantidadeDaAtividade({ nome, rationale, unidade: "m²" }, escopo);
    const motivoQuantidade =
          levantamento.origem === "estimativa"
            ? "Quantidade estimada pela área do escopo; confirmar no levantamento."
          : levantamento.origem === "ausente"
            ? `Quantidade ainda não levantada: ${levantamento.motivoSemQuantidade ?? "sem base no escopo."}`
          : null;
    return {
          rationale: motivoQuantidade ? `${rationale} (${motivoQuantidade})` : rationale,
              unit: "m²",
                  plannedQuantity: levantamento.quantidade,
                      confidence: levantamento.confidence ?? undefined,
                          evidence: levantamento.evidence ?? undefined,
                            };
                            }
                            
                            /**
                             * Preenche unidade e quantidade dos nós da proposta que o agente deixou em
                              * branco, com a mesma extração do escopo usada pelo template.
                               *
                                * A proposta do agente não passa pelo template: sem este passo, as fases
                                 * chegavam com unidade e quantidade em branco. A raiz
                                  * e os grupos com filhos não recebem quantidade (agrupam, não medem), e o
                                   * que o agente já preencheu não se mexe. Sem par explícito nem área no
                                    * escopo, a quantidade fica `null` e o motivo vai no `rationale`.
                                     */
                                     export function preencherQuantidadesDaProposta(
                                       proposal: ArquimedesEapProposal,
                                         project: InitialEapProjectScope,
                                         ): ArquimedesEapProposal {
                                           const escopo = [project.name, project.descricao, project.tipoDeObra].filter(Boolean).join(" ");
                                             const codigosComFilhos = new Set(
                                                 proposal.nodes.map(node => node.parentCode).filter((code): code is string => code != null),
                                                   );
                                                     const nodes = proposal.nodes.map(node => {
                                                         if (!node.parentCode || !node.code || codigosComFilhos.has(node.code)) return node;
                                                             if (node.unit && node.plannedQuantity != null) return node;
                                                                 if (node.unit) {
                                                                       const levantamento = quantidadeDaAtividade(
                                                                               { nome: node.name, rationale: node.rationale, unidade: node.unit as AtividadeSpec["unidade"]},
                                                                                       escopo,
                                                                                             );
                                                                                                   if (levantamento.quantidade == null) {
                                                                                                           return {
                                                                                                                     ...node,
                                                                                                                               rationale: `${node.rationale} (Quantidade ainda não levantada: ${levantamento.motivoSemQuantidade ?? "sem base no escopo."})`,
                                                                                                                                       };
                                                                                                                                             }
                                                                                                                                                   return {
                                                                                                                                                           ...node,
                                                                                                                                                                   plannedQuantity: levantamento.quantidade,
                                                                                                                                                                           confidence: levantamento.confidence ?? undefined,
                                                                                                                                                                                   evidence: levantamento.evidence ?? node.evidence,
                                                                                                                                                                                           rationale:
                                                                                                                                                                                                     levantamento.origem === "estimativa"
                                                                                                                                                                                                                 ? `${node.rationale} (Quantidade estimada pela área do escopo; confirmar no levantamento.)`
                                                                                                                                                                                                                             : node.rationale,
                                                                                                                                                                                                                                   };
                                                                                                                                                                                                                                       }
                                                                                                                                                                                                                                           const palavras = normalizar(node.name)
                                                                                                                                                                                                                                                 .split(/[^a-z0-9²³]+/)
                                                                                                                                                                                                                                                       .filter(palavra => palavra.length > 2);
                                                                                                                                                                                                                                                           const pares = extrairQuantidadesDoEscopo(escopo, palavras).sort((a, b) => a.distancia - b.distancia);
                                                                                                                                                                                                                                                               if (pares.length > 0) {
                                                                                                                                                                                                                                                                     const par = pares[0];
                                                                                                                                                                                                                                                                           return {
                                                                                                                                                                                                                                                                                   ...node,
                                                                                                                                                                                                                                                                                           unit: par.unidade,
                                                                                                                                                                                                                                                                                                   plannedQuantity: par.valor,
                                                                                                                                                                                                                                                                                                           confidence: 0.9,
                                                                                                                                                                                                                                                                                                                   evidence: `Escopo: "${par.trecho}"`,
                                                                                                                                                                                                                                                                                                                         };
                                                                                                                                                                                                                                                                                                                             }
                                                                                                                                                                                                                                                                                                                                 if (/comissionamento|documenta[cç][aã]o|entrega|desmobiliza/i.test(node.name)) {
                                                                                                                                                                                                                                                                                                                                       return {
                                                                                                                                                                                                                                                                                                                                               ...node,
                                                                                                                                                                                                                                                                                                                                                       unit: "vb",
                                                                                                                                                                                                                                                                                                                                                               plannedQuantity: node.plannedQuantity ?? 1,
                                                                                                                                                                                                                                                                                                                                                                       evidence: "Etapa de encerramento medida por verba (1 vb).",
                                                                                                                                                                                                                                                                                                                                                                             };
                                                                                                                                                                                                                                                                                                                                                                                 }
                                                                                                                                                                                                                                                                                                                                                                                     const area = extrairAreaDoEscopo(escopo);
                                                                                                                                                                                                                                                                                                                                                                                         if (area != null) {
                                                                                                                                                                                                                                                                                                                                                                                               return {
                                                                                                                                                                                                                                                                                                                                                                                                       ...node,
                                                                                                                                                                                                                                                                                                                                                                                                               unit: "m²",
                                                                                                                                                                                                                                                                                                                                                                                                                       plannedQuantity: node.plannedQuantity ?? area,
                                                                                                                                                                                                                                                                                                                                                                                                                               evidence: `Estimativa pela área do escopo (${area} m²)`,
                                                                                                                                                                                                                                                                                                                                                                                                                                       rationale: `${node.rationale} (Quantidade estimada pela área do escopo; confirmar no levantamento.)`,
                                                                                                                                                                                                                                                                                                                                                                                                                                             };
                                                                                                                                                                                                                                                                                                                                                                                                                                                 }
                                                                                                                                                                                                                                                                                                                                                                                                                                                     return {
                                                                                                                                                                                                                                                                                                                                                                                                                                                           ...node,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                 rationale: `${node.rationale} (Quantidade ainda não levantada: sem base no escopo.)`,
                                                                                                                                                                                                                                                                                                                                                                                                                                                                     };
                                                                                                                                                                                                                                                                                                                                                                                                                                                                       });
                                                                                                                                                                                                                                                                                                                                                                                                                                                                         return { ...proposal, nodes };
                                                                                                                                                                                                                                                                                                                                                                                                                                                                         }
                                                                                                                                                                                                                                                                                                                                                                                                                                                                         
                                                                                                                                                                                                                                                                                                                                                                                                                                                                         type AtividadeSpec = {
  nome: string;
  rationale: string;
  /**
   * Unidade de medição do serviço.
   *
   * A quantidade é levantamento e não se inventa — mas a UNIDADE é propriedade
   * do serviço: reboco mede-se em m², tomada em ponto, porta em unidade. Sem
   * ela, a proposta entregava vinte folhas sem unidade, o engenheiro digitava
   * vinte unidades à mão e o peso físico (que depende de grupo + unidade) não
   * fechava. A quantidade nasce do escopo — par número+unidade explícito,
   * estimativa pela área/tipologia, ou null com motivo.
   */
  unidade?: "m²" | "m³" | "ml" | "un" | "pt" | "vb" | "conj" | "kg";
  /**
   * Quantidade planejada do serviço, quando conhecida no momento da proposta.
   *
   * É levantamento e não se inventa: `null` (ou ausente) significa "ainda não
   * levantada" e chega em branco à tabela da proposta e à atividade criada.
   * Quando o valor existe, ele nasce aqui — na proposta — e é herdado pela
   * atividade, em vez de ser digitado depois à mão. A quantidade vem do escopo
   * (par número+unidade explícito) ou de estimativa pela área/tipologia, com
   * a origem em `evidence` e confiança baixa; sem nenhuma base, fica `null`
   * e o motivo vai no `rationale`.
   */
  quantidade?: number | null;
};
type FaseSpec = {
  nome: string;
  rationale: string;
  palavrasChave: string[];
  atividades: AtividadeSpec[];
};

/**
 * Reforma de unidade existente não tem fundação, estrutura nova, cobertura nem
 * urbanização. Tem demolição, adequação de instalações, vedações novas, forro,
 * revestimento, esquadria, pintura e entrega. Este é o modelo que deve ser
 * usado quando a tipologia é reforma, mesmo que o escopo cite "apartamento".
 *
 * A UNIDADE MUDA O TEXTO, NÃO A ESTRUTURA. Uma loja de 60 m² não tem
 * "apartamento", "áreas comuns" nem "mobiliário fixo da cozinha" — e a proposta
 * do Arquimedes descrevia exatamente isso para uma loja. As nove fases e as
 * vinte atividades continuam as mesmas; o que muda é o que elas dizem.
 */
const CUE_COMERCIAL = /(loja|sala comercial|comercial|escritorio|galpao|restaurante|clinica|atendimento|ponto de venda|box de shopping)/;

function fasesReforma(comercial: boolean): FaseSpec[] {
  const ambiente = comercial ? "loja" : "apartamento";
  return [
  {
    nome: "Serviços preliminares e proteção",
    rationale: comercial
      ? "Mobiliza a equipe e protege o que não será demolido, inclusive áreas comuns do edifício e a fachada em uso."
      : "Mobiliza a equipe e protege o que não será demolido, inclusive áreas comuns do edifício.",
    palavrasChave: [],
    atividades: [
      { nome: "Mobilização, canteiro e sinalização", unidade: "m²" as const, rationale: "Instala o apoio de obra e organiza o fluxo de materiais e resíduos." },
      {
        nome: comercial
          ? "Proteção da loja e das áreas comuns do edifício"
          : "Proteção do apartamento e das áreas comuns",
        unidade: "m²" as const,
        rationale: comercial
          ? "Reduz dano a piso, vitrine e circulação de clientes durante a reforma."
          : "Reduz dano a pisos, elevadores e circulações durante a reforma.",
      },
    ],
  },
  {
    nome: "Demolições e remoções",
    rationale: "Separa a retirada do existente antes de qualquer execução nova.",
    palavrasChave: ["demolicoes"],
    atividades: [
      { nome: "Demolição de alvenarias internas", unidade: "m²" as const, rationale: "Abre os novos ambientes previstos no escopo." },
      { nome: "Remoção de revestimentos, louças e metais", unidade: "m²" as const, rationale: "Prepara as bases para as novas instalações e acabamentos." },
      { nome: "Remoção de esquadrias e forros existentes", unidade: "m²" as const, rationale: "Libera os vãos e tetos para as novas esquadrias e forro." },
    ],
  },
  {
    nome: "Instalações hidrossanitárias",
    rationale: comercial
      ? "Adequa água fria, esgoto e ventilação aos banheiros e à copa do atendimento."
      : "Adequa água fria, esgoto e ventilação ao novo layout dos banheiros e cozinha.",
    palavrasChave: ["hidraulica"],
    atividades: [
      { nome: "Adequação da rede de água fria", unidade: "pt" as const, rationale: "Atende às novas posições de louças, metais e equipamentos." },
      { nome: "Adequação da rede de esgoto e ventilação", unidade: "pt" as const, rationale: "Garante caimento, ventilação e conexão correta dos novos pontos." },
      { nome: "Testes de estanqueidade", unidade: "pt" as const, rationale: "Verifica vedação antes do fechamento de paredes e pisos." },
    ],
  },
  {
    nome: "Instalações elétricas",
    rationale: "Revisa circuitos, quadro e pontos para a nova carga e layout.",
    palavrasChave: ["eletrica"],
    atividades: [
      { nome: "Adequação de circuitos e quadro de distribuição", unidade: "un" as const, rationale: "Dimensiona a proteção para as novas cargas e evita sobrecarga." },
      { nome: "Infraestrutura de conduítes, caixas e pontos", unidade: "pt" as const, rationale: "Deixa a passagem de cabos pronta antes do acabamento." },
    ],
  },
  {
    nome: "Vedações, forros e gesso",
    rationale: "Reconstrói os fechamentos e o teto conforme o novo layout.",
    palavrasChave: ["forros"],
    atividades: [
      { nome: "Alvenaria de vedação e encunhamento", unidade: "m²" as const, rationale: "Fecha os novos ambientes com estabilidade e prumo." },
      { nome: "Forro de gesso, sancas e iluminação", unidade: "m²" as const, rationale: "Recebe a iluminação e esconde as instalações no teto." },
    ],
  },
  {
    nome: "Revestimentos",
    rationale: "Aplica pisos e paredes conforme o projeto de interiores.",
    palavrasChave: ["revestimentos"],
    atividades: [
      { nome: "Revestimento cerâmico de piso", unidade: "m²" as const, rationale: "Entrega a base de piso acabada e nivelada." },
      { nome: "Revestimento cerâmico de parede", unidade: "m²" as const, rationale: "Acaba as áreas molhadas e as paredes previstas." },
    ],
  },
  {
    nome: "Esquadrias e mobiliário fixo",
    rationale: comercial
      ? "Instala os itens de serralheria e os elementos fixos da frente de loja previstos no escopo."
      : "Instala os itens de serralheria e marcenaria previstos no escopo.",
    palavrasChave: ["esquadrias"],
    atividades: [
      { nome: "Instalação de esquadrias de alumínio", unidade: "un" as const, rationale: "Fecha os vãos com vedação e funcionamento conferidos." },
      {
        nome: comercial
          ? "Instalação de balcão e mobiliário fixo do atendimento"
          : "Instalação de mobiliário fixo da cozinha",
        unidade: "un" as const,
        rationale: comercial
          ? "Monta o balcão e os elementos fixos sobre a base acabada, conforme o layout de atendimento."
          : "Monta os móveis planejados sobre a base acabada.",
      },
    ],
  },
  {
    nome: "Pintura e acabamentos finais",
    rationale: "Fecha a superfície e os detalhes antes da limpeza.",
    palavrasChave: ["pintura"],
    atividades: [
      { nome: "Preparação de superfícies e pintura", unidade: "m²" as const, rationale: "Corrige imperfeições e aplica o acabamento final." },
      { nome: "Rejuntes, silicone e acabamentos", unidade: "m²" as const, rationale: "Veda juntas e arremata os encontros entre materiais." },
    ],
  },
  {
    nome: "Limpeza, testes e entrega",
    rationale: `Confere o funcionamento, limpa e entrega a ${ambiente}.`,
    palavrasChave: [],
    atividades: [
      { nome: "Limpeza fina", unidade: "m²" as const, rationale: "Remove resíduos de obra antes da entrega." },
      { nome: "Testes finais e entrega", unidade: "m²" as const, rationale: "Valida instalações e registra o aceite do cliente." },
    ],
  },
  ];
}

function propostasReforma(project: InitialEapProjectScope, exclusoes: string[], comercial: boolean) {
  const escopo = [project.name, project.descricao, project.tipoDeObra].filter(Boolean).join(" ");
  const fases = fasesReforma(comercial).filter(
    fase => !fase.palavrasChave.some(palavra => exclusoes.includes(palavra))
  ).filter(fase => fase.atividades.length > 0);

  const nodes: ArquimedesEapProposal["nodes"] = [
    {
      operation: "create" as const,
      code: "1",
      name: project.name?.trim() || "Escopo da obra",
      nodeType: "grupo" as const,
      parentCode: null,
      rationale: "Raiz única da EAP da reforma, organizada por etapa construtiva.",
      /**
       * A RAIZ PRECISA DE ESCOPO DECLARADO, NÃO SÓ DE FILHOS.
       *
       * A captura de baseline recusa a EAP quando o pai não tem descrição ou
       * inclusões: "a regra dos 100% não pode ser comprovada apenas pela
       * hierarquia". Sem isso, a obra do zero andava até a aprovação e travava
       * na hora de congelar a primeira baseline — justamente o passo que o
       * engenheiro pede uma vez e espera que funcione.
       */
      description: `Escopo da reforma de ${comercial ? "unidade comercial (loja/sala)" : "unidade residencial"}`
        + (project.descricao?.trim() ? `: ${project.descricao.trim()}` : "."),
      inclusions: `Inclui ${fases.map(fase => fase.nome).join("; ")}.`,
      exclusions: "Não inclui fundação, estrutura nova, cobertura nem urbanização: reforma de unidade existente não alcança essas fases.",
    },
  ];

    fases.forEach((fase, indiceFase) => {
    const codigoFase = `1.${indiceFase + 1}`;
    nodes.push({
      operation: "create" as const,
      code: codigoFase,
      name: fase.nome,
      // GRUPO, não pacote: o pacote de trabalho é terminal por definição, e a
      // fase recebe as atividades embaixo dela. Como "pacote", a proposta era
      // recusada na aplicação com 20 erros "pacote não pode receber filhos" — e
      // o botão "Aplicar 30 aceitos" nunca aplicava nada, qualquer que fosse o
      // clique.
      nodeType: "grupo" as const,
      parentCode: "1",
      decompositionBasis: "phase" as const,
      rationale: fase.rationale,
      description: fase.rationale,
      inclusions: `Inclui ${fase.atividades.map(item => item.nome).join("; ")}.`,
    });
    fase.atividades.forEach((atividade, indiceAtividade) => {
      const levantamento = quantidadeDaAtividade(atividade, escopo);
      const motivoQuantidade =
        levantamento.origem === "estimativa"
          ? "Quantidade estimada pela área do escopo; confirmar no levantamento."
          : levantamento.origem === "ausente"
            ? `Quantidade ainda não levantada: ${levantamento.motivoSemQuantidade ?? "sem base no escopo."}`
            : null;
      nodes.push({
        operation: "create" as const,
        code: `${codigoFase}.${indiceAtividade + 1}`,
        name: atividade.nome,
        nodeType: "entrega" as const,
        parentCode: codigoFase,
        decompositionBasis: "system" as const,
        rationale: motivoQuantidade ? `${atividade.rationale} (${motivoQuantidade})` : atividade.rationale,
        // A unidade acompanha o serviço desde a proposta; a quantidade nasce
        // do escopo — par número+unidade explícito; quando não houver,
        // estima-se pela área e marca-se a origem em `evidence`, com
        // confiança baixa; sem nenhuma base, chega em branco (`null`) com o
        // motivo no `rationale` — nunca inventada.
        unit: atividade.unidade ?? null,
        plannedQuantity: levantamento.quantidade ?? atividade.quantidade ?? null,
        confidence: levantamento.confidence ?? undefined,
        evidence: levantamento.evidence ?? undefined,
        /**
         * DICIONÁRIO NA PRÓPRIA PROPOSTA — senão a obra trava antes de começar.
         *
         * A EAP só é aprovada com o dicionário das folhas preenchido, e a
         * proposta chegava com as folhas vazias: aplicar dava certo, aprovar
         * recusava com "folha ainda não está pronta", e o botão "completar
         * dicionário" não reconhecia os nomes da proposta de reforma (não estão
         * no template da tipologia). O engenheiro ficava com 20 folhas para
         * preencher à mão antes de ver a primeira atividade.
         *
         * O texto é o que a própria fase já afirma — não inventa medição nem
         * prazo. Responsável continua em branco de propósito: quem executa é
         * decisão do engenheiro, e a tela oferece preencher de uma vez.
         */
        description: atividade.rationale,
        inclusions: `Execução de ${atividade.nome} conforme o projeto e o escopo aprovado.`,
        exclusions: "Não inclui serviço fora desta fase, fornecimento não previsto no contrato nem retrabalho de execução de terceiros.",
        acceptanceCriteria: `${atividade.nome} concluído e conferido no local, sem pendência aberta, com o registro fotográfico quando aplicável.`,
      });
    });  });

  return nodes;
}

export function buildInitialEapProposal(
  project: InitialEapProjectScope,
  hasExistingNodes: boolean
): ArquimedesEapProposal {
  const scopeText = [project.name, project.descricao, project.tipoDeObra]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
      const escopo = [project.name, project.descricao, project.tipoDeObra].filter(Boolean).join(" ");

  const tipoNormalizado = normalizar(project.tipoDeObra ?? "");
  const escopoNormalizado = normalizar(scopeText);
  const ehReforma = tipoNormalizado.includes("reforma") || /\breforma\b/.test(normalizar(scopeText));
  const exclusoes = extrairExclusoes(project.descricao);
  const hasBuildingCue = BUILDING_CUE.test(scopeText) && !INFRASTRUCTURE_CUE.test(scopeText);
  const estruturaDeConcretoDeclarada = /\bconcreto\b/.test(escopoNormalizado);
  const vedacaoDeAlvenariaDeclarada = /\balvenaria\b/.test(escopoNormalizado);
  const incluiAreasExternas = /areas? externas?|urbanizacao|paisagismo|pavimentacao externa|calcadas?|drenagem externa|redes externas/.test(escopoNormalizado);

  if (ehReforma) {
    // Uma loja de 60 m² não é apartamento: o texto da proposta tem de dizer o
    // que a obra é, senão o engenheiro revisa um escopo que não existe.
    const comercial = CUE_COMERCIAL.test(escopoNormalizado);
    const nodes = hasExistingNodes ? [] : propostasReforma(project, exclusoes, comercial);
    return {
      action: "propose_eap",
      nodes,
      basis: [
        comercial
          ? "Tipologia informada: reforma de unidade comercial existente (loja/sala)"
          : "Tipologia informada: reforma de unidade residencial existente",
        "Escopo lido para demolições, instalações, vedações, revestimentos, esquadrias e pintura",
        exclusoes.length > 0
          ? `Exclusões declaradas no escopo: ${exclusoes.map(chave => EXCLUSION_LABELS[chave] ?? chave).join(", ")}`
          : "Nenhuma exclusão explícita identificada no texto do escopo",
        "Fases de fundação, estrutura nova, cobertura e urbanização não entram em reforma de unidade",
      ],
      assumptions: [
        "Estrutura-base gerada por regras de tipologia e pelas palavras do escopo; não é uma leitura completa do projeto.",
        "Quantidades extraídas do escopo ou estimadas pela área são ponto de partida: metragens, quantidades e especificações de materiais precisam ser confirmadas na revisão.",
      ],
      missingInformation: [
        "Confirmar metragem por ambiente e se haverá troca de louças e metais.",
        comercial
          ? "Confirmar se vitrine, marquise, mobiliário e sinalização fazem parte do contrato."
          : "Confirmar se o mobiliário planejado e a automação fazem parte do contrato.",
        "Confirmar prazo, marcos e necessidade de obra em etapas.",
      ],
      validation: {
        valid: true,
        issues: [
          {
            code: "eap_estrutura_base_por_tipologia",
            severity: "warning",
            message:
              "Estrutura-base gerada por regras; revise e detalhe antes de aprovar. As exclusões do escopo foram consideradas, mas a proposta não substitui a análise do projeto.",
          },
        ],
      },
      resolutionSummary: [],
      researchEvidence: [],
      resolutionPlan: [],
    };
  }

  const phaseNodes: Array<readonly [string, string, string]> = hasBuildingCue
    ? [
        ["1.1", "Implantação e suporte de obra", "Organiza canteiro, instalações provisórias e preparação do local; confirmar limites do contrato e condições do terreno."],
        ["1.2", "Infraestrutura e fundações", "Abrange a infraestrutura e as fundações; solução e eventual necessidade de contenção dependem de sondagem e projeto."],
        ["1.3", estruturaDeConcretoDeclarada ? "Estrutura de concreto" : "Estrutura resistente (sistema a definir)", estruturaDeConcretoDeclarada ? "O escopo menciona concreto; geometria, dimensionamento e método dependem do projeto estrutural." : "O sistema resistente não foi informado; manter a solução em aberto até o projeto estrutural."],
        ["1.4", vedacaoDeAlvenariaDeclarada ? "Vedações em alvenaria" : "Vedações e envoltória (sistema a definir)", vedacaoDeAlvenariaDeclarada ? "O escopo menciona alvenaria; configuração e especificação dependem do projeto." : "O sistema de vedação e a composição da envoltória não foram informados; confirmar no projeto."],
        ["1.5", "Instalações prediais (sistemas a confirmar)", "Agrupa somente os sistemas aplicáveis definidos no escopo e nos projetos complementares."],
        ["1.6", "Acabamentos e componentes internos (escopo a confirmar)", "O nível de entrega e as especificações de acabamentos ainda precisam ser definidos."],
        ...(incluiAreasExternas ? [["1.7", "Áreas externas e infraestrutura de implantação", "Mantém as áreas externas explicitamente citadas no escopo separadas da edificação; limites e interfaces dependem do levantamento do local."]] as const : []),
        [incluiAreasExternas ? "1.8" : "1.7", "Comissionamento, documentação e entrega", "Organiza verificações, documentação final, correções e aceite conforme os requisitos definidos para a obra."],
      ]
    : [
        ["1.1", "Serviços preliminares e implantação", "Organiza mobilização, preparação e implantação inicial."],
        ["1.2", "Infraestrutura", "Representa fundações, contenções ou infraestrutura principal conforme o escopo."],
        ["1.3", "Estrutura e sistemas principais", "Representa os sistemas construtivos principais da obra."],
        ["1.4", "Vedações e instalações", "Agrupa fechamentos e instalações aplicáveis ao escopo."],
        ["1.5", "Revestimentos e acabamentos", "Agrupa os serviços de acabamento aplicáveis."],
        ["1.6", "Áreas externas e complementares", "Separa urbanização, acessos e complementos quando aplicáveis."],
        ["1.7", "Comissionamento, documentação e entrega", "Fecha a obra com testes, documentação, correções e aceite."],
      ] as const;

  const nodes = hasExistingNodes
    ? []
    : [
        {
          operation: "create" as const,
          code: "1",
          name: project.name?.trim() || "Escopo da obra",
          nodeType: "grupo" as const,
          parentCode: null,
          rationale: hasBuildingCue
            ? "Raiz única da EAP, decomposta em componentes do escopo. Sistemas e entregas não informados permanecem como decisões pendentes, sem serem presumidos pela tipologia."
            : "Raiz única da EAP. Abaixo dela o escopo é organizado em componentes macro para revisão técnica.",
          // A raiz também precisa declarar o que cobre (regra dos 100%).
          description: project.descricao?.trim()
            || "Escopo da obra declarado no cadastro, decomposto nas fases abaixo.",
          inclusions: `Inclui ${phaseNodes.map(([, name]) => name).join("; ")}.`,
        },
        ...phaseNodes.map(([code, name, rationale]) => ({
          operation: "create" as const,
          code,
          name,
          nodeType: "pacote" as const,
          parentCode: "1",
          decompositionBasis: hasBuildingCue ? "deliverable" as const : "phase" as const,
          // Unidade e quantidade extraídas do escopo (ver levantamentoDaFase).
          ...levantamentoDaFase(name, rationale, escopo),
          // Fase terminal também é folha: sem dicionário a EAP não aprova e a
          // obra para antes da primeira atividade (ver o comentário na proposta
          // de reforma). O texto é o que a própria fase já declara.
          description: rationale,
          inclusions: `Inclui os serviços de ${name.toLowerCase()} previstos no escopo desta obra.`,
          exclusions: "Não inclui serviço fora desta fase nem fornecimento não previsto no contrato.",
          acceptanceCriteria: `${name} concluído e conferido, com os registros de execução que o escopo exigir.`,
        })),
      ];

  return {
    action: "propose_eap",
    nodes,
    basis: [
      "Descrição e identificação da obra cadastradas",
      hasBuildingCue
        ? "Decomposição inicial em componentes de escopo; sistemas não declarados permanecem em aberto."
        : "Decomposição inicial por frentes construtivas compatíveis com o tipo de obra",
      "Regra de raiz única com decomposição suficiente para revisão técnica",
    ],
    assumptions: hasBuildingCue
      ? ["A descrição indica uma edificação; a proposta não presume sistemas construtivos que não foram informados.", "A decomposição por pavimento, sistema e serviço depende dos projetos e do nível de entrega confirmado."]
      : ["A tipologia não foi identificada com segurança; a proposta usa uma decomposição macro conservadora para revisão do engenheiro."],
    missingInformation: hasBuildingCue
      ? [
          "Confirmar lote e sondagem para definir fundações e eventual necessidade de contenção.",
          "Confirmar sistema estrutural e de vedação nos projetos técnicos.",
          "Confirmar instalações aplicáveis, nível de acabamento e critério de entrega.",
          "Definir se projetos, licenças e áreas externas fazem parte do escopo contratado.",
        ]
      : ["Confirmar sistemas especiais, limites de escopo e nível de decomposição desejado antes da aprovação final."],
    validation: { valid: true, issues: [] },
    resolutionSummary: [],
    researchEvidence: [],
    resolutionPlan: [],
  };
}
