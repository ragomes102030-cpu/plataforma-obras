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
    termos: ["tomada", "interruptor", "quadro de distribuicao", "qgbt", "eletroduto", "conduite", "fiacao", "cabo eletrico", "ponto eletrico", "eletrica", "eletrico", "spda", "agua fria", "agua quente", "esgoto", "ralo", "sifao", "registro", "caixa d agua", "tubulacao", "hidraulica", "hidraulico", "sanitario", "gordura", "pluvial", "reservatorio", "gas", "estanqueidade", "instalacao predial", "instalacoes prediais"],
    grupos: ["Instalações elétricas", "Instalações hidrossanitárias", "Instalações"],
  },
  {
    chave: "impermeabilizacao",
    rotulo: "Impermeabilização e cobertura",
    termos: ["impermeabilizacao", "manta", "telha", "telhado", "cobertura", "calha", "rufo", "subcobertura"],
    grupos: ["Cobertura e impermeabilização"],
  },
  {
    // Base do acabamento: chapisco, emboço, reboco, contrapiso. É o que recebe
    // o piso e a pintura, então fecha antes deles.
    chave: "regularizacao",
    rotulo: "Chapisco, reboco e contrapiso",
    termos: ["chapisco", "emboco", "reboco", "contrapiso", "regularizacao", "massa unica", "revestimento externo base"],
    grupos: ["Revestimentos"],
  },
  {
    chave: "acabamento",
    rotulo: "Pisos, forro e revestimento cerâmico",
    termos: ["piso", "porcelanato", "ceramica", "azulejo", "rodape", "soleira", "peitoril", "forro", "gesso", "sanca", "lambri", "rejunte", "rejuntamento", "silicone", "acabamento",
      // "revestimento cerâmico de parede" é acabamento, não alvenaria: sem estes
      // termos o "parede" da frase mandava o serviço para a fase de vedação.
      "revestimento ceramico", "revestimento de parede"],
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
  const alvo = norm(nome);
  let melhor: { chave: string; tamanho: number } | null = null;
  if (alvo) {
    for (const fase of FASES_DE_EXECUCAO) {
      for (const termo of fase.termos) {
        const corpo = termo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const padrao = new RegExp(`(^|\\s)${corpo}(s|es|oes)?(\\s|$)`);
        if (padrao.test(alvo) && (melhor == null || termo.length > melhor.tamanho)) {
          melhor = { chave: fase.chave, tamanho: termo.length };
        }
      }
    }
  }
  if (melhor) return melhor.chave;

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
};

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

  const fases: RedeDePrecedencia["fases"] = [];
  const vinculos: VinculoDePrecedencia[] = [];
  let anteriores: { chave: string; rotulo: string; atividades: AtividadeParaSequenciar[] } | null = null;
  for (const chave of ordem) {
    const doGrupo = porFase.get(chave);
    if (!doGrupo?.length) continue;
    const fase = FASES_DE_EXECUCAO.find(item => item.chave === chave)!;
    if (anteriores) {
      // A fase abre quando TODAS as atividades da anterior fecham. Sem isso a
      // rede precisa escolher uma "atividade-chave" da fase anterior — e essa
      // escolha inventaria uma sequência que a obra não tem.
      for (const sucessora of doGrupo) {
        for (const predecessora of anteriores.atividades) {
          vinculos.push({
            predecessorId: predecessora.id,
            successorId: sucessora.id,
            type: "FS",
            lag: 0,
            motivo: `${fase.rotulo} começa depois de ${anteriores.rotulo}`,
          });
        }
      }
    }
    fases.push({ chave, rotulo: fase.rotulo, atividades: doGrupo.map(item => item.id) });
    anteriores = { chave, rotulo: fase.rotulo, atividades: doGrupo };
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
