/**
 * A QUANTIDADE DO DIA NÃO PODE PASSAR DO QUE FALTA DO SERVIÇO.
 *
 * Na simulação de medições de 07/12/2026 (obra 51), lançar 999 m² numa atividade
 * de 120 m² já concluída foi ACEITO: o cronograma passou a mostrar 1.119,5 m²
 * executados (932% do planejado). A tela da Curva e do Controle trava em 100%,
 * mas o dado ficou errado — e dado errado no banco vaza para qualquer relatório de
 * quantidade executada, medição e retrabalho.
 *
 * Sobra real de execução (retrabalho, reme­dição) existe, mas é decisão de
 * engenharia: quem sabe que o serviço cresceu corrige o PLANEJADO. Registrar 9×
 * o previsto é erro de digitação ou de unidade, e o sistema não pode aceitar em
 * silêncio.
 */
export type EntradaDeQuantidade = {
  quantidade?: number | null;
  planejada?: number | null;
  executada?: number | null;
};

/** Tolerância para arredondamento de medição (0,01 na unidade do serviço). */
const TOLERANCIA = 0.01;

const numero = (valor: unknown): number => {
  const n = Number(valor ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function validarQuantidadeDoDia(entrada: EntradaDeQuantidade): string | null {
  const quantidade = entrada.quantidade == null ? null : numero(entrada.quantidade);
  if (quantidade == null || quantidade <= 0) return null;
  const planejada = numero(entrada.planejada);
  // Sem planejado não há como julgar: a falta do quantitativo já é tratada na
  // criação da atividade, não aqui.
  if (!(planejada > 0)) return null;
  const executada = numero(entrada.executada);
  const restante = Math.max(0, planejada - executada);

  if (quantidade <= restante + TOLERANCIA) return null;

  const formatar = (valor: number) => valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `A quantidade informada (${formatar(quantidade)}) passa do que falta do serviço: `
    + `${formatar(restante)} de ${formatar(planejada)} planejados`
    + (executada > 0 ? `, com ${formatar(executada)} já executados` : "")
    + ". Ajuste a quantidade do dia ou corrija a quantidade planejada da atividade se o serviço cresceu.";
}

/**
 * SOBRA REAL DO SERVIÇO, para a tela não oferecer o que não existe.
 *
 * A recusa acima só aparecia DEPOIS de enviar: o combo da tela HOJE listava
 * "1.16.1 Testes e comissionamento" e "1.1.3 Implantar canteiro" lado a lado com
 * serviços que ainda tinham saldo, sem dizer que os primeiros já estavam
 * medidos por completo. O mestre escolhia, digitava a quantidade e recebia um
 * erro que a lista poderia ter evitado.
 *
 * `null` = não há como julgar (sem quantidade planejada, ou unidade que não
 * casa). Esgotado é diferente de "sem dado": um bloqueia a quantidade, o outro
 * não afirma nada.
 */
export function saldoDoServico(entrada: EntradaDeQuantidade): number | null {
  const planejada = numero(entrada.planejada);
  if (!(planejada > 0)) return null;
  return Math.max(0, planejada - numero(entrada.executada));
}

/** O serviço já foi medido por completo? Sem planejado, a resposta é "não sei". */
export function servicoEsgotado(entrada: EntradaDeQuantidade): boolean {
  const saldo = saldoDoServico(entrada);
  return saldo != null && saldo <= TOLERANCIA;
}
