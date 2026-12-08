import { normalizeForMatch } from "./price-sources/matching";

/**
 * EXTRAÇÃO DE SERVIÇOS A PARTIR DO DOCUMENTO DA OBRA.
 *
 * O engenheiro chega com a planta (DXF do CAD), a planilha de serviços do
 * orçamento ou o memorial. O sistema precisa transformar isso em serviços
 * candidatos — com unidade, quantidade, duração e **de onde saiu cada número** —
 * para o engenheiro revisar antes de virar EAP.
 *
 * Regra que vale para todo o módulo: nada é inventado. Quando a quantidade não
 * pode ser medida no arquivo, o candidato sai sem quantidade e a pendência é
 * declarada. Confiança baixa é sinal visível, não detalhe escondido.
 */

/** Mesmo vocabulário de medição aceito pela EAP. */
export const UNIDADES_DE_EAP = ["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"] as const;
export type UnidadeDeEap = (typeof UNIDADES_DE_EAP)[number];

export type ServicoCandidato = {
  /** Código do documento (planilha) ou código sugerido pelo agrupamento. */
  codigo: string | null;
  descricao: string;
  unidade: UnidadeDeEap | null;
  quantidade: number | null;
  duracaoDias: number | null;
  /** Grupo de EAP sugerido pelo dicionário. */
  grupo: string;
  /** De onde veio: camada, bloco, linha da planilha. */
  origem: string;
  /** 0..1 — quanto o extrator confia nesta linha. */
  confianca: number;
  /** Texto que a pessoa pode conferir no arquivo. */
  evidencia: string;
  /** Local/ambiente declarado no documento (planilha com coluna de local). */
  local?: string;
};

export type ResultadoDaExtracao = {
  fonte: "dxf" | "planilha";
  arquivo: string;
  itens: ServicoCandidato[];
  /** Contagens do que foi lido, para a tela explicar a leitura. */
  resumo: {
    camadas: number;
    camadasComGeometria: number;
    textos: number;
    blocos: number;
    ambientes: string[];
  };
  /** O que o extrator não conseguiu decidir. Aparece para o engenheiro. */
  pendencias: string[];
};

/** Documento que o extrator ainda não lê — sempre com motivo explícito. */
export type ExtracaoRecusada = {
  ok: false;
  motivo: string;
  comoResolver: string;
};

/**
 * Dicionário de serviços por palavra-chave.
 *
 * A ordem importa: a primeira regra que casa vence, então os termos mais
 * específicos vêm antes ("estrutura de concreto" antes de "concreto").
 */
