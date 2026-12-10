import { normalizeForMatch } from "./price-sources/matching";

/**
 * SEQUENCIAMENTO DE EXECUÇÃO: O QUE VEM ANTES DO QUÊ.
 *
 * A ordem dos códigos da EAP é ordem de ORÇAMENTO (agrupa por disciplina), não
 * ordem de execução. Quando a rede de precedências era montada nessa ordem — ou,
 * pior, não era montada — o cronograma saía com dois defeitos que o engenheiro
 * vê na hora:
 *
 *  • obra 37 (19 serviços extraídos de uma planilha): **zero** dependências, a
 *    rede quebrada em 19 blocos, CPM de 0 dia e inválido. A obra não planeja.
 *  • obra 35: uma cadeia única na ordem dos códigos, 1.1.1 → 1.1.2 → … → 1.9.1.
 *    Todas as 19 atividades ficaram críticas (folga 0) e "Limpeza final e
 *    entrega" — que fecha a obra — apareceu em 3º lugar, no dia 7, antes da
 *    alvenaria, do revestimento e da pintura. A impermeabilização da cobertura,
 *    que vem depois da estrutura, ficou em ÚLTIMO lugar, no dia 73.
 *
 * A regra aqui é por FASE de execução, não por código:
 *   1. cada serviço é classificado na fase que a engenharia lhe dá;
 *   2. atividades da MESMA fase correm em paralelo (sem vínculo entre elas);
 *   3. a fase seguinte só começa quando TODAS as atividades da anterior terminam
 *      (FS). É a leitura honesta de "a fase fecha quando o serviço fecha" — e é
 *      justamente o que cria folga: dentro de uma fase, o serviço mais curto
 *      ganha a diferença para o mais longo em vez de virar falso crítico.
 *
 * Nada disso é decisão automática de plano: as dependências nascem na versão de
 * trabalho e o engenheiro revê antes de aprovar.
 */

export type FaseDeExecucao = {
  /** Chave estável (vai para a evidência). */
  chave: string;
  rotulo: string;
  /** Termos do NOME do serviço que colocam a atividade nesta fase. */
  termos: readonly string[];
  /** Grupos de EAP (dicionário da extração) que caem nesta fase. */
  grupos: readonly string[];
  /**
   * DE QUAIS FASES ESTA DEPENDE, quando não é simplesmente "a anterior".
   *
   * A rede ligava cada fase à fase imediatamente anterior, sempre. Isso
   * transforma o plano numa fila única: as instalações embutidas esperavam a
   * alvenaria INTEIRA terminar, a pintura esperava as esquadrias e as louças, e
   * a janela do dia ficava com dois ou três serviços mesmo numa obra de 93
   * atividades. Engenharia de verdade sobrepõe disciplinas: elétrica e
   * hidráulica correm junto com a vedação, e o reboco é o que espera as duas.
   *
   * Vazio = herda a fase anterior com atividades (comportamento antigo, que
   * continua certo para as fases em que a ordem é de fato sequencial).
   */
  dependeDe?: readonly string[];
};

/**
 * Ordem de execução. A posição na lista é a ordem; não reordene sem pensar.
 *
 * "Administração da obra" fica junto dos preliminares de propósito: é serviço
 * contínuo (mês a mês). Se ela fechasse uma fase, viraria gargalo de tudo — e
 * uma verba de administração não pode empurrar a alvenaria.
 */
