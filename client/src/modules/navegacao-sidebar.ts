import type { IdDaAba } from "./abas";

/**
 * Grupos da navegação da obra.
 *
 * O PLANO DO RAMON TEM TRÊS TELAS: Hoje, Planejar e Acompanhar.
 *
 * Hoje é a tela de entrada — o que é para hoje, o que foi feito, o que está
 * parado e o registro do dia. Planejar reúne as ferramentas que se usa quando
 * se planeja (escopo até linha de balanço). Acompanhar reúne a curva física e o
 * lookahead/PPC, que é o que se olha durante a execução.
 *
 * As abas técnicas continuam existindo dentro de Planejar/Acompanhar: nenhuma
 * funcionalidade some por causa do agrupamento, e quem quiser ir direto ao CPM
 * clica no grupo e depois na aba.
 */
export const GRUPOS_DA_SIDEBAR: ReadonlyArray<{
  titulo: string;
  ids: readonly IdDaAba[];
}> = [
  { titulo: "HOJE", ids: ["hoje"] },
  {
    titulo: "PLANEJAR",
    ids: ["dashboard", "escopo", "eap", "atividades", "dependencias", "cpm", "baseline", "cronograma", "gantt", "linha-balanco"],
  },
  { titulo: "ACOMPANHAR", ids: ["acompanhar", "producao", "curva-s"] },
  { titulo: "CUSTOS E FINANÇAS", ids: ["financeiro"] },
  { titulo: "SUPRIMENTOS E GOVERNANÇA", ids: ["suprimentos", "documentos", "riscos"] },
  { titulo: "SISTEMA", ids: ["catalogo", "comando"] },
];