const DICIONARIO: ReadonlyArray<{
  grupo: string;
  unidade: UnidadeDeEap;
  termos: readonly string[];
}> = [
  {
    grupo: "Serviços preliminares",
    unidade: "m²",
    // "Demolição com retirada de entulho" é uma linha só na planilha do
    // engenheiro: o termo mais longo antes mandava a linha inteira para
    // Movimento de terra.
    // "proteção" entrou porque a proposta de reforma tem "Proteção da loja e das
    // áreas comuns" e sem ela a folha ficava sem grupo — e sem grupo não há
    // índice de esforço, logo não há peso físico.
    termos: ["mobilizacao", "canteiro", "tapume", "demolicao", "limpeza", "placa de obra", "ligacao provisoria", "retirada de entulho", "remocao de entulho", "protecao"],
  },
  {
    grupo: "Movimento de terra",
    unidade: "m³",
    termos: ["escavacao", "aterro", "reaterro", "compactacao do solo"],
  },
  {
    grupo: "Fundação",
    unidade: "m³",
    termos: ["fundacao", "sapata", "baldrame", "bloco de coroamento", "estaca", "radier", "tubulao", "greilha"],
  },
  {
    grupo: "Estrutura",
    unidade: "m³",
    termos: ["estrutura", "pilar", "viga", "laje", "armacao", "armadura", "forma de madeira", "concreto armado", "escada de concreto"],
  },
  {
    // Antes de Alvenaria: "reboco das paredes" é revestimento, não a parede.
    grupo: "Revestimentos",
    unidade: "m²",
    termos: ["reboco", "emboco", "chapisco", "azulejo", "ceramica", "porcelanato", "contrapiso", "regularizacao", "forro", "gesso", "revestimento", "soleira", "rodape", "peitoril", "piso", "rejunte", "silicone", "acabamento"],
  },
  {
    grupo: "Alvenaria",
    unidade: "m²",
    termos: ["alvenaria", "parede", "tijolo", "bloco ceramico", "bloco de concreto", "drywall", "divisoria"],
  },
  {
    grupo: "Instalações elétricas",
    unidade: "pt",
    termos: ["tomada", "interruptor", "quadro de distribuicao", "qgbt", "luminaria", "eletroduto", "conduite", "caixa de passagem", "fiacao", "cabo eletrico", "ponto eletrico", "eletrica", "eletrico", "spda", "para raio"],
  },
  {
    grupo: "Instalações hidrossanitárias",
    unidade: "pt",
    termos: ["agua fria", "agua quente", "esgoto", "ralo", "registro", "caixa d agua", "tubulacao", "hidraulica", "hidraulico", "sanitario", "gordura", "pluvial", "reservatorio", "estanqueidade", "teste de estanqueidade"],
  },
  {
    grupo: "Esquadrias",
    unidade: "un",
    termos: ["porta", "janela", "portao", "vidro", "guarda corpo", "box", "esquadria", "gradil", "basculante", "mobiliario", "balcao", "marcenaria"],
  },
  {
    grupo: "Pintura",
    unidade: "m²",
    termos: ["pintura", "tinta", "massa corrida", "verniz", "esmalte", "textura"],
  },
  {
    grupo: "Cobertura e impermeabilização",
    unidade: "m²",
    termos: ["telha", "telhado", "cobertura", "calha", "rufo", "manta", "impermeabilizacao", "la de vidro", "subcobertura"],
  },
  {
    grupo: "Louças e metais",
    unidade: "un",
    termos: ["bacia sanitaria", "lavatorio", "chuveiro", "torneira", "tanque", "cuba", "metais", "loucas", "vaso sanitario"],
  },
  {
    /**
     * O FECHAMENTO DA OBRA É UM SERVIÇO, NÃO UM RESÍDUO.
     *
     * "Limpeza final", "testes finais" e "entrega" não estavam em nenhum grupo:
     * a folha ficava sem classificação, sem índice de esforço e — por tabela —
     * sem peso físico. O termo mais longo da tabela garante que "limpeza final"
     * não caia em "limpeza" (preliminares).
     */
    grupo: "Limpeza e entrega",
    unidade: "m²",
    termos: ["limpeza final", "limpeza fina", "limpeza pos obra", "testes finais", "comissionamento", "entrega da obra", "desmobilizacao", "as built"],
  },
  {
    grupo: "Administração da obra",
    unidade: "vb",
    termos: ["administracao", "engenheiro responsavel", "mestre de obras", "seguranca do trabalho", "epi", "taxa", "art", "alvara"],
  },
];

const GRUPO_DESCONHECIDO = "Serviços não classificados";

export type ClassificacaoDeServico = {
  grupo: string;
  unidade: UnidadeDeEap | null;
  confianca: number;
};

/**
 * Classifica um rótulo (camada do desenho, descrição da planilha, nome de bloco).
 *
 * Retorna `null` quando não há nenhuma palavra-chave conhecida — o chamador
 * decide se aquilo vira pendência ou fica fora.
 */
export function classificarServico(rotulo: string): ClassificacaoDeServico | null {
  const alvo = normalizeForMatch(rotulo);
  if (!alvo) return null;
  // O termo MAIS LONGO vence: "pintura ... paredes" é pintura, não alvenaria.
  // Empate fica com a regra declarada primeiro.
  let melhor: { regra: (typeof DICIONARIO)[number]; tamanho: number } | null = null;
  for (const regra of DICIONARIO) {
    for (const termo of regra.termos) {
      // Palavra inteira, com plural: "paredes" casa com "parede", mas
      // "importacao" não casa com "porta".
      const corpo = termo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const padrao = new RegExp(`(^|\\s)${corpo}(s|es|oes)?(\\s|$)`);
      if (padrao.test(alvo) && (melhor == null || termo.length > melhor.tamanho)) {
        melhor = { regra, tamanho: termo.length };
      }
    }
  }
  if (!melhor) return null;
  return { grupo: melhor.regra.grupo, unidade: melhor.regra.unidade, confianca: 0.9 };
}