export const FASES_DE_EXECUCAO: readonly FaseDeExecucao[] = [
  {
    chave: "preliminares",
    rotulo: "Serviços preliminares, mobilização e demolição",
    termos: [
      "mobilizacao", "canteiro", "tapume", "placa de obra", "ligacao provisoria",
      "demolicao", "retirada de entulho", "remocao de", "remocao", "limpeza do terreno",
      "protecao", "sinalizacao",
      "administracao", "engenheiro responsavel", "mestre de obras", "epi", "alvara", "art", "implantacao", "suporte de obra",
    ],
    grupos: ["Serviços preliminares", "Administração da obra"],
  },
  {
    chave: "terra_fundacao",
    rotulo: "Movimento de terra e fundação",
    termos: ["escavacao", "aterro", "reaterro", "compactacao", "fundacao", "fundacoes", "sapata", "baldrame", "estaca", "radier", "tubulao", "greilha"],
    grupos: ["Movimento de terra", "Fundação"],
  },
  {
    chave: "estrutura",
    rotulo: "Estrutura",
    // "armadura" e o nome padrao do servico de aco ("ARMADURA DE ACO CA-50");
    // "armacao" sozinho deixava "Armadura" fora da estrutura quando o nome nao
    // traz nenhuma outra palavra estrutural.
    termos: ["estrutura", "pilar", "viga", "laje", "armacao", "armadura", "forma", "concreto armado", "escada de concreto"],
    grupos: ["Estrutura"],
  },
  {
    chave: "alvenaria",
    rotulo: "Alvenaria e divisórias",
    termos: ["alvenaria", "parede", "tijolo", "bloco ceramico", "bloco de concreto", "drywall", "divisoria", "encunhamento", "verga", "contraverga"],
    grupos: ["Alvenaria"],
  },
  {
    // Instalações entram embutidas: antes do revestimento que as cobre. Elétrica
    // e hidráulica correm juntas — são frentes independentes na mesma fase.
    chave: "instalacoes",
    rotulo: "Instalações embutidas (elétrica, hidráulica, gás)",
    // "telecom" entrou em 09/12/2026: "Infraestrutura de telecom por torre/local"
    // ficava sem fase e a atividade nascia ISOLADA na rede — uma atividade solta
    // invalida o CPM da obra inteira. Cabeamento estruturado, fibra e comunicação
    // são a mesma família de serviço embutido.
    termos: ["tomada", "interruptor", "quadro de distribuicao", "qgbt", "eletroduto", "conduite", "fiacao", "cabo eletrico", "ponto eletrico", "eletrica", "eletrico", "spda", "agua fria", "agua quente", "esgoto", "ralo", "sifao", "registro", "caixa d agua", "tubulacao", "hidraulica", "hidraulico", "sanitario", "gordura", "pluvial", "reservatorio", "gas", "estanqueidade", "instalacao predial", "instalacoes prediais", "telecom", "telecomunicacao", "telecomunicacoes", "cabeamento", "fibra optica", "comunicacao de dados", "alarme", "incendio", "deteccao",
      // "hidrossanitária" é a palavra COMPOSTA que o engenheiro usa no grupo da
      // EAP, e a busca é por palavra inteira: "sanitario" não casa com
      // "hidrossanitarias". Sem estes termos, serviço de instalação pendurado no
      // grupo "Instalações hidrossanitárias" ficava sem fase e nasciia ISOLADO na
      // rede — e uma atividade isolada invalida o CPM da obra inteira (medido na
      // obra 26 ao abrir "Adequação de shafts", 09/12/2026).
      "hidrossanitaria", "hidrossanitarias", "hidrossanitario", "hidrossanitarios"],
    grupos: ["Instalações elétricas", "Instalações hidrossanitárias", "Instalações"],
    // Embutidas: dependem da ESTRUTURA, não da alvenaria. Elétrica e hidráulica
    // correm junto com a vedação — é isso que abre duas frentes de serviço no
    // mesmo dia em vez de uma fila.
    dependeDe: ["estrutura"],
  },
  {
    chave: "impermeabilizacao",
    rotulo: "Impermeabilização e cobertura",
    termos: ["impermeabilizacao", "manta", "telha", "telhado", "cobertura", "calha", "rufo", "subcobertura"],
    grupos: ["Cobertura e impermeabilização"],
    // A laje de cobertura impermeabiliza sobre a ESTRUTURA. Esperar a alvenaria
    // inteira empurrava a cobertura para o fim da obra, atrás de serviço que
    // nada tem a ver com ela.
    dependeDe: ["estrutura"],
  },
  {
    // Base do acabamento: chapisco, emboço, reboco, contrapiso. É o que recebe
    // o piso e a pintura, então fecha antes deles.
    chave: "regularizacao",
    rotulo: "Chapisco, reboco e contrapiso",
    termos: ["chapisco", "emboco", "reboco", "contrapiso", "regularizacao", "massa unica", "revestimento externo base"],
    grupos: ["Revestimentos"],
    // O reboco cobre a alvenaria E as instalações embutidas. Esperar só a fase
    // anterior deixava o revestimento começar com tubulação solta na parede.
    dependeDe: ["alvenaria", "instalacoes"],
  },
  {
    chave: "acabamento",
    rotulo: "Pisos, forro e revestimento cerâmico",
    termos: ["piso", "porcelanato", "ceramica", "azulejo", "rodape", "soleira", "peitoril", "forro", "gesso", "sanca", "lambri", "rejunte", "rejuntamento", "silicone", "acabamento",
      // "revestimento cerâmico de parede" é acabamento, não alvenaria: sem estes
      // termos o "parede" da frase mandava o serviço para a fase de vedação.
      "revestimento ceramico", "revestimento de parede",
      // Urbanização e paisagismo fecham a obra por fora: sem termo, o serviço
      // externo ficava sem fase e isolado na rede (obra 26, 09/12/2026).
      "urbanizacao", "paisagismo", "jardinagem", "jardim", "piso externo", "acesso externo"],
    grupos: [],
  },
  {
    chave: "esquadrias_loucas",
    rotulo: "Esquadrias, louças e metais",
    termos: ["porta", "janela", "portao", "esquadria", "vidro", "box", "guarda corpo", "gradil", "basculante", "bacia sanitaria", "lavatorio", "chuveiro", "torneira", "cuba", "loucas", "metais", "tanque", "vaso sanitario", "balcao", "mobiliario"],
    grupos: ["Esquadrias", "Louças e metais"],
  },
  {
    chave: "pintura",
    rotulo: "Pintura e textura",
    termos: ["pintura", "tinta", "massa corrida", "verniz", "esmalte", "textura"],
    grupos: ["Pintura"],
    // Pinta-se sobre a REGULARIZAÇÃO. Encadeada na fase anterior, a pintura
    // esperava as esquadrias — e a fase de esquadrias inclui louças, metais e
    // mobiliário, ou seja, a parede só era pintada depois de instalado o móvel.
    dependeDe: ["regularizacao"],
  },
  {
    // Última por definição: limpeza final, entrega, desmobilização. "limpeza"
    // sozinha é do começo (limpeza do terreno), por isso o termo longo.
    chave: "limpeza_entrega",
    rotulo: "Limpeza final e entrega",
    termos: ["limpeza final", "limpeza geral", "limpeza fina", "limpeza pos obra", "entrega da obra", "entrega", "testes finais", "desmobilizacao", "as built"],
    grupos: [],
  },
];

