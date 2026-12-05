/**
 * Vocabulário fechado de unidades de medição da EAP.
 *
 * Fica em `shared` porque o servidor valida a proposta com ele e a tela precisa
 * oferecer exatamente as mesmas opções. Duas listas divergiriam no dia em que
 * alguém acrescentasse uma unidade de um lado só — e o erro apareceria como
 * "Unidade fora do vocabulário" depois de o engenheiro digitar tudo.
 */
export const UNIDADES_DE_MEDICAO_DA_EAP = ["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"] as const;

export type UnidadeDeMedicaoDaEap = (typeof UNIDADES_DE_MEDICAO_DA_EAP)[number];

export function ehUnidadeDeMedicaoDaEap(valor: string): valor is UnidadeDeMedicaoDaEap {
  return (UNIDADES_DE_MEDICAO_DA_EAP as readonly string[]).includes(valor);
}
