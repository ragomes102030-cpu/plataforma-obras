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
 * O que mudou e por quê:
 *   • DASHBOARD saiu de Planejar e foi para Acompanhar. Painel de indicadores
 *     (plano calculado, variação da baseline, relatos de campo) é leitura de
 *     acompanhamento, não etapa de planejamento.
 *   • DOCUMENTOS entrou em Planejar, logo depois do escopo: é de onde sai a
 *     planta que vira EAP. Estava em "Suprimentos e governança", longe do uso.
 *   • CRONOGRAMA, GANTT e LINHA DE BALANÇO saíram da lista de etapas e viraram
 *     um bloco próprio: são TRÊS VISTAS do mesmo cronograma, não três passos.
 *     Como itens irmãos de CPM e Baseline, pareciam etapas a executar.
 *   • "SUPRIMENTOS E GOVERNANÇA" deixou de listar Documentos (que mudou de
 *     grupo) para não prometer o que não tem.
 */
export const GRUPOS_DA_SIDEBAR: ReadonlyArray<{
  titulo: string;
  ids: readonly IdDaAba[];
}> = [
  { titulo: "HOJE", ids: ["hoje"] },
  {
    titulo: "PLANEJAR",
    ids: ["escopo", "documentos", "eap", "atividades", "dependencias", "cpm", "baseline"],
  },
  { titulo: "VISTAS DO CRONOGRAMA", ids: ["cronograma", "gantt", "linha-balanco"] },
  { titulo: "ACOMPANHAR", ids: ["acompanhar", "dashboard", "producao", "curva-s"] },
  { titulo: "CUSTOS E FINANÇAS", ids: ["financeiro"] },
  { titulo: "SUPRIMENTOS E GOVERNANÇA", ids: ["suprimentos", "riscos"] },
  { titulo: "SISTEMA", ids: ["catalogo", "comando"] },
];