const FASE_LIMPEZA = "limpeza_entrega";
const FASE_DESCONHECIDA = "nao_classificado";

function norm(texto: string): string {
  return normalizeForMatch(texto);
}

/**
 * Fase de execução de um serviço, pelo nome e (na falta de termo no nome) pelo
 * grupo da EAP. Termo mais longo vence — "limpeza final" não cai em preliminares
 * só porque "limpeza" também existe lá.
 */
export function faseDeExecucao(nome: string, grupo?: string | null): string {
  const porTermos = (texto: string) => {
    const alvo = norm(texto);
    if (!alvo) return null;
    let melhor: { chave: string; tamanho: number } | null = null;
    for (const fase of FASES_DE_EXECUCAO) {
      for (const termo of fase.termos) {
        const corpo = termo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const padrao = new RegExp(`(^|\\s)${corpo}(s|es|oes)?(\\s|$)`);
        if (padrao.test(alvo) && (melhor == null || termo.length > melhor.tamanho)) {
          melhor = { chave: fase.chave, tamanho: termo.length };
        }
      }
    }
    return melhor?.chave ?? null;
  };

  const peloNome = porTermos(nome);
  if (peloNome) return peloNome;

  /**
   * O GRUPO DA EAP TAMBÉM DIZ A FASE (09/12/2026).
   *
   * A estrutura por pavimento se chama "Térreo — Torre A": nenhum termo de
   * serviço no nome. A fase estava no grupo — "Torre A — estrutura por
   * pavimento" —, mas a busca no grupo era por IGUALDADE EXATA ("Estrutura"), e
   * o grupo com torre e pavimento no meio nunca casava. Resultado na obra 26: 36
   * atividades de estrutura fora da rede, rede partida em 56 blocos e CPM
   * inválido. Os mesmos termos do nome, aplicados ao grupo, resolvem.
   */
  const peloGrupo = porTermos(grupo ?? "");
  if (peloGrupo) return peloGrupo;

  const grupoNormalizado = norm(grupo ?? "");
  if (grupoNormalizado) {
    for (const fase of FASES_DE_EXECUCAO) {
      if (fase.grupos.some(nomeDoGrupo => norm(nomeDoGrupo) === grupoNormalizado)) {
        return fase.chave;
      }
    }
  }
  return FASE_DESCONHECIDA;
}