/** Unidade escrita no documento → vocabulário da EAP. */
export function normalizarUnidade(bruta: string | null | undefined): UnidadeDeEap | null {
  const bruto = (bruta ?? "").trim().toLowerCase();
  if (!bruto) return null;
  const mapa: Record<string, UnidadeDeEap> = {
    // Símbolos primeiro: `normalizeForMatch` remove "²" e "m²" viraria "m".
    "m²": "m²", "m2": "m²", "mq": "m²",
    "m³": "m³", "m3": "m³",
    "ml": "ml", "m": "ml",
    "un": "un", "und": "un", "unid": "un", "unidade": "un", "unidades": "un",
    "pç": "un", "pc": "un", "peca": "un", "pecas": "un",
    "pt": "pt", "ponto": "pt", "pontos": "pt",
    "vb": "vb", "verba": "vb",
    "cj": "conj", "conj": "conj", "conjunto": "conj",
    "kg": "kg", "quilo": "kg", "quilos": "kg", "kilo": "kg",
    "metroquadrado": "m²", "metrosquadrados": "m²",
    "metrocubico": "m³", "metroscubicos": "m³",
    "metro": "ml", "metros": "ml", "metrolinear": "ml", "metroslineares": "ml",
  };
  const semEspaco = bruto.replace(/\s+/g, "");
  const direto = mapa[semEspaco];
  if (direto) return direto;
  const alvo = normalizeForMatch(bruto).replace(/\s+/g, "");
  return mapa[alvo] ?? null;
}

/** Converte quantidade do documento (texto com vírgula) em número. */
export function normalizarQuantidade(bruta: unknown): number | null {
  if (typeof bruta === "number") return Number.isFinite(bruta) && bruta >= 0 ? bruta : null;
  if (typeof bruta !== "string") return null;
  const limpo = bruta
    .replace(/[^\d,.-]/g, "")
    .replace(/\.(?=\d{3}\b)/g, "")
    .replace(",", ".");
  if (!limpo) return null;
  const numero = Number(limpo);
  return Number.isFinite(numero) && numero >= 0 ? numero : null;
}

export type NoDaProposta = {
  operation: "create";
  parentCode: string | null;
  code: string;
  name: string;
  nodeType: "grupo" | "pacote";
  unit?: UnidadeDeEap | null;
  plannedQuantity?: number | null;
  /** Prazo lido no documento; prevalece sobre a estimativa por produtividade. */
  plannedDurationDays?: number | null;
  /** Local declarado no documento; sem ele, o pacote fica sem local. */
  location?: string | null;
  decompositionBasis?: "project" | "discipline" | "deliverable" | "location" | null;
  /** Dicionário do pacote: o que o documento permite afirmar. */
  description?: string | null;
  inclusions?: string | null;
  exclusions?: string | null;
  acceptanceCriteria?: string | null;
  rationale: string;
  confidence: number;
  evidence: string;
};

export type PropostaDaExtracao = {
  action: "propose_eap";
  basis: string[];
  assumptions: string[];
  missingInformation: string[];
  nodes: NoDaProposta[];
};

const umaLinha = (texto: string, limite: number) => {
  const limpo = texto.replace(/\s+/g, " ").trim();  return limpo.length <= limite ? limpo : `${limpo.slice(0, limite - 1)}…`;
};

/**
 * ACENTUAÇÃO DE EXIBIÇÃO.
 *
 * Camada de CAD nasce em CAIXA ALTA e sem acento ("HIDRAULICA-AGUA-FRIA"), porque
 * é assim que o projetista digita no AutoCAD. Isso serve ao arquivo, não ao
 * engenheiro que vai ler a EAP. O mapa abaixo devolve o acento das palavras que
 * aparecem em nome de camada nesta área — só na EXIBIÇÃO: a classificação
 * continua usando o texto normalizado, e palavra fora do mapa passa intacta.
 */
