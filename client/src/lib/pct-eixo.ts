/**
 * pctEixo — FORMATAÇÃO DO EIXO Y (PERCENTUAL) DA CURVA S.
 *
 * Antes, cada curva formatava o percentual do seu jeito: a Control Tower
 * usava `n + "%"` no YAxis e exibia "100.00000000000001%" quando os pesos
 * somavam 100.00000000000001 por erro de ponto flutuante; a curva física
 * já arredondava com `toFixed(1)`. Este helper centraliza a formatação
 * (Fase C, problema #10): sempre 1 casa decimal, sem o ruído do binário.
 */
export function pctEixo(valor: number): string {
  return `${Number(valor).toFixed(1)}%`;
}