export type AtividadeParaSequenciar = {
  id: number;
  /** Código da EAP: usado só para ordenar de forma estável, nunca como sequência. */
  wbsCode: string | null;
  name: string;
  /** Grupo da EAP a que o serviço pertence, quando conhecido. */
  grupo?: string | null;
  /**
   * Local da atividade — "Torre A — 3º pavimento tipo", "Bloco B — térreo".
   *
   * É o que define a FRENTE. Sem ele a rede não sabe que a estrutura do 2º
   * pavimento da Torre A tem de vir depois do 1º, e que a Torre B corre em
   * paralelo: sobram duas saídas erradas — corrente única (obra de 613 dias para
   * duas torres) ou tudo paralelo (14 pavimentos ao mesmo tempo).
   */
  pavimento?: string | null;
};

/**
 * FRENTE da atividade: a torre, o bloco, a ala, o setor.
 *
 * Tira a frente do local (`pavimento`) e, na falta dele, do nome do serviço.
 * Devolve `null` quando não há frente identificável — e aí a atividade fica
 * paralela, que é a única coisa que se pode afirmar sem inventar.
 */
export function frenteDaAtividade(atividade: Pick<AtividadeParaSequenciar, "name" | "pavimento">): string | null {
  /**
   * O identificador da frente é LETRA MAIÚSCULA ou NÚMERO ("Torre A", "Bloco 2").
   *
   * Exigir isso resolve a ambiguidade que o texto normalizado cria: em "por torre
   * e local" o "e" parece identificador, e em "Torre A" o "a" parece artigo. A
   * caixa da letra é a única pista confiável.
   */
  for (const texto of [atividade.pavimento ?? "", atividade.name ?? ""]) {
    const achado = /(torre|bloco|ala|setor|trecho|edif[ií]cio|edifica[çc][ãa]o)\s+([A-Z]|\d{1,3})\b/i.exec(texto);
    if (achado) {
      const tipo = norm(achado[1]!);
      const ident = achado[2]!;
      const ehLetraMaiuscula = /[A-Z]/.test(ident) && ident === ident.toUpperCase();
      const ehNumero = /^\d{1,3}$/.test(ident);
      if (ehLetraMaiuscula || ehNumero) return `${tipo} ${ident.toLowerCase()}`;
    }
  }
  return null;
}

export type VinculoDePrecedencia = {
  predecessorId: number;
  successorId: number;
  /** Termina-para-início: é a única relação que a fase sustenta por si só. */
  type: "FS";
  lag: 0;
  /** Por que este vínculo existe — vai para a auditoria, não fica implícito. */
  motivo: string;
};