const ACENTOS_DE_EXIBICAO: Readonly<Record<string, string>> = {
  agua: "água", alvenaria: "alvenaria", armacao: "armação", ceramica: "cerâmica",
  cobertura: "cobertura", concreto: "concreto", eletrica: "elétrica", eletrico: "elétrico",
  eletroduto: "eletroduto", esgoto: "esgoto", estrutura: "estrutura", forro: "forro",
  fundacao: "fundação", gesso: "gesso", hidraulica: "hidráulica", hidraulico: "hidráulico",
  iluminacao: "iluminação", impermeabilizacao: "impermeabilização", instalacao: "instalação",
  loucas: "louças", pavimentacao: "pavimentação", pintura: "pintura", piso: "piso",
  porcelanato: "porcelanato", revestimento: "revestimento", sanitario: "sanitário",
  telhado: "telhado", tomada: "tomada", tomadas: "tomadas", tubulacao: "tubulação",
  ventilacao: "ventilação", esquadria: "esquadria", esquadrias: "esquadrias",
};

/**
 * NOME DE SERVIÇO, NÃO NOME DE CAMADA.
 *
 * A folha da EAP nascia com o rótulo cru do CAD — `PAREDES-ALVENARIA`,
 * `ELETRICA-TOMADAS` — fiel ao arquivo e ilegível como serviço. Pior: o
 * dicionário do escopo não reconhecia nenhuma das 12 folhas, porque procura
 * nome de serviço.
 *
 * A regra monta "Grupo — qualificador": o grupo vem da classificação (a
 * disciplina que o sistema já reconheceu) e o qualificador é o rótulo do
 * arquivo, humanizado e sem as palavras que só repetem o grupo. A camada crua
 * continua na evidência e na origem — nada se perde.
 *
 * `Alvenaria — Paredes` · `Instalações elétricas — Tomadas` ·
 * `Esquadrias — Porta 0,90` · `Instalações hidrossanitárias — Água fria`
 */
export function nomeDoServicoExtraido(item: Pick<ServicoCandidato, "descricao" | "grupo">): string {
  /**
   * SÓ RÓTULO DE CAD É TRADUZIDO.
   *
   * Planilha de serviços já chega com nome de serviço ("Alvenaria de bloco
   * cerâmico") e mexer nela destrói informação. O que precisa de tradução é o
   * rótulo técnico: caixa alta sem minúscula (`PAREDES-ALVENARIA`) ou peça
   * única com hífen/underscore (`porta-0.90`).
   */
  const pareceRotuloDeCad = /^[^a-zà-ú]+$/.test(item.descricao)
    || (/^[^\s]+$/.test(item.descricao) && /[-_]/.test(item.descricao));
  if (!pareceRotuloDeCad) return item.descricao;

  const humanizar = (rotulo: string) =>
    rotulo
      .replace(/[-_]+/g, " ")
      // "PORTA-0.90" é medida: em português o decimal é vírgula.
      .replace(/\b(\d+)\.(\d{1,2})\b/g, "$1,$2")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase()
      .split(" ")
      .map(palavra => ACENTOS_DE_EXIBICAO[palavra] ?? palavra)
      .join(" ")
      .replace(/^./, letra => letra.toUpperCase());

  const bruto = humanizar(item.descricao);
  const grupo = (item.grupo ?? "").trim();
  if (!grupo) return bruto;
  // Compara por RADICAL, não por palavra exata: o grupo diz "Instalações
  // elétricas" e a camada diz "ELETRICA-TOMADAS" — singular contra plural. Sem
  // isso o nome saía "Instalações elétricas — Elétrica tomadas", repetindo a
  // disciplina duas vezes.
  const radicaisDoGrupo = normalizeForMatch(grupo).split(/\s+/).filter(Boolean);
  /**
   * A disciplina muda de nome entre o grupo e a camada: o grupo diz
   * "Instalações hidrossanitárias" e a camada diz "HIDRAULICA-AGUA-FRIA". Os
   * radicais não se encontram por prefixo (hidrossanit × hidraul), então a
   * família é declarada — senão o nome sai "Instalações hidrossanitárias —
   * Hidráulica água fria", repetindo a disciplina.
   */
  const FAMILIA: Readonly<Record<string, string>> = {
    hidraulica: "hidro", hidraulico: "hidro", hidrossanitaria: "hidro",
    hidrossanitarias: "hidro", hidrossanitario: "hidro", hidrossanitarios: "hidro",
  };
  const raiz = (palavra: string) => {
    const norm = normalizeForMatch(palavra);
    return FAMILIA[norm] ?? norm;
  };
  const repetemOGrupo = (palavra: string) => {
    const alvo = raiz(palavra);
    if (!alvo) return false;
    return radicaisDoGrupo.some(radical => {
      const doGrupo = raiz(radical);
      return doGrupo === alvo || doGrupo.startsWith(alvo) || alvo.startsWith(doGrupo);
    });
  };
  const qualificador = bruto
    .split(" ")
    .filter(palavra => !repetemOGrupo(palavra))
    .join(" ")
    .trim()
    .replace(/^./, letra => letra.toUpperCase());
  // Sem qualificador sobra só o grupo — repetir o grupo duas vezes não informa.
  return qualificador ? `${grupo} — ${qualificador}` : bruto;
}

