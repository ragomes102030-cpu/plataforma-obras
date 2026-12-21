import type { IdDaAba } from "./abas";

/**
 * Grupos da navegação da obra.
 *
 * O PLANO DO RAMON TEM TRÊS TELAS: Hoje, Planejar e Acompanhar.
 *
 * Hoje é a tela de entrada — o que é para hoje, o que foi feito, o que está
 * parado e o registro do dia. Planejar reúne as ferramentas que se usa quando se
 * planeja, NA ORDEM EM QUE SE PLANEJA. Acompanhar reúne o que se olha durante a
 * execução.
 *
 * ORDEM DE PLANEJAMENTO (revisão de 07/12/2026, olhando a obra de ponta a ponta):
 *
 *   escopo → documentos → EAP → atividades → dependências → CPM → baseline
 *   → [VISTAS DO CRONOGRAMA: cronograma · Gantt · Linha de Balanço]
 *
 * Revisão de 08/12/2026 — HOJE DEIXOU DE SER UM GRUPO SOZINHO:
 *
 *   HOJE ficava num grupo de um item, e as quatro telas que continuam o dia
 *   (curva, lookahead, lançamentos, indicadores) moravam três grupos abaixo, em
 *   "ACOMPANHAR". Para o engenheiro, as duas coisas são o MESMO momento: durante
 *   a execução. Agora há UM bloco de execução, começando por Hoje:
 *
 *     EXECUÇÃO: hoje → acompanhar → controle (producao) → dashboard → curva S
 *
 *   A ordem é o horizonte de leitura: hoje (o dia) → acompanhar (o mês, 4
 *   semanas) → controle (o histórico: dia × atividade) → dashboard (indicadores
 *   e restrições) → curva S financeira (o dinheiro, quando há orçamento).
 *
 *   As telas continuam separadas de propósito: Hoje é ritual (curto, termina no
 *   formulário de registro) e Acompanhar é leitura de tendência (curva + 4
 *   semanas). Fundir as duas colocaria dois gráficos antes do formulário — que é
 *   a razão de a tela Hoje existir.
 *
 * O que mudou e por quê:
 *   • DASHBOARD saiu de Planejar e foi para Acompanhar. Painel de indicadores
 *     (plano calculado, variação da baseline, relatos de campo) é leitura de
 *     acompanhamento, não etapa de planejamento.
 *   • DOCUMENTOS saiu de Planejar e foi para CUSTOS E FINANÇAS: o usuário quer
 *     o acesso documental junto ao orçamento/finanças, não como etapa de
 *     planejamento. A aba continua pronta e não perde estado.
 *   • CRONOGRAMA, GANTT e LINHA DE BALANÇO saíram da lista de etapas e viraram
 *     um bloco próprio: são TRÊS VISTAS do mesmo cronograma, não três passos.
 *     Como itens irmãos de CPM e Baseline, pareciam etapas a executar.
 *   • "SUPRIMENTOS E GOVERNANÇA" deixou de listar Documentos (que mudou de
 *     grupo) para não prometer o que não tem.
 *
 * Revisão de 08/12/2026 (2) — DINHEIRO COM DINHEIRO, PREÇO COM PREÇO:
 *
 *   CURVA S FINANCEIRA estava dentro de EXECUÇÃO, ao lado da curva física. Mas
 *   ela não é leitura de execução: é a curva ponderada por CUSTO, e sem orçamento
 *   aprovado ela só sabe dizer que está indisponível. Pertence a CUSTOS E
 *   FINANÇAS.
 *
 *   CATÁLOGO DE INSUMOS estava em SISTEMA, ao lado da Central de Comando. Mas ele
 *   não é ferramenta do sistema: é a BASE DE PREÇO (insumos e composições) que o
 *   orçamento consome. Também pertence a CUSTOS E FINANÇAS.
 *
 *   A ordem do grupo é a mesma lógica do PLANEJAR — a entrada primeiro, o plano
 *   depois, a leitura por último:
 *
 *     catálogo (de onde vem o preço) → orçamento (o custo planejado)
 *     → curva S financeira (como o custo anda)
 *
 *   Com isso EXECUÇÃO fica só com leitura de obra (dashboard, hoje, acompanhar,
 *   controle) e SISTEMA fica só com ferramenta (Central de Comando, admin).
 *
 * Revisão de 09/12/2026 — O PANORAMA ABRE O BLOCO:
 *
 *   DASHBOARD passou a ser o primeiro item. Ele é o único panorama da obra
 *   (somente leitura): prazo calculado, variação da baseline, caminho crítico,
 *   previsões vencidas, cobertura de relatos e próximas atividades. É onde o
 *   engenheiro decide ONDE ATUAR antes de despachar o dia — a ordem do bloco
 *   passou a ser a ordem de uma manhã de obra:
 *
 *     dashboard (o todo) → hoje (o meu dia) → acompanhar (o mês)
 *     → controle (o histórico)
 *
 *   A ABA DE ENTRADA CONTINUA SENDO HOJE. O menu diz por onde se começa a LER;
 *   a obra abre na tela onde se TRABALHA, para não custar um clique por dia.
 */
export const GRUPOS_DA_SIDEBAR: ReadonlyArray<{
  titulo: string;
  ids: readonly IdDaAba[];
}> = [
  { titulo: "EXECUÇÃO", ids: ["dashboard", "hoje", "acompanhar", "producao"] },
  {
    titulo: "PLANEJAR",
    ids: ["escopo", "eap", "atividades", "dependencias", "cpm", "baseline"],
  },
  { titulo: "VISTAS DO CRONOGRAMA", ids: ["cronograma", "gantt", "linha-balanco"] },
  { titulo: "CUSTOS E FINANÇAS", ids: ["catalogo", "financeiro", "curva-s", "documentos"] },
  { titulo: "SUPRIMENTOS E GOVERNANÇA", ids: ["suprimentos", "riscos"] },
  { titulo: "SISTEMA", ids: ["comando"] },
];

/**
 * O rótulo do grupo só se cala quando repetiria o único item visível.
 *
 * "HOJE / HOJE" ocupava duas linhas para dizer a mesma coisa — daí a regra
 * antiga, "grupo de um item não mostra o título". Ela estava larga demais: com
 * CATÁLOGO DE INSUMOS fora de SISTEMA, o grupo passou a ter um item só, e a
 * regra escondia um rótulo que INFORMA ("SISTEMA" ≠ "CENTRAL DE COMANDO (IA)"),
 * deixando a Central de Comando solta no fim do menu, sem grupo.
 *
 * Repetição é o que se quer evitar, não grupo de um item.
 */
export function rotuloDoGrupoRepetido(
  tituloDoGrupo: string,
  rotulosVisiveis: readonly string[],
): boolean {
  if (rotulosVisiveis.length !== 1) return false;
  return tituloDoGrupo.trim().toUpperCase() === rotulosVisiveis[0]!.trim().toUpperCase();
}