export type RedeDePrecedencia = {
  vinculos: VinculoDePrecedencia[];
  /** Atividades por fase, na ordem de execução (para a tela explicar a decisão). */
  fases: { chave: string; rotulo: string; atividades: number[] }[];
  /** Atividades que não couberam em nenhuma fase — o engenheiro decide. */
  semFase: number[];
  conexa: boolean;
  componentes: number;
};

function ordenar(a: AtividadeParaSequenciar, b: AtividadeParaSequenciar): number {
  const codigo = (x: AtividadeParaSequenciar) => (x.wbsCode ?? "").trim();
  return (
    codigo(a).localeCompare(codigo(b), "pt-BR", { numeric: true }) ||
    a.id - b.id
  );
}

/**
 * Rede de precedências por fase de execução.
 *
 * Sem atividades classificadas não há vínculo a inventar: `semFase` volta cheio e
 * quem chamou declara a lacuna em vez de criar uma cadeia falsa.
 */
export function redeDePrecedencia(entradas: readonly AtividadeParaSequenciar[]): RedeDePrecedencia {
  const atividades = [...entradas].sort(ordenar);
  const porFase = new Map<string, AtividadeParaSequenciar[]>();
  const semFase: number[] = [];
  for (const atividade of atividades) {
    const chave = faseDeExecucao(atividade.name, atividade.grupo ?? null);
    if (chave === FASE_DESCONHECIDA) {
      // Sem fase, a atividade entra na fase de limpeza? Não: ela não tem lugar
      // definido e um vínculo inventado seria pior que a lacuna declarada.
      semFase.push(atividade.id);
      continue;
    }
    porFase.set(chave, [...(porFase.get(chave) ?? []), atividade]);
  }

  // "Limpeza e entrega" é a última sempre, mesmo que apareça antes na EAP.
  const ordem = FASES_DE_EXECUCAO
    .map(fase => fase.chave)
    .filter(chave => chave !== FASE_LIMPEZA)
    .concat(FASE_LIMPEZA);

  /**
   * TRANSIÇÃO DE FASE: PELAS DEPENDÊNCIAS DECLARADAS, NÃO POR "A ANTERIOR".
   *
   * Até 11/12/2026 cada fase esperava a fase imediatamente anterior da lista.
   * Como a lista é uma fila, o plano virava uma corrente: instalações embutidas
   * atrás da alvenaria inteira, pintura atrás das esquadrias/louças/mobiliário.
   * Numa obra de 93 atividades, a janela do dia ficava com 2 ou 3 serviços —
   * nada para o mestre lançar e nenhuma frente liberada.
   *
   * Agora cada fase declara de quem depende de verdade (`dependeDe`); a fase sem
   * declaração continua herdando a anterior, que é o certo para as sequenciais
   * (não se cava estaca depois do concreto).
   *
   * E nenhuma fase fica pendurada: quem não é pré-requisito de ninguém passa a
   * alimentar a entrega — senão a impermeabilização da cobertura saía da obra
   * sem ninguém depender dela, e a entrega não esperava a cobertura.
   */
  const fasesComAtividades = ordem
    .map(chave => {
      const atividades = porFase.get(chave);
      if (!atividades?.length) return null;
      return { chave, fase: FASES_DE_EXECUCAO.find(item => item.chave === chave)!, atividades, rotulo: FASES_DE_EXECUCAO.find(item => item.chave === chave)!.rotulo };
    })
    .filter((item): item is NonNullable<typeof item> => item != null);

  const vinculos: VinculoDePrecedencia[] = [];

  /**
   * Liga duas fases respeitando a FRENTE (09/12/2026).
   *
   * Ligar TODAS as atividades de uma fase a TODAS da seguinte é certo numa obra
   * de uma frente só — e errado numa obra de duas torres: a alvenaria da Torre B
   * passaria a esperar a estrutura da Torre A. Cada frente avança dentro da
   * própria frente; serviço sem frente (coordenação, entrega) depende da fase
   * inteira, porque é assim que ele acontece na obra.
   */
  const ligarFases = (
    origem: { atividades: AtividadeParaSequenciar[]; rotulo: string },
    destino: { atividades: AtividadeParaSequenciar[]; rotulo: string },
  ) => {
    const origemPorFrente = new Map<string, AtividadeParaSequenciar[]>();
    for (const atividade of origem.atividades) {
      const frente = frenteDaAtividade(atividade) ?? "";
      origemPorFrente.set(frente, [...(origemPorFrente.get(frente) ?? []), atividade]);
    }
    for (const sucessora of destino.atividades) {
      const frenteDaSucessora = frenteDaAtividade(sucessora) ?? "";
      // Sem frente na fase anterior (ou frente nova): depende da fase inteira,
      // senão a atividade nasce solta e a rede se parte.
      const daMesmaFrente = frenteDaSucessora ? origemPorFrente.get(frenteDaSucessora) ?? [] : [];
      const candidatas = daMesmaFrente.length ? daMesmaFrente : origem.atividades;
      for (const predecessora of candidatas) {
        const chaveVinculo = `${predecessora.id}->${sucessora.id}`;
        if (vinculos.some(v => `${v.predecessorId}->${v.successorId}` === chaveVinculo)) continue;
        vinculos.push({
          predecessorId: predecessora.id,
          successorId: sucessora.id,
          type: "FS",
          lag: 0,
          motivo: daMesmaFrente.length
            ? `${destino.rotulo} começa depois de ${origem.rotulo} na mesma frente`
            : `${destino.rotulo} começa depois de ${origem.rotulo}`,
        });
      }
    }
  };

  const porChave = new Map(fasesComAtividades.map(item => [item.chave, item]));
  const fases: RedeDePrecedencia["fases"] = fasesComAtividades.map(item => ({
    chave: item.chave,
    rotulo: item.rotulo,
    atividades: item.atividades.map(atividade => atividade.id),
  }));
  const alimentam = new Set<string>();
  for (const [indice, atual] of fasesComAtividades.entries()) {
    if (indice === 0) continue;
    const declaradas = (atual.fase.dependeDe ?? []).filter(chave => porChave.has(chave));
    const origens = declaradas.length
      ? declaradas.map(chave => porChave.get(chave)!)
      : [fasesComAtividades[indice - 1]!];
    for (const origem of origens) {
      alimentam.add(origem.chave);
      ligarFases(origem, atual);
    }
  }

  /**
   * FASE PENDURADA: ninguém declarou depender dela. Ou ela alimenta a entrega,
   * ou some do caminho crítico e a obra "termina" sem cobertura impermeabilizada.
   */
  const entrega = porChave.get(FASE_LIMPEZA);
  if (entrega) {
    for (const item of fasesComAtividades) {
      if (item.chave === FASE_LIMPEZA || alimentam.has(item.chave)) continue;
      ligarFases(item, entrega);
    }
  }

  /**
   * SEQUÊNCIA DENTRO DA FRENTE (09/12/2026).
   *
   * Fase diz a ORDEM DO SERVIÇO; frente diz ONDE. Sem esta parte, a rede só
   * sabia duas coisas erradas: os 14 pavimentos da Torre A em paralelo (mesmo
   * dia) ou — como aconteceu na obra 26 — uma corrente única de 86 atividades,
   * com 613 dias para um prédio de duas torres e nada para lançar no dia.
   *
   * A regra sequencia, DENTRO de cada fase e de cada frente, pela ordem da EAP
   * (que é a ordem que o engenheiro escreveu). Frentes diferentes correm em
   * paralelo, e é isso que cria as frentes de serviço que o campo acompanha.
   */
  const porFaseEFrente = new Map<string, Map<string, AtividadeParaSequenciar[]>>();
  /**
   * A disciplina do agrupamento é a fase de execução; quando o nome não diz a
   * fase, é o GRUPO da EAP ("Torre A — estrutura por pavimento"). Sem esse
   * recuo, a estrutura por pavimento — que se chama "Térreo — Torre A" e não
   * traz a palavra "estrutura" — ficava fora da rede e nenhuma frente se
   * formava.
   */
  for (const atividade of atividades) {
    const frente = frenteDaAtividade(atividade);
    if (!frente) continue; // sem frente identificável: fica paralela, sem vínculo inventado
    const fase = faseDeExecucao(atividade.name, atividade.grupo ?? null);
    const disciplina = fase !== FASE_DESCONHECIDA ? fase : `grupo:${norm(atividade.grupo ?? "")}`;
    if (!disciplina || disciplina === "grupo:") continue;
    const doGrupo = porFaseEFrente.get(disciplina) ?? new Map<string, AtividadeParaSequenciar[]>();
    doGrupo.set(frente, [...(doGrupo.get(frente) ?? []), atividade]);
    porFaseEFrente.set(disciplina, doGrupo);
  }
  const jaVinculado = new Set(vinculos.map(v => `${v.predecessorId}->${v.successorId}`));
  for (const [chave, porFrente] of porFaseEFrente) {
    const rotulo = FASES_DE_EXECUCAO.find(item => item.chave === chave)?.rotulo
      ?? chave.replace(/^grupo:/, "");
    for (const [frente, atividades] of porFrente) {
      const emOrdem = [...atividades].sort(ordenar);
      for (let i = 1; i < emOrdem.length; i += 1) {
        const anterior = emOrdem[i - 1]!;
        const atual = emOrdem[i]!;
        const chaveVinculo = `${anterior.id}->${atual.id}`;
        if (jaVinculado.has(chaveVinculo)) continue;
        jaVinculado.add(chaveVinculo);
        vinculos.push({
          predecessorId: anterior.id,
          successorId: atual.id,
          type: "FS",
          lag: 0,
          motivo: `${frente}: ${rotulo} avança na ordem da EAP (${anterior.wbsCode ?? anterior.id} → ${atual.wbsCode ?? atual.id})`,
        });
      }
    }
  }

  const idsClassificados = fases.flatMap((fase) => fase.atividades);
  const componentes = contarComponentesConexos(idsClassificados, vinculos);
  const conexa = componentes <= 1;
  return { vinculos, fases, semFase, conexa, componentes };
}

