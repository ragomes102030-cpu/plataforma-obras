/**
 * POR QUE O CPM NÃO PODE SER CALCULADO AINDA.
 *
 * O motor recusa — e faz certo — calcular sem atividades com duração válida,
 * sem o início planejado da obra (é dele que sai o dia zero) e sem rede. O que
 * faltava era a tela dizer isso ANTES do clique: o botão ficava habilitado, o
 * engenheiro clicava e recebia uma recusa do servidor, ou pior, nada acontecia.
 *
 * A ordem importa: o primeiro bloqueio da lista é o que a pessoa precisa
 * resolver agora. Sem atividades, não adianta falar de início planejado.
 */
export type EntradaDoBloqueioCpm = {
  totalAtividades: number;
  atividadesComDuracaoValida: number;
  /** O início planejado da obra está definido? */
  inicioDefinido: boolean;
  totalDependencias: number;
};

export function bloqueioAntesDoCpm(input: EntradaDoBloqueioCpm): string | null {
  if (input.totalAtividades === 0) {
    return "Crie atividades a partir da EAP aprovada antes de calcular o CPM.";
  }
  if (input.atividadesComDuracaoValida !== input.totalAtividades) {
    return `${input.totalAtividades - input.atividadesComDuracaoValida} atividade(s) ainda possuem duração inválida.`;
  }
  if (!input.inicioDefinido) {
    return "Falta o início planejado da obra (aba ESCOPO). O CPM conta dias úteis a partir dessa data; sem ela não existe dia zero para transformar inicio cedo em data.";
  }
  if (input.totalAtividades > 1 && input.totalDependencias === 0) {
    return "A rede ainda não possui dependências. Com mais de uma atividade, o CPM bloqueia redes desconectadas; registre as precedências e os marcos comuns que representem a lógica da obra.";
  }
  return null;
}