/**
 * Serviços extraídos → proposta de EAP num só nível de agrupamento.
 *
 * Um grupo por disciplina/serviço e uma folha por serviço medido. A confiança do
 * candidato vai para a folha; grupos ficam em 1 porque a estrutura é decisão do
 * extrator, não palpite sobre a planta.
 */
export function propostaDaExtracao(
  resultado: ResultadoDaExtracao,
  opcoes: { raiz?: string } = {},
): PropostaDaExtracao {
  const raiz = umaLinha(opcoes.raiz ?? "Escopo extraído do documento da obra", 220);
  const porGrupo = new Map<string, ServicoCandidato[]>();
  for (const item of resultado.itens) {
    const lista = porGrupo.get(item.grupo) ?? [];
    lista.push(item);
    porGrupo.set(item.grupo, lista);
  }

  const nodes: NoDaProposta[] = [{
    operation: "create",
    parentCode: null,
    code: "1",
    name: raiz,
    nodeType: "grupo",
    decompositionBasis: "discipline",
    // O dicionário do topo registra como o escopo foi delimitado: a cobertura
    // dos filhos é o documento, não uma lista inventada.
    description: umaLinha(
      `Escopo dos serviços lidos em ${resultado.arquivo} (${resultado.fonte}). `
      + `${resultado.itens.length} serviço(s) distribuído(s) em ${porGrupo.size} grupo(s) por disciplina.`,
      5000,
    ),
    inclusions: umaLinha(
      `Inclui os serviços reconhecidos no documento: ${Array.from(porGrupo.keys()).join("; ")}.`,
      5000,
    ),
    exclusions: umaLinha(
      "Não inclui serviços que não constam do documento enviado nem itens cuja quantidade não pôde ser medida.",
      5000,
    ),
    rationale: `Raiz criada a partir de ${resultado.arquivo} (${resultado.fonte}). Nada foi aplicado: os serviços abaixo dependem da revisão do engenheiro.`,
    confidence: 1,
    evidence: `${resultado.fonte}: ${resultado.arquivo}`,
  }];

  let grupoIndice = 0;
  for (const [grupo, itens] of porGrupo) {
    grupoIndice += 1;
    const codigoGrupo = `1.${grupoIndice}`;
    nodes.push({
      operation: "create",
      parentCode: "1",
      code: codigoGrupo,
      name: umaLinha(grupo, 220),
      nodeType: "grupo",
      decompositionBasis: "discipline",
      // O grupo declara o que os filhos cobrem — é o que permite julgar a
      // regra dos 100% sem depender de interpretação.
      description: umaLinha(
        `${grupo}: ${itens.length} serviço(s) lido(s) do documento (${itens.map(item => item.descricao).join("; ")}).`,
        5000,
      ),
      inclusions: umaLinha(
        `Inclui ${itens.map(item => item.descricao).join("; ")}.`,
        5000,
      ),
      rationale: `${itens.length} serviço(s) reconhecido(s) no documento para este grupo.`,
      confidence: 1,
      evidence: `${itens.length} item(ns) classificados como "${grupo}".`,
    });
    itens.forEach((item, indice) => {
      const confianca = Math.max(0, Math.min(1, item.confianca));
      // Irmãos deste pacote: os outros serviços do mesmo grupo, pelos códigos
      // que a proposta acabou de numerar. A exclusão mútua é o que diz, em
      // texto, onde este escopo termina e o do irmão começa.
      const codigosDosIrmaos = itens.map((_, outro) => `${codigoGrupo}.${outro + 1}`).filter(codigo => codigo !== `${codigoGrupo}.${indice + 1}`);
      const irmaos = codigosDosIrmaos.length
        ? `o(s) serviço(s) ${codigosDosIrmaos.join(", ")} deste mesmo grupo`
        : "nenhum outro serviço deste grupo";
      const detalhe: string[] = [`Origem: ${item.origem}.`];
      if (item.codigo) detalhe.push(`Código no documento: ${item.codigo}.`);
      if (item.quantidade == null) detalhe.push("Quantidade não medida no arquivo.");
      if (item.duracaoDias != null) detalhe.push(`Prazo lido: ${item.duracaoDias} dia(s).`);
      detalhe.push(`Confiança da extração: ${Math.round(confianca * 100)}%.`);
      const medido = item.quantidade == null
        ? null
        : `${item.quantidade}${item.unidade ? ` ${item.unidade}` : ""}`;
      nodes.push({
        operation: "create",
        parentCode: codigoGrupo,
        code: `${codigoGrupo}.${indice + 1}`,
        name: umaLinha(nomeDoServicoExtraido(item), 220),
        nodeType: "pacote",
        unit: item.unidade,
        plannedQuantity: item.quantidade,
        plannedDurationDays: item.duracaoDias,
        location: item.local ?? null,
        decompositionBasis: "discipline",
        // Dicionário derivado do documento — o que a extração permite afirmar.
        // O que é decisão técnica (responsável, critério de aceitação específico
        // de projeto) continua pendente para o engenheiro.
        //
        // O texto evita frase-modelo repetida entre irmãos: a validação da EAP
        // acusa "possível sobreposição" quando dois pacotes compartilham termos
        // de escopo, e uma introdução igual em todos os itens gerava 18 avisos
        // que o engenheiro teria de descartar um a um.
        description: umaLinha(item.evidencia, 5000),
        inclusions: umaLinha(
          medido
            ? `Execução de ${item.descricao}: ${medido}.`
            : `Execução de ${item.descricao}; quantidade a levantar.`,
          5000,
        ),
        exclusions: umaLinha(
          // A fronteira com os IRMÃOS é o que a validação da EAP cobra: ela
          // compara as frases de escopo dos irmãos e avisa quando compartilham
          // termos. Numa EAP vinda de planta, os irmãos diferem só pelo tamanho
          // ("Porta 0,90" × "Porta 0,80") e o aviso sobrava para o engenheiro
          // descartar seis vezes. Declarar o código do irmão que NÃO está
          // incluído torna a fronteira explícita — e é verdade: este pacote não
          // cobre aquele serviço.
          `Não inclui ${irmaos}. `
          + `Não inclui serviços sem correspondência em ${item.origem} nem itens não medidos no documento.`,
          5000,
        ),
        acceptanceCriteria: umaLinha(
          medido
            ? `Recebimento por medição acumulada de ${medido} executados e conferidos no local.`
            : "Recebimento por conferência no local; a quantidade deve ser levantada antes da medição.",
          5000,
        ),
        rationale: umaLinha(detalhe.join(" "), 2000),
        confidence: confianca,
        evidence: umaLinha(item.evidencia, 500),
      });
    });
  }

  return {
    action: "propose_eap",
    basis: [
      `Documento lido: ${resultado.arquivo} (${resultado.fonte === "dxf" ? "desenho DXF" : "planilha"}).`,
      `Camadas: ${resultado.resumo.camadas} (${resultado.resumo.camadasComGeometria} com geometria), blocos: ${resultado.resumo.blocos}, textos: ${resultado.resumo.textos}.`,
    ],
    assumptions: [
      "Quantidade e unidade vêm do próprio arquivo; o que não foi medido ficou em branco.",
      "O agrupamento segue a disciplina reconhecida na camada ou na descrição do serviço.",
    ],
    missingInformation: resultado.pendencias.slice(0, 100),
    nodes,
  };
}