/** Cobertura da rede: toda atividade com fase e um só grafo conexo. */
export type CoberturaDaRede = {
  completa: boolean;
  conexa: boolean;
  componentes: number;
  semFase: number[];
  alerta: string | null;
};

function contarComponentesConexos(ids: readonly number[], vinculos: readonly VinculoDePrecedencia[]): number {
  const adjacentes = new Map<number, Set<number>>();
  for (const id of ids) adjacentes.set(id, new Set());
  for (const vinculo of vinculos) {
    adjacentes.get(vinculo.predecessorId)?.add(vinculo.successorId);
    adjacentes.get(vinculo.successorId)?.add(vinculo.predecessorId);
  }
  const visitados = new Set<number>();
  let componentes = 0;
  for (const id of ids) {
    if (visitados.has(id)) continue;
    componentes += 1;
    const fila = [id];
    visitados.add(id);
    while (fila.length > 0) {
      const atual = fila.pop()!;
      for (const vizinho of adjacentes.get(atual) ?? []) {
        if (visitados.has(vizinho)) continue;
        visitados.add(vizinho);
        fila.push(vizinho);
      }
    }
  }
  return componentes;
}

/** Valida a cobertura da rede antes de afirmar que o cronograma está coberto. */
export function validarCoberturaDaRede(rede: RedeDePrecedencia): CoberturaDaRede {
  const partes: string[] = [];
  if (rede.semFase.length > 0) {
    partes.push(`${rede.semFase.length} ${rede.semFase.length === 1 ? "atividade" : "atividades"} sem fase`);
  }
  if (!rede.conexa) {
    partes.push(`rede dividida em ${rede.componentes} blocos desconectados`);
  }
  return {
    completa: rede.semFase.length === 0 && rede.conexa,
    conexa: rede.conexa,
    componentes: rede.componentes,
    semFase: rede.semFase,
    alerta: partes.length > 0 ? `Cobertura incompleta: ${partes.join("; ")}.` : null,
  };
}
